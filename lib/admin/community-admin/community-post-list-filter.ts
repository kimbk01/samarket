/**
 * 정보 공유 어드민 게시글 목록 조건 — 목록 GET·탭 건수·서버 일괄 처리(「검색 결과 전체」)가 **같은 함수**로 거른다
 * (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C6 · 시안 §4-4).
 *
 * 탭(시안 그대로): 게시 중(active) · 숨김(hidden) · 삭제(deleted) · 공지·고정(notices) · 가져온 글(imported) · 신고된 글(reported) · 전체(all).
 * - 공지·고정 = 공지 글 또는 지금 고정 중인 글 (상태 조건 없음 — 「공지·고정 관리」 화면의 게시 중·예약·종료를 모두 포함)
 * - 가져온 글 = `origin_kind = imported` (상태 조건 없음)
 * - 신고된 글 = `is_reported = true`
 * 상태 칸은 NOT NULL + CHECK(active·hidden·deleted) — 운영 DB 2026-12-02 확인 → 전체 = 게시 중 + 숨김 + 삭제.
 */
import { applyCommunityPostStatusOriginFilter } from "@/lib/admin/metrics/admin-metric-filters";
import { parseCommunityAdminPeriod } from "@/lib/admin/community-admin/community-admin-period";

export const COMMUNITY_POST_LIST_TABS = ["active", "hidden", "deleted", "notices", "imported", "reported", "all"] as const;
export type CommunityPostListTab = (typeof COMMUNITY_POST_LIST_TABS)[number];

/** 서버 일괄 처리 한 번의 상한 — 넘으면 400 `too_many` (목록 한 쪽 최대 100과 같다) */
export const COMMUNITY_POST_BULK_MAX = 100;

export type CommunityPostListFilter = {
  tab: CommunityPostListTab;
  postId: string;
  /** `topicSlug` (legacy alias `category`) — 주제 거름 기준은 `topic_slug` 만 */
  topicFilter: string;
  locationId: string;
  /** 작성자 (`userId`, 옛 이름 `authorId`) */
  userId: string;
  search: string;
  /** 작성 구분 선택(회원·가져옴·운영) — 탭과 별개로 모든 탭에 걸린다 */
  origin: string;
  createdFromIso: string;
  createdToExclusive: string;
  createdToInclusive: string;
};

/** PostgREST or() 문법을 깨는 문자 제거 (검색어 주입 방지) */
export function sanitizeCommunityPostSearch(raw: string): string {
  return raw.replace(/[,()%*\\"]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** 탭 — `tab` 우선, 예전 요청(`status`, `reported=1`/`reportedOnly=1`)도 같은 탭으로 */
export function resolveCommunityPostListTab(get: (k: string) => string | null): CommunityPostListTab {
  const tab = (get("tab") ?? "").trim();
  if ((COMMUNITY_POST_LIST_TABS as readonly string[]).includes(tab)) return tab as CommunityPostListTab;
  if (get("reportedOnly") === "1" || get("reported") === "1") return "reported";
  const st = (get("status") ?? "").trim();
  if (st === "active" || st === "hidden" || st === "deleted") return st;
  return "all";
}

export function parseCommunityPostListFilter(
  sp: URLSearchParams
): { ok: true; filter: CommunityPostListFilter } | { ok: false; error: string } {
  const get = (k: string) => sp.get(k);
  const categoryAlias = sp.get("category")?.trim().toLowerCase() || "";
  const topicSlugParam = sp.get("topicSlug")?.trim().toLowerCase() || "";
  const period = parseCommunityAdminPeriod(
    { period: sp.get("period"), from: sp.get("from"), to: sp.get("to") },
    { defaultPeriod: "all" }
  );
  if (!period.ok) return { ok: false, error: period.error };
  return {
    ok: true,
    filter: {
      tab: resolveCommunityPostListTab(get),
      postId: sp.get("postId")?.trim() || "",
      topicFilter: topicSlugParam || categoryAlias,
      locationId: sp.get("locationId")?.trim() || "",
      userId: (sp.get("userId") || sp.get("authorId") || "").trim(),
      search: sanitizeCommunityPostSearch(sp.get("q") ?? ""),
      origin: sp.get("origin")?.trim().toLowerCase() || "",
      createdFromIso: period.fromIso ?? (sp.get("createdFrom")?.trim() || ""),
      createdToExclusive: period.toIso ?? "",
      createdToInclusive: period.toIso ? "" : sp.get("createdTo")?.trim() || "",
    },
  };
}

/** supabase-js 필터 빌더 중 이 파일이 쓰는 부분 */
export type CommunityPostFilterQ = {
  eq: (c: string, v: unknown) => CommunityPostFilterQ;
  or: (f: string) => CommunityPostFilterQ;
  gte: (c: string, v: string) => CommunityPostFilterQ;
  lt: (c: string, v: string) => CommunityPostFilterQ;
  lte: (c: string, v: string) => CommunityPostFilterQ;
};

/** 공지·고정 탭 조건 (PostgREST or 식) — 공지 글이거나 지금 고정 중 */
export function communityPostNoticesOrExpr(nowIso: string): string {
  return `is_notice.eq.true,and(pinned_at.not.is.null,or(pinned_until.is.null,pinned_until.gt."${nowIso}"))`;
}

/**
 * 목록·탭 건수·일괄 대상 공용 조건. `tab` 으로 탭 조건만 바꿔 같은 조건의 다른 탭 건수를 센다.
 * or 식이 두 개(검색 + 공지·고정)면 or 파라미터 하나 안에 and(…) 로 묶는다 — 같은 이름 파라미터 반복에 기대지 않는다.
 * `legacy` = 예전 스키마(출처·공지 칸 없음) 폴백 목록 — 출처·공지 조건을 걸지 않는다.
 */
export function applyCommunityPostListFilter<Q>(
  query: Q,
  f: CommunityPostListFilter,
  tab: CommunityPostListTab,
  opts: { nowIso?: string; legacy?: boolean } = {}
): Q {
  let q = query as unknown as CommunityPostFilterQ;
  if (f.postId) q = q.eq("id", f.postId);
  if (f.topicFilter) q = q.eq("topic_slug", f.topicFilter);
  if (f.locationId) q = q.eq("location_id", f.locationId);
  if (f.userId) q = q.eq("user_id", f.userId);
  if (f.createdFromIso) q = q.gte("created_at", f.createdFromIso);
  if (f.createdToExclusive) q = q.lt("created_at", f.createdToExclusive);
  if (f.createdToInclusive) q = q.lte("created_at", f.createdToInclusive);

  const orGroups: string[] = [];
  if (f.search) orGroups.push(`title.ilike.%${f.search}%,content.ilike.%${f.search}%`);
  // 상태·출처 = 통합 대시보드 「커뮤니티 공개 게시글」과 같은 필터 함수·같은 인자({status, origin}) 한 번
  const status = tab === "active" || tab === "hidden" || tab === "deleted" ? tab : "";
  let origin = opts.legacy ? "" : f.origin;
  /** 「가져온 글」 탭 + 다른 작성 구분 선택 = 둘 다 거는 조건(결과 없음) — 선택값을 덮어쓰지 않는다 */
  let alsoImported = false;
  if (tab === "imported" && !opts.legacy) {
    if (!origin) origin = "imported";
    else if (origin !== "imported") alsoImported = true;
  }
  if (status || origin) q = applyCommunityPostStatusOriginFilter(q, { status, origin }) as CommunityPostFilterQ;
  if (alsoImported) q = q.eq("origin_kind", "imported");
  if (tab === "reported") {
    q = q.eq("is_reported", true);
  } else if (tab === "notices" && !opts.legacy) {
    orGroups.push(communityPostNoticesOrExpr(opts.nowIso ?? new Date().toISOString()));
  }
  if (orGroups.length === 1) q = q.or(orGroups[0]!);
  else if (orGroups.length > 1) q = q.or(`and(${orGroups.map((g) => `or(${g})`).join(",")})`);
  return q as unknown as Q;
}

/**
 * 탭 건수 — 지금 탭 건수는 목록의 exact count 를 그대로 쓰고, 전체 = 게시 중 + 숨김 + 삭제 로 하나를 셈 없이 얻는다.
 * 그래서 탭 7개를 늘 **추가 조회 5번**으로 센다 (요청 예산 9 유지).
 * 반환: 셀 탭 목록 (`countTargets`) + 결과 조립 함수.
 */
export function planCommunityPostTabCounts(currentTab: CommunityPostListTab): {
  countTargets: CommunityPostListTab[];
  assemble: (
    currentTotal: number | null,
    counted: Partial<Record<CommunityPostListTab, number | null>>
  ) => Record<CommunityPostListTab, number | null>;
} {
  const statuses = ["active", "hidden", "deleted"] as const;
  const others = (["notices", "imported", "reported"] as const).filter((t) => t !== currentTab);
  let statusTargets: CommunityPostListTab[];
  if (currentTab === "all") statusTargets = ["active", "hidden"];
  else statusTargets = statuses.filter((s) => s !== currentTab);
  const countTargets = [...statusTargets, ...others];
  return {
    countTargets,
    assemble: (currentTotal, counted) => {
      const out = {} as Record<CommunityPostListTab, number | null>;
      for (const t of COMMUNITY_POST_LIST_TABS) out[t] = t === currentTab ? currentTotal : (counted[t] ?? null);
      const sum = (xs: Array<number | null>) => (xs.every((x) => typeof x === "number") ? (xs as number[]).reduce((a, b) => a + b, 0) : null);
      if (currentTab === "all") {
        const a = out.active;
        const h = out.hidden;
        out.deleted = typeof currentTotal === "number" && typeof a === "number" && typeof h === "number" ? Math.max(0, currentTotal - a - h) : null;
      } else {
        out.all = sum([out.active, out.hidden, out.deleted]);
      }
      return out;
    },
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * 일괄 대상: `ids`(선택 글) 또는 `filterQuery`(「검색 결과 전체」 — 목록 GET 과 같은 조회 문자열) + `expectedTotal`
 * (화면이 본 건수). 「검색 결과 전체」는 서버가 다시 센 건수가 `expectedTotal` 과 다르면 409 `stale_selection`
 * (아무것도 처리하지 않는다 — 3단계 재감사). 기간은 절대 날짜(`period=custom&from&to`)만 받는다 — 상대 기간(today·7d·30d)은
 * 실행 시점에 범위가 바뀌므로 400 `relative_period` (화면은 `absolutizeCommunityPostFilterQuery` 로 바꿔 보낸다).
 */
export type CommunityPostBulkTargetBody = { ids?: unknown; filterQuery?: unknown; expectedTotal?: unknown };

export type CommunityPostBulkTargets =
  | { ok: true; ids: string[]; mode: "ids" | "filter" }
  | { ok: false; status: number; error: string; max?: number; total?: number | null };

/** 「검색 결과 전체」 조회 문자열의 상대 기간(today·7d·30d)을 화면이 본 그 순간의 절대 날짜(필리핀)로 바꾼다 */
export function absolutizeCommunityPostFilterQuery(query: string, now: Date = new Date()): string {
  const sp = new URLSearchParams(query);
  const period = (sp.get("period") ?? "").trim().toLowerCase();
  if (period === "today" || period === "7d" || period === "30d") {
    const r = parseCommunityAdminPeriod({ period }, { now });
    if (r.ok && r.fromDate && r.toDate) {
      sp.set("period", "custom");
      sp.set("from", r.fromDate);
      sp.set("to", r.toDate);
    }
  }
  return sp.toString();
}

/** 상대 기간이 남아 있는가 (일괄 실행 시점에 범위가 달라지는 조회) */
export function communityPostFilterQueryHasRelativePeriod(query: string): boolean {
  const period = (new URLSearchParams(query).get("period") ?? "").trim().toLowerCase();
  return period === "today" || period === "7d" || period === "30d";
}

/** 화면이 본 건수 — 0 이상 정수만 */
export function parseCommunityBulkExpectedTotal(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export function parseCommunityPostBulkIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") continue;
    const id = x.trim();
    if (id && UUID_RE.test(id)) out.push(id);
  }
  return [...new Set(out)];
}

type IdQuery = PromiseLike<{ data: unknown; error: { message?: string } | null; count: number | null }> & {
  order: (c: string, o: { ascending: boolean }) => IdQuery;
  range: (a: number, b: number) => IdQuery;
};
type SbLike = { from: (t: string) => { select: (c: string, o?: { count?: "exact" }) => unknown } };

/**
 * 일괄 대상 id 확정 — 「검색 결과 전체」는 서버가 목록과 같은 함수(`applyCommunityPostListFilter`)로 다시 센다.
 * 상한(`max`)을 넘으면 400 `too_many` (일부만 처리하지 않는다).
 */
export async function resolveCommunityPostBulkTargets(
  sb: SbLike,
  body: CommunityPostBulkTargetBody,
  max: number,
  nowIso: string = new Date().toISOString()
): Promise<CommunityPostBulkTargets> {
  if (Array.isArray(body.ids)) {
    const ids = parseCommunityPostBulkIds(body.ids);
    if (ids.length === 0) return { ok: false, status: 400, error: "ids_required" };
    if (ids.length > max) return { ok: false, status: 400, error: "too_many", max, total: ids.length };
    return { ok: true, ids, mode: "ids" };
  }
  if (typeof body.filterQuery === "string") {
    const expectedTotal = parseCommunityBulkExpectedTotal(body.expectedTotal);
    if (expectedTotal == null) return { ok: false, status: 400, error: "expected_total_required" };
    if (communityPostFilterQueryHasRelativePeriod(body.filterQuery)) return { ok: false, status: 400, error: "relative_period" };
    const parsed = parseCommunityPostListFilter(new URLSearchParams(body.filterQuery));
    if (!parsed.ok) return { ok: false, status: 400, error: parsed.error };
    let q = sb.from("community_posts").select("id", { count: "exact" }) as unknown as IdQuery;
    q = applyCommunityPostListFilter(q, parsed.filter, parsed.filter.tab, { nowIso });
    const res = await q.order("created_at", { ascending: false }).order("id", { ascending: false }).range(0, max);
    if (res.error) return { ok: false, status: 500, error: "target_query_failed" };
    const rows = Array.isArray(res.data) ? (res.data as Array<{ id?: unknown }>) : [];
    const total = typeof res.count === "number" ? res.count : rows.length;
    // 화면이 본 건수와 지금 건수가 다르면 목록이 바뀐 것 — 아무것도 하지 않는다
    if (total !== expectedTotal) return { ok: false, status: 409, error: "stale_selection", total };
    if (total > max || rows.length > max) return { ok: false, status: 400, error: "too_many", max, total };
    const ids = [...new Set(rows.map((r) => String(r.id ?? "")).filter(Boolean))];
    if (ids.length === 0) return { ok: false, status: 400, error: "no_targets" };
    return { ok: true, ids, mode: "filter" };
  }
  return { ok: false, status: 400, error: "ids_required" };
}
