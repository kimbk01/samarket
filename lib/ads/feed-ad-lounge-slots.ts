/**
 * 어드민 「라운지 배너 자리」 읽기 모델 (Owner 「권장안대로 승인, 구현해라」 2026-11-30 · 설계 slot-contract-design.html §4).
 * - 화면 목록: 전체 · 추천 · 주제별 — 각 화면에 지금 나오는 광고(나오는 곳 계약 `listEligibleCampaignsForPlacement`)
 * - 상한: DB `feed_ad_pool_capacity_settings` (전체 기본 9 · 주제 기본 6 · 주제별 따로)
 * - 공정성: 광고별 오늘·어제(PHT) 노출 수(그 화면 위치 기준) · 몫 · 기대 몫에서 ±30% 넘게 벗어나면 경고.
 *   노출 기록은 위치(COMMUNITY_HOME / COMMUNITY_TOPIC)까지만 남아 주제별로 나눌 수 없으므로 경고는 전체·추천 화면에서만,
 *   어제 시작 전부터 진행 중인 광고끼리만 비교한다(새로 시작한 광고는 몫이 낮게 나오므로 제외).
 * 순서는 저장하지 않는다 — 고객 화면이 세션마다 공정한 무작위로 정한다(`feed-ad-random-slots.ts`).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listFeedAdCampaignsForAdmin } from "@/lib/ads/feed-ad-campaigns-db";
import {
  isFeedAdCommunityTopicTargetAllowed,
  listEligibleCampaignsForPlacement,
  normalizeFeedAdTopicSlug,
  type FeedAdCampaignView,
} from "@/lib/ads/feed-ad-placement";
import {
  countFeedAdPoolOccupancy,
  feedAdPoolCapacity,
  feedAdPoolKey,
  type FeedAdPoolCapacitySetting,
} from "@/lib/ads/feed-ad-pool-capacity";
import { loadFeedAdPoolCapacitySettings } from "@/lib/ads/feed-ad-pool-capacity-server";
import { feedAdCampaignAdvertiserName } from "@/lib/ads/feed-ad-advertiser-name";

/** 공정성 경고 기준 — 기대 몫에서 ±30% */
export const FEED_AD_LOUNGE_FAIRNESS_TOLERANCE = 0.3;
/** 공정성 판단 최소 노출 수 (너무 적으면 경고하지 않음) */
export const FEED_AD_LOUNGE_FAIRNESS_MIN_IMPRESSIONS = 30;

export type LoungeSlotAd = {
  id: string;
  name: string;
  /** all = 라운지 전체 배너 · topic = 그 주제 배너 */
  kind: "all" | "topic";
  topicSlug: string | null;
  endAt: string | null;
  imageUrl: string;
  imageUrlWide: string;
  impressionsToday: number;
  impressionsYesterday: number;
  /** 이 화면 광고 노출 합 중 이 광고 몫 (오늘+어제) */
  share: number | null;
  expectedShare: number;
  fairnessWarning: boolean;
  /** 공정성 비교 대상인가 (어제 시작 전부터 진행 중) */
  fairnessCompared: boolean;
};

export type LoungeSlotSurface = {
  key: string;
  /** all | recommend | topic */
  kind: "all" | "recommend" | "topic";
  topicSlug: string | null;
  topicName: string | null;
  topicNameEn: string | null;
  ads: LoungeSlotAd[];
  /** 이 화면에서 등록 상한이 적용되는 풀 — 전체·추천 = 전체 배너 풀 · 주제 = 그 주제 풀 */
  poolPlacement: "COMMUNITY_HOME" | "COMMUNITY_TOPIC";
  poolTarget: string;
  used: number;
  capacity: number;
  /** 주제 화면: 그 주제 상한이 따로 설정돼 있나 */
  capacityOverridden: boolean;
  /** 공정성 경고를 판정하는 화면인가 (전체·추천만) */
  fairnessJudged: boolean;
};

export type LoungeSlotsModel = {
  surfaces: LoungeSlotSurface[];
  capacity: { allBase: number; topicBase: number; topicOverrides: Record<string, number> };
};

type TopicRow = { slug: string; name: string; name_en: string | null; sort_order: number | null };

function phtDayStartIso(offsetDays: number, nowMs: number): string {
  const pht = new Date(nowMs + 8 * 3600_000);
  const day = Date.UTC(pht.getUTCFullYear(), pht.getUTCMonth(), pht.getUTCDate()) - 8 * 3600_000;
  return new Date(day + offsetDays * 86_400_000).toISOString();
}

/** 순수 투영 (시험 대상) */
export function projectLoungeSlots(input: {
  campaigns: readonly FeedAdCampaignView[];
  topics: readonly TopicRow[];
  settings: readonly FeedAdPoolCapacitySetting[];
  /** 열쇠 = `${campaignId}|${placement}` (기록 위치별) */
  impressions: ReadonlyMap<string, { today: number; yesterday: number }>;
  nowMs: number;
}): LoungeSlotsModel {
  const yesterdayStartMs = Date.parse(phtDayStartIso(-1, input.nowMs));
  const community = input.campaigns.filter((c) => c.domain === "community");
  const occupancy = countFeedAdPoolOccupancy(community, input.nowMs);
  const topics = input.topics
    .map((t) => ({ ...t, slug: normalizeFeedAdTopicSlug(t.slug) }))
    .filter((t) => t.slug && isFeedAdCommunityTopicTargetAllowed(t.slug))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

  const toAds = (list: FeedAdCampaignView[], placement: string, judged: boolean): LoungeSlotAd[] => {
    const imOf = (id: string) => input.impressions.get(`${id}|${placement}`) ?? { today: 0, yesterday: 0 };
    const compared = new Set(
      list
        .filter((c) => {
          const st = c.startAt ? Date.parse(c.startAt) : NaN;
          return !Number.isFinite(st) || st <= yesterdayStartMs;
        })
        .map((c) => c.id)
    );
    const total = list.reduce((n, c) => {
      if (!compared.has(c.id)) return n;
      const im = imOf(c.id);
      return n + im.today + im.yesterday;
    }, 0);
    const expected = compared.size > 0 ? 1 / compared.size : 0;
    return list
      .map((c) => {
        const im = imOf(c.id);
        const isCompared = compared.has(c.id);
        const share = isCompared && total > 0 ? (im.today + im.yesterday) / total : null;
        const fairnessWarning =
          judged &&
          share != null &&
          compared.size > 1 &&
          total >= FEED_AD_LOUNGE_FAIRNESS_MIN_IMPRESSIONS &&
          Math.abs(share - expected) > expected * FEED_AD_LOUNGE_FAIRNESS_TOLERANCE;
        const slide = c.slides[0];
        return {
          id: c.id,
          name: feedAdCampaignAdvertiserName({ name: c.name, source: c.source, memberNickname: c.memberNickname }) || c.name,
          kind: c.placement === "COMMUNITY_TOPIC" ? ("topic" as const) : ("all" as const),
          topicSlug: c.targetTopicSlug ?? null,
          endAt: c.endAt,
          imageUrl: slide?.imageUrl ?? "",
          imageUrlWide: slide?.imageUrlWide ?? "",
          impressionsToday: im.today,
          impressionsYesterday: im.yesterday,
          share,
          expectedShare: isCompared ? expected : 0,
          fairnessWarning,
          fairnessCompared: isCompared,
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  };

  const surfaceFor = (
    kind: LoungeSlotSurface["kind"],
    topic: (typeof topics)[number] | null
  ): LoungeSlotSurface => {
    const placement = kind === "topic" ? ("COMMUNITY_TOPIC" as const) : ("COMMUNITY_HOME" as const);
    const eligible = listEligibleCampaignsForPlacement([...community], {
      domain: "community",
      placement,
      topicSlug: topic?.slug ?? null,
      nowMs: input.nowMs,
    });
    const poolTarget = kind === "topic" ? topic!.slug : "";
    const used =
      occupancy.get(
        feedAdPoolKey(placement, { targetTopicSlug: kind === "topic" ? topic!.slug : null, targetCategoryId: null })
      ) ?? 0;
    return {
      key: kind === "topic" ? `topic:${topic!.slug}` : kind,
      kind,
      topicSlug: topic?.slug ?? null,
      topicName: topic?.name ?? null,
      topicNameEn: topic?.name_en ?? null,
      ads: toAds(eligible, placement, kind !== "topic"),
      fairnessJudged: kind !== "topic",
      poolPlacement: placement,
      poolTarget,
      used,
      capacity: feedAdPoolCapacity(placement, { target: poolTarget, settings: input.settings }),
      capacityOverridden:
        kind === "topic" && input.settings.some((s) => s.placement === "COMMUNITY_TOPIC" && s.target === poolTarget),
    };
  };

  const surfaces: LoungeSlotSurface[] = [surfaceFor("all", null), surfaceFor("recommend", null)];
  for (const t of topics) surfaces.push(surfaceFor("topic", t));

  const topicOverrides: Record<string, number> = {};
  for (const s of input.settings) {
    if (s.placement === "COMMUNITY_TOPIC" && s.target) topicOverrides[s.target] = s.capacity;
  }
  return {
    surfaces,
    capacity: {
      allBase: feedAdPoolCapacity("COMMUNITY_HOME", { settings: input.settings }),
      topicBase: feedAdPoolCapacity("COMMUNITY_TOPIC", { settings: input.settings }),
      topicOverrides,
    },
  };
}

/**
 * @param preloaded 같은 요청에서 이미 읽은 캠페인·상한 (광고 설계 v4 자리·순서 화면 — 피드 캠페인 표를 두 번 읽지 않는다)
 */
export async function loadLoungeSlots(
  sb: SupabaseClient,
  nowMs: number = Date.now(),
  preloaded?: { campaigns?: FeedAdCampaignView[]; settings?: FeedAdPoolCapacitySetting[] }
): Promise<LoungeSlotsModel> {
  const yesterdayStart = phtDayStartIso(-1, nowMs);
  const todayStart = phtDayStartIso(0, nowMs);
  const [campaigns, settings, topicsRes, countsRes] = await Promise.all([
    preloaded?.campaigns ?? listFeedAdCampaignsForAdmin(sb),
    preloaded?.settings ?? loadFeedAdPoolCapacitySettings(sb),
    sb.from("community_topics").select("slug, name, name_en, sort_order").eq("is_active", true).eq("is_visible", true),
    // 재감사 4: 행을 받아 세지 않고 DB 에서 캠페인·위치별로 센다 (행 수 상한에 잘리지 않음)
    sb.rpc("feed_ad_lounge_impression_counts", { p_since: yesterdayStart, p_today: todayStart }),
  ]);
  const impressions = new Map<string, { today: number; yesterday: number }>();
  for (const r of (countsRes.data ?? []) as { campaign_id?: string; placement?: string; today?: number; yesterday?: number }[]) {
    const id = String(r.campaign_id ?? "");
    if (!id) continue;
    impressions.set(`${id}|${String(r.placement ?? "").toUpperCase()}`, {
      today: Number(r.today ?? 0),
      yesterday: Number(r.yesterday ?? 0),
    });
  }
  return projectLoungeSlots({
    campaigns,
    topics: (topicsRes.data ?? []) as TopicRow[],
    settings,
    impressions,
    nowMs,
  });
}
