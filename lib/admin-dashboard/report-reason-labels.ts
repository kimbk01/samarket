import { translate, type MessageKey } from "@/lib/i18n/messages";

/** 신고 사유 코드 → 화면 언어 키 — 어드민 화면은 이 키로 그린다 (같은 코드·같은 뜻) */
export const ADMIN_DASHBOARD_REPORT_REASON_LABEL_KEYS: Record<string, MessageKey> = {
  spam: "admin_dashboard_report_reason_spam",
  inappropriate: "admin_dashboard_report_reason_inappropriate",
  scam: "admin_dashboard_report_reason_scam",
  fraud: "admin_dashboard_report_reason_fraud",
  harassment: "admin_dashboard_report_reason_harassment",
  fake_listing: "admin_dashboard_report_reason_fake_listing",
  other: "admin_dashboard_report_reason_other",
  prohibited_item: "admin_dashboard_report_reason_prohibited_item",
  professional_seller: "admin_dashboard_report_reason_professional_seller",
  wrong_service: "admin_dashboard_report_reason_wrong_service",
  inappropriate_behavior: "admin_dashboard_report_reason_inappropriate_behavior",
};

/**
 * Sync with getReportsFromDb REASON_LABELS (server-safe; that module is use client).
 * 서버 응답·최근 활동의 한국어 사유 이름 — 문구 원본은 위 키 하나 (S7 · 어드민 감사 7단계).
 */
export const ADMIN_DASHBOARD_REPORT_REASON_LABELS: Record<string, string> = Object.fromEntries(
  Object.entries(ADMIN_DASHBOARD_REPORT_REASON_LABEL_KEYS).map(([code, key]) => [code, translate("ko", key)])
);
