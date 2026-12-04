/**
 * 어드민 감사 5단계 재감사 결함 (2026-12-03) — 쓰기·호출 수 쪽.
 * ② 배너·공지 삭제: 조회 오류면 지우지 않고 실패 응답 (사장님·관리자 route 모두) · 삭제 호출 수(예산 6) 안
 * ③ 알림 회수 중간 실패·대상 상한 → 회수한 건수 감사 기록 · 캐시 비움 · 「일부」 응답
 * ⑥ 요청 예산: 매장 문의 목록(검색) · 고객센터 담당자 후보(관리자 수와 무관한 3회 · 담당 지정 판정과 같은 규칙)
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
type Call = { table: string; op: string; eqs: Array<[string, unknown]>; ins: Array<[string, unknown[]]>; cols: string };

const state = vi.hoisted(() => ({
  sb: null as unknown,
  audits: [] as Record<string, unknown>[],
  bumps: [] as string[],
  revalidated: [] as string[],
  removed: [] as unknown[],
  unreadInvalidated: [] as string[],
  badgeInvalidated: [] as string[],
}));

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb }),
  requireAdminApiActor: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb }),
  gateAdminActorPermission: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb }),
}));
vi.mock("@/lib/admin/require-admin-permission-in-scope", () => ({
  requireAdminPermissionInScope: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb, via: "key" }),
  gateAdminActorPermissionInScope: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb, via: "key" }),
}));
vi.mock("@/lib/admin/notification-campaigns/campaign-scope-permission", () => ({ loadCampaignPermissionScope: async () => null }));
vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: async () => true }));
vi.mock("@/lib/auth/get-route-user-id", () => ({ getRouteUserId: async () => "owner-1" }));
vi.mock("@/lib/auth/server-guards", () => ({ validateActiveSession: async () => ({ ok: true }) }));
vi.mock("@/lib/stores/owner-product-gate", () => ({
  getStoreIfOwner: async () => ({ ok: true }),
  getStoreIfOwnerForOperationalWrite: async () => ({ ok: true }),
}));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => state.sb }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => state.sb }));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({
  appendAdminRouteAudit: async (_sb: unknown, _req: unknown, input: Record<string, unknown>) => {
    state.audits.push(input);
  },
}));
vi.mock("@/lib/stores/store-public-shared-cache-generation", () => ({
  bumpStorePublicSharedCacheGeneration: (r: string) => state.bumps.push(r),
}));
vi.mock("@/lib/stores/revalidate-store-consumer-paths", () => ({
  revalidateStoreConsumerPathsBySlug: (s: string) => state.revalidated.push(s),
}));
vi.mock("@/lib/media/canonical-image-lifecycle.server", () => ({
  removeCanonicalImagesFromPublicUrls: async (a: { urls: unknown[] }) => {
    state.removed.push(...a.urls);
    return { removed: a.urls, failed: [] };
  },
  collectCanonicalImagePublicUrls: (v: unknown) =>
    Array.isArray(v) ? v.map((x) => (typeof x === "string" ? x : String((x as { url?: string }).url ?? ""))).filter(Boolean) : [],
  diffRemovedImageUrls: () => [],
}));
vi.mock("@/lib/notifications/notification-unread-count-cache", () => ({
  invalidateNotificationUnreadCountCache: (u: string) => state.unreadInvalidated.push(u),
}));
vi.mock("@/lib/notifications/pipeline/notify-badge-service", () => ({
  invalidateNotificationBadgeCache: (u: string) => state.badgeInvalidated.push(u),
}));
vi.mock("@/lib/admin-business/load-store-hub-summary", () => ({
  loadActorLabels: async (sb: { from: (t: string) => { select: (c: string) => unknown } }) => {
    // 실제 함수처럼 profiles 1회 (호출 수 세기용)
    await (sb.from("profiles").select("id") as PromiseLike<unknown>);
    return new Map();
  },
}));

/** 작은 메모리 Supabase — 조건은 끝에서 적용 · 표별 오류 주입 · 호출 기록 */
function fakeSb(
  tables: Record<string, Row[]>,
  opts: {
    errors?: Partial<Record<string, { op?: string; error: { message: string; code?: string } }>>;
    rpc?: (fn: string, args: Row, n: number) => { data: unknown; error: unknown };
  } = {}
) {
  const calls: Call[] = [];
  let rpcN = 0;
  const rpcCalls: Array<{ fn: string; args: Row }> = [];
  const sb = {
    from(table: string) {
      const call: Call = { table, op: "select", eqs: [], ins: [], cols: "" };
      calls.push(call);
      const filters: Array<(r: Row) => boolean> = [];
      let lim: number | null = null;
      let off = 0;
      const run = (single: boolean) => {
        const inj = opts.errors?.[table];
        if (inj && (!inj.op || inj.op === call.op)) return { data: null, error: inj.error, count: null };
        const hit = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        if (call.op === "delete") {
          tables[table] = (tables[table] ?? []).filter((r) => !hit.includes(r));
          return { data: null, error: null, count: null };
        }
        const out = lim != null ? hit.slice(off, off + lim) : hit.slice(off);
        return { data: single ? (out[0] ?? null) : out, error: null, count: hit.length };
      };
      const b: Record<string, unknown> = {
        select: (c: string) => ((call.cols = c ?? ""), b),
        delete: () => ((call.op = "delete"), b),
        update: () => ((call.op = "update"), b),
        eq: (c: string, v: unknown) => (call.eqs.push([c, v]), filters.push((r) => r[c] === v), b),
        in: (c: string, v: unknown[]) => (call.ins.push([c, v]), filters.push((r) => v.includes(r[c])), b),
        ilike: (c: string, p: string) => {
          const needle = p.replace(/%/g, "").toLowerCase();
          filters.push((r) => String(r[c] ?? "").toLowerCase().includes(needle));
          return b;
        },
        not: () => b,
        or: () => b,
        gte: () => b,
        lt: () => b,
        order: () => b,
        range: (a: number, z: number) => ((off = a), (lim = z - a + 1), b),
        limit: (n: number) => ((lim = n), b),
        maybeSingle: async () => run(true),
        single: async () => run(true),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run(false)).then(res, rej),
      };
      return b;
    },
    rpc: async (fn: string, args: Row) => {
      rpcCalls.push({ fn, args });
      rpcN += 1;
      return opts.rpc ? opts.rpc(fn, args, rpcN) : { data: null, error: { code: "PGRST202", message: "missing" } };
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls, rpcCalls, tables };
}

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
function req(url: string, method: string, body?: unknown) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(() => {
  state.audits = [];
  state.bumps = [];
  state.revalidated = [];
  state.removed = [];
  state.unreadInvalidated = [];
  state.badgeInvalidated = [];
});

const STORE = "store-1";
const bannerSeed = () => ({
  stores: [{ id: STORE, slug: "store-one" }],
  store_banners: [
    { id: "b-1", store_id: STORE, image_url: `https://cdn/x/stores/${STORE}/b.png`, title: "Sale", is_active: true, stores: { slug: "store-one" } },
  ],
  store_notices: [
    { id: "n-1", store_id: STORE, title: "Closed", is_active: true, images_json: [`https://cdn/x/stores/${STORE}/n.png`], stores: { slug: "store-one" } },
  ],
});

describe("② 배너·공지 삭제 — 조회 오류면 지우지 않는다", () => {
  it("lib: 배너 조회 오류 → 500 · 삭제 호출 없음", async () => {
    const f = fakeSb(bannerSeed(), { errors: { store_banners: { op: "select", error: { message: "timeout" } } } });
    const { deleteStoreBannerWithImage } = await import("@/lib/stores/store-banners.server");
    const r = await deleteStoreBannerWithImage(f.sb, { storeId: STORE, bannerId: "b-1", context: "t" });
    expect(r.ok).toBe(false);
    expect(r.ok ? 0 : r.status).toBe(500);
    expect(f.calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("lib: 공지 조회 오류 → 500 · 삭제 호출 없음 (테이블 없음은 그대로 503)", async () => {
    const f = fakeSb(bannerSeed(), { errors: { store_notices: { op: "select", error: { message: "timeout" } } } });
    const { deleteStoreNoticeWithImages } = await import("@/lib/stores/store-notices.server");
    const r = await deleteStoreNoticeWithImages(f.sb, { storeId: STORE, noticeId: "n-1", context: "t" });
    expect(r.ok ? 0 : r.status).toBe(500);
    expect(f.calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("관리자 route: 조회 오류 → 500 · 감사 없음 · 캐시 무효화 없음", async () => {
    for (const kind of ["banners", "notices"] as const) {
      const table = kind === "banners" ? "store_banners" : "store_notices";
      state.sb = fakeSb(bannerSeed(), { errors: { [table]: { op: "select", error: { message: "timeout" } } } }).sb;
      const mod = kind === "banners" ? await import("@/app/api/admin/stores/[id]/banners/route") : await import("@/app/api/admin/stores/[id]/notices/route");
      const body = kind === "banners" ? { banner_id: "b-1", reason: "규정 위반" } : { notice_id: "n-1", reason: "규정 위반" };
      const res = await mod.DELETE(req("/x", "DELETE", body), { params: Promise.resolve({ id: STORE }) });
      expect(res.status).toBe(500);
      expect(JSON.stringify(await res.json())).not.toContain("timeout");
    }
    expect(state.audits).toHaveLength(0);
    expect(state.bumps).toHaveLength(0);
  });

  it("사장님 route: 조회 오류 → 성공으로 응답하지 않는다 (500)", async () => {
    state.sb = fakeSb(bannerSeed(), { errors: { store_banners: { op: "select", error: { message: "timeout" } } } }).sb;
    const b = await import("@/app/api/me/stores/[storeId]/banners/[bannerId]/route");
    const rb = await b.DELETE(req("/x", "DELETE"), { params: Promise.resolve({ storeId: STORE, bannerId: "b-1" }) });
    expect(rb.status).toBe(500);
    state.sb = fakeSb(bannerSeed(), { errors: { store_notices: { op: "select", error: { message: "timeout" } } } }).sb;
    const n = await import("@/app/api/me/stores/[storeId]/notices/[noticeId]/route");
    const rn = await n.DELETE(req("/x", "DELETE"), { params: Promise.resolve({ storeId: STORE, noticeId: "n-1" }) });
    expect(rn.status).toBe(500);
    expect(state.bumps).toHaveLength(0);
  });

  it("사장님 route: 없는 배너(not_found)는 예전처럼 성공", async () => {
    state.sb = fakeSb(bannerSeed()).sb;
    const b = await import("@/app/api/me/stores/[storeId]/banners/[bannerId]/route");
    const rb = await b.DELETE(req("/x", "DELETE"), { params: Promise.resolve({ storeId: STORE, bannerId: "b-404" }) });
    expect(rb.status).toBe(200);
  });

  it("관리자 DELETE(사진 있음): 매장 주소를 행 조회에 같이 받아 DB 호출 = 행 1 + 삭제 1 (따로 매장 조회 없음)", async () => {
    for (const kind of ["banners", "notices"] as const) {
      const f = fakeSb(bannerSeed());
      state.sb = f.sb;
      state.revalidated = [];
      const mod = kind === "banners" ? await import("@/app/api/admin/stores/[id]/banners/route") : await import("@/app/api/admin/stores/[id]/notices/route");
      const body = kind === "banners" ? { banner_id: "b-1", reason: "규정 위반" } : { notice_id: "n-1", reason: "규정 위반" };
      const res = await mod.DELETE(req("/x", "DELETE", body), { params: Promise.resolve({ id: STORE }) });
      expect(res.status).toBe(200);
      expect(f.calls.map((c) => `${c.table}:${c.op}`)).toEqual([
        `${kind === "banners" ? "store_banners" : "store_notices"}:select`,
        `${kind === "banners" ? "store_banners" : "store_notices"}:delete`,
      ]);
      expect(state.revalidated).toEqual(["store-one"]);
      // 감사 「before」 에 끼워 받은 매장 칸이 섞이지 않는다
      const audit = state.audits[state.audits.length - 1]!;
      expect((audit.before as Row).stores).toBeUndefined();
    }
  });
});

describe("③ 알림 회수 — 중간 실패·대상 상한", () => {
  const CAMPAIGN = "22222222-2222-4222-8222-222222222222";
  const seed = (n: number) => ({
    admin_notification_campaigns: [{ id: CAMPAIGN, title: "오발송" }],
    notification_campaign_deliveries: Array.from({ length: n }, (_, i) => ({
      id: `d${String(i).padStart(6, "0")}`,
      campaign_id: CAMPAIGN,
      user_id: `u${i}`,
      channel: "in_app",
      notification_event_id: `e${i}`,
    })),
  });
  const post = async () => {
    const { POST } = await import("@/app/api/admin/notification-campaigns/[campaignId]/recall-inbox/route");
    return POST(req("/x", "POST", { reason: "잘못 보냄" }), { params: Promise.resolve({ campaignId: CAMPAIGN }) });
  };

  it("두 번째 묶음 실패: 회수한 500건을 감사 기록에 남기고 캐시를 비운 뒤 「일부 회수」로 응답", async () => {
    state.sb = fakeSb(seed(1200), {
      rpc: (fn, args, n) =>
        n === 1 ? { data: (args.p_ids as string[]).length, error: null } : { data: null, error: { code: "57014", message: "statement timeout" } },
    }).sb;
    const res = await post();
    const j = (await res.json()) as { ok?: boolean; partial?: boolean; partial_reason?: string; recalled?: number; targets?: number };
    expect(j.partial).toBe(true);
    expect(j.partial_reason).toBe("recall_failed");
    expect(j.recalled).toBe(500);
    expect(j.targets).toBe(1200);
    expect(JSON.stringify(j)).not.toContain("statement timeout");
    const audit = state.audits.find((a) => a.action === "notification_campaign.recall_inbox");
    expect(audit).toBeTruthy();
    expect((audit!.after as Row).recalled).toBe(500);
    expect((audit!.after as Row).partial_reason).toBe("recall_failed");
    expect(state.unreadInvalidated.length).toBeGreaterThan(0);
    expect(state.badgeInvalidated.length).toBeGreaterThan(0);
  });

  it("첫 묶음 실패(쓴 것 없음)는 그대로 실패 · 감사 없음", async () => {
    state.sb = fakeSb(seed(10), { rpc: () => ({ data: null, error: { code: "57014", message: "statement timeout" } }) }).sb;
    const res = await post();
    expect(res.status).toBe(500);
    expect(state.audits).toHaveLength(0);
  });

  it("대상 조회가 2만 명에서 멈추면 「일부」로 알리고 감사 기록에 남긴다", async () => {
    state.sb = fakeSb(seed(20_001), { rpc: (_fn, args) => ({ data: (args.p_ids as string[]).length, error: null }) }).sb;
    const res = await post();
    const j = (await res.json()) as { ok?: boolean; partial?: boolean; partial_reason?: string; recalled?: number };
    expect(res.status).toBe(200);
    expect(j.partial).toBe(true);
    expect(j.partial_reason).toBe("target_cap");
    expect(j.recalled).toBe(20_000);
    const audit = state.audits.find((a) => a.action === "notification_campaign.recall_inbox");
    expect((audit!.after as Row).target_capped).toBe(true);
  });

  it("전부 회수하면 partial 아님", async () => {
    state.sb = fakeSb(seed(3), { rpc: (_fn, args) => ({ data: (args.p_ids as string[]).length, error: null }) }).sb;
    const j = (await (await post()).json()) as { ok?: boolean; partial?: boolean; recalled?: number };
    expect(j.ok).toBe(true);
    expect(j.partial).toBe(false);
    expect(j.recalled).toBe(3);
  });

  it("어드민 화면이 「일부 회수」 문구를 보인다 (구조 확인)", async () => {
    const src = read("components/admin/notifications/AdminNotificationCampaignDetailPage.tsx");
    expect(src).toContain("admin_campaign_recall_partial_failed");
    expect(src).toContain("admin_campaign_recall_partial_cap");
    const { translate } = await import("@/lib/i18n/messages");
    for (const k of ["admin_campaign_recall_partial_failed", "admin_campaign_recall_partial_cap"]) {
      expect(translate("ko", k as never)).toBeTruthy();
      expect(translate("en", k as never)).toBeTruthy();
    }
  });
});

describe("⑥ 요청 예산 — 매장 문의 목록", () => {
  const seed = () => ({
    stores: [
      { id: "s-a", store_name: "Kimchi House", owner_user_id: "owner-a" },
      { id: "s-b", store_name: "Other", owner_user_id: "owner-b" },
    ],
    store_inquiries: [
      { id: "i1", store_id: "s-a", from_user_id: "u1", status: "answered", answer: "a", answered_by_user_id: "admin-1", created_at: "2026-12-01" },
      { id: "i2", store_id: "s-a", from_user_id: "u2", status: "answered", answer: "b", answered_by_user_id: "owner-old", created_at: "2026-12-01" },
    ],
    admin_memberships: [{ user_id: "admin-1" }],
  });

  it("매장 이름 검색: 검색에서 받은 매장 행을 다시 읽지 않아 DB 호출 4회 (권한 2 더해 6 이하)", async () => {
    const f = fakeSb(seed());
    state.sb = f.sb;
    const { GET } = await import("@/app/api/admin/store-inquiries/route");
    const j = (await (await GET(new Request("http://x/api/admin/store-inquiries?q=Kimchi&limit=20&offset=0"))).json()) as {
      inquiries: Array<{ id: string; store_name: string; answered_by_role: string | null }>;
    };
    expect(f.calls.length).toBeLessThanOrEqual(4);
    expect(f.calls.filter((c) => c.table === "stores")).toHaveLength(1);
    // 판정 규칙 그대로: 관리자 = admin · 옛 사장님 = owner
    const role = Object.fromEntries(j.inquiries.map((r) => [r.id, r.answered_by_role]));
    expect(role).toEqual({ i1: "admin", i2: "owner" });
    expect(j.inquiries.every((r) => r.store_name === "Kimchi House")).toBe(true);
  });
});

describe("⑥ 요청 예산 — 고객센터 담당자 후보", () => {
  const seed = () => ({
    admin_memberships: [
      { user_id: "super-1", role: "super_admin", status: "active", admin_tier: null },
      { user_id: "staff-yes", role: "admin", status: "active", admin_tier: "operator" },
      { user_id: "staff-no", role: "admin", status: "active", admin_tier: "operator" },
      { user_id: "staff-default", role: "admin", status: "active", admin_tier: "manager" },
      { user_id: "staff-susp", role: "admin", status: "active", admin_tier: "operator" },
      { user_id: "staff-blocked", role: "admin", status: "active", admin_tier: "operator" },
      { user_id: "staff-noprofile", role: "admin", status: "active", admin_tier: "operator" },
      { user_id: "revoked-1", role: "admin", status: "revoked", admin_tier: "operator" },
    ],
    profiles: [
      { id: "super-1", status: "suspended", display_name: "Boss", nickname: null },
      { id: "staff-yes", status: "active", display_name: null, nickname: "Yes" },
      { id: "staff-no", status: "active", display_name: "No", nickname: null },
      { id: "staff-default", status: "active", display_name: "Def", nickname: null },
      { id: "staff-susp", status: "suspended", display_name: "Susp", nickname: null },
      { id: "staff-blocked", status: "blocked", display_name: "Blk", nickname: null },
      { id: "revoked-1", status: "active", display_name: "Rev", nickname: null },
    ],
    admin_staff_permissions: [
      { user_id: "staff-yes", permissions: ["support"] },
      { user_id: "staff-no", permissions: ["reports"] },
      { user_id: "staff-susp", permissions: ["support"] },
      { user_id: "staff-blocked", permissions: ["support"] },
      { user_id: "staff-noprofile", permissions: ["support"] },
    ],
  });

  it("관리자 수와 무관하게 DB 호출 3회 (멤버십·프로필·권한 각 1)", async () => {
    const f = fakeSb(seed());
    const { listSupportAssigneeCandidates } = await import("@/lib/support/support-assignee-candidates.server");
    const res = await listSupportAssigneeCandidates(f.sb);
    expect(res.ok).toBe(true);
    expect(f.calls.length).toBeLessThanOrEqual(3);
  });

  it("담당 지정 서버 판정(resolveAdminRecipientAuthority + authorityAllows support)과 같은 결과", async () => {
    const { resolveAdminRecipientAuthority, authorityAllows } = await import("@/lib/admin/notifications/admin-notification-service");
    const { listSupportAssigneeCandidates } = await import("@/lib/support/support-assignee-candidates.server");
    const s = seed();
    const expected: string[] = [];
    for (const m of s.admin_memberships) {
      const auth = await resolveAdminRecipientAuthority(fakeSb(seed()).sb, String(m.user_id)).catch(() => ({ active: false as const }));
      if (authorityAllows(auth, "support")) expected.push(String(m.user_id));
    }
    const res = await listSupportAssigneeCandidates(fakeSb(seed()).sb);
    expect(res.ok).toBe(true);
    const got = res.ok ? res.assignees.map((a) => a.id).sort() : [];
    expect(got).toEqual([...new Set(expected)].sort());
    // 표본이 실제로 갈린다 (최고관리자·권한 있음 포함 · 권한 없음·정지·차단·프로필 없음·해제 제외)
    expect(got).toContain("super-1");
    expect(got).toContain("staff-yes");
    expect(got).not.toContain("staff-no");
    expect(got).not.toContain("staff-susp");
    expect(got).not.toContain("staff-blocked");
    expect(got).not.toContain("revoked-1");
    if (res.ok) expect(res.assignees.find((a) => a.id === "staff-yes")?.name).toBe("Yes");
  });

  it("예산 표에 등록되어 있다", async () => {
    const { ROUTE_SUPABASE_CALL_BUDGET } = await import("@/lib/perf/request-budget");
    expect(ROUTE_SUPABASE_CALL_BUDGET["/api/admin/support/assignees"]).toBeGreaterThan(0);
    expect(ROUTE_SUPABASE_CALL_BUDGET["/api/admin/support/assignees"]).toBeLessThanOrEqual(5);
  });
});
