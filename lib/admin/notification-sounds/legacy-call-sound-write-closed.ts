/**
 * 어드민 알림음 4단계 (docs/audit/admin-notifications-stage4-call-ring-design-2026-12-03.md 결정표 「옛 쓰기 API」) —
 * 옛 통화 소리 표(`admin_messenger_call_sound_settings`) 쓰기 닫음. 쓰기 경로는 어드민 SSOT
 * (`/api/admin/notification-sound-ssot`) 하나(잠금 문서 3번). 표는 지우지 않는다(잠금 문서 1번 DROP 금지) — 읽기 GET 유지.
 * route 는 관리자 확인 뒤 410 만 돌려준다(감사 ratchet 의 「410 퇴역 route」 형태 — 쓰기가 없어 감사 대상 아님).
 */
export const LEGACY_CALL_SOUND_WRITE_CLOSED_ERROR = "legacy_call_sound_write_closed" as const;

export const LEGACY_CALL_SOUND_WRITE_CLOSED_BODY = {
  ok: false,
  error: LEGACY_CALL_SOUND_WRITE_CLOSED_ERROR,
  write_api: "/api/admin/notification-sound-ssot",
} as const;
