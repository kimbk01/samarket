import type { SupabaseClient } from "@supabase/supabase-js";
import { isProductionReachableFeedAdCreativeUrl } from "@/lib/ads/feed-ad-creative-url";
import { filterFeedAdCampaignsByDestination } from "@/lib/ads/feed-ad-exposure-filter";
import { normalizeFeedAdWideAnchor } from "@/lib/ads/feed-ad-community-card";
import type {
  FeedAdCampaignView,
  FeedAdCreativeSlide,
  FeedAdDomain,
  FeedAdPlacement,
  FeedAdDestinationType,
  FeedAdCampaignStatus,
} from "@/lib/ads/feed-ad-placement";

function mapCreative(row: Record<string, unknown>): FeedAdCreativeSlide {
  return {
    id: String(row.id ?? ""),
    sortOrder: Number(row.sort_order ?? 1),
    imageUrl: String(row.image_url ?? ""),
    imageUrlWide: String(row.image_url_wide ?? ""),
    // v4 §4: 칸이 아직 없으면(마이그레이션 전) undefined → 가운데
    wideAnchor: normalizeFeedAdWideAnchor(row.image_wide_anchor),
    altText: String(row.alt_text ?? ""),
    headline: String(row.headline ?? ""),
    description: String(row.description ?? ""),
    ctaLabel: String(row.cta_label ?? ""),
    destinationType: row.destination_type
      ? (String(row.destination_type) as FeedAdDestinationType)
      : null,
    destinationId: String(row.destination_id ?? ""),
    destinationUrl: String(row.destination_url ?? ""),
  };
}

function mapCampaign(
  row: Record<string, unknown>,
  slides: FeedAdCreativeSlide[]
): FeedAdCampaignView {
  return {
    id: String(row.id ?? ""),
    name: String(row.name ?? ""),
    domain: String(row.domain ?? "trade") as FeedAdDomain,
    placement: String(row.placement ?? "TRADE_HOME") as FeedAdPlacement,
    targetCategoryId: row.target_category_id != null ? String(row.target_category_id) : null,
    targetTopicSlug: row.target_topic_slug != null ? String(row.target_topic_slug) : null,
    status: String(row.status ?? "draft") as FeedAdCampaignStatus,
    priority: Number(row.priority ?? 100),
    startAt: row.start_at != null ? String(row.start_at) : null,
    endAt: row.end_at != null ? String(row.end_at) : null,
    destinationType: String(row.destination_type ?? "internal_page") as FeedAdDestinationType,
    destinationId: String(row.destination_id ?? ""),
    destinationUrl: String(row.destination_url ?? ""),
    source:
      String(row.source ?? "ADMIN_DIRECT") === "MEMBER_REQUESTED"
        ? "MEMBER_REQUESTED"
        : "ADMIN_DIRECT",
    requestId: row.request_id != null ? String(row.request_id) : null,
    slides: slides
      .filter((s) => s.imageUrl.trim().length > 0)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .slice(0, 3),
  };
}

export async function listFeedAdCampaignsForAdmin(
  sb: SupabaseClient
): Promise<FeedAdCampaignView[]> {
  const { data, error } = await sb
    .from("feed_ad_campaigns")
    .select("*")
    .order("updated_at", { ascending: false })
    .limit(200);
  if (error) {
    if (error.message?.includes("feed_ad_campaigns")) return [];
    throw new Error(error.message);
  }
  const campaigns = data ?? [];
  const ids = campaigns.map((c) => String((c as { id?: string }).id ?? "")).filter(Boolean);
  if (ids.length === 0) return [];

  const { data: creatives } = await sb
    .from("feed_ad_creatives")
    .select("*")
    .in("campaign_id", ids)
    .order("sort_order", { ascending: true });

  const byCampaign = new Map<string, FeedAdCreativeSlide[]>();
  for (const row of creatives ?? []) {
    const r = row as Record<string, unknown>;
    const cid = String(r.campaign_id ?? "");
    const list = byCampaign.get(cid) ?? [];
    list.push(mapCreative(r));
    byCampaign.set(cid, list);
  }

  return campaigns.map((c) => {
    const row = c as Record<string, unknown>;
    const id = String(row.id ?? "");
    return {
      ...mapCampaign(row, byCampaign.get(id) ?? []),
      impressionCount: Number(row.impression_count ?? 0),
      clickCount: Number(row.click_count ?? 0),
    };
  });
}

/**
 * R7 — 관리자 광고 작업 화면 페이지 행 읽기 (id 목록 = 서버 페이지 행 — 후보 상한 아님). 입력 순서 유지.
 */
export async function listFeedAdCampaignsByIdsForAdmin(
  sb: SupabaseClient,
  ids: readonly string[]
): Promise<FeedAdCampaignView[]> {
  const uniq = [...new Set(ids.map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (uniq.length === 0) return [];
  const { data, error } = await sb.from("feed_ad_campaigns").select("*").in("id", uniq);
  if (error) {
    if (error.message?.includes("feed_ad_campaigns")) return [];
    throw new Error(error.message);
  }
  const { data: creatives } = await sb
    .from("feed_ad_creatives")
    .select("*")
    .in("campaign_id", uniq)
    .order("sort_order", { ascending: true });
  const byCampaign = new Map<string, FeedAdCreativeSlide[]>();
  for (const row of creatives ?? []) {
    const r = row as Record<string, unknown>;
    const cid = String(r.campaign_id ?? "");
    const list = byCampaign.get(cid) ?? [];
    list.push(mapCreative(r));
    byCampaign.set(cid, list);
  }
  const byId = new Map<string, FeedAdCampaignView>();
  for (const c of data ?? []) {
    const row = c as Record<string, unknown>;
    const id = String(row.id ?? "");
    byId.set(id, {
      ...mapCampaign(row, byCampaign.get(id) ?? []),
      // Owner 결정 O-4 — 공통 광고 화면 행에 노출·클릭 수
      impressionCount: Number(row.impression_count ?? 0),
      clickCount: Number(row.click_count ?? 0),
    });
  }
  return uniq.map((id) => byId.get(id)).filter((c): c is FeedAdCampaignView => c != null);
}

/** 공개 후보 캠페인 칸 — `mapCampaign` 이 읽는 칸만 (예전 `select("*")`: 메모·감사 칸까지 매 요청 전송) */
const ELIGIBLE_CAMPAIGN_COLUMNS = [
  "id",
  "name",
  "domain",
  "placement",
  "target_category_id",
  "target_topic_slug",
  "status",
  "priority",
  "start_at",
  "end_at",
  "destination_type",
  "destination_id",
  "destination_url",
  "source",
  "request_id",
].join(", ");

/**
 * 공개 후보 안전 상한 — 자리 배분은 무작위라 정렬·자르기 계약은 없다(설계 §6). 위치별 자리 상한(트리거) 때문에
 * 정상 운영에서는 닿지 않는 값이며, 닿으면 오류 로그를 남기고 이 수까지만 쓴다.
 */
export const FEED_AD_ELIGIBLE_SAFETY_CAP = 500;

export async function listEligibleFeedAdCampaigns(
  sb: SupabaseClient,
  domain: FeedAdDomain,
  opts?: {
    /**
     * 공개 풀 공유 캐시용 — 아직 시작 전인 active 캠페인도 담는다(시작 판정은 요청 때 `isFeedAdCampaignEligibleNow`).
     * 캐시가 살아 있는 동안 시작 시각이 지나도 빠지지 않고, 다음 시작 시각도 이 목록에서 계산한다.
     */
    includeUpcoming?: boolean;
    /** 읽기 실패를 빈 목록으로 삼키지 않는다 — 캐시에 빈 목록이 저장되지 않게 */
    throwOnError?: boolean;
  }
): Promise<FeedAdCampaignView[]> {
  const nowIso = new Date().toISOString();
  let campaignQuery = sb
    .from("feed_ad_campaigns")
    .select(ELIGIBLE_CAMPAIGN_COLUMNS)
    .eq("domain", domain)
    .eq("status", "active");
  if (!opts?.includeUpcoming) campaignQuery = campaignQuery.or(`start_at.is.null,start_at.lte.${nowIso}`);
  const [{ data, error }, eventCampaignIds] = await Promise.all([
    campaignQuery
      // ends_at > now (resolver contract) — equal instant is not eligible
      .or(`end_at.is.null,end_at.gt.${nowIso}`)
      .limit(FEED_AD_ELIGIBLE_SAFETY_CAP + 1),
    // 광고 어드민 통합 설계 §6 (2026-12-01): 우선순위 정렬·50개 자르기 없음 — 지금 노출 가능한 광고 전부(자리 배분은 무작위)
    loadEventFeedAdCampaignIdsCached(sb, Date.now(), { throwOnError: opts?.throwOnError }),
  ]);

  if (error) {
    if (opts?.throwOnError) throw new Error(`feed_ad_campaigns_read_failed: ${error.message}`);
    return [];
  }

  let allCampaigns = (data ?? []) as unknown as Record<string, unknown>[];
  if (allCampaigns.length > FEED_AD_ELIGIBLE_SAFETY_CAP) {
    console.error("[feed-ads] eligible campaigns over safety cap", domain, FEED_AD_ELIGIBLE_SAFETY_CAP);
    allCampaigns = allCampaigns.slice(0, FEED_AD_ELIGIBLE_SAFETY_CAP);
  }
  // 설계 §6: 이벤트 배너(`feed_event` — 이벤트 배포가 연결된 캠페인)는 유료 피드 배너 자리·후보에서 뺀다
  const campaigns = allCampaigns.filter((c) => !eventCampaignIds.has(String(c.id ?? "")));
  const ids = campaigns.map((c) => String(c.id ?? "")).filter(Boolean);
  if (ids.length === 0) return [];

  const { data: creatives, error: creativesError } = await sb
    .from("feed_ad_creatives")
    .select("*")
    .in("campaign_id", ids)
    .eq("is_active", true)
    .order("sort_order", { ascending: true });
  // 공유 캐시용: 그림 읽기 실패를 「그림 0장 → 전부 빠짐」 빈 목록으로 저장하지 않는다(재감사)
  if (creativesError && opts?.throwOnError) throw new Error(`feed_ad_creatives_read_failed: ${creativesError.message}`);

  const byCampaign = new Map<string, FeedAdCreativeSlide[]>();
  for (const row of creatives ?? []) {
    const r = row as Record<string, unknown>;
    const cid = String(r.campaign_id ?? "");
    const list = byCampaign.get(cid) ?? [];
    list.push(mapCreative(r));
    byCampaign.set(cid, list);
  }

  // FB-C17 ③: 회원 신청 광고의 광고주 이름 = 보는 시점의 신청 회원 닉네임 (신청 id → 회원 id → 닉네임, 묶음 조회 2번)
  const nicknameByRequest = await loadMemberNicknamesByRequestId(
    sb,
    Boolean(opts?.throwOnError),
    campaigns
      .filter((c) => String((c as { source?: string }).source ?? "") === "MEMBER_REQUESTED")
      .map((c) => String((c as { request_id?: string | null }).request_id ?? ""))
      .filter(Boolean)
  );

  // Defense-in-depth: drop Production-invalid creatives (localhost / QA sample / non-https).
  const mapped = campaigns
    .map((c) => {
      const row = c as Record<string, unknown>;
      const id = String(row.id ?? "");
      const view = mapCampaign(row, byCampaign.get(id) ?? []);
      return {
        ...view,
        memberNickname: view.requestId ? (nicknameByRequest.get(view.requestId) ?? null) : null,
        slides: view.slides
          .filter((s) => isProductionReachableFeedAdCreativeUrl(s.imageUrl))
          // 와이드형도 같은 검사 — 통과 못 하면 비워 모바일형으로 그린다
          .map((s) =>
            s.imageUrlWide && !isProductionReachableFeedAdCreativeUrl(s.imageUrlWide)
              ? { ...s, imageUrlWide: "" }
              : s
          ),
      };
    })
    .filter((c) => c.slides.length > 0);
  // DS-3 · DS-4: 목적지 없음·삭제/숨김 글·비공개 매장·끝난 이벤트로 가는 소재는 노출하지 않는다
  return filterFeedAdCampaignsByDestination(sb, mapped);
}

/**
 * FA-6 (2026-11-04): 아직 시작 전인 active 캠페인 중 가장 빠른 시작 시각 — 공개 응답 `validUntil` 에 넣어
 * 열린 화면이 시작 시각에 다시 불러오게 한다(이 값이 없으면 시작 시각이 지나도 재조회 전까지 안 보였다).
 * 같은 도메인 전체 기준 — 다른 위치의 시작이면 재조회만 한 번 더 일어난다(노출은 서버가 다시 판정).
 */
export async function loadNextFeedAdCampaignStartAt(
  sb: SupabaseClient,
  domain: FeedAdDomain,
  nowMs: number = Date.now()
): Promise<string | null> {
  const nowIso = new Date(nowMs).toISOString();
  try {
    const { data, error } = await sb
      .from("feed_ad_campaigns")
      .select("start_at")
      .eq("domain", domain)
      .eq("status", "active")
      .gt("start_at", nowIso)
      .or(`end_at.is.null,end_at.gt.${nowIso}`)
      .order("start_at", { ascending: true })
      .limit(1);
    if (error) return null;
    const raw = (data?.[0] as { start_at?: string | null } | undefined)?.start_at ?? null;
    return raw && Number.isFinite(Date.parse(raw)) ? new Date(Date.parse(raw)).toISOString() : null;
  } catch {
    // 재조회 시각은 보조 정보 — 실패해도 지금 노출 목록은 그대로 보낸다
    return null;
  }
}

/**
 * 이벤트 배너 캠페인 id 전부 — 프로세스 안 60초 보관(공개 피드 요청마다 배포 표를 다시 읽지 않는다).
 * 이벤트 배포 저장(`save-event-distribution.ts`)이 비운다. 다른 서버 인스턴스는 최대 60초 늦게 반영된다.
 * 이벤트 INLINE 새로 켜기는 막혀 있어(설계 v3 §6-3) 이 집합은 옛 연결만 담는 방어선이다.
 */
const EVENT_FEED_IDS_TTL_MS = 60_000;
const EVENT_FEED_IDS_ROW_CAP = 5000;
let eventFeedIdsCache: { at: number; ids: Set<string> } | null = null;

export function invalidateEventFeedAdCampaignIdsCache(): void {
  eventFeedIdsCache = null;
}

export async function loadEventFeedAdCampaignIdsCached(
  sb: SupabaseClient,
  nowMs: number = Date.now(),
  /** 공유 캐시용 — 실패를 빈 집합(이벤트 배너가 유료 자리 후보에 섞임)으로 삼키지 않는다 */
  opts?: { throwOnError?: boolean }
): Promise<Set<string>> {
  if (eventFeedIdsCache && nowMs - eventFeedIdsCache.at < EVENT_FEED_IDS_TTL_MS) return eventFeedIdsCache.ids;
  const ids = new Set<string>();
  try {
    const { data, error } = await sb
      .from("platform_promotion_distributions")
      .select("channel_ref_id")
      .eq("channel_ref_type", "feed_ad_campaign")
      .eq("content_type", "platform_event")
      .not("channel_ref_id", "is", null)
      .limit(EVENT_FEED_IDS_ROW_CAP);
    // 읽기 실패는 보관하지 않는다(유료 광고 노출을 막지 않고, 다음 요청이 다시 읽는다)
    if (error) {
      if (opts?.throwOnError) throw new Error(`event_feed_ids_read_failed: ${error.message}`);
      return ids;
    }
    for (const r of (data ?? []) as { channel_ref_id?: string | null }[]) {
      if (r.channel_ref_id) ids.add(String(r.channel_ref_id));
    }
  } catch (e) {
    if (opts?.throwOnError) throw e;
    return ids;
  }
  eventFeedIdsCache = { at: nowMs, ids };
  return ids;
}

/**
 * 이벤트 배너(원장 kind `feed_event`) 판정 — 원장 SQL `event_refs` 와 같은 기준:
 * `platform_promotion_distributions` 의 content_type `platform_event` · channel_ref_type `feed_ad_campaign` 이 가리키는 캠페인.
 * 읽기 실패 시 빈 집합(유료 광고 노출을 막지 않는다).
 */
export async function loadEventDistributedFeedAdCampaignIds(
  sb: SupabaseClient,
  campaignIds: readonly string[]
): Promise<Set<string>> {
  const out = new Set<string>();
  const ids = [...new Set(campaignIds.map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (ids.length === 0) return out;
  try {
    const { data, error } = await sb
      .from("platform_promotion_distributions")
      .select("channel_ref_id")
      .eq("channel_ref_type", "feed_ad_campaign")
      .eq("content_type", "platform_event")
      .in("channel_ref_id", ids);
    if (error) return out;
    for (const r of (data ?? []) as { channel_ref_id?: string | null }[]) {
      if (r.channel_ref_id) out.add(String(r.channel_ref_id));
    }
  } catch {
    return out;
  }
  return out;
}

async function loadMemberNicknamesByRequestId(
  sb: SupabaseClient,
  /** 공유 캐시용 — 실패를 광고주 이름 없음으로 저장하지 않는다 */
  throwOnError: boolean,
  requestIds: readonly string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(requestIds)];
  if (ids.length === 0) return out;
  const { data: reqs, error } = await sb.from("feed_ad_requests").select("id, user_id").in("id", ids);
  if (error) {
    if (throwOnError) throw new Error(`feed_ad_requests_read_failed: ${error.message}`);
    return out;
  }
  const userByRequest = new Map<string, string>();
  for (const r of (reqs ?? []) as { id?: string; user_id?: string }[]) {
    if (r.id && r.user_id) userByRequest.set(String(r.id), String(r.user_id));
  }
  const userIds = [...new Set(userByRequest.values())];
  if (userIds.length === 0) return out;
  const { data: profiles, error: profilesError } = await sb.from("profiles").select("id, nickname").in("id", userIds);
  if (profilesError && throwOnError) throw new Error(`profiles_read_failed: ${profilesError.message}`);
  const nickByUser = new Map<string, string>();
  for (const p of (profiles ?? []) as { id?: string; nickname?: string | null }[]) {
    if (p.id) nickByUser.set(String(p.id), String(p.nickname ?? ""));
  }
  for (const [rid, uid] of userByRequest) out.set(rid, nickByUser.get(uid) ?? "");
  return out;
}
