/**
 * 어드민 감사 5단계 A 묶음 후속 (2026-12-03):
 * ① 재무 관제 미납 숫자 = 미납 화면과 같은 정의(store_commission_ledger_page · p_state=outstanding) · 요청 수 그대로
 * ② 새 오류 코드 화면 문구 (media_remove_only · already_answered · status_changed)
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";

vi.mock("@/lib/finance/today-summary/load-finance-today-summary", () => ({
  loadFinanceTodaySummary: async () => ({ day: "2026-12-03", cashInMinor: 0, cashOutMinor: 0, coinEarned: 0, coinConverted: 0, unavailable: false }),
}));
vi.mock("@/lib/stores/commission/load-store-commission-ledger", async (orig) => {
  const actual = await orig<Record<string, unknown>>();
  return { ...actual, loadStorePlatformPayable: async () => null };
});
const requireAdminPermission = vi.fn();
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: (...a: unknown[]) => requireAdminPermission(...a),
}));

/** 목록 조회는 빈 결과 · RPC 는 이름별 결과 (옛 미납 합계 함수는 다른 숫자를 돌려 정의 차이를 드러낸다) */

beforeEach(() => vi.clearAllMocks());

// ① 재무 관제 미납 시험은 호출처 없던 `finance-control-plane` 삭제와 함께 뺐다 (어드민 재감사 v2 §7 · 2026-12-04)

describe("② 새 오류 코드 화면 문구", () => {
  const GENERIC_KO = adminOperatorErrorMessage("some_unknown_code", true);
  const GENERIC_EN = adminOperatorErrorMessage("some_unknown_code", false);
  it.each(["media_remove_only", "media_fields_required", "already_answered", "status_changed"])("%s", (code) => {
    expect(adminOperatorErrorMessage(code, true)).not.toBe(GENERIC_KO);
    expect(adminOperatorErrorMessage(code, false)).not.toBe(GENERIC_EN);
  });
});
