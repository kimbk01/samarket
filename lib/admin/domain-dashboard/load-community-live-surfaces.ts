/**
 * 정보 공유 대시보드 「지금 앱에 떠 있는 것」 (정보 공유 어드민 5단계 S14 · 설계 §5-3 S14 · 시안 §4-1).
 * 새 SQL 없음 — 숫자마다 그 숫자를 누르면 열리는 화면과 같은 읽기를 쓴다:
 * - 공지·고정 글 = `/api/admin/community/notices?tab=live` 의 「게시 중 공지」·「고정된 글」 조건 그대로(머리 행 count 만)
 * - 상위노출·피드 배너·팝업·당겨서 새로고침·이벤트 배너 = 광고 범위판 목록(`/admin/community/ads?status=live`)과 같은
 *   `loadAdsConsoleRows` + `filterAdsConsoleRows` (원장 도메인 community · 상태 노출 중)
 * 읽지 못한 값은 null(화면 「확인 불가」) — 0 으로 바꾸지 않는다. 권한 밖 줄은 서버가 뺀다.
 * 팝업·당겨서 새로고침 = 노출 위치가 정보 공유(라운지·모임)만인 운영 광고 — 원장 분류(20271202250100) 적용 뒤부터 센다.
 * 전체 노출(GLOBAL) 팝업은 공통 광고라 넣지 않는다(화면에 안내).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAdsConsoleRows } from "@/lib/admin/ads-console/server/load-ads-console";
import { filterAdsConsoleRows } from "@/lib/admin/ads-console/list-model";
import type { AdsConsoleKindGroup, AdsConsoleListFilter } from "@/lib/admin/ads-console/types";
import {
  COMMUNITY_LIVE_AD_GROUPS,
  COMMUNITY_LIVE_NOTICES_HREF,
  countCommunityLiveAdGroups,
  type CommunityLiveSurfaceRow,
} from "@/lib/admin/domain-dashboard/community-live-surfaces-model";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import type { CommunityMetricScope } from "@/lib/admin/metrics/community-metrics";

async function countLiveNotices(sb: SupabaseClient, nowIso: string): Promise<number | null> {
  const { count, error } = await sb
    .from("community_posts")
    .select("id", { count: "exact", head: true })
    .eq("is_notice", true)
    .eq("status", "active")
    .or(
      `and(or(notice_starts_at.is.null,notice_starts_at.lte."${nowIso}"),or(notice_ends_at.is.null,notice_ends_at.gt."${nowIso}"))`
    );
  return error ? null : (count ?? 0);
}

async function countPinnedNow(sb: SupabaseClient, nowIso: string): Promise<number | null> {
  const { count, error } = await sb
    .from("community_posts")
    .select("id", { count: "exact", head: true })
    .not("pinned_at", "is", null)
    .eq("status", "active")
    .or(`pinned_until.is.null,pinned_until.gt."${nowIso}"`);
  return error ? null : (count ?? 0);
}

async function loadLiveAdCounts(sb: SupabaseClient, now: Date): Promise<Record<AdsConsoleKindGroup, number> | null> {
  const filter: AdsConsoleListFilter = { domain: "community", status: "live" };
  try {
    const loaded = await loadAdsConsoleRows(sb, filter);
    // 상한(1000행)에 닿으면 숫자가 모자랄 수 있다 — 「확인 불가」
    if (loaded.truncated) return null;
    return countCommunityLiveAdGroups(filterAdsConsoleRows(loaded.rows, filter, now.getTime()));
  } catch (e) {
    console.error("[community dashboard] live ads read failed", e instanceof Error ? e.message : e);
    return null;
  }
}

export async function loadCommunityLiveSurfaces(
  sb: SupabaseClient,
  opts: { scope?: CommunityMetricScope; now?: Date } = {}
): Promise<CommunityLiveSurfaceRow[]> {
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();
  const scope = opts.scope ?? null;
  const allowed = (area: "content" | "promotion") =>
    !scope || communityAreaAllowed(scope.permissions, area, scope.isSuperAdmin);
  const showContent = allowed("content");

  const [notices, pinned, ads] = await Promise.all([
    showContent ? countLiveNotices(sb, nowIso) : Promise.resolve(null),
    showContent ? countPinnedNow(sb, nowIso) : Promise.resolve(null),
    loadLiveAdCounts(sb, now),
  ]);

  const rows: CommunityLiveSurfaceRow[] = [];
  if (showContent) {
    rows.push({ id: "notices", count: notices, href: COMMUNITY_LIVE_NOTICES_HREF });
    rows.push({ id: "pinned", count: pinned, href: COMMUNITY_LIVE_NOTICES_HREF });
  }
  for (const g of COMMUNITY_LIVE_AD_GROUPS) {
    if (g.id === "promotion" && !allowed("promotion")) continue;
    rows.push({ id: g.id, count: ads ? (ads[g.group] ?? 0) : null, href: g.href });
  }
  return rows;
}
