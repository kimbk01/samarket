/**
 * 주문이 끝나 대화가 닫히는 주문 상태 — 앱 전송 검사(`assert-messenger-room-send-allowed.ts`)와
 * 어드민 「대화 가능 여부」·목록 「대화 닫힘」이 같은 집합을 읽는다 (단일 원본). Client-safe.
 */
export const STORE_ORDER_CHAT_CLOSED_STATUSES: ReadonlySet<string> = new Set([
  "completed",
  "cancelled",
  "COMPLETED",
  "CANCELLED",
  "Completed",
  "Cancelled",
]);
