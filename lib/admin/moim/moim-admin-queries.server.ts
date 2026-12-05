import "server-only";
import { MOIM_REPORT_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";

import type { SupabaseServer } from "@/lib/chat/supabase-server";
import { addressRecordFromRegion, formatAddress } from "@/lib/addresses/address-format";
import { isUuidString } from "@/lib/shared/uuid-string";
import { manilaDayStartMs } from "@/lib/admin/community-admin/community-admin-period";
import { resolveMoimRooms } from "@/lib/admin/moim/moim-room-ref.server";
import {
  MOIM_ADMIN_LIST_TABS,
  MOIM_ADMIN_MESSENGER_STATUS_BY_TAB,
  MOIM_ADMIN_PAGE_DEFAULT,
  MOIM_ADMIN_PAGE_MAX,
  MOIM_ADMIN_REPORT_TABS,
  moimAdminReportRawStatuses,
  type MoimAdminActivityFilter,
  type MoimAdminCategoryRow,
  type MoimAdminTopicRankRow,
  type MoimAdminDetailSection,
  type MoimAdminHostRequestStatus,
  type MoimAdminListRow,
  type MoimAdminListTab,
  type MoimAdminPerson,
  type MoimAdminPoliciesRow,
  type MoimAdminReportTab,
  type MoimAdminReportTargetType,
  type MoimAdminSanctionFilter,
  type MoimAdminSanctionKind,
} from "@/lib/admin/moim/moim-admin-contract";
import { dbErrorCode } from "@/lib/security/internal-error-code";

/**
 * 모임 어드민 읽기 (서버 전용 · service_role · 설계 moim §8). 쓰기는 `lib/moim/server/moim-rpc.server.ts` 의 어드민 RPC 만.
 * 집계용 SQL 함수를 새로 만들지 않고 PostgREST 질의로 읽는다 — 신고 수 필터는 신고 행(최대 MOIM_REPORT_SCAN_CAP)을 세어 거른다.
 */

type Sb = SupabaseServer;

const DAY_MS = 86_400_000;
/** R5 D25: 멤버 탭이 읽는 활동 차단 행 상한 · 「모임에 없는 차단 사용자」 표 상한 */
const BANS_SCAN_CAP = 2000;
const BANS_WITHOUT_MEMBER_MAX = 200;
/** 신고 수 필터·묶음 보기에서 읽는 신고 행 상한 */
export const MOIM_REPORT_SCAN_CAP = 10_000;

export function parseMoimAdminPage(sp: URLSearchParams): { limit: number; offset: number } {
  const l = Math.floor(Number(sp.get("limit")));
  const o = Math.floor(Number(sp.get("offset")));
  return {
    limit: Number.isFinite(l) && l > 0 ? Math.min(l, MOIM_ADMIN_PAGE_MAX) : MOIM_ADMIN_PAGE_DEFAULT,
    offset: Number.isFinite(o) && o > 0 ? o : 0,
  };
}

/** PostgREST or() 안에 넣을 검색어 — 구분 문자 제거 */
export function sanitizeMoimAdminSearch(raw: string | null | undefined): string {
  return String(raw ?? "")
    .replace(/[,()*%\\"'`:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60);
}

export async function loadAdminPeople(sb: Sb, ids: (string | null | undefined)[]): Promise<Map<string, MoimAdminPerson>> {
  const uniq = [...new Set(ids.filter((x): x is string => typeof x === "string" && isUuidString(x)))];
  const map = new Map<string, MoimAdminPerson>();
  if (!uniq.length) return map;
  for (let i = 0; i < uniq.length; i += 200) {
    const { data } = await sb
      .from("profiles")
      .select("id, nickname, username, dibay_id, last_login_at")
      .in("id", uniq.slice(i, i + 200));
    for (const p of (data ?? []) as { id: string; nickname: string | null; username: string | null; dibay_id: string | null; last_login_at: string | null }[]) {
      map.set(p.id, { userId: p.id, nickname: p.nickname, username: p.username, dibayId: p.dibay_id, lastLoginAt: p.last_login_at });
    }
  }
  return map;
}

function person(map: Map<string, MoimAdminPerson>, id: string | null | undefined): MoimAdminPerson | null {
  if (!id) return null;
  return map.get(id) ?? { userId: id, nickname: null, username: null, dibayId: null, lastLoginAt: null };
}

async function loadMoimNames(sb: Sb, ids: string[]): Promise<Map<string, { name: string; status: string; platformState: string }>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, { name: string; status: string; platformState: string }>();
  for (let i = 0; i < uniq.length; i += 200) {
    const { data } = await sb.from("moims").select("id, name, status, platform_state").in("id", uniq.slice(i, i + 200));
    for (const m of (data ?? []) as { id: string; name: string; status: string; platform_state: string }[]) {
      map.set(m.id, { name: m.name, status: m.status, platformState: m.platform_state });
    }
  }
  return map;
}

/** 모임별 별명 (모임 안 프로필) */
async function loadMemberNicknames(sb: Sb, moimId: string, userIds: (string | null | undefined)[]): Promise<Map<string, { nickname: string; role: string; status: string }>> {
  const uniq = [...new Set(userIds.filter((x): x is string => !!x))];
  const map = new Map<string, { nickname: string; role: string; status: string }>();
  if (!uniq.length) return map;
  const { data } = await sb.from("moim_members").select("user_id, nickname, role, status").eq("moim_id", moimId).in("user_id", uniq);
  for (const r of (data ?? []) as { user_id: string; nickname: string; role: string; status: string }[]) {
    map.set(r.user_id, { nickname: r.nickname, role: r.role, status: r.status });
  }
  return map;
}

async function countReportsByMoim(sb: Sb, moimIds?: string[]): Promise<Map<string, number> | null> {
  let q = sb.from("moim_reports").select("moim_id").limit(MOIM_REPORT_SCAN_CAP);
  if (moimIds) {
    if (!moimIds.length) return new Map();
    q = q.in("moim_id", moimIds);
  }
  const { data, error } = await q;
  if (error) return null;
  const map = new Map<string, number>();
  for (const r of (data ?? []) as { moim_id: string }[]) map.set(r.moim_id, (map.get(r.moim_id) ?? 0) + 1);
  return map;
}

// ── 모임 목록 ───────────────────────────────────────────────────────────────

export type MoimAdminListFilter = {
  tab: MoimAdminListTab;
  lguId: string | null;
  categoryId: string | null;
  createdFromIso: string | null;
  createdToIso: string | null;
  minReports: number | null;
  activity: MoimAdminActivityFilter | null;
  q: string;
  limit: number;
  offset: number;
};

const LIST_COLS =
  "id, name, status, platform_state, category_id, topic_label, lgu_id, member_count, capacity, host_user_id, last_activity_at, created_at";

type ListRow = {
  id: string;
  name: string;
  status: string;
  platform_state: string;
  category_id: string;
  topic_label: string | null;
  lgu_id: string;
  member_count: number;
  capacity: number | null;
  host_user_id: string;
  last_activity_at: string;
  created_at: string;
};

/**
 * 목록·탭 건수가 함께 쓰는 사전 조건 (정보 공유 단독 운영 2단계 · 탭 건수 표준) — 검색어의 모임장 후보 · 신고 수 하한의 모임 id.
 * `empty` = 조건상 결과가 0건(신고 수 하한에 맞는 모임 없음).
 */
export type MoimAdminListPrefilter =
  | { ok: true; empty: boolean; idEq: string | null; orFilter: string | null; reportIds: string[] | null }
  | { ok: false; error: string };

/** PostgREST 질의 체인의 필터 부분만 — 목록과 탭 건수가 같은 함수로 거른다 */
type MoimFilterQ = {
  eq: (c: string, v: unknown) => MoimFilterQ;
  neq: (c: string, v: unknown) => MoimFilterQ;
  in: (c: string, v: readonly unknown[]) => MoimFilterQ;
  or: (f: string) => MoimFilterQ;
  gte: (c: string, v: string) => MoimFilterQ;
  lt: (c: string, v: string) => MoimFilterQ;
};

export async function prepareAdminMoimListFilter(sb: Sb, f: MoimAdminListFilter): Promise<MoimAdminListPrefilter> {
  // 검색 — 모임 id(정확히) · 모임 이름 · 직접 주제 · 모임장 닉네임/DIBAY ID/아이디
  let orFilter: string | null = null;
  let idEq: string | null = null;
  if (f.q) {
    if (isUuidString(f.q)) idEq = f.q;
    else {
      const like = `%${f.q}%`;
      const { data: hosts } = await sb
        .from("profiles")
        .select("id")
        .or(`nickname.ilike.${like},dibay_id.ilike.${like},username.ilike.${like}`)
        .limit(200);
      const hostIds = ((hosts ?? []) as { id: string }[]).map((h) => h.id);
      orFilter = `name.ilike.${like},topic_label.ilike.${like}${hostIds.length ? `,host_user_id.in.(${hostIds.join(",")})` : ""}`;
    }
  }
  let reportIds: string[] | null = null;
  if (f.minReports && f.minReports > 0) {
    const counts = await countReportsByMoim(sb);
    if (!counts) return { ok: false, error: "reports_unavailable" };
    reportIds = [...counts.entries()].filter(([, n]) => n >= (f.minReports as number)).map(([id]) => id);
    if (!reportIds.length) return { ok: true, empty: true, idEq, orFilter, reportIds };
  }
  return { ok: true, empty: false, idEq, orFilter, reportIds };
}

/** 탭(상태·운영 상태) 조건 */
function applyMoimListTab(q: MoimFilterQ, tab: MoimAdminListTab): MoimFilterQ {
  switch (tab) {
    case "all":
      return q.neq("status", "deleted");
    case "normal":
      return q.eq("status", "active").eq("platform_state", "normal");
    case "unlisted":
    case "warned":
    case "blocked":
      return q.neq("status", "deleted").eq("platform_state", tab);
    case "closed":
      return q.eq("status", "closed");
    case "deleted":
      return q.eq("status", "deleted");
  }
  return q;
}

/** 탭 외 조건 (검색·신고 수·동네·카테고리·개설일 PHT·마지막 활동) — 목록과 탭 건수가 같이 쓴다 */
function applyMoimListCommon(
  q: MoimFilterQ,
  f: MoimAdminListFilter,
  pre: Extract<MoimAdminListPrefilter, { ok: true }>,
  now: Date
): MoimFilterQ {
  if (pre.idEq) q = q.eq("id", pre.idEq);
  if (pre.orFilter) q = q.or(pre.orFilter);
  if (pre.reportIds) q = q.in("id", pre.reportIds.slice(0, 1000));
  if (f.lguId) q = q.eq("lgu_id", f.lguId);
  if (f.categoryId) q = q.eq("category_id", f.categoryId);
  if (f.createdFromIso) q = q.gte("created_at", f.createdFromIso);
  if (f.createdToIso) q = q.lt("created_at", f.createdToIso);
  if (f.activity) {
    const ms = now.getTime();
    if (f.activity === "7d") q = q.gte("last_activity_at", new Date(ms - 7 * DAY_MS).toISOString());
    if (f.activity === "30d") q = q.gte("last_activity_at", new Date(ms - 30 * DAY_MS).toISOString());
    if (f.activity === "idle30") q = q.lt("last_activity_at", new Date(ms - 30 * DAY_MS).toISOString());
    if (f.activity === "idle90") q = q.lt("last_activity_at", new Date(ms - 90 * DAY_MS).toISOString());
  }
  return q;
}

/**
 * 모임 목록 탭별 건수 (정보 공유 단독 운영 2단계 · 탭 건수 표준) — 목록과 같은 조건(탭 제외)으로 head count 를 병렬로.
 * 한 탭이 실패하면 그 탭만 null (화면이 건수를 숨김).
 */
export async function countAdminMoimTabs(
  sb: Sb,
  f: MoimAdminListFilter,
  pre: MoimAdminListPrefilter,
  now: Date = new Date()
): Promise<Record<MoimAdminListTab, number | null>> {
  const entries = await Promise.all(
    MOIM_ADMIN_LIST_TABS.map(async (tab) => {
      if (!pre.ok) return [tab, null] as const;
      if (pre.empty) return [tab, 0] as const;
      try {
        const base = sb.from("moims").select("id", { count: "exact", head: true });
        const q = applyMoimListCommon(applyMoimListTab(base as unknown as MoimFilterQ, tab), f, pre, now) as unknown as typeof base;
        const r = await q;
        return [tab, r.error ? null : (r.count ?? 0)] as const;
      } catch {
        return [tab, null] as const;
      }
    })
  );
  return Object.fromEntries(entries) as Record<MoimAdminListTab, number | null>;
}

export async function listAdminMoims(
  sb: Sb,
  f: MoimAdminListFilter,
  now: Date = new Date(),
  prepared?: MoimAdminListPrefilter
): Promise<{ ok: true; total: number; rows: MoimAdminListRow[] } | { ok: false; error: string }> {
  const pre = prepared ?? (await prepareAdminMoimListFilter(sb, f));
  if (!pre.ok) return { ok: false, error: pre.error };
  if (pre.empty) return { ok: true, total: 0, rows: [] };
  const base = sb.from("moims").select(LIST_COLS, { count: "exact" });
  const q = applyMoimListCommon(applyMoimListTab(base as unknown as MoimFilterQ, f.tab), f, pre, now) as unknown as typeof base;
  const { data, error, count } = await q.order("created_at", { ascending: false }).range(f.offset, f.offset + f.limit - 1);
  if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
  const rows = (data ?? []) as ListRow[];
  const [people, cats, reports] = await Promise.all([
    loadAdminPeople(sb, rows.map((r) => r.host_user_id)),
    loadCategoryMap(sb, rows.map((r) => r.category_id)),
    countReportsByMoim(sb, rows.map((r) => r.id)),
  ]);
  return {
    ok: true,
    total: count ?? rows.length,
    rows: rows.map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      platformState: r.platform_state,
      categoryLabelKo: cats.get(r.category_id)?.labelKo ?? null,
      categoryLabelEn: cats.get(r.category_id)?.labelEn ?? null,
      topicLabel: r.topic_label ?? null,
      lguId: r.lgu_id,
      lguLabel: formatAddress(addressRecordFromRegion({ cityLguId: r.lgu_id }), "public"),
      memberCount: r.member_count,
      capacity: r.capacity,
      host: person(people, r.host_user_id),
      reportCount: reports?.get(r.id) ?? 0,
      lastActivityAt: r.last_activity_at,
      createdAt: r.created_at,
    })),
  };
}

/** 목록 필터 선택지 — 동네(모임이 있는 LGU) · 카테고리 전체 */
export async function loadAdminMoimFacets(sb: Sb): Promise<{ lgus: { id: string; label: string }[]; categories: MoimAdminCategoryRow[] }> {
  const [{ data: lguRows }, categories] = await Promise.all([
    sb.from("moims").select("lgu_id").neq("status", "deleted").limit(5000),
    listAdminMoimCategories(sb),
  ]);
  const ids = [...new Set(((lguRows ?? []) as { lgu_id: string }[]).map((r) => r.lgu_id).filter(Boolean))];
  const lgus = ids.map((id) => ({ id, label: formatAddress(addressRecordFromRegion({ cityLguId: id }), "public") ?? id })).sort((a, b) => a.label.localeCompare(b.label));
  return { lgus, categories };
}

async function loadCategoryMap(sb: Sb, ids: string[]): Promise<Map<string, { labelKo: string; labelEn: string }>> {
  const uniq = [...new Set(ids.filter(Boolean))];
  const map = new Map<string, { labelKo: string; labelEn: string }>();
  if (!uniq.length) return map;
  const { data } = await sb.from("moim_categories").select("id, label_ko, label_en").in("id", uniq);
  for (const c of (data ?? []) as { id: string; label_ko: string; label_en: string }[]) map.set(c.id, { labelKo: c.label_ko, labelEn: c.label_en });
  return map;
}

/** "YYYY-MM-DD"(PHT) 범위 → [fromIso, toIso) — 잘못된 값은 null */
export function manilaDateRangeIso(from: string | null, to: string | null): { fromIso: string | null; toIso: string | null } {
  const f = from ? manilaDayStartMs(from) : null;
  const t = to ? manilaDayStartMs(to) : null;
  return {
    fromIso: f == null ? null : new Date(f).toISOString(),
    toIso: t == null ? null : new Date(t + DAY_MS).toISOString(),
  };
}

// ── 모임 상세 ───────────────────────────────────────────────────────────────

export async function loadAdminMoimInfo(sb: Sb, moimId: string) {
  const { data: m, error } = await sb.from("moims").select("*").eq("id", moimId).maybeSingle();
  if (error) return { ok: false as const, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
  if (!m) return { ok: false as const, error: "moim_not_found" };
  const moim = m as Record<string, unknown> & {
    id: string;
    host_user_id: string;
    created_by: string;
    deleted_by: string | null;
    lgu_id: string;
    main_room_id: string | null;
  };
  const [questions, categories, people, sanctions, warnCount, openTransfer, reportCount, policies] = await Promise.all([
    sb.from("moim_join_questions").select("question, sort_order").eq("moim_id", moimId).order("sort_order"),
    listAdminMoimCategories(sb),
    loadAdminPeople(sb, [moim.host_user_id, moim.created_by, moim.deleted_by]),
    sb
      .from("moim_sanctions")
      .select("id, level, reason_code, reason, starts_at, ends_at")
      .eq("moim_id", moimId)
      .eq("target_kind", "moim")
      .is("revoked_at", null)
      .order("created_at", { ascending: false }),
    sb.from("moim_sanctions").select("id", { count: "exact", head: true }).eq("moim_id", moimId).eq("level", "warn"),
    sb
      .from("moim_host_transfers")
      .select("id, kind, to_user_id, created_at")
      .eq("moim_id", moimId)
      .eq("status", "requested")
      .maybeSingle(),
    sb.from("moim_reports").select("id", { count: "exact", head: true }).eq("moim_id", moimId),
    /** R5 D21: 이름·소개 글자 수는 운영 정책 값 (어드민은 캐시 없이 직접 — 저장 직후 값) */
    sb.from("moim_policies").select("name_min_len, name_max_len, intro_max_len").eq("id", 1).maybeSingle(),
  ]);
  const pol = (policies.data ?? null) as { name_min_len: number | null; name_max_len: number | null; intro_max_len: number | null } | null;
  const nowMs = Date.now();
  const activeSanctions = ((sanctions.data ?? []) as { id: string; level: string; reason_code: string; reason: string; starts_at: string; ends_at: string | null }[]).filter(
    (s) => Date.parse(s.starts_at) <= nowMs && (!s.ends_at || Date.parse(s.ends_at) > nowMs)
  );
  return {
    ok: true as const,
    moim: {
      id: moim.id,
      name: moim.name as string,
      intro: moim.intro as string,
      coverImageUrl: (moim.cover_image_url as string | null) ?? null,
      categoryId: moim.category_id as string,
      topicLabel: (moim.topic_label as string | null) ?? null,
      lguId: moim.lgu_id,
      lguLabel: formatAddress(addressRecordFromRegion({ cityLguId: moim.lgu_id }), "public"),
      joinMode: moim.join_mode as string,
      capacity: (moim.capacity as number | null) ?? null,
      memberCount: moim.member_count as number,
      status: moim.status as string,
      platformState: moim.platform_state as string,
      mainRoomId: moim.main_room_id,
      lastActivityAt: moim.last_activity_at as string,
      createdAt: moim.created_at as string,
      updatedAt: moim.updated_at as string,
      closedAt: (moim.closed_at as string | null) ?? null,
      deletedAt: (moim.deleted_at as string | null) ?? null,
      host: person(people, moim.host_user_id),
      createdBy: person(people, moim.created_by),
      deletedBy: person(people, moim.deleted_by),
      questions: ((questions.data ?? []) as { question: string }[]).map((q) => q.question),
    },
    categories,
    activeSanctions,
    warnCount: warnCount.count ?? null,
    reportCount: reportCount.count ?? null,
    openTransfer: (openTransfer.data as { id: string; kind: string; to_user_id: string; created_at: string } | null) ?? null,
    /** 빈 값 = SQL 기본값 (이름 1~60 · 소개 2000) */
    limits: {
      nameMin: pol?.name_min_len ?? MOIM_NAME_MIN_DEFAULT,
      nameMax: pol?.name_max_len ?? MOIM_NAME_MAX_DEFAULT,
      introMax: pol?.intro_max_len ?? MOIM_INTRO_MAX_DEFAULT,
    },
  };
}

const MOIM_NAME_MIN_DEFAULT = 1;
const MOIM_NAME_MAX_DEFAULT = 60;
const MOIM_INTRO_MAX_DEFAULT = 2000;

// ── R5 제재 행 (뷰 moim_admin_sanction_rows_v · 리드 결정 1) ───────────────────

/** 제재 행 읽기 열 — 표가 아니라 뷰를 읽는다 (이용 제한은 연결된 커뮤니티 제재, 콘텐츠 숨김은 콘텐츠의 지금 상태) */
const SANCTION_VIEW_COLS =
  "id, moim_id, target_kind, target_id, level, reason_code, reason, source_report_id, actor_id, starts_at, ends_at, revoked_at, revoked_by, created_at, report_target_type, community_sanction_id, content_now, live_state";

type SanctionViewRow = {
  id: string;
  moim_id: string;
  target_kind: string;
  target_id: string;
  level: string;
  actor_id: string;
  revoked_by: string | null;
  report_target_type: string | null;
};

export type MoimAdminSanctionTarget = { label: string | null; person: MoimAdminPerson | null; roomId: string | null };

function clipText(v: unknown, n = 60): string | null {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  if (!s) return null;
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

/**
 * R5 D1: 제재 대상 보강 — 콘텐츠는 짧은 내용(종류별 한 번씩 묶어 읽기), 사람은 계정. 모임 단위 행은 보강 없음.
 * 반환: 제재 id → 대상.
 */
export async function loadAdminMoimSanctionTargets(sb: Sb, rows: readonly SanctionViewRow[]): Promise<Map<string, MoimAdminSanctionTarget>> {
  const out = new Map<string, MoimAdminSanctionTarget>();
  const byType = new Map<string, string[]>();
  const userIds: string[] = [];
  for (const r of rows) {
    if (r.target_kind === "content") {
      const t = r.report_target_type ?? "";
      byType.set(t, [...(byType.get(t) ?? []), r.target_id]);
    } else if (r.target_kind === "host" || r.target_kind === "member") userIds.push(r.target_id);
  }
  const ids = (t: string) => [...new Set(byType.get(t) ?? [])].slice(0, 500);
  const [people, posts, comments, schedules, messages] = await Promise.all([
    loadAdminPeople(sb, userIds),
    ids("post").length ? sb.from("moim_posts").select("id, title, body").in("id", ids("post")) : Promise.resolve({ data: [] }),
    ids("comment").length ? sb.from("moim_comments").select("id, body").in("id", ids("comment")) : Promise.resolve({ data: [] }),
    ids("schedule").length ? sb.from("moim_schedules").select("id, title").in("id", ids("schedule")) : Promise.resolve({ data: [] }),
    ids("chat_message").length
      ? sb.from("community_messenger_messages").select("id, content, room_id").in("id", ids("chat_message"))
      : Promise.resolve({ data: [] }),
  ]);
  const text = new Map<string, { label: string | null; roomId: string | null }>();
  for (const p of (posts.data ?? []) as { id: string; title: string | null; body: string | null }[]) text.set(p.id, { label: clipText(p.title) ?? clipText(p.body), roomId: null });
  for (const c of (comments.data ?? []) as { id: string; body: string | null }[]) text.set(c.id, { label: clipText(c.body), roomId: null });
  for (const x of (schedules.data ?? []) as { id: string; title: string | null }[]) text.set(x.id, { label: clipText(x.title), roomId: null });
  for (const m of (messages.data ?? []) as { id: string; content: string | null; room_id: string | null }[]) text.set(m.id, { label: clipText(m.content), roomId: m.room_id });
  for (const r of rows) {
    if (r.target_kind === "content") {
      const hit = text.get(r.target_id);
      out.set(r.id, { label: hit?.label ?? null, person: null, roomId: hit?.roomId ?? null });
    } else if (r.target_kind === "host" || r.target_kind === "member") {
      out.set(r.id, { label: null, person: person(people, r.target_id), roomId: null });
    }
  }
  return out;
}

export async function loadAdminMoimSection(
  sb: Sb,
  moimId: string,
  section: Exclude<MoimAdminDetailSection, "info">,
  page: { limit: number; offset: number },
  opts: { userId?: string | null; postId?: string | null; open?: boolean } = {}
): Promise<{ ok: true; total: number | null; rows: unknown[]; bansWithoutMember?: unknown[] } | { ok: false; error: string }> {
  const range = [page.offset, page.offset + page.limit - 1] as const;
  switch (section) {
    case "members": {
      const { data, error, count } = await sb
        .from("moim_members")
        .select("user_id, role, status, nickname, avatar_url, joined_at, left_at, rejoin_count, role_changed_at, created_at", { count: "exact" })
        .eq("moim_id", moimId)
        .order("status", { ascending: true })
        .order("joined_at", { ascending: false, nullsFirst: false })
        .range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as { user_id: string }[];
      const [people, bans] = await Promise.all([
        loadAdminPeople(sb, rows.map((r) => r.user_id)),
        sb.from("moim_bans").select("user_id, reason, created_at").eq("moim_id", moimId).is("released_at", null).limit(BANS_SCAN_CAP),
      ]);
      const banned = new Map(((bans.data ?? []) as { user_id: string; reason: string | null; created_at: string }[]).map((b) => [b.user_id, b]));
      /**
       * R5 D25·신규1: 멤버 행이 없는 차단(비멤버 차단)은 쪽과 상관없이 따로 — 모임 전체 멤버 행과 비교한다
       * (지금 쪽 행과만 비교하면 다른 쪽에 있는 차단 멤버가 1쪽에 또 나온다).
       */
      const bannedIds = [...banned.keys()];
      const memberIds = new Set<string>();
      for (let i = 0; i < bannedIds.length; i += 200) {
        const { data: mem } = await sb.from("moim_members").select("user_id").eq("moim_id", moimId).in("user_id", bannedIds.slice(i, i + 200));
        for (const m of (mem ?? []) as { user_id: string }[]) memberIds.add(m.user_id);
      }
      const extraBans = [...banned.values()].filter((b) => !memberIds.has(b.user_id)).slice(0, BANS_WITHOUT_MEMBER_MAX);
      const extraPeople = await loadAdminPeople(sb, extraBans.map((b) => b.user_id));
      return {
        ok: true,
        total: count ?? null,
        rows: rows.map((r) => ({ ...r, account: person(people, r.user_id), ban: banned.get(r.user_id) ?? null })),
        bansWithoutMember: extraBans.map((b) => ({ user_id: b.user_id, account: person(extraPeople, b.user_id), ban: b })),
      };
    }
    case "requests": {
      const { data, error, count } = await sb
        .from("moim_join_requests")
        .select("id, user_id, answers, status, reason, decided_by, decided_at, created_at", { count: "exact" })
        .eq("moim_id", moimId)
        .order("created_at", { ascending: false })
        .range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as { user_id: string; decided_by: string | null }[];
      const [people, nick] = await Promise.all([
        loadAdminPeople(sb, rows.flatMap((r) => [r.user_id, r.decided_by])),
        loadMemberNicknames(sb, moimId, rows.map((r) => r.user_id)),
      ]);
      return {
        ok: true,
        total: count ?? null,
        rows: rows.map((r) => ({ ...r, account: person(people, r.user_id), decider: person(people, r.decided_by), moimNickname: nick.get(r.user_id)?.nickname ?? null })),
      };
    }
    case "posts": {
      const { data, error, count } = await sb
        .from("moim_posts")
        .select("id, board_id, author_id, title, body, images, visibility, is_pinned, status, hidden_reason, comment_count, created_at", { count: "exact" })
        .eq("moim_id", moimId)
        .order("created_at", { ascending: false })
        .range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as { author_id: string; board_id: string }[];
      const [nick, boards] = await Promise.all([
        loadMemberNicknames(sb, moimId, rows.map((r) => r.author_id)),
        sb.from("moim_boards").select("id, kind, name").eq("moim_id", moimId),
      ]);
      const boardMap = new Map(((boards.data ?? []) as { id: string; kind: string; name: string | null }[]).map((b) => [b.id, b]));
      return {
        ok: true,
        total: count ?? null,
        rows: rows.map((r) => ({ ...r, authorNickname: nick.get(r.author_id)?.nickname ?? null, board: boardMap.get(r.board_id) ?? null })),
      };
    }
    case "comments": {
      let q = sb
        .from("moim_comments")
        .select("id, post_id, author_id, body, status, created_at", { count: "exact" })
        .eq("moim_id", moimId);
      if (opts.postId) q = q.eq("post_id", opts.postId);
      const { data, error, count } = await q.order("created_at", { ascending: false }).range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as { author_id: string }[];
      const nick = await loadMemberNicknames(sb, moimId, rows.map((r) => r.author_id));
      return { ok: true, total: count ?? null, rows: rows.map((r) => ({ ...r, authorNickname: nick.get(r.author_id)?.nickname ?? null })) };
    }
    case "schedules": {
      const { data, error, count } = await sb
        .from("moim_schedules")
        .select("id, host_user_id, title, starts_at, ends_at, place_text, capacity, confirmed_count, join_mode, status, room_id, created_at", { count: "exact" })
        .eq("moim_id", moimId)
        .order("starts_at", { ascending: false })
        .range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as { host_user_id: string }[];
      const nick = await loadMemberNicknames(sb, moimId, rows.map((r) => r.host_user_id));
      return { ok: true, total: count ?? null, rows: rows.map((r) => ({ ...r, hostNickname: nick.get(r.host_user_id)?.nickname ?? null })) };
    }
    case "album": {
      const { data, error, count } = await sb
        .from("moim_album_items")
        .select("id, uploader_id, url, schedule_id, is_pinned, status, created_at", { count: "exact" })
        .eq("moim_id", moimId)
        .order("created_at", { ascending: false })
        .range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as { uploader_id: string }[];
      const nick = await loadMemberNicknames(sb, moimId, rows.map((r) => r.uploader_id));
      return { ok: true, total: count ?? null, rows: rows.map((r) => ({ ...r, uploaderNickname: nick.get(r.uploader_id)?.nickname ?? null })) };
    }
    case "chats": {
      const [{ data: m }, { data: sch }] = await Promise.all([
        sb.from("moims").select("main_room_id").eq("id", moimId).maybeSingle(),
        sb.from("moim_schedules").select("id, title, status, starts_at, room_id").eq("moim_id", moimId).not("room_id", "is", null).order("starts_at", { ascending: false }).limit(200),
      ]);
      const mainRoom = (m as { main_room_id: string | null } | null)?.main_room_id ?? null;
      const schedules = (sch ?? []) as { id: string; title: string; status: string; starts_at: string; room_id: string }[];
      const roomIds = [mainRoom, ...schedules.map((s) => s.room_id)].filter((x): x is string => !!x);
      const { data: rooms } = roomIds.length
        ? await sb.from("community_messenger_rooms").select("id, title, is_readonly, updated_at").in("id", roomIds)
        : { data: [] };
      const roomMap = new Map(((rooms ?? []) as { id: string; title: string | null; is_readonly: boolean; updated_at: string }[]).map((r) => [r.id, r]));
      const rows = [
        ...(mainRoom ? [{ kind: "main", roomId: mainRoom, scheduleId: null, title: roomMap.get(mainRoom)?.title ?? null, scheduleStatus: null, startsAt: null, isReadonly: roomMap.get(mainRoom)?.is_readonly ?? null }] : []),
        ...schedules.map((s) => ({ kind: "schedule", roomId: s.room_id, scheduleId: s.id, title: s.title, scheduleStatus: s.status, startsAt: s.starts_at, isReadonly: roomMap.get(s.room_id)?.is_readonly ?? null })),
      ];
      return { ok: true, total: rows.length, rows };
    }
    case "reports": {
      let q = sb
        .from("moim_reports")
        .select("id, reporter_id, target_type, target_id, reason_code, detail, status, handled_by, handled_at, created_at", { count: "exact" })
        .eq("moim_id", moimId);
      /** R5 D15: 직접 제재에 연결할 신고 = 처리 전(접수·검토 중)만 */
      if (opts.open) q = q.in("status", [...MOIM_REPORT_ADMIN_ACTIONABLE]);
      const { data, error, count } = await q.order("created_at", { ascending: false }).range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as { reporter_id: string }[];
      const people = await loadAdminPeople(sb, rows.map((r) => r.reporter_id));
      return { ok: true, total: count ?? null, rows: rows.map((r) => ({ ...r, reporter: person(people, r.reporter_id) })) };
    }
    case "sanctions": {
      /** R5 D1: 뷰를 읽는다 — 모임·콘텐츠·사용자 제재가 같은 열로 (상태 = live_state) */
      const { data, error, count } = await sb
        .from("moim_admin_sanction_rows_v")
        .select(SANCTION_VIEW_COLS, { count: "exact" })
        .eq("moim_id", moimId)
        .order("created_at", { ascending: false })
        .range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as unknown as SanctionViewRow[];
      const [people, targets] = await Promise.all([loadAdminPeople(sb, rows.flatMap((r) => [r.actor_id, r.revoked_by])), loadAdminMoimSanctionTargets(sb, rows)]);
      return {
        ok: true,
        total: count ?? null,
        rows: rows.map((r) => ({ ...r, actor: person(people, r.actor_id), revoker: person(people, r.revoked_by), target: targets.get(r.id) ?? null })),
      };
    }
    case "events": {
      const { data, error, count } = await sb
        .from("moim_events")
        .select("id, actor_id, actor_kind, type, target_id, payload, created_at", { count: "exact" })
        .eq("moim_id", moimId)
        .order("id", { ascending: false })
        .range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as { actor_id: string | null; target_id: string | null }[];
      const people = await loadAdminPeople(sb, rows.flatMap((r) => [r.actor_id]));
      return { ok: true, total: count ?? null, rows: rows.map((r) => ({ ...r, actor: person(people, r.actor_id) })) };
    }
    case "profile_history": {
      let q = sb
        .from("moim_member_profile_history")
        .select("id, user_id, nickname, avatar_url, bio, changed_at", { count: "exact" })
        .eq("moim_id", moimId);
      if (opts.userId) q = q.eq("user_id", opts.userId);
      const { data, error, count } = await q.order("changed_at", { ascending: false }).range(...range);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
      const rows = (data ?? []) as { user_id: string }[];
      const people = await loadAdminPeople(sb, rows.map((r) => r.user_id));
      return { ok: true, total: count ?? null, rows: rows.map((r) => ({ ...r, account: person(people, r.user_id) })) };
    }
  }
}

// ── 모임 신고 큐 (M5 = 읽기 전용, 처리는 M6) ──────────────────────────────

/** 목록 기간 — 접수·요청·제재 시각(created_at) UTC [fromIso, toIso) · PHT 날짜 경계는 `parseCommunityAdminPeriod` 가 만든다 (E11) */
export type MoimAdminCreatedRange = { createdFromIso?: string | null; createdToIso?: string | null };

function applyCreatedRange<Q extends { gte: (c: string, v: string) => Q; lt: (c: string, v: string) => Q }>(q: Q, r: MoimAdminCreatedRange): Q {
  if (r.createdFromIso) q = q.gte("created_at", r.createdFromIso);
  if (r.createdToIso) q = q.lt("created_at", r.createdToIso);
  return q;
}

/**
 * 모임 신고 검색 (정보 공유 4단계 C12) — 검색어 하나로 모임 이름 · 신고자(닉네임·DIBAY ID·아이디) · 신고 ID(정확히)를 찾는다.
 * uuid 면 신고 ID · 모임 ID · 신고자 ID 정확히. 그 밖은 모임 이름·신고자 후보를 먼저 찾는다(각 최대 MOIM_REPORT_SEARCH_CANDIDATES, 병렬 2회).
 * `empty` = 후보가 하나도 없음 → 목록·탭 건수 0 (DB 를 더 읽지 않는다).
 */
export const MOIM_REPORT_SEARCH_CANDIDATES = 100;
export type MoimAdminReportSearch = {
  exactId: string | null;
  moimIds: string[];
  reporterIds: string[];
  empty: boolean;
  /** 메신저 보기만 — 모임 후보의 방 id (목록·탭 건수가 같은 값을 쓰도록 한 번만 찾는다) */
  moimRoomIds?: string[];
};

export async function resolveAdminMoimReportSearch(
  sb: Sb,
  raw: string | null | undefined,
  opts?: { view?: "list" | "group" | "messenger" }
): Promise<MoimAdminReportSearch | null> {
  const base = await resolveReportSearchCandidates(sb, raw);
  if (!base || base.empty || opts?.view !== "messenger") return base;
  const moimRoomIds = base.moimIds.length ? (await moimRoomIdsMany(sb, base.moimIds)).slice(0, 300) : [];
  return { ...base, moimRoomIds, empty: !moimRoomIds.length && !base.reporterIds.length && !base.exactId };
}

async function resolveReportSearchCandidates(sb: Sb, raw: string | null | undefined): Promise<MoimAdminReportSearch | null> {
  const q = sanitizeMoimAdminSearch(raw);
  if (!q) return null;
  if (isUuidString(q)) return { exactId: q, moimIds: [q], reporterIds: [q], empty: false };
  const like = `%${q}%`;
  const [moims, people] = await Promise.all([
    sb.from("moims").select("id").ilike("name", like).limit(MOIM_REPORT_SEARCH_CANDIDATES),
    sb
      .from("profiles")
      .select("id")
      .or(`nickname.ilike.${like},dibay_id.ilike.${like},username.ilike.${like}`)
      .limit(MOIM_REPORT_SEARCH_CANDIDATES),
  ]);
  const moimIds = ((moims.data ?? []) as { id: string }[]).map((r) => r.id);
  const reporterIds = ((people.data ?? []) as { id: string }[]).map((r) => r.id);
  return { exactId: null, moimIds, reporterIds, empty: !moimIds.length && !reporterIds.length };
}

const MOIM_REPORT_SEARCH_COLS = { id: "id", moim: "moim_id", reporter: "reporter_id" } as const;
const MOIM_MESSENGER_REPORT_SEARCH_COLS = { id: "id", moim: "room_id", reporter: "reporter_user_id" } as const;

/** 검색 → PostgREST or() 식 (`moim_reports` 열 이름 기준 · 메신저 신고는 모임 대신 그 모임들의 방 id) */
export function moimReportSearchOrFilter(s: MoimAdminReportSearch, cols: { id: string; moim: string | null; reporter: string }, moimRefIds?: string[]): string {
  const parts: string[] = [];
  if (s.exactId) parts.push(`${cols.id}.eq.${s.exactId}`);
  const moimRefs = moimRefIds ?? s.moimIds;
  if (cols.moim && moimRefs.length) parts.push(`${cols.moim}.in.(${moimRefs.join(",")})`);
  if (s.reporterIds.length) parts.push(`${cols.reporter}.in.(${s.reporterIds.join(",")})`);
  return parts.join(",");
}

export async function listAdminMoimReports(
  sb: Sb,
  f: { statuses: readonly string[] | null; targetType: MoimAdminReportTargetType | null; moimId: string | null; limit: number; offset: number; search?: MoimAdminReportSearch | null } & MoimAdminCreatedRange
) {
  if (f.search?.empty) return { ok: true as const, total: 0, rows: [] };
  let q = sb
    .from("moim_reports")
    .select("id, reporter_id, moim_id, target_type, target_id, reason_code, detail, status, handled_by, handled_at, created_at", { count: "exact" });
  if (f.statuses) q = q.in("status", [...f.statuses]);
  if (f.targetType) q = q.eq("target_type", f.targetType);
  if (f.moimId) q = q.eq("moim_id", f.moimId);
  if (f.search) q = q.or(moimReportSearchOrFilter(f.search, MOIM_REPORT_SEARCH_COLS));
  q = applyCreatedRange(q, f);
  const { data, error, count } = await q.order("created_at", { ascending: false }).range(f.offset, f.offset + f.limit - 1);
  if (error) return { ok: false as const, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
  const rows = (data ?? []) as { reporter_id: string; moim_id: string }[];
  const [people, moims] = await Promise.all([loadAdminPeople(sb, rows.map((r) => r.reporter_id)), loadMoimNames(sb, rows.map((r) => r.moim_id))]);
  return {
    ok: true as const,
    total: count ?? rows.length,
    rows: rows.map((r) => ({ ...r, reporter: person(people, r.reporter_id), moim: moims.get(r.moim_id) ?? null })),
  };
}

/** 같은 모임 신고 묶음 — 상태·유형 조건에 맞는 신고(최대 MOIM_REPORT_SCAN_CAP)를 모임별로 센다 */
export async function groupAdminMoimReports(
  sb: Sb,
  f: { statuses: readonly string[] | null; targetType: MoimAdminReportTargetType | null; moimId?: string | null; limit: number; offset: number; search?: MoimAdminReportSearch | null } & MoimAdminCreatedRange
) {
  if (f.search?.empty) return { ok: true as const, total: 0, capped: false, rows: [] };
  let q = sb.from("moim_reports").select("moim_id, target_type, created_at").limit(MOIM_REPORT_SCAN_CAP);
  if (f.statuses) q = q.in("status", [...f.statuses]);
  if (f.targetType) q = q.eq("target_type", f.targetType);
  /** R5 신규3: 모임 필터가 켜진 채 묶음 보기 → 그 모임 한 줄 */
  if (f.moimId) q = q.eq("moim_id", f.moimId);
  if (f.search) q = q.or(moimReportSearchOrFilter(f.search, MOIM_REPORT_SEARCH_COLS));
  q = applyCreatedRange(q, f);
  const { data, error } = await q.order("created_at", { ascending: false });
  if (error) return { ok: false as const, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
  const groups = new Map<string, { moimId: string; count: number; latestAt: string; types: Record<string, number> }>();
  for (const r of (data ?? []) as { moim_id: string; target_type: string; created_at: string }[]) {
    const g = groups.get(r.moim_id) ?? { moimId: r.moim_id, count: 0, latestAt: r.created_at, types: {} };
    g.count += 1;
    g.types[r.target_type] = (g.types[r.target_type] ?? 0) + 1;
    if (r.created_at > g.latestAt) g.latestAt = r.created_at;
    groups.set(r.moim_id, g);
  }
  const all = [...groups.values()].sort((a, b) => b.count - a.count || b.latestAt.localeCompare(a.latestAt));
  const page = all.slice(f.offset, f.offset + f.limit);
  const moims = await loadMoimNames(sb, page.map((g) => g.moimId));
  return {
    ok: true as const,
    total: all.length,
    capped: ((data ?? []) as unknown[]).length >= MOIM_REPORT_SCAN_CAP,
    rows: page.map((g) => ({ ...g, moim: moims.get(g.moimId) ?? null })),
  };
}

/** 신고 상세 — 대상 미리보기 · 신고자 · 같은 대상 신고 이력 */
export async function loadAdminMoimReportDetail(sb: Sb, reportId: string) {
  const { data: r, error } = await sb.from("moim_reports").select("*").eq("id", reportId).maybeSingle();
  if (error) return { ok: false as const, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
  /** R5 D17: 다른 모임 어드민 코드와 같은 이름 (화면은 404 문장) */
  if (!r) return { ok: false as const, error: "moim_report_not_found" };
  const report = r as {
    id: string;
    reporter_id: string;
    moim_id: string;
    target_type: string;
    target_id: string;
    status: string;
    action_id: string | null;
    handled_by: string | null;
  };
  const [history, moims, target, openSame, warns, moimRow, sanctions] = await Promise.all([
    sb
      .from("moim_reports")
      .select("id, reporter_id, reason_code, detail, status, created_at")
      .eq("target_type", report.target_type)
      .eq("target_id", report.target_id)
      .order("created_at", { ascending: false })
      .limit(50),
    loadMoimNames(sb, [report.moim_id]),
    loadReportTargetPreview(sb, report.moim_id, report.target_type, report.target_id),
    // M6: 같은 대상의 다른 열린 신고 수 (「같은 대상 신고 함께 처리」)
    /** R5 E1: 같은 모임의 신고만 (SQL 의 함께 닫기와 같은 조건) */
    sb
      .from("moim_reports")
      .select("id", { count: "exact", head: true })
      .eq("moim_id", report.moim_id)
      .eq("target_type", report.target_type)
      .eq("target_id", report.target_id)
      .in("status", [...MOIM_REPORT_ADMIN_ACTIONABLE])
      .neq("id", report.id),
    // M6: 경고 누적 (설계 P14 — 자동 차단 없음, 사람이 판단)
    sb.from("moim_sanctions").select("id", { count: "exact", head: true }).eq("moim_id", report.moim_id).eq("level", "warn"),
    sb.from("moims").select("host_user_id").eq("id", report.moim_id).maybeSingle(),
    // M6: 처리 결과 — 이 신고가 근거인 조치 + 함께 닫힌 신고면 근거 신고의 조치(action_id)
    sb
      .from("moim_admin_sanction_rows_v")
      .select("id, target_kind, target_id, level, reason, source_report_id, actor_id, starts_at, ends_at, revoked_at, created_at, live_state, report_target_type")
      .or(report.action_id && isUuidString(report.action_id) ? `source_report_id.eq.${report.id},id.eq.${report.action_id}` : `source_report_id.eq.${report.id}`)
      .order("created_at", { ascending: true }),
  ]);
  const historyRows = (history.data ?? []) as { reporter_id: string }[];
  let sanctionRows = (sanctions.data ?? []) as { id: string; source_report_id: string | null; actor_id: string; target_id: string; target_kind: string }[];
  // 함께 닫힌 신고: action_id 로 근거 신고를 찾아 그 신고의 조치 전체를 보여 준다
  const sourceId = sanctionRows.find((x) => x.id === report.action_id)?.source_report_id;
  if (sourceId && sourceId !== report.id) {
    const { data } = await sb
      .from("moim_admin_sanction_rows_v")
      .select("id, target_kind, target_id, level, reason, source_report_id, actor_id, starts_at, ends_at, revoked_at, created_at, live_state, report_target_type")
      .eq("source_report_id", sourceId)
      .order("created_at", { ascending: true });
    sanctionRows = (data ?? sanctionRows) as typeof sanctionRows;
  }
  const hostUserId = (moimRow.data as { host_user_id?: string } | null)?.host_user_id ?? null;
  const people = await loadAdminPeople(sb, [
    report.reporter_id,
    report.handled_by,
    hostUserId,
    ...historyRows.map((h) => h.reporter_id),
    ...sanctionRows.flatMap((x) => [x.actor_id, x.target_kind === "host" || x.target_kind === "member" ? x.target_id : null]),
  ]);
  return {
    ok: true as const,
    report: { ...report, reporter: person(people, report.reporter_id), handler: person(people, report.handled_by), moim: moims.get(report.moim_id) ?? null },
    target,
    history: historyRows.map((h) => ({ ...h, reporter: person(people, h.reporter_id) })),
    openSameTargetCount: openSame.count ?? null,
    warnCount: warns.count ?? null,
    host: person(people, hostUserId),
    resultActions: sanctionRows.map((x) => ({
      ...x,
      actor: person(people, x.actor_id),
      targetPerson: x.target_kind === "host" || x.target_kind === "member" ? person(people, x.target_id) : null,
    })),
  };
}

// ── M6: 모임 채팅방(owner_domain='moim')의 메신저 신고 — 읽기 전용, 처리는 기존 메신저 신고 화면 ─────────

/** 모임 하나의 방 id 목록 (전체 방 + 일정 방) */
async function moimRoomIds(sb: Sb, moimId: string): Promise<string[]> {
  return moimRoomIdsMany(sb, [moimId]);
}

/** 여러 모임의 방 id 목록 (전체 방 + 일정 방) — 신고 검색(모임 이름)이 메신저 보기에서 쓴다 */
async function moimRoomIdsMany(sb: Sb, moimIds: string[]): Promise<string[]> {
  if (!moimIds.length) return [];
  const { data: sch } = await sb.from("moim_schedules").select("id").in("moim_id", moimIds.slice(0, 200));
  const refs = [...moimIds, ...((sch ?? []) as { id: string }[]).map((x) => x.id)];
  const ids: string[] = [];
  for (let i = 0; i < refs.length; i += 200) {
    const { data } = await sb.from("community_messenger_rooms").select("id").eq("owner_domain", "moim").in("owner_ref_id", refs.slice(i, i + 200));
    ids.push(...((data ?? []) as { id: string }[]).map((x) => x.id));
  }
  return ids;
}

/** 메신저 신고 검색 식 — 모임 후보는 그 모임들의 방 id 로 바꾼다(검색 해석 때 찾아 둔 값 우선). 조건이 하나도 없으면 "" */
async function messengerReportSearchOr(sb: Sb, search: MoimAdminReportSearch): Promise<string> {
  const roomIds = search.moimRoomIds ?? (search.moimIds.length ? (await moimRoomIdsMany(sb, search.moimIds)).slice(0, 300) : []);
  return moimReportSearchOrFilter(search, MOIM_MESSENGER_REPORT_SEARCH_COLS, roomIds);
}

export async function listAdminMoimMessengerReports(
  sb: Sb,
  f: { messengerStatuses: readonly string[] | null; moimId: string | null; limit: number; offset: number; search?: MoimAdminReportSearch | null } & MoimAdminCreatedRange
) {
  if (f.search?.empty) return { ok: true as const, total: 0, rows: [] };
  const searchOr = f.search ? await messengerReportSearchOr(sb, f.search) : null;
  if (searchOr === "") return { ok: true as const, total: 0, rows: [] };
  let q = sb
    .from("community_messenger_reports")
    .select(
      "id, report_type, room_id, message_id, reported_user_id, reporter_user_id, reason_type, reason_detail, status, handled_at, created_at, community_messenger_rooms!inner(owner_domain)",
      { count: "exact" }
    )
    .eq("community_messenger_rooms.owner_domain", "moim");
  if (f.moimId) {
    const ids = await moimRoomIds(sb, f.moimId);
    if (!ids.length) return { ok: true as const, total: 0, rows: [] };
    q = q.in("room_id", ids.slice(0, 1000));
  }
  if (f.messengerStatuses) q = q.in("status", [...f.messengerStatuses]);
  if (searchOr) q = q.or(searchOr);
  q = applyCreatedRange(q, f);
  const { data, error, count } = await q.order("created_at", { ascending: false }).range(f.offset, f.offset + f.limit - 1);
  if (error) return { ok: false as const, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
  type Row = {
    id: string;
    report_type: string;
    room_id: string | null;
    message_id: string | null;
    reported_user_id: string | null;
    reporter_user_id: string;
    reason_type: string;
    reason_detail: string;
    status: string;
    handled_at: string | null;
    created_at: string;
  };
  const rows = (data ?? []) as unknown as Row[];
  const rooms = await resolveMoimRooms(sb, rows.map((x) => x.room_id ?? ""));
  const [people, moims] = await Promise.all([
    loadAdminPeople(sb, rows.flatMap((x) => [x.reporter_user_id, x.reported_user_id])),
    loadMoimNames(sb, [...rooms.values()].map((x) => x.moimId)),
  ]);
  return {
    ok: true as const,
    total: count ?? rows.length,
    rows: rows.map((x) => {
      const ref = x.room_id ? rooms.get(x.room_id) ?? null : null;
      return {
        ...x,
        moimId: ref?.moimId ?? null,
        scheduleId: ref?.scheduleId ?? null,
        moim: ref ? moims.get(ref.moimId) ?? null : null,
        reporter: person(people, x.reporter_user_id),
        reported: person(people, x.reported_user_id),
      };
    }),
  };
}

/**
 * 모임 신고 상태 탭별 건수 (정보 공유 단독 운영 2단계 · 탭 건수 표준) — 목록과 같은 조건(상태 제외: 대상 유형·모임·기간)으로
 * head count 를 병렬로. 메신저 보기는 모임 채팅방 메신저 신고(목록과 같은 상태 묶음). 실패한 탭은 null (화면이 건수를 숨김).
 */
export async function countAdminMoimReportTabs(
  sb: Sb,
  f: { view: "list" | "group" | "messenger"; targetType: MoimAdminReportTargetType | null; moimId: string | null; search?: MoimAdminReportSearch | null } & MoimAdminCreatedRange
): Promise<Record<MoimAdminReportTab, number | null>> {
  const head = { count: "exact" as const, head: true as const };
  const zero = () => Object.fromEntries(MOIM_ADMIN_REPORT_TABS.map((s) => [s, 0])) as Record<MoimAdminReportTab, number | null>;
  if (f.search?.empty) return zero();
  let searchOr: string | null = null;
  if (f.search) {
    try {
      searchOr = f.view === "messenger" ? await messengerReportSearchOr(sb, f.search) : moimReportSearchOrFilter(f.search, MOIM_REPORT_SEARCH_COLS);
    } catch {
      return Object.fromEntries(MOIM_ADMIN_REPORT_TABS.map((s) => [s, null])) as Record<MoimAdminReportTab, number | null>;
    }
    if (searchOr === "") return zero();
  }
  let roomIds: string[] | null = null;
  if (f.view === "messenger" && f.moimId) {
    try {
      roomIds = await moimRoomIds(sb, f.moimId);
    } catch {
      return Object.fromEntries(MOIM_ADMIN_REPORT_TABS.map((s) => [s, null])) as Record<MoimAdminReportTab, number | null>;
    }
  }
  const entries = await Promise.all(
    MOIM_ADMIN_REPORT_TABS.map(async (status) => {
      try {
        if (f.view === "messenger") {
          if (roomIds && !roomIds.length) return [status, 0] as const;
          let q = sb
            .from("community_messenger_reports")
            .select("id, community_messenger_rooms!inner(owner_domain)", head)
            .eq("community_messenger_rooms.owner_domain", "moim")
            .in("status", [...MOIM_ADMIN_MESSENGER_STATUS_BY_TAB[status]]);
          if (roomIds) q = q.in("room_id", roomIds.slice(0, 1000));
          if (searchOr) q = q.or(searchOr);
          const r = await applyCreatedRange(q, f);
          return [status, r.error ? null : (r.count ?? 0)] as const;
        }
        let q = sb.from("moim_reports").select("id", head).in("status", [...moimAdminReportRawStatuses(status)]);
        if (f.targetType) q = q.eq("target_type", f.targetType);
        if (f.moimId) q = q.eq("moim_id", f.moimId);
        if (searchOr) q = q.or(searchOr);
        const r = await applyCreatedRange(q, f);
        return [status, r.error ? null : (r.count ?? 0)] as const;
      } catch {
        return [status, null] as const;
      }
    })
  );
  return Object.fromEntries(entries) as Record<MoimAdminReportTab, number | null>;
}

async function loadReportTargetPreview(sb: Sb, moimId: string, type: string, id: string): Promise<Record<string, unknown> | null> {
  switch (type) {
    case "moim": {
      const { data } = await sb.from("moims").select("id, name, intro, cover_image_url, status, platform_state").eq("id", id).maybeSingle();
      return data ? { type, ...(data as Record<string, unknown>) } : null;
    }
    case "post": {
      const { data } = await sb.from("moim_posts").select("id, author_id, title, body, images, status, created_at").eq("id", id).maybeSingle();
      if (!data) return null;
      const nick = await loadMemberNicknames(sb, moimId, [(data as { author_id: string }).author_id]);
      return { type, ...(data as Record<string, unknown>), authorNickname: nick.get((data as { author_id: string }).author_id)?.nickname ?? null };
    }
    case "comment": {
      const { data } = await sb.from("moim_comments").select("id, post_id, author_id, body, status, created_at").eq("id", id).maybeSingle();
      if (!data) return null;
      const nick = await loadMemberNicknames(sb, moimId, [(data as { author_id: string }).author_id]);
      return { type, ...(data as Record<string, unknown>), authorNickname: nick.get((data as { author_id: string }).author_id)?.nickname ?? null };
    }
    case "album": {
      const { data } = await sb.from("moim_album_items").select("id, uploader_id, url, status, created_at").eq("id", id).maybeSingle();
      if (!data) return null;
      const nick = await loadMemberNicknames(sb, moimId, [(data as { uploader_id: string }).uploader_id]);
      return { type, ...(data as Record<string, unknown>), authorNickname: nick.get((data as { uploader_id: string }).uploader_id)?.nickname ?? null };
    }
    case "schedule": {
      const { data } = await sb
        .from("moim_schedules")
        .select("id, host_user_id, title, description, starts_at, ends_at, place_text, status, created_at")
        .eq("id", id)
        .maybeSingle();
      return data ? { type, ...(data as Record<string, unknown>) } : null;
    }
    case "member": {
      // 신고 대상 id = 회원 id (moim_report_create 가 받는 target_id)
      const [{ data: mem }, { data: hist }] = await Promise.all([
        sb.from("moim_members").select("user_id, nickname, avatar_url, bio, role, status, joined_at").eq("moim_id", moimId).eq("user_id", id).maybeSingle(),
        sb.from("moim_member_profile_history").select("nickname, avatar_url, bio, changed_at").eq("moim_id", moimId).eq("user_id", id).order("changed_at", { ascending: false }).limit(5),
      ]);
      if (!mem) return null;
      const people = await loadAdminPeople(sb, [id]);
      return { type, ...(mem as Record<string, unknown>), account: person(people, id), profileHistory: hist ?? [] };
    }
    case "chat_message": {
      const { data } = await sb
        .from("community_messenger_messages")
        .select("id, room_id, sender_id, message_type, content, created_at, deleted_at, is_hidden_by_admin")
        .eq("id", id)
        .maybeSingle();
      if (!data) return null;
      const nick = await loadMemberNicknames(sb, moimId, [(data as { sender_id: string }).sender_id]);
      return { type, ...(data as Record<string, unknown>), authorNickname: nick.get((data as { sender_id: string }).sender_id)?.nickname ?? null };
    }
    default:
      return null;
  }
}

// ── 모임장 변경 요청 큐 (P8 미접속 위임) ──────────────────────────────────

export async function listAdminMoimHostRequests(sb: Sb, f: { status: MoimAdminHostRequestStatus; limit: number; offset: number } & MoimAdminCreatedRange) {
  let q = sb
    .from("moim_host_transfers")
    .select("id, moim_id, from_user_id, to_user_id, kind, status, reason, actor_id, created_at, decided_at", { count: "exact" })
    .eq("kind", "inactive_request");
  if (f.status !== "all") q = q.eq("status", f.status);
  q = applyCreatedRange(q, f);
  const { data, error, count } = await q.order("created_at", { ascending: f.status === "requested" }).range(f.offset, f.offset + f.limit - 1);
  if (error) return { ok: false as const, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
  const rows = (data ?? []) as { id: string; moim_id: string; from_user_id: string; to_user_id: string; actor_id: string | null }[];
  const [people, moims, members] = await Promise.all([
    loadAdminPeople(sb, rows.flatMap((r) => [r.from_user_id, r.to_user_id, r.actor_id])),
    loadMoimNames(sb, rows.map((r) => r.moim_id)),
    rows.length
      ? sb
          .from("moim_members")
          .select("moim_id, user_id, nickname, role, status")
          .in("moim_id", [...new Set(rows.map((r) => r.moim_id))])
          .in("user_id", [...new Set(rows.flatMap((r) => [r.from_user_id, r.to_user_id, r.actor_id].filter((x): x is string => !!x)))])
      : Promise.resolve({ data: [] }),
  ]);
  const memberKey = (moimId: string, userId: string | null) => `${moimId}:${userId}`;
  const memberMap = new Map(
    ((members.data ?? []) as { moim_id: string; user_id: string; nickname: string; role: string; status: string }[]).map((m) => [memberKey(m.moim_id, m.user_id), m])
  );
  return {
    ok: true as const,
    total: count ?? rows.length,
    rows: rows.map((r) => ({
      ...r,
      moim: moims.get(r.moim_id) ?? null,
      host: person(people, r.from_user_id),
      hostMember: memberMap.get(memberKey(r.moim_id, r.from_user_id)) ?? null,
      candidate: person(people, r.to_user_id),
      candidateMember: memberMap.get(memberKey(r.moim_id, r.to_user_id)) ?? null,
      requester: person(people, r.actor_id),
      requesterMember: memberMap.get(memberKey(r.moim_id, r.actor_id)) ?? null,
    })),
  };
}

// ── 제재 이력 ───────────────────────────────────────────────────────────────

export async function listAdminMoimSanctions(
  sb: Sb,
  f: { filter: MoimAdminSanctionFilter; kind?: MoimAdminSanctionKind; moimId: string | null; userId?: string | null; limit: number; offset: number } & MoimAdminCreatedRange,
  now: Date = new Date()
) {
  const nowIso = now.toISOString();
  const weekIso = new Date(now.getTime() + 7 * DAY_MS).toISOString();
  /** R5 D2: 모임 제재만이 아니라 콘텐츠·사용자 제재도 (뷰 — 상태는 live_state 한 열로 거른다) */
  let q = sb.from("moim_admin_sanction_rows_v").select(SANCTION_VIEW_COLS, { count: "exact" });
  const kind = f.kind ?? "all";
  if (kind === "moim") q = q.eq("target_kind", "moim");
  if (kind === "content") q = q.eq("target_kind", "content");
  if (kind === "user" || f.userId) q = q.in("target_kind", ["host", "member"]);
  if (f.userId) q = q.eq("target_id", f.userId);
  if (f.moimId) q = q.eq("moim_id", f.moimId);
  /** 연결 안 된 옛 이용 제한 행(unlinked)은 지금 ends_at·revoked_at 기준으로 본다 (D §1-3) */
  const unlinked = "live_state.eq.unlinked";
  if (f.filter === "active") q = q.or(`live_state.eq.active,and(${unlinked},revoked_at.is.null,or(ends_at.is.null,ends_at.gt.${nowIso}))`);
  if (f.filter === "expiring")
    q = q.or(`live_state.eq.active,and(${unlinked},revoked_at.is.null)`).gt("ends_at", nowIso).lte("ends_at", weekIso);
  if (f.filter === "expired") q = q.or(`live_state.eq.expired,and(${unlinked},revoked_at.is.null,ends_at.lte.${nowIso})`);
  /** 해제 = 해제됨 + 콘텐츠가 복구됨(lifted) */
  if (f.filter === "revoked") q = q.or(`live_state.in.(revoked,lifted),and(${unlinked},revoked_at.not.is.null)`);
  q = applyCreatedRange(q, f);
  const order = f.filter === "expiring" ? { col: "ends_at", asc: true } : { col: "created_at", asc: false };
  const { data, error, count } = await q.order(order.col, { ascending: order.asc }).range(f.offset, f.offset + f.limit - 1);
  if (error) return { ok: false as const, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
  const rows = (data ?? []) as unknown as SanctionViewRow[];
  const [people, moims, targets] = await Promise.all([
    loadAdminPeople(sb, rows.flatMap((r) => [r.actor_id, r.revoked_by])),
    loadMoimNames(sb, rows.map((r) => r.moim_id)),
    loadAdminMoimSanctionTargets(sb, rows),
  ]);
  return {
    ok: true as const,
    total: count ?? rows.length,
    rows: rows.map((r) => ({
      ...r,
      moim: moims.get(r.moim_id) ?? null,
      actor: person(people, r.actor_id),
      revoker: person(people, r.revoked_by),
      target: targets.get(r.id) ?? null,
    })),
  };
}

// ── 카테고리 · 정책 ─────────────────────────────────────────────────────────

export async function listAdminMoimCategories(sb: Sb): Promise<MoimAdminCategoryRow[]> {
  const { data } = await sb
    .from("moim_categories")
    .select("id, slug, label_ko, label_en, sort_order, is_active, is_restricted, allow_custom_topic, updated_at")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  return ((data ?? []) as { id: string; slug: string; label_ko: string; label_en: string; sort_order: number; is_active: boolean; is_restricted: boolean; allow_custom_topic: boolean; updated_at: string }[]).map((c) => ({
    id: c.id,
    slug: c.slug,
    labelKo: c.label_ko,
    labelEn: c.label_en,
    sortOrder: c.sort_order,
    isActive: c.is_active,
    isRestricted: c.is_restricted,
    allowCustomTopic: c.allow_custom_topic === true,
    updatedAt: c.updated_at,
  }));
}

/** 직접 입력 주제 많이 쓰인 순 — 삭제되지 않은 모임, 공백·대소문자 무시로 묶어 상위 20 (설계 §3 「정식 카테고리로 올리는 근거」) */
export async function listAdminMoimTopicRank(sb: Sb, limit = 20): Promise<MoimAdminTopicRankRow[]> {
  const { data } = await sb.from("moims").select("topic_label").neq("status", "deleted").not("topic_label", "is", null).limit(5000);
  const groups = new Map<string, { topic: string; moimCount: number }>();
  for (const r of (data ?? []) as { topic_label: string | null }[]) {
    const topic = (r.topic_label ?? "").trim();
    if (!topic) continue;
    const key = topic.replace(/\s+/g, "").toLowerCase();
    const g = groups.get(key);
    if (g) g.moimCount += 1;
    else groups.set(key, { topic, moimCount: 1 });
  }
  return [...groups.values()].sort((a, b) => b.moimCount - a.moimCount || a.topic.localeCompare(b.topic)).slice(0, limit);
}

export async function loadAdminMoimPolicies(sb: Sb) {
  const { data, error } = await sb.from("moim_policies").select("*").eq("id", 1).maybeSingle();
  if (error) return { ok: false as const, error: dbErrorCode("load_failed", "[moim-admin-queries.server]", error) };
  if (!data) return { ok: false as const, error: "policies_missing" };
  return { ok: true as const, policies: data as MoimAdminPoliciesRow };
}

/** 알림용 — 모임 이름 */
export async function loadAdminMoimName(sb: Sb, moimId: string): Promise<string> {
  const { data } = await sb.from("moims").select("name").eq("id", moimId).maybeSingle();
  return ((data as { name?: string } | null)?.name ?? "").trim();
}
