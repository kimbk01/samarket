/**
 * telRING 채팅 이용 제한 — 순수 규칙 (클라이언트·서버 공용). 조회·저장은 `chat-ban-core.ts`·`admin-chat-ban.ts`.
 */
/** 기간 선택지 (일) — null = 영구 */
export const CHAT_BAN_PERIOD_DAYS = [1, 3, 7, 30] as const;
export type ChatBanPeriod = (typeof CHAT_BAN_PERIOD_DAYS)[number] | "forever";

/** 채팅 이용 제한이 적용되는 방 유형 — 배달 주문은 제외. */
export function chatBanAppliesToRoom(input: { chatDomain: string | null; hasStoreOrderLink: boolean }): boolean {
  if (input.hasStoreOrderLink) return false;
  return input.chatDomain !== "store_order";
}

export function isChatBanPeriod(v: unknown): v is ChatBanPeriod {
  return v === "forever" || (CHAT_BAN_PERIOD_DAYS as readonly unknown[]).includes(v);
}

/** 기간 → 끝 시각 (ISO). 영구 = null. */
export function chatBanEndAt(period: ChatBanPeriod, now: Date = new Date()): string | null {
  if (period === "forever") return null;
  return new Date(now.getTime() + period * 24 * 60 * 60 * 1000).toISOString();
}

/** 행 상태 — 화면 「제한 중 · 끝남 · 해제됨」 */
export function chatBanRowState(
  row: { end_at: string | null; revoked_at: string | null },
  now: Date = new Date()
): "active" | "ended" | "revoked" {
  if (row.revoked_at) return "revoked";
  if (row.end_at && new Date(row.end_at).getTime() <= now.getTime()) return "ended";
  return "active";
}


/**
 * 5단계: 입력창 안내의 제한 끝 시각 — 기기 시간대·앱 언어, 초 없이 (예: 「12월 10일 오후 3:00」·「Dec 10, 3:00 PM」).
 * 잘못된 값이면 빈 문자열(호출부는 날짜 없는 문구로).
 */
export function formatChatBanUntil(iso: string | null | undefined, localeTag: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(localeTag, { month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
}
