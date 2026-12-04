/**
 * 어드민 감사 5단계 A 묶음 (배달·매장 관리 빈칸) — 화면 구조 계약.
 * G1 매장 배너·공지 탭 · G2 로고·사진 지우기·카카오·웹사이트 · G3 문의 종료·관리자 답변 · G4 미납 기준 문구 ·
 * G10 주문 상세 ↔ 재무 돈 흐름 링크(권한 없으면 숨김) · 사장님 알림 설정 읽기 전용 · PR1 쿠폰 정지 문구(결정 5).
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { translate } from "@/lib/i18n/messages";
import { mapAuditAction } from "@/lib/admin-business/store-audit-action-labels";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("G1 매장 상세 「배너·공지」 탭", () => {
  const page = src("components/admin/business/AdminBusinessDetailPage.tsx");
  it("탭 목록에 content 탭 · 패널 연결", () => {
    expect(page).toMatch(/\{\s*id:\s*"content",\s*labelKey:\s*"admin_s5a_store_tab_content"\s*\}/);
    expect(page).toContain("<AdminStoreBannersNoticesPanel");
  });
  it("패널: 관리자 API(banners·notices) · 숨김/다시 보이기/삭제 모두 쓰기 가드(business) + 사유 확인창", () => {
    const panel = src("components/admin/business/AdminStoreBannersNoticesPanel.tsx");
    expect(panel).toContain('useAdminWriteGuard("/admin/business")');
    expect(panel).toContain("/banners");
    expect(panel).toContain("/notices");
    expect(panel).toContain('method: op === "delete" ? "DELETE" : "PATCH"');
    expect(panel).toContain("confirmAdminAction");
    // 재감사 v2 §6-11 S6: 누를 때 막기(guard()) 대신 꺼진 버튼 + 이유, 핸들러는 조용한 확인
    expect(panel).toContain("if (!writeGuard.allowed) return;");
    expect(panel).toContain('guardPath="/admin/business"');
    expect(panel).not.toContain(".guard()");
  });
});

describe("G2 로고·사진·카카오·웹사이트", () => {
  it("기본 정보 탭에 로고·사진 지우기 편집기 (set_store_media · 쓰기 가드)", () => {
    const page = src("components/admin/business/AdminBusinessDetailPage.tsx");
    expect(page).toContain("<AdminBusinessCcMediaEditor");
    const editors = src("components/admin/business/AdminBusinessCcManageEditors.tsx");
    expect(editors).toContain('action: "set_store_media"');
    expect(editors).toContain('useAdminWriteGuard("/admin/business")');
  });
  it("연락처 편집기가 kakao_id·website_url 을 보낸다", () => {
    const editors = src("components/admin/business/AdminBusinessCcManageEditors.tsx");
    expect(editors).toMatch(/kakao_id:\s*kakaoId/);
    expect(editors).toMatch(/website_url:\s*websiteUrl/);
  });
});

describe("G3 매장 문의 화면 — 종료·관리자 답변", () => {
  const page = src("components/admin/stores/AdminStoreInquiriesPage.tsx");
  it("PATCH /api/admin/store-inquiries/[id] · 쓰기 가드(business) · 사유", () => {
    expect(page).toContain("/api/admin/store-inquiries/${encodeURIComponent(");
    expect(page).toContain('useAdminWriteGuard("/admin/business")');
    expect(page).toContain('action: "close"');
    expect(page).toContain('action: "answer"');
    expect(page).toContain("confirmAdminAction");
  });
  it("답변한 사람 구분 표시 (관리자 답변 / 사장님 답변)", () => {
    expect(page).toContain("answered_by_role");
    expect(page).toContain("admin_s5a_inquiry_answered_by_admin");
    expect(page).toContain("admin_s5a_inquiry_answered_by_owner");
  });
});

describe("G4 미납 화면 기준 문구 = 미납만", () => {
  it("매장 지정 때 「이 매장의 미납」 (예전 「이 매장 전 상태」 아님)", () => {
    const view = src("components/finance/AdminFinanceOutstandingView.tsx");
    expect(view).toContain("admin_s5a_finance_outstanding_of_this_store");
    expect(view).not.toContain("admin_finance_all_statuses_of_this_store");
  });
});

describe("G10 주문 상세 ↔ 재무 돈 흐름", () => {
  it("주문 상세 → 재무 돈 흐름 (재무 화면을 못 열면 숨김)", () => {
    const v = src("components/admin/store-orders/AdminOrderDetailView.tsx");
    expect(v).toContain('useCanOpenAdminRoute("/admin/finance")');
    expect(v).toMatch(/href:\s*financeOrderHref\(o\.id\)[\s\S]{0,120}show:\s*canOpenFinance/);
  });
  it("재무 돈 흐름 → 주문 상세 (주문 화면을 못 열면 숨김)", () => {
    const v = src("components/finance/AdminFinanceOrderDetailView.tsx");
    expect(v).toContain('useCanOpenAdminRoute("/admin/stores/orders")');
    expect(v).toContain("/admin/stores/orders/${encodeURIComponent(orderId)}");
    expect(v).toMatch(/\{canOpenOrder && orderId \?/);
  });
});

describe("사장님 알림 설정 — 매장 상세 읽기 전용 칸", () => {
  it("기본 정보 탭 카드 · 관리자 GET 만 (쓰기 없음)", () => {
    const page = src("components/admin/business/AdminBusinessDetailPage.tsx");
    expect(page).toContain("<AdminStoreOwnerNotificationSettingsCard");
    const card = src("components/admin/business/AdminStoreOwnerNotificationSettingsCard.tsx");
    expect(card).toContain("/owner-notification-settings");
    expect(card).not.toMatch(/method:\s*"(PATCH|POST|PUT|DELETE)"/);
  });
});

describe("PR1 쿠폰 정지 확인 문구 = 코드 동작 (결정 5)", () => {
  it("한국어·영어 문구", () => {
    expect(translate("ko", "admin_s5a_coupon_pause_desc")).toBe("새 발급이 멈춥니다. 이미 받은 쿠폰은 쓸 수 있습니다");
    expect(translate("en", "admin_s5a_coupon_pause_desc")).not.toBe("admin_s5a_coupon_pause_desc");
    expect(translate("ko", "admin_s5a_coupon_resume_desc")).toBe("새 발급을 다시 시작합니다");
  });
  it("쿠폰 상세 확인창이 새 키를 쓴다 (예전 「발급·사용이 멈춥니다」 키 아님)", () => {
    const d = src("components/admin/stores/AdminStoreCouponControlDetail.tsx");
    expect(d).toContain('t("admin_s5a_coupon_pause_desc")');
    expect(d).toContain('t("admin_s5a_coupon_resume_desc")');
    expect(d).not.toContain("admin_stores_new_issuing_and_use_stop_while");
    expect(d).not.toContain("admin_stores_issuing_and_use_resume");
  });
});

describe("새 매장 기록 종류 이름표", () => {
  it.each([
    "store.set_store_media",
    "store.banner_hide",
    "store.banner_show",
    "store.banner_delete",
    "store.notice_hide",
    "store.notice_show",
    "store.notice_delete",
    "store.inquiry_close",
    "store.inquiry_admin_answer",
  ])("%s", (a) => {
    expect(mapAuditAction(a, true)).not.toBe(translate("ko", "admin_dfb_audit_other_record"));
  });
});
