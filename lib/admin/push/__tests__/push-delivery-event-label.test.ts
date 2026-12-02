import { describe, expect, it } from "vitest";
import { adminNotifS1SoundsMessages } from "@/lib/i18n/catalog/admin-notif-s1-sounds";
import { ADMIN_RECIPIENT_NOTIFICATION_TYPES } from "@/lib/admin/notifications/admin-notification-kinds";
import { PUSH_DELIVERY_EVENT_LABEL_KEYS, pushDeliveryEventLabel } from "../push-delivery-event-label";

/** 운영 DB notification_deliveries 최근 30일 event_type 실제 값 (2026-12-02 조회). */
const PROD_EVENT_TYPES_2026_12_02 = [
  "call_ringing", "call_end", "call_answered_elsewhere", "chat_message", "group_message", "missed_call",
  "admin_notice", "call_reject", "call_cancel", "call_missed_terminal", "community_activity", "order_status",
  "request_budget_alert", "trade_status", "trade_message", "support_customer_replied",
  "settlement_commission_review", "support_admin_replied", "support_case_resolved",
];

describe("푸시 기기 — 최근 푸시 알림 이름", () => {
  it("운영 실제 종류·시험 푸시·관리자 수신 종류는 모두 이름이 있다 (개발 코드 노출 없음)", () => {
    for (const t of [...PROD_EVENT_TYPES_2026_12_02, "admin_test", ...ADMIN_RECIPIENT_NOTIFICATION_TYPES]) {
      const l = pushDeliveryEventLabel(t);
      expect(l.known, t).toBe(true);
      const ko = "item" in l ? l.item.ko : adminNotifS1SoundsMessages.ko[l.key as keyof typeof adminNotifS1SoundsMessages.ko];
      const en = "item" in l ? l.item.en : adminNotifS1SoundsMessages.en[l.key as keyof typeof adminNotifS1SoundsMessages.en];
      expect(ko, t).toBeTruthy();
      expect(en, t).toBeTruthy();
      expect(ko).not.toContain("_");
    }
  });

  it("알림 항목표의 한 항목에만 맞는 종류는 자동 알림 현황과 같은 이름 (관리자 수신은 관리자 항목)", () => {
    expect(pushDeliveryEventLabel("missed_call")).toEqual({ known: true, item: { ko: "부재중 통화", en: expect.any(String) } });
    const admin = pushDeliveryEventLabel("support_customer_replied");
    expect("item" in admin && admin.item.ko).toBe("고객센터 고객 답글 (담당 관리자)");
    // 여러 항목이 같은 푸시 종류 → 표 이름
    expect(pushDeliveryEventLabel("chat_message")).toEqual({ known: true, key: "admin_notif_snd_push_ev_chat_message" });
  });

  it("모르는 값은 「목록에 없는 알림」 + 원문, 빈 값은 원문 없음", () => {
    expect(pushDeliveryEventLabel("new_kind_x")).toEqual({ known: false, key: "admin_notif_snd_push_ev_unlisted", raw: "new_kind_x" });
    expect(pushDeliveryEventLabel(null)).toEqual({ known: false, key: "admin_notif_snd_push_ev_unlisted", raw: null });
  });

  it("이름 표의 모든 키가 카탈로그 ko·en 에 있다", () => {
    for (const key of Object.values(PUSH_DELIVERY_EVENT_LABEL_KEYS)) {
      expect(key in adminNotifS1SoundsMessages.ko).toBe(true);
      expect(key in adminNotifS1SoundsMessages.en).toBe(true);
    }
  });
});
