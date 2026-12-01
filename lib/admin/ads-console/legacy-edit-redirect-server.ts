/**
 * 종류별 옛 편집 화면 → 광고 상세 (광고 설계 v4 7-19 · 서버 전용).
 * 후보 종류 중 원장에 실제 있는 행을 고른다(한 건 RPC `loadAdsConsoleRow`). 피드 배너 캠페인은 제재 화면과 같은 규칙
 * (`adsConsoleFeedCampaignIdentity` — 신청 기록이 있으면 회원 신청 행 = 신청 id)으로 종류·id 를 푼다.
 * 찾지 못하면 그 종류의 전체 광고 목록으로 보낸다(끊긴 화면 없음). 읽기만 한다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadAdsConsoleRow } from "@/lib/admin/ads-console/server/load-ads-console";
import { adsConsoleFeedCampaignIdentity } from "@/lib/admin/ads-console/kinds";
import type { AdsConsoleKind } from "@/lib/admin/ads-console/types";
import {
  ADS_CONSOLE_LEGACY_EDIT_ROUTES,
  adsConsoleLegacyEditFallbackHref,
  adsConsoleLegacyEditTargetHref,
  isAdsConsoleLegacyEditId,
  type AdsConsoleLegacyEditRoute,
} from "@/lib/admin/ads-console/legacy-redirects";

/** 피드 배너 캠페인 id → 상세 종류·id (제재 화면 `sanction-reads.ts` 와 같은 표·같은 순서) */
export async function resolveFeedCampaignConsoleRef(
  sb: SupabaseClient,
  campaignId: string
): Promise<{ kind: AdsConsoleKind; id: string } | null> {
  const [campRes, distRes] = await Promise.all([
    sb.from("feed_ad_campaigns").select("id, request_id, source").eq("id", campaignId).maybeSingle(),
    sb
      .from("platform_promotion_distributions")
      .select("channel_ref_id")
      .eq("channel_ref_type", "feed_ad_campaign")
      .eq("channel_ref_id", campaignId)
      .limit(1),
  ]);
  const camp = campRes.data as { id: string; request_id?: string | null; source?: string | null } | null;
  if (!camp) return null;
  let existingRequestId: string | null = null;
  if (camp.request_id) {
    const { data } = await sb.from("feed_ad_requests").select("id").eq("id", camp.request_id).maybeSingle();
    existingRequestId = data ? camp.request_id : null;
  }
  const identity = adsConsoleFeedCampaignIdentity({
    campaignId,
    existingRequestId,
    eventLinked: ((distRes.data ?? []) as unknown[]).length > 0,
    source: camp.source ?? null,
  });
  return { kind: identity.kind, id: identity.adId };
}

/** 옛 편집 화면 주소 → 넘길 주소 */
export async function adsConsoleLegacyEditRedirectHref(route: AdsConsoleLegacyEditRoute, id: string): Promise<string> {
  const fallback = adsConsoleLegacyEditFallbackHref(route);
  if (!isAdsConsoleLegacyEditId(id)) return fallback;
  const sb = tryCreateSupabaseServiceClient();
  const candidates = ADS_CONSOLE_LEGACY_EDIT_ROUTES[route];
  if (!sb) {
    // DB 를 못 읽으면 첫 후보로 (상세 화면이 「찾지 못함」을 보인다)
    return candidates === "feed_campaign" ? fallback : adsConsoleLegacyEditTargetHref(candidates[0], id);
  }
  try {
    if (candidates === "feed_campaign") {
      const ref = await resolveFeedCampaignConsoleRef(sb, id);
      return ref ? adsConsoleLegacyEditTargetHref(ref.kind, ref.id) : fallback;
    }
    if (candidates.length === 1) return adsConsoleLegacyEditTargetHref(candidates[0], id);
    for (const kind of candidates) {
      const row = await loadAdsConsoleRow(sb, kind, id);
      if (row) return adsConsoleLegacyEditTargetHref(row.kind, row.id);
    }
    return fallback;
  } catch (e) {
    console.error("[ads-console] legacy edit redirect failed", e instanceof Error ? e.message.slice(0, 160) : e);
    return candidates === "feed_campaign" ? fallback : adsConsoleLegacyEditTargetHref(candidates[0], id);
  }
}
