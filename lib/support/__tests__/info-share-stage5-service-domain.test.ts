/**
 * 정보 공유 어드민 5단계 B — 문의·충전·원장 서비스 구분 칸 (설계 docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-4 D4·D6).
 * 네트워크·DB 없음(가짜 클라이언트). DB 동작(트리거·채움·RPC)은 마이그레이션 구조 확인만 — 운영 적용·실데이터 확인은 별도.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
type Call = { table: string; op: string; args: unknown[] };

const state: { rows: Record<string, Row[]>; calls: Call[]; rpcs: { fn: string; args: Row }[] } = {
  rows: {},
  calls: [],
  rpcs: [],
};

/** 표마다 정해 둔 행을 돌려주고 호출을 적는 가짜 PostgREST (필터는 기록만) */
function fakeSb() {
  return {
    from(table: string) {
      const result = () => ({ data: state.rows[table] ?? [], error: null, count: (state.rows[table] ?? []).length });
      const chain: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, key) {
            if (key === "then") return (res: (v: unknown) => unknown) => res(result());
            if (key === "maybeSingle" || key === "single") {
              return async () => ({ data: (state.rows[table] ?? [])[0] ?? null, error: null });
            }
            return (...args: unknown[]) => {
              state.calls.push({ table, op: String(key), args });
              return chain;
            };
          },
        }
      );
      return chain;
    },
    rpc: async (fn: string, args: Row) => {
      state.rpcs.push({ fn, args });
      return { data: { ok: true, ledger_id: "l1", balance_after: 10, total: 0, ids: [], attempt_id: "a1", product_id: "p1", status: "prepared" }, error: null };
    },
  };
}

vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => fakeSb() }));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "22222222-2222-4222-8222-222222222222" }, sb: fakeSb() }),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: async () => undefined }));
vi.mock("@/lib/admin/community-admin/community-admin-audit", () => ({ appendCommunityAdminAudit: async () => undefined }));
vi.mock("@/lib/notifications/notify-user-points", () => ({
  notifyUserPointAdminAdjusted: async () => true,
  notifyUserPointChargeApproved: async () => true,
  notifyUserPointChargeOnHold: async () => true,
  notifyUserPointChargeRejected: async () => true,
}));
vi.mock("@/lib/points/user-point-ledger", () => ({ sumUserPointLedger: async () => ({ ok: true, sum: 100 }) }));

const CASE = "33333333-3333-4333-8333-333333333333";
const CHARGE = "44444444-4444-4444-8444-444444444444";
const USER = "55555555-5555-4555-8555-555555555555";
const req = (url: string, method: string, body?: unknown) =>
  new NextRequest(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const gate = () => ({ actor: { userId: "22222222-2222-4222-8222-222222222222" }, sb: fakeSb() }) as never;
const writes = () => state.calls.filter((c) => c.op === "update" || c.op === "insert");

beforeEach(() => {
  state.rows = {};
  state.calls = [];
  state.rpcs = [];
});

describe("문의 처리 PATCH — scope=community 면 service_domain = community 만 (403 out_of_scope)", () => {
  it("거래 문의를 범위판에서 처리 → 403 out_of_scope, 쓰기·RPC 없음", async () => {
    state.rows.support_cases = [{ id: CASE, service_domain: "trade", reference_type: "TRADE_POST", category: "TRADE" }];
    const { PATCH } = await import("@/app/api/admin/support/cases/[caseId]/route");
    const res = await PATCH(req(`http://x/api/admin/support/cases/${CASE}?scope=community`, "PATCH", { action: "reply", body: "답" }), {
      params: Promise.resolve({ caseId: CASE }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ ok: false, error: "out_of_scope" });
    expect(writes()).toHaveLength(0);
    expect(state.rpcs).toHaveLength(0);
  });

  it("시작한 곳 기록 없는 충전 문의(service_domain null)도 범위판에서는 403 — 예전 충전 문의 전부 섞임 해소", async () => {
    state.rows.support_cases = [{ id: CASE, service_domain: null, reference_type: "POINT_CHARGE_REQUEST", category: "PAYMENT_RECHARGE" }];
    const { PATCH } = await import("@/app/api/admin/support/cases/[caseId]/route");
    const res = await PATCH(req(`http://x/api/admin/support/cases/${CASE}`, "PATCH", { action: "seen", scope: "community" }), {
      params: Promise.resolve({ caseId: CASE }),
    });
    expect(res.status).toBe(403);
  });

  it("정보 공유 문의는 범위 검사를 지나 원래 처리로 간다", async () => {
    state.rows.support_cases = [{ id: CASE, service_domain: "community", reference_type: "COMMUNITY_POST", category: "ACCOUNT" }];
    const { PATCH } = await import("@/app/api/admin/support/cases/[caseId]/route");
    const res = await PATCH(req(`http://x/api/admin/support/cases/${CASE}?scope=community`, "PATCH", { action: "seen" }), {
      params: Promise.resolve({ caseId: CASE }),
    });
    expect(res.status).not.toBe(403);
    expect(((await res.json()) as { error?: string }).error).not.toBe("out_of_scope");
  });

  it("범위 없는 공통 화면은 검사 없음 (거래 문의도 원래 처리로)", async () => {
    state.rows.support_cases = [{ id: CASE, service_domain: "trade" }];
    const { PATCH } = await import("@/app/api/admin/support/cases/[caseId]/route");
    const res = await PATCH(req(`http://x/api/admin/support/cases/${CASE}`, "PATCH", { action: "seen" }), {
      params: Promise.resolve({ caseId: CASE }),
    });
    expect(res.status).not.toBe(403);
  });

  it("parseSupportCasePatchScope — community 만", async () => {
    const { parseSupportCasePatchScope } = await import("@/lib/support/support-community-filter");
    expect(parseSupportCasePatchScope("community")).toBe("community");
    expect(parseSupportCasePatchScope(" COMMUNITY ")).toBe("community");
    expect(parseSupportCasePatchScope("trade")).toBeNull();
    expect(parseSupportCasePatchScope(undefined)).toBeNull();
  });
});

describe("충전 신청 처리·상세 — scope=community 면 service_domain = community 만 (403 out_of_scope)", () => {
  it("범위 밖 신청 승인 → 403, 메모·승인 RPC 없음", async () => {
    state.rows.point_charge_requests = [{ id: CHARGE, service_domain: null, request_status: "waiting_confirm", user_id: USER }];
    const { handleAdminPointChargePatch } = await import("@/lib/admin/shared-handlers/admin-point-charge-item");
    const res = await handleAdminPointChargePatch(
      gate(),
      req(`http://x/api/admin/point-charges/${CHARGE}?scope=community`, "PATCH", { action: "approve", verificationNote: "BDO 123", adminMemo: "m" }),
      { params: Promise.resolve({ id: CHARGE }) }
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "out_of_scope" });
    expect(writes()).toHaveLength(0);
    expect(state.rpcs).toHaveLength(0);
  });

  it("범위 밖 신청 반려(본문 scope) → 403", async () => {
    state.rows.point_charge_requests = [{ id: CHARGE, service_domain: "trade", request_status: "pending", user_id: USER }];
    const { handleAdminPointChargePatch } = await import("@/lib/admin/shared-handlers/admin-point-charge-item");
    const res = await handleAdminPointChargePatch(
      gate(),
      req(`http://x/api/admin/point-charges/${CHARGE}`, "PATCH", { action: "reject", rejectReason: "입금 없음", scope: "community" }),
      { params: Promise.resolve({ id: CHARGE }) }
    );
    expect(res.status).toBe(403);
  });

  it("정보 공유 신청은 승인 RPC 까지 간다", async () => {
    state.rows.point_charge_requests = [{ id: CHARGE, service_domain: "community", request_status: "waiting_confirm", user_id: USER, point_amount: 100 }];
    const { handleAdminPointChargePatch } = await import("@/lib/admin/shared-handlers/admin-point-charge-item");
    await handleAdminPointChargePatch(
      gate(),
      req(`http://x/api/admin/point-charges/${CHARGE}?scope=community`, "PATCH", { action: "approve", verificationNote: "BDO 123" }),
      { params: Promise.resolve({ id: CHARGE }) }
    );
    expect(state.rpcs.map((r) => r.fn)).toContain("approve_user_point_charge_request_verified");
  });

  it("상세 GET 도 범위 밖이면 403", async () => {
    state.rows.point_charge_requests = [{ id: CHARGE, service_domain: null, user_id: USER }];
    const { handleAdminPointChargeGet } = await import("@/lib/admin/shared-handlers/admin-point-charge-item");
    const res = await handleAdminPointChargeGet(gate(), req(`http://x/api/admin/point-charges/${CHARGE}?scope=community`, "GET"), {
      params: Promise.resolve({ id: CHARGE }),
    });
    expect(res.status).toBe(403);
  });
});

describe("충전 신청 목록 — scope=community 면 service_domain = community 로 거름", () => {
  it("목록·상태 건수 모두 eq(service_domain, community)", async () => {
    const { handleAdminPointChargesListGet } = await import("@/lib/admin/shared-handlers/admin-point-charges-list");
    await handleAdminPointChargesListGet(gate(), req("http://x/api/admin/point-charges?status=open&counts=1&scope=community", "GET"));
    const eqs = state.calls.filter((c) => c.table === "point_charge_requests" && c.op === "eq");
    const scoped = eqs.filter((c) => c.args[0] === "service_domain" && c.args[1] === "community");
    // 목록 1 + 상태 6개 건수
    expect(scoped.length).toBe(7);
  });

  it("텍스트 검색은 DB 함수에 p_service_domain", async () => {
    const { handleAdminPointChargesListGet } = await import("@/lib/admin/shared-handlers/admin-point-charges-list");
    await handleAdminPointChargesListGet(gate(), req("http://x/api/admin/point-charges?q=hong&scope=community", "GET"));
    expect(state.rpcs[0]).toMatchObject({ fn: "admin_point_charge_requests_search_page", args: { p_service_domain: "community" } });
  });

  it("범위 없음 = 거르지 않음 (공통 화면) · 검색 인자도 기존 4개 그대로", async () => {
    const { handleAdminPointChargesListGet } = await import("@/lib/admin/shared-handlers/admin-point-charges-list");
    await handleAdminPointChargesListGet(gate(), req("http://x/api/admin/point-charges?status=open&counts=1", "GET"));
    await handleAdminPointChargesListGet(gate(), req("http://x/api/admin/point-charges?q=hong", "GET"));
    expect(state.calls.some((c) => c.op === "eq" && c.args[0] === "service_domain")).toBe(false);
    expect(Object.keys(state.rpcs[0].args).sort()).toEqual(["p_limit", "p_offset", "p_q_pattern", "p_statuses"]);
  });
});

describe("관리자 지급·회수 — 정보 공유 화면만 원장 service_domain community", () => {
  const body = (extra: Row) => ({ op: "credit", userId: USER, amount: 10, reason: "보상", idempotencyKey: "adjust:abcdefgh", ...extra });

  it("serviceDomain community → RPC p_service_domain community", async () => {
    const { handleAdminUserPointsAdjust } = await import("@/lib/admin/points/admin-user-points-adjust");
    await handleAdminUserPointsAdjust(req("http://x/api/admin/points/adjust", "POST", body({ serviceDomain: "community" })), { source: "central" });
    expect(state.rpcs[0]).toMatchObject({ fn: "admin_adjust_user_points", args: { p_service_domain: "community" } });
  });

  it("없음·허용 밖 값(trade 포함) → 인자 없음 (기존 5인자 호출)", async () => {
    const { handleAdminUserPointsAdjust } = await import("@/lib/admin/points/admin-user-points-adjust");
    await handleAdminUserPointsAdjust(req("http://x/api/admin/points/adjust", "POST", body({})), { source: "central" });
    await handleAdminUserPointsAdjust(req("http://x/api/admin/points/adjust", "POST", body({ serviceDomain: "trade", idempotencyKey: "adjust:ijklmnop" })), { source: "central" });
    expect(state.rpcs.every((r) => !("p_service_domain" in r.args))).toBe(true);
  });

  it("마켓 경로는 serviceDomain 을 버린다", async () => {
    const { POST } = await import("@/app/api/admin/trade/points/adjust/route");
    await POST(req("http://x/api/admin/trade/points/adjust", "POST", body({ serviceDomain: "community" })));
    const call = state.rpcs.find((r) => r.fn === "admin_adjust_user_points");
    expect(call).toBeDefined();
    expect(call && "p_service_domain" in call.args).toBe(false);
  });
});

describe("마이그레이션 20271202250200 — 구조 확인 (운영 적용은 별도 승인)", () => {
  const sql = readFileSync(
    path.join(process.cwd(), "supabase/migrations/20271202250200_info_share_service_domain_support_points.sql"),
    "utf8"
  );

  it("세 표에 service_domain 칸 + CHECK (community·trade)", () => {
    for (const t of ["point_charge_requests", "point_ledger", "support_cases"]) {
      expect(sql).toContain(`ALTER TABLE public.${t}\n  ADD COLUMN IF NOT EXISTS service_domain text NULL;`);
      expect(sql).toContain(`CHECK (service_domain IS NULL OR service_domain IN ('community', 'trade'))`);
    }
  });

  it("문의 트리거 = 판정 입력 칸이 바뀔 때만 · 기존 행 같은 함수로 채움", () => {
    expect(sql).toContain("BEFORE INSERT OR UPDATE OF reference_type, reference_id, category ON public.support_cases");
    expect(sql).toMatch(/UPDATE public\.support_cases s\s+SET service_domain = public\.support_case_service_domain_of\(s\.reference_type, s\.reference_id, s\.category\)/);
    expect(sql).toContain("v_ref LIKE 'COMMUNITY\\_%' OR v_ref LIKE 'MOIM%'");
    expect(sql).toContain("ELSIF v_ref LIKE 'TRADE\\_%' THEN");
    expect(sql).toContain("SELECT r.service_domain INTO v_domain FROM public.point_charge_requests r WHERE r.id = v_uuid;");
    expect(sql).toContain("SELECT o.domain INTO v_domain FROM public.point_promotion_orders o WHERE o.id = v_uuid;");
  });

  it("코드의 모든 문의 참조 종류를 주석에 적었다", async () => {
    const { SUPPORT_REFERENCE_TYPES } = await import("@/lib/support/support-reference-authority");
    const header = sql.slice(0, sql.indexOf("ALTER TABLE"));
    // 어드민 감사 5단계 G7 에서 이 마이그레이션 뒤에 생긴 참조 종류 — 판정 함수 규칙이 그대로 덮는다(DB 변경 없음):
    //   MOIM_SANCTION → `LIKE 'MOIM%'` = 'community' · ACCOUNT_MODERATION → 그 외 = NULL (CHECK: null·community·trade)
    const addedAfter = new Set(["ACCOUNT_MODERATION", "MOIM_SANCTION"]);
    for (const t of SUPPORT_REFERENCE_TYPES) if (!addedAfter.has(t)) expect(header).toContain(t);
    expect(sql).toContain("v_ref LIKE 'MOIM%'");
  });

  it("RPC 새 서명 — 기본값 null 선택 인자 · 옛 서명 삭제 · 권한 다시", () => {
    expect(sql).toContain("DROP FUNCTION IF EXISTS public.admin_adjust_user_points(uuid, integer, text, uuid, text);");
    expect(sql).toContain("p_service_domain text DEFAULT NULL\n) RETURNS jsonb");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.admin_adjust_user_points(uuid, integer, text, uuid, text, text) TO service_role;");
    expect(sql).toContain("DROP FUNCTION IF EXISTS public.admin_point_charge_requests_search_page(text[], text, integer, integer);");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.admin_point_charge_requests_search_page(text[], text, integer, integer, text) TO service_role;");
  });

  it("원장 페이지 — 정보 공유 관리자 지급은 service_domain community 만, 나머지 본문은 최신 정의 그대로", () => {
    expect(sql).toContain(
      "AND NOT (p_domain = 'community' AND l.related_type = 'admin_manual' AND l.service_domain IS DISTINCT FROM 'community')"
    );
    const prev = readFileSync(path.join(process.cwd(), "supabase/migrations/20271104180000_currency_stage4_period_sums.sql"), "utf8");
    const pick = (s: string) => {
      const a = s.indexOf("CREATE OR REPLACE FUNCTION public.admin_point_ledger_domain_page(");
      return s.slice(a, s.indexOf("$$;", a) + 3);
    };
    // 재감사 6: 함수 본문은 ASCII 만 — 본문 안 주석 줄(옛 정의의 P-6 설명 포함)은 함수 밖으로 옮겼으므로 비교에서 뺀다
    const noComments = (body: string) =>
      body
        .split("\n")
        .filter((l) => !l.trim().startsWith("--"))
        .join("\n");
    const mine = noComments(pick(sql))
      .split("\n")
      .filter((l) => !l.includes("l.service_domain IS DISTINCT FROM 'community'"))
      .join("\n");
    expect(mine).toBe(noComments(pick(prev)));
    expect(/[^\x00-\x7f]/.test(pick(sql))).toBe(false);
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION public.admin_point_ledger_domain_page(text, text[], uuid, text, timestamptz, timestamptz, integer, integer) TO service_role;"
    );
  });
});


describe("iOS Apple 결제 충전 — 같은 서비스 구분 (준비 요청 → 지급 때 트리거로 충전 신청에)", () => {
  it("prepare: Point + serviceDomain community → 준비 기록에 표시 (지급 전·비어 있을 때만)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth/api-session", () => ({ requireAuthenticatedUserIdStrict: async () => ({ ok: true, userId: USER }) }));
    vi.doMock("@/lib/apple-iap/apple-iap-config.server", () => ({ readAppleIapServerConfig: () => ({}) }));
    const { POST } = await import("@/app/api/me/apple-iap/prepare/route");
    const res = await POST(
      req("http://x/api/me/apple-iap/prepare", "POST", { kind: "point", productId: "p1", clientKey: "apple_iap:abcdefgh", serviceDomain: "community" })
    );
    expect(res.status).toBe(200);
    const upd = state.calls.find((c) => c.table === "apple_iap_transactions" && c.op === "update");
    expect(upd?.args[0]).toEqual({ service_domain: "community" });
    const filters = state.calls.filter((c) => c.table === "apple_iap_transactions" && (c.op === "is" || c.op === "eq")).map((c) => c.args);
    expect(filters).toContainEqual(["service_domain", null]);
    expect(filters).toContainEqual(["point_charge_request_id", null]);
    expect(filters).toContainEqual(["user_id", USER]);
  });

  it("prepare: 없음·허용 밖 값 → 표시 안 함", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth/api-session", () => ({ requireAuthenticatedUserIdStrict: async () => ({ ok: true, userId: USER }) }));
    vi.doMock("@/lib/apple-iap/apple-iap-config.server", () => ({ readAppleIapServerConfig: () => ({}) }));
    const { POST } = await import("@/app/api/me/apple-iap/prepare/route");
    await POST(req("http://x/api/me/apple-iap/prepare", "POST", { kind: "point", productId: "p1", clientKey: "apple_iap:abcdefgh" }));
    await POST(req("http://x/api/me/apple-iap/prepare", "POST", { kind: "point", productId: "p1", clientKey: "apple_iap:abcdefgi", serviceDomain: "store" }));
    expect(state.calls.some((c) => c.table === "apple_iap_transactions" && c.op === "update")).toBe(false);
  });

  it("마이그레이션: 준비 기록 칸 + 지급 때 옮기는 트리거 (Apple 지급 함수 본문 무변경)", () => {
    const sql = readFileSync(
      path.join(process.cwd(), "supabase/migrations/20271202250200_info_share_service_domain_support_points.sql"),
      "utf8"
    );
    expect(sql).toContain("ALTER TABLE public.apple_iap_transactions\n  ADD COLUMN IF NOT EXISTS service_domain text NULL;");
    expect(sql).toContain("AFTER UPDATE OF point_charge_request_id ON public.apple_iap_transactions");
    expect(sql).toMatch(/WHERE id = NEW\.point_charge_request_id\s+AND service_domain IS NULL;/);
    expect(sql).not.toMatch(/FUNCTION public\.apple_iap_(prepare|credit)\(/);
  });
});
