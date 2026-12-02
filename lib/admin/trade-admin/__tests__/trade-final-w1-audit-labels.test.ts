/**
 * 최종 감사 W1 — 운영 기록 조치 이름 1벌 (D10·U2) · 회원 탈퇴 자동 숨김 · 거래·후기 링크 (E9).
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import {
  tradeAuditActionKnown,
  tradeAuditActionLabel,
  tradeAuditReasonText,
  tradeAuditTargetHref,
} from "@/lib/admin/trade-admin/trade-audit-action-labels";
import * as auditPage from "@/components/admin/trade/audit/TradeAuditPage";

const ko = (k: MessageKey, vars?: Record<string, string | number>) => translate("ko", k, vars);
const en = (k: MessageKey, vars?: Record<string, string | number>) => translate("en", k, vars);

describe("D10 조치 이름 — 새 이름·예전 이름·예전 거래글 API 모두", () => {
  it.each([
    "trade_post.sale_stage_inquiry",
    "trade_post.sale_stage_reserved",
    "trade_post.sale_stage_completed",
    "trade_post.sale_stage_active",
    "trade_post.sale_stage_sold",
    "post.hide",
    "post.restore",
    "post.mark_sold",
    "post.status.active",
    "post.status.reserved",
    "transaction_review.delete_by_trade_revert",
  ])("%s → 「기타」가 아닌 이름 (운영 기록 화면 = 상세 조치 기록)", (action) => {
    const fromLib = tradeAuditActionKnown(ko, action);
    expect(fromLib).toBeTruthy();
    expect(fromLib).not.toBe(ko("admin_trade_audit_act_other"));
    // 운영 기록 화면이 내보내는 함수 = 같은 함수
    expect(auditPage.tradeAuditActionKnown(ko, action)).toBe(fromLib);
  });
  it("예전 이름과 새 이름이 같은 문구 (sale_stage_active = inquiry · sold = completed) · post.restore = 숨김 해제", () => {
    expect(tradeAuditActionLabel(ko, "trade_post.sale_stage_active")).toBe(tradeAuditActionLabel(ko, "trade_post.sale_stage_inquiry"));
    expect(tradeAuditActionLabel(ko, "trade_post.sale_stage_sold")).toBe(tradeAuditActionLabel(ko, "trade_post.sale_stage_completed"));
    expect(tradeAuditActionLabel(ko, "post.restore")).toBe(tradeAuditActionLabel(ko, "trade_post.unhide"));
  });
  it("상세 「조치 기록」 탭이 자기 표를 따로 두지 않는다 (구조 확인)", () => {
    const src = readFileSync("components/admin/trade/posts/TradePostDetailPage.tsx", "utf8");
    expect(src).toContain('from "@/lib/admin/trade-admin/trade-audit-action-labels"');
    expect(src).not.toContain("AUDIT_ACTION_KO");
  });
});

describe("회원 탈퇴 자동 숨김 (DB 트리거 · actor_type=system · source=member_withdraw)", () => {
  const row = {
    actor_type: "system",
    action: "trade_post.hide",
    after_json: { moderation_state: "admin_hidden", reason: "판매자 탈퇴", source: "member_withdraw" },
  };
  it("조치 이름 = 판매자 탈퇴로 숨김 · 사유 = 화면 언어 「판매자 탈퇴」", () => {
    expect(tradeAuditActionLabel(ko, row.action, row)).toBe(ko("admin_trade_f_audit_act_member_withdraw_hide"));
    expect(tradeAuditReasonText(ko, row)).toBe("판매자 탈퇴");
    expect(tradeAuditReasonText(en, row)).toBe(en("admin_trade_f_audit_reason_member_withdraw"));
    expect(tradeAuditReasonText(en, row)).not.toMatch(/[가-힣]/);
  });
  it("관리자 숨김은 그대로 「거래글 숨김」 + 기록 사유", () => {
    const admin = { actor_type: "admin", action: "trade_post.hide", after_json: { reason: "사기 의심" } };
    expect(tradeAuditActionLabel(ko, admin.action, admin)).toBe(ko("admin_trade_audit_act_post_hide"));
    expect(tradeAuditReasonText(ko, admin)).toBe("사기 의심");
  });
});

describe("E9 대상 링크", () => {
  it("거래 채팅 → 거래 내역(productChatId) · 후기 → 후기 상세", () => {
    expect(tradeAuditTargetHref("product_chat", "pc-1", null)).toBe("/admin/trade-flow?productChatId=pc-1");
    expect(tradeAuditTargetHref("transaction_review", "rv-1", null)).toBe("/admin/reviews/rv-1");
    expect(tradeAuditTargetHref("trade_post", "p-1", null)).toBe("/admin/products/p-1");
    expect(tradeAuditTargetHref("product_chat", "", null)).toBeNull();
  });
});
