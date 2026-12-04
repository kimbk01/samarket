/**
 * 재감사 v2 §5-5 — GET /api/admin/users 요청당 DB 호출 줄이기 · 응답 동일.
 * - 응답 스냅샷(`fixtures/admin-users-list-snapshot.json`)은 고치기 전 라우트로 만든 값이다. 고친 뒤에도 바이트 단위로 같아야 한다.
 * - 칩 숫자 RPC(`admin_member_list_counts`)의 가짜는 예전 PostgREST 거름(TS 거름 함수)을 메모리 표에 그대로 적용한 값 —
 *   SQL 본문이 같은 값을 내는지는 마이그레이션 머리말의 로컬 Postgres 대조로 증명했다.
 * - 호출 수 상한: 예전 검색 없음 15회 → 8회 이하.
 */
import "@/lib/i18n/admin-catalog";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeMemorySupabase, type MemRow } from "./helpers/postgrest-memory-fake";
import {
  adminMemberJoinedRangeOps,
  adminMemberPrivilegeFilterPlan,
  adminMemberSearchFilterOps,
  adminMemberStatusFilterOps,
  adminMemberStoreFilterPlan,
  applyProfileFilterOps,
  type ProfileFilterOp,
} from "@/lib/admin-users/admin-member-list-query";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const S = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function profile(n: number, over: Partial<MemRow>): MemRow {
  return {
    id: U(n),
    email: `user${n}@mail.test`,
    auth_login_email: null,
    provider_user_id: null,
    username: null,
    dibay_id: `dibay${n}`,
    dibay_id_locked: false,
    dibay_id_auto_assigned: true,
    dibay_id_initial: `dibay${n}`,
    dibay_id_changed_once: false,
    dibay_id_changed_at: null,
    onboarding_status: "completed",
    onboarding_completed_at: "2026-11-01T00:00:00.000Z",
    nickname: `nick${n}`,
    display_name: null,
    role: "user",
    member_type: "normal",
    status: "active",
    deleted_at: null,
    member_status: null,
    region_code: null,
    region_name: null,
    address_street_line: null,
    address_detail: null,
    phone: null,
    phone_verified: false,
    phone_verified_at: null,
    phone_verification_status: null,
    phone_verification_method: null,
    verified_member_at: null,
    provider: "google",
    auth_provider: "google",
    last_login_at: `2026-11-${String(10 + (n % 15)).padStart(2, "0")}T00:00:00.000Z`,
    created_at: `2026-10-${String(1 + n).padStart(2, "0")}T03:00:00.000Z`,
    terms_accepted_at: "2026-10-01T00:00:00.000Z",
    terms_version: "v1",
    privacy_accepted_at: "2026-10-01T00:00:00.000Z",
    privacy_version: "v1",
    ...over,
  };
}

const TABLES: Record<string, MemRow[]> = {
  profiles: [
    profile(1, { nickname: "Kim A", phone: "0917", phone_verified: true, phone_verified_at: "2026-10-02T00:00:00Z" }),
    profile(2, { status: "suspended" }),
    profile(3, { status: "blocked", nickname: "kimmy" }),
    profile(4, { status: null }),
    profile(5, { deleted_at: "2026-11-20T00:00:00Z", status: "deleted" }),
    profile(6, { member_status: "suspended" }),
    profile(7, { member_status: "review" }),
    profile(8, { provider: "manual", auth_provider: "manual", auth_login_email: "m8@manual.local", phone: "0918" }),
    profile(9, { provider: "kakao", auth_provider: "kakao", last_login_at: null }),
    profile(10, { provider: "email", auth_provider: "email", email: "kim10@mail.test" }),
    profile(11, { provider: null, auth_provider: null, status: "banned" }),
    profile(12, { nickname: null, display_name: "Owner Kim" }),
    profile(13, { member_status: "pending" }),
    profile(14, { provider: "apple", auth_provider: "apple", created_at: "2026-11-28T20:00:00.000Z" }),
  ],
  stores: [
    { id: S(1), owner_user_id: U(12), store_name: "Kim Mart", slug: "kim-mart", approval_status: "approved", is_visible: true, created_at: "2026-10-20T00:00:00Z" },
    { id: S(2), owner_user_id: U(1), store_name: "Alpha", slug: null, approval_status: "pending", is_visible: false, created_at: "2026-10-21T00:00:00Z" },
    { id: S(3), owner_user_id: U(1), store_name: "Beta", slug: "beta", approval_status: "approved", is_visible: true, created_at: "2026-10-22T00:00:00Z" },
    { id: S(4), owner_user_id: null, store_name: "Orphan", slug: null, approval_status: "draft", is_visible: false, created_at: "2026-10-23T00:00:00Z" },
  ],
  admin_memberships: [
    { user_id: U(10), role: "super_admin", status: "active" },
    { user_id: U(9), role: "admin", status: "active" },
    { user_id: U(2), role: "admin", status: "revoked" },
    { user_id: U(13), role: "viewer", status: "active" },
  ],
  user_auth_identities: [
    { user_id: U(9), provider: "kakao", provider_user_id: "kakao-999", email: null, email_is_private_relay: false, linked_at: "2026-10-01T00:00:00Z", raw_profile: { profile: { nickname: "KakaoNine" } } },
    { user_id: U(14), provider: "apple", provider_user_id: "apple-sub-14", email: "relay@privaterelay.appleid.com", email_is_private_relay: true, linked_at: "2026-11-28T00:00:00Z", raw_profile: null },
  ],
  user_addresses: [
    { id: "a1", user_id: U(1), label_type: "home", nickname: null, province: "Metro Manila", city_municipality: "Makati", barangay: null, district: null, street_address: null, building_name: null, landmark: null, full_address: null, formatted_address: null, road_address: null, neighborhood_name: null, app_region_id: null, app_city_id: null, canonical_lgu_id: null, is_default_master: true, is_active: true },
    { id: "a2", user_id: U(3), label_type: "home", nickname: null, province: "Cebu", city_municipality: "Cebu City", barangay: null, district: null, street_address: null, building_name: null, landmark: null, full_address: null, formatted_address: null, road_address: null, neighborhood_name: null, app_region_id: null, app_city_id: null, canonical_lgu_id: null, is_default_master: true, is_active: false },
    { id: "a3", user_id: U(9), label_type: "home", nickname: null, province: "Cebu", city_municipality: "Mandaue", barangay: null, district: null, street_address: null, building_name: null, landmark: null, full_address: null, formatted_address: null, road_address: null, neighborhood_name: null, app_region_id: null, app_city_id: null, canonical_lgu_id: null, is_default_master: true, is_active: true },
  ],
  user_moderation_events: [{ user_id: U(4), action: "warn" }],
};

/** 예전 PostgREST 거름으로 센 칩 숫자 (참조 정의) */
async function referenceCounts(args: Record<string, unknown>) {
  const ownerIds = TABLES.stores.map((s) => String(s.owner_user_id ?? "")).filter(Boolean);
  const adminIds = TABLES.admin_memberships.filter((m) => m.status === "active").map((m) => String(m.user_id));
  const search = String(args.p_search ?? "");
  const extra = (args.p_extra_ids as string[] | null) ?? [];
  const joined = adminMemberJoinedRangeOps(null, null);
  const range: ProfileFilterOp[] = [...joined];
  if (args.p_joined_from) range.push({ type: "gte", column: "created_at", value: String(args.p_joined_from) });
  if (args.p_joined_to) range.push({ type: "lt", column: "created_at", value: String(args.p_joined_to) });
  const base = adminMemberSearchFilterOps(search, {
    includeAuthLoginEmail: args.p_include_auth_login_email !== false,
    extraIds: extra,
  });
  const count = async (ops: ProfileFilterOp[], empty = false) => {
    if (empty) return 0;
    const { sb } = makeMemorySupabase({ tables: TABLES });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q: any = applyProfileFilterOps((sb as any).from("profiles").select("id", { count: "exact", head: true }), [...base, ...ops, ...range]);
    const r = (await q) as { count: number };
    return r.count;
  };
  const noStore = adminMemberStoreFilterPlan("no_store", ownerIds);
  const member = adminMemberPrivilegeFilterPlan("member", adminIds);
  const hasStore = adminMemberStoreFilterPlan("has_store", ownerIds);
  const admin = adminMemberPrivilegeFilterPlan("admin", adminIds);
  return {
    all: await count([]),
    member: await count([...noStore.ops, ...member.ops], noStore.empty || member.empty),
    store_manager: await count(hasStore.ops, hasStore.empty),
    admin: await count(admin.ops, admin.empty),
    active: await count(adminMemberStatusFilterOps("active")),
    suspended: await count(adminMemberStatusFilterOps("suspended")),
    blocked: await count(adminMemberStatusFilterOps("blocked")),
  };
}

let mem: ReturnType<typeof makeMemorySupabase>;

vi.mock("@supabase/supabase-js", () => ({ createClient: () => mem.sb }));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, userId: "admin" }),
}));
vi.mock("@/lib/env/runtime", () => ({
  requireSupabaseEnv: () => ({ ok: true, url: "http://x", serviceKey: "k", anonKey: "a" }),
}));
vi.mock("@/lib/legal/resolve-required-consent-versions", () => ({
  resolveRequiredConsentVersions: async () => ({ terms: "v1", privacy: "v1" }),
}));
vi.mock("@/lib/i18n/admin-server-language", () => ({ adminServerText: async (k: string) => k }));

/** 응답에서 시각 의존 값(행 없음 joinedAt 기본값)은 픽스처에 없음 — 그대로 비교 */
const QUERIES = [
  "",
  "search=kim",
  "search=Kim%20Mart",
  `search=${U(1)}`,
  `search=${S(1)}`,
  "search=kakao-999",
  "status=suspended",
  "status=blocked",
  "status=active",
  "store=has_store",
  "store=no_store",
  "privilege=admin",
  "privilege=member",
  "verify=verified",
  "verify=unverified",
  "origin=manual",
  "origin=email",
  "joinedFrom=2026-10-05&joinedTo=2026-10-10",
  "sort=last_login_asc",
  "search=kim&store=has_store&status=active",
];

const SNAPSHOT = path.join(__dirname, "fixtures/admin-users-list-snapshot.json");

async function runRoute(qs: string) {
  mem = makeMemorySupabase({
    tables: TABLES,
    rpc: { admin_member_list_counts: async (args) => ({ data: await referenceCounts(args), error: null }) },
  });
  vi.resetModules();
  const { GET } = await import("@/app/api/admin/users/route");
  const res = await GET(new NextRequest(`http://x/api/admin/users${qs ? `?${qs}` : ""}`));
  return { status: res.status, body: await res.json(), calls: mem.calls.length };
}

describe("GET /api/admin/users — 응답 동일 + 호출 수 상한 (§5-5)", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("고치기 전 스냅샷과 응답이 같다", async () => {
    const out: Record<string, unknown> = {};
    for (const q of QUERIES) {
      const r = await runRoute(q);
      out[q || "(none)"] = { status: r.status, body: r.body };
    }
    if (process.env.WRITE_ADMIN_USERS_SNAPSHOT === "1" || !existsSync(SNAPSHOT)) {
      writeFileSync(SNAPSHOT, `${JSON.stringify(out, null, 2)}\n`);
    }
    expect(out).toEqual(JSON.parse(readFileSync(SNAPSHOT, "utf8")));
    // 질의 20개마다 라우트를 새로 불러온다(모듈 캐시가 호출 수에 끼지 않게) — 혼자 약 5초, 전체 실행 부하에서 15초를 넘길 수 있다
  }, 60_000);

  it("검색 없는 목록 = DB 호출 8회 이하 (예전 15회)", async () => {
    const r = await runRoute("");
    expect(r.calls).toBeLessThanOrEqual(8);
  });

  it("칩 숫자는 profiles count 대신 RPC 1회", async () => {
    await runRoute("search=kim");
    const countCalls = mem.calls.filter(
      (c) => c.kind === "from" && c.name === "profiles" && c.ops.some(([op, a]) => op === "select" && (a[1] as { head?: boolean })?.head)
    );
    expect(countCalls).toHaveLength(0);
    expect(mem.calls.filter((c) => c.kind === "rpc" && c.name === "admin_member_list_counts")).toHaveLength(1);
  });
});

it.runIf(process.env.DUMP_MEMBER_COUNT_PROOF)("proof dump", async () => {
  const combos: Array<Record<string, unknown>> = [];
  const searches: Array<[string, string | null, string[]]> = [
    ["", null, []], ["kim", null, [U(12)]], ["KIM", null, []], ["nick1", null, []], ["manual.local", null, []],
    ["0917", null, []], [U(1), U(1), []], [S(1), S(1), [U(12)]], ["zzz", null, [U(9)]],
  ];
  const ranges: Array<[string | null, string | null]> = [[null, null], ["2026-10-05T00:00:00.000Z", "2026-10-10T00:00:00.000Z"], ["2026-11-01T00:00:00.000Z", null]];
  for (const [q, uuid, extra] of searches) for (const [f, t] of ranges) {
    const args = { p_search: q, p_search_uuid: uuid, p_extra_ids: extra, p_include_auth_login_email: true, p_joined_from: f, p_joined_to: t };
    combos.push({ args, expected: await referenceCounts(args) });
  }
  writeFileSync(String(process.env.DUMP_MEMBER_COUNT_PROOF), JSON.stringify({ tables: TABLES, combos }));
});
