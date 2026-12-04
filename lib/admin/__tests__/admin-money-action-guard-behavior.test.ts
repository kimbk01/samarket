/**
 * 재감사 v2 결정 1 — 돈 처리 가드 동작 (가짜 관리자·가짜 DB, 네트워크 없음).
 * - 재무 키(또는 예전 point 보유자)만 통과 · 사유 2자 필수(미리보기 예외) · 권한 없으면 본문 검사 결과를 돌려주지 않는다.
 * - 바깥 route 가 범위판(scope=community) 문맥을 만들어도 community 키로 열리지 않는다 (광고 조치 범위판 → 팝업 종료 환불 등).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const actorState = vi.hoisted(() => ({ permissions: [] as string[], role: "admin" }));
const audits = vi.hoisted(() => ({ rows: [] as { action: string; after?: Record<string, unknown> | null }[] }));

vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: async () => ({
    ok: true,
    userId: "11111111-1111-4111-8111-111111111111",
    profile: { id: "11111111-1111-4111-8111-111111111111", status: "verified_user", role: actorState.role },
    membership: { role: actorState.role, admin_tier: "operator" },
  }),
}));
vi.mock("@/lib/env/runtime", () => ({
  requireSupabaseEnv: () => ({ ok: true, url: "http://localhost", serviceKey: "k" }),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/admin/admin-user-server", async (orig) => {
  const real = await orig<typeof import("@/lib/admin/admin-user-server")>();
  return { ...real, loadEffectiveStaffPermissions: async () => [...actorState.permissions] };
});
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({
  appendAdminRouteAudit: async (_sb: unknown, _req: unknown, input: { action: string; after?: Record<string, unknown> | null }) => {
    audits.rows.push(input);
  },
}));

import { requireAdminMoneyAction } from "@/lib/admin/access/admin-money-actions";
import { runWithAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope-context";

const req = (body: unknown) =>
  new Request("http://x/api/admin/coin-withdrawals", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  actorState.permissions = [];
  actorState.role = "admin";
  audits.rows = [];
});

describe("requireAdminMoneyAction — 재무 키 하나", () => {
  it.each([["business"], ["ads"], ["community"], ["users", "chats", "reports"]])(
    "%s 키만 있으면 403 (예전에 열리던 키 포함)",
    async (...keys) => {
      actorState.permissions = keys;
      const gate = await requireAdminMoneyAction("coinWithdrawalPay", req({ reason: "지급 확인" }));
      expect(gate.ok).toBe(false);
      if (!gate.ok) expect(gate.response.status).toBe(403);
    }
  );

  it("finance 키 · 예전 point 키 = 통과 (point 보유자 인정은 단일 정의 그대로)", async () => {
    for (const key of ["finance", "point"]) {
      actorState.permissions = [key];
      const gate = await requireAdminMoneyAction("pointAdjust", req({ reason: "보상 지급" }));
      expect(gate.ok, key).toBe(true);
    }
  });

  it("권한 없는 사람에게는 사유 검사 결과(400)가 아니라 403 — 권한이 먼저 (§4-8)", async () => {
    actorState.permissions = ["business"];
    const gate = await requireAdminMoneyAction("coinWithdrawalReject", req({}));
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.response.status).toBe(403);
  });

  it("사유 2자 미만 = 400 reason_required · 미리보기는 사유 없이 통과", async () => {
    actorState.permissions = ["finance"];
    const bad = await requireAdminMoneyAction("deliveryAdEndRefund", req({ reason: "a" }));
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.response.status).toBe(400);
      expect(await bad.response.json()).toEqual({
        ok: false,
        error: "reason_required",
        errorKey: "admin_api_err_reason_required",
      });
    }
    const preview = await requireAdminMoneyAction("deliveryAdEndRefund", req({}), { preview: true });
    expect(preview.ok).toBe(true);
  });

  it("감사 줄에 사유·돈 처리 이름이 항상 들어간다", async () => {
    actorState.permissions = ["finance"];
    const gate = await requireAdminMoneyAction("giftPayout", req({ reason: "정산 지급" }));
    expect(gate.ok).toBe(true);
    if (gate.ok) await gate.audit({ targetType: "store", targetId: "s1", after: { amount: 100 } });
    expect(audits.rows[0]).toMatchObject({
      action: "gift_certificate.store_payout",
      after: { amount: 100, reason: "정산 지급", money_action: "giftPayout" },
    });
  });

  it("범위판(scope=community) 문맥 안에서도 community 키로 열리지 않는다", async () => {
    actorState.permissions = ["community"];
    const gate = await runWithAdminPermissionScope("community", () =>
      requireAdminMoneyAction("ownerPopupEndRefund", req({ reason: "운영 귀책 종료" }))
    );
    expect(gate.ok).toBe(false);
    if (!gate.ok) expect(gate.response.status).toBe(403);
  });

  it("최고관리자는 키 없이 통과", async () => {
    actorState.role = "super_admin";
    const gate = await requireAdminMoneyAction("adDeleteRefund", req({ reason: "운영 귀책 환급" }));
    expect(gate.ok).toBe(true);
  });
});
