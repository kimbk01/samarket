/** DIPICK 최종 감사 (B 묶음) — 매장·업무·신고·화면 결함 고정 시험. */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  reviewOp: vi.fn(),
  storePatch: vi.fn(),
  report: null as Record<string, unknown> | null,
  updates: [] as Record<string, unknown>[],
  revertFails: false,
}));

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" } }),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: async () => undefined }));
vi.mock("@/lib/admin-business/admin-store-review-status.server", () => ({
  setAdminStoreReviewStatus: (...a: unknown[]) => h.reviewOp(...a),
}));
vi.mock("@/lib/admin-business/execute-admin-store-patch-action.server", () => ({
  executeAdminStorePatchAction: (...a: unknown[]) => h.storePatch(...a),
}));
vi.mock("@/lib/admin-business/admin-store-product-op.server", () => ({ executeAdminStoreProductOp: vi.fn() }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({
  tryGetSupabaseForStores: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      b.select = () => b;
      b.eq = () => b;
      b.update = (p: Record<string, unknown>) => {
        patch = p;
        h.updates.push(p);
        return b;
      };
      b.maybeSingle = async () => {
        if (!patch) return { data: h.report, error: null };
        if (patch.status === "open" && h.revertFails) return { data: null, error: { message: "boom" } };
        return { data: { id: "r1" }, error: null };
      };
      return b;
    },
  }),
}));

import { buildDeliveryRecentActivityItems } from "@/lib/admin/domain-dashboard/load-delivery-recent-activity";
import { PATCH as reportPATCH } from "@/app/api/admin/store-reports/[reportId]/route";
import { adminServerErrorCode } from "@/lib/admin/operator-ux/admin-server-error-code";

function patch(body: Record<string, unknown>) {
  return reportPATCH(
    new Request("https://x.test/api/admin/store-reports/r1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({ reportId: "r1" }) }
  );
}

beforeEach(() => {
  h.reviewOp.mockReset();
  h.storePatch.mockReset();
  h.updates = [];
  h.revertFails = false;
  h.report = { status: "open", target_type: "review", target_id: "rv1", store_id: "s1" };
});

describe("T-10 · E-9 · 리뷰 신고 처리", () => {
  it("리뷰 숨김 = 리뷰 화면과 같은 공용 쓰기(hidden) 실행, 매장 정지 없음", async () => {
    h.reviewOp.mockResolvedValue({ ok: true, status: "hidden", previousStatus: "visible", storeId: "s1" });
    const res = await patch({ status: "actioned", action_type: "hide_review", action_memo: "욕설 리뷰" });
    expect(res.status).toBe(200);
    expect(h.reviewOp.mock.calls[0][0]).toMatchObject({ reviewId: "rv1", status: "hidden", reason: "욕설 리뷰" });
    expect(h.storePatch).not.toHaveBeenCalled();
    expect(h.updates[0]).toMatchObject({ status: "actioned", action_type: "hide_review" });
  });

  it("매장 신고에 리뷰 숨김 → 400", async () => {
    h.report = { status: "open", target_type: "store", target_id: "s1", store_id: "s1" };
    const res = await patch({ status: "actioned", action_type: "hide_review", action_memo: "욕설 리뷰" });
    expect(res.status).toBe(400);
    expect(h.reviewOp).not.toHaveBeenCalled();
  });

  it("조치 실패 + 신고 되돌리기도 실패 → 부분 실패를 그대로 알림 (action_failed_report_closed)", async () => {
    h.revertFails = true;
    h.reviewOp.mockResolvedValue({ ok: false, status: 500, error: "update_failed" });
    const res = await patch({ status: "actioned", action_type: "hide_review", action_memo: "욕설 리뷰" });
    expect(res.status).toBe(500);
    const json = (await res.json()) as { error?: string; action_error?: string };
    expect(json).toMatchObject({ error: "action_failed_report_closed", action_error: "update_failed" });
  });
});

describe("E-11 · 서버 원인 코드 유지", () => {
  it("코드 모양이면 그대로, DB 원문·없음이면 일반 코드", () => {
    expect(adminServerErrorCode({ error: "table_missing" }, 503)).toBe("table_missing");
    expect(adminServerErrorCode({ error: 'relation "x" does not exist' }, 500)).toBe("load_failed");
    expect(adminServerErrorCode(null, 403)).toBe("forbidden");
  });
});

describe("M-3 · 대시보드 최근 활동에 수수료 정책·감면·정산 기준", () => {
  it("대상 종류별 이름·링크, 모르는 수수료 기록은 「기타 기록」", () => {
    const items = buildDeliveryRecentActivityItems(
      [
        { id: "a1", created_at: null, action: "store_fee_policy.update", actor_id: null, target_type: "store_fee_policy", target_id: "p1" },
        { id: "a2", created_at: null, action: "store_fee_relief.stop", actor_id: null, target_type: "store_fee_relief", target_id: "r1" },
        { id: "a3", created_at: null, action: "store_cash_order_gate.update", actor_id: null, target_type: "admin_setting", target_id: "store_cash_order_gate" },
        { id: "a4", created_at: null, action: "store_fee_relief.weird", actor_id: null, target_type: "store_fee_relief", target_id: "r1" },
      ],
      {
        storeNames: new Map(),
        orders: new Map(),
        actorLabels: new Map(),
        feePolicyNames: new Map([["p1", "치킨 업종 수수료"]]),
        feeReliefNames: new Map([["r1", "오픈 무료"]]),
      }
    );
    expect(items[0]).toMatchObject({ title: "치킨 업종 수수료", href: "/admin/store-fee-policies?tab=history" });
    expect(items[0].metaKo).toContain("수수료 정책 수정");
    expect(items[1]).toMatchObject({ title: "오픈 무료", href: "/admin/store-fee-reliefs" });
    expect(items[1].metaKo).toContain("수수료 감면 중지");
    expect(items[2].href).toBe("/admin/store-settlements");
    expect(items[2].metaKo).toContain("Cash 부족 시 주문 막기 설정 변경");
    expect(items[3].metaKo).toContain("기타 기록");
  });
});
