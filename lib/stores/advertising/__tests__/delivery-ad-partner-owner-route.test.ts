/**
 * 사장님 Partner API — P5(가입 대기 신청 취소) · P7(가입 버튼 숨김 이유) · P8(서버 한국어 상태 문구 없음).
 * 설계: docs/audit/dipick-audit-2026-12-05/design-partner.md
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
let approvalStatus: string;
let config: Row | null;
let membershipRows: Row[];
let withdrawResult: Row;
/** D6 — delivery_ad_canonical_bc_fundings 행 */
let fundingRows: Row[];
let fromTables: string[];
const rpcCalls: Array<{ name: string; args: Row }> = [];

function makeSb() {
  return {
    rpc: async (name: string, args: Row) => {
      rpcCalls.push({ name, args });
      if (name === "owner_withdraw_partner_membership") return { data: withdrawResult, error: null };
      return { data: null, error: { message: "no rpc" } };
    },
    from(table: string) {
      fromTables.push(table);
      const filters: Array<[string, unknown]> = [];
      const source = () => (table === "delivery_ad_canonical_bc_fundings" ? fundingRows : membershipRows);
      const rows = () =>
        source().filter((r) => filters.every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v)));
      const b: Record<string, unknown> = {};
      for (const k of ["select", "order", "limit", "gte", "neq", "is", "gt"]) b[k] = () => b;
      b.eq = (k: string, v: unknown) => {
        filters.push([k, v]);
        return b;
      };
      b.in = (k: string, v: unknown[]) => {
        filters.push([k, v]);
        return b;
      };
      b.maybeSingle = async () => {
        if (table === "stores") {
          return { data: { id: "s1", owner_user_id: "owner-1", approval_status: approvalStatus }, error: null };
        }
        if (table === "delivery_ad_partner_config") return { data: config, error: null };
        return { data: rows()[0] ?? null, error: null };
      };
      b.then = (resolve: (v: unknown) => void) => resolve({ data: rows(), error: null });
      return b;
    },
  };
}

vi.mock("@/lib/auth/get-route-user-id", () => ({ getRouteUserId: async () => "owner-1" }));
vi.mock("@/lib/auth/server-guards", () => ({ validateActiveSession: async () => ({ ok: true }) }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => makeSb() }));
vi.mock("@/lib/ads/sanctions/purchase-gate", () => ({ blockIfAdRestricted: async () => null }));

import { GET, POST } from "@/app/api/me/delivery-ads/partner/route";
import { NextRequest } from "next/server";

const getReq = () => new NextRequest("http://localhost/api/me/delivery-ads/partner?storeId=s1");
const postReq = (body: Row, headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost/api/me/delivery-ads/partner", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const pendingRow: Row = {
  id: "m1",
  store_id: "s1",
  status: "PENDING_REVIEW",
  period_start: null,
  period_end: null,
  fee_snapshot_minor: 12000,
  currency: "PHP",
  benefit_snapshot: {},
  advertising_discount_percent_snapshot: 10,
  created_at: "2026-12-05T00:00:00Z",
  updated_at: "2026-12-05T00:00:00Z",
};

beforeEach(() => {
  approvalStatus = "approved";
  config = {
    id: "default",
    enabled: true,
    accepting_new_members: true,
    monthly_fee_minor: 12000,
    currency: "PHP",
    advertising_discount_percent: 10,
    version: 1,
  };
  membershipRows = [];
  withdrawResult = { ok: true, membership: { ...pendingRow, status: "ENDED" }, refund: true, amount_minor: 12000 };
  rpcCalls.length = 0;
  fundingRows = [];
  fromTables = [];
});

describe("P7 GET 가입 버튼 숨김 이유", () => {
  it("심사 중 매장 → canApply false · store_not_approved", async () => {
    approvalStatus = "pending";
    const json = (await (await GET(getReq())).json()) as Row;
    expect(json.canApply).toBe(false);
    expect(json.applyBlockedReason).toBe("store_not_approved");
  });
  it("정지 매장 → store_suspended · 신규 가입 안 받음 → not_accepting · 정상 → null", async () => {
    approvalStatus = "suspended";
    expect(((await (await GET(getReq())).json()) as Row).applyBlockedReason).toBe("store_suspended");
    approvalStatus = "approved";
    config = { ...config!, accepting_new_members: false };
    expect(((await (await GET(getReq())).json()) as Row).applyBlockedReason).toBe("not_accepting");
    config = { ...config!, accepting_new_members: true };
    const ok = (await (await GET(getReq())).json()) as Row;
    expect(ok.applyBlockedReason).toBeNull();
    expect(ok.canApply).toBe(true);
  });
});

describe("P8 서버 한국어 상태 문구 없음", () => {
  it("응답 멤버십에 statusLabel 없음 · periodExpired 있음 (구조: 라우트에 \"ko\" as const 없음)", async () => {
    membershipRows = [pendingRow];
    const json = (await (await GET(getReq())).json()) as { membership?: Row; canWithdraw?: boolean };
    expect(json.membership).toBeTruthy();
    expect(json.membership && "statusLabel" in json.membership).toBe(false);
    expect(json.membership?.periodExpired).toBe(false);
    expect(json.canWithdraw).toBe(true);
    const src = readFileSync(join(process.cwd(), "app/api/me/delivery-ads/partner/route.ts"), "utf8");
    expect(src).not.toContain('"ko" as const');
  });
});

describe("P5 가입 대기 신청 취소 (withdraw)", () => {
  it("RPC owner_withdraw_partner_membership 1회 · ok · iOS 앱 헤더여도 허용", async () => {
    const res = await POST(
      postReq({ op: "withdraw", storeId: "s1", membershipId: "m1" }, { "user-agent": "DIBAY iOS", "x-dibay-shell": "ios" })
    );
    expect(res.status).toBe(200);
    const calls = rpcCalls.filter((c) => c.name === "owner_withdraw_partner_membership");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args).toEqual({ p_store_id: "s1", p_owner_user_id: "owner-1", p_membership_id: "m1" });
    expect(((await res.json()) as Row).refunded).toBe(true);
  });
  it("이용 중(ACTIVE)에 withdraw → 400 illegal_transition", async () => {
    withdrawResult = { ok: false, error: "illegal_transition", status: "ACTIVE" };
    const res = await POST(postReq({ op: "withdraw", storeId: "s1", membershipId: "m1" }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as Row).error).toBe("illegal_transition");
  });
});

describe("D6 신청 취소 확인창 — 결제 확보 여부·금액", () => {
  it("가입 대기 + 펀딩 SECURED → withdrawRefund { fundingSecured: true, feeMinor }", async () => {
    membershipRows = [pendingRow];
    fundingRows = [{ product_kind: "partner", application_id: "m1", status: "SECURED", amount_minor: 15000 }];
    const json = (await (await GET(getReq())).json()) as Row;
    expect(json.withdrawRefund).toEqual({ fundingSecured: true, feeMinor: 15000 });
  });
  it("가입 대기 + 펀딩 없음(옛 행)·REFUNDED → fundingSecured false", async () => {
    membershipRows = [pendingRow];
    expect(((await (await GET(getReq())).json()) as Row).withdrawRefund).toEqual({ fundingSecured: false, feeMinor: null });
    fundingRows = [{ product_kind: "partner", application_id: "m1", status: "REFUNDED", amount_minor: 15000 }];
    expect(((await (await GET(getReq())).json()) as Row).withdrawRefund).toEqual({ fundingSecured: false, feeMinor: null });
  });
  it("가입 대기가 아니면 펀딩 조회 0회 · withdrawRefund null", async () => {
    membershipRows = [{ ...pendingRow, status: "ACTIVE", period_start: "2026-12-01T00:00:00Z", period_end: "2099-01-01T00:00:00Z" }];
    const json = (await (await GET(getReq())).json()) as Row;
    expect(json.withdrawRefund).toBeNull();
    expect(fromTables).not.toContain("delivery_ad_canonical_bc_fundings");
  });
  it("성공 응답에 실제 환불액 amountMinor", async () => {
    const res = await POST(postReq({ op: "withdraw", storeId: "s1", membershipId: "m1" }));
    expect(((await res.json()) as Row).amountMinor).toBe(12000);
  });
});
