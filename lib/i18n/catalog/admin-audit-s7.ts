/** 어드민 감사 7단계 1부 (화면 통일 표준 부품 — S5 공용 결과 안내, 2026-12-04) · 마무리 R1 공용 토스트 안내 */
export const adminAuditS7Messages = {
  ko: {
    admin_toast_region: "결과 안내",
    /** 마무리 R1 — 피드 배너 승인: 자리가 차서 승인 안 됨, 신청·보류 포인트 그대로 (FB-P09 holdKept) */
    ads_console_feed_approve_hold_kept: "자리가 다 차서 승인하지 못했어요. 신청은 승인 대기로 남고 보류 포인트는 그대로예요.",
  },
  en: {
    admin_toast_region: "Notifications",
    ads_console_feed_approve_hold_kept: "No slot left, so it wasn't approved. The request stays pending and the held points are unchanged.",
  },
} as const;
