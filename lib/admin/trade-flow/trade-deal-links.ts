/**
 * 「거래 내역」 화면 주소·탭 규칙 (클라이언트 안전 — 서버 전용 모듈 import 금지). 재감사 v2 F-2·B-4.
 */
import { withAdminReturnTo } from "@/lib/admin/admin-operation-return-context";
import { adminCmRoomDetailHref } from "@/lib/admin-community-messenger/room-domain-links";
import { isTradeDealTab, type TradeDealTab } from "@/lib/admin/trade-admin/trade-deal-status";

/** 관리자 「완료 확정」 가능 상태 (confirm-buyer API 와 같은 값) */
export const TRADE_DEAL_ADMIN_CONFIRMABLE_FLOWS: readonly string[] = ["seller_marked_done", "dispute"];

/** 거래 → 관리자 채팅방 상세. 메신저 방 번호가 있으면 그 방, 없으면 거래방 번호(레거시 상세가 메신저 방을 찾아 보낸다). */
export function adminTradeDealChatHref(row: { id: string; messengerRoomId: string | null }, returnTo: string): string {
  return row.messengerRoomId
    ? adminCmRoomDetailHref(row.messengerRoomId, returnTo)
    : withAdminReturnTo(`/admin/chats/${encodeURIComponent(row.id)}`, returnTo);
}

/**
 * 거래 → 거래 신고 › 거래 채팅 탭 (채팅 신고 큐 domain=trade, 전체 상태, 이 방만).
 * 구매자 문제 신고 = reports target_type chat_room, room_id = product_chats.id — 「거래글」 탭(product·post·user)에는 나오지 않는다.
 */
export function adminTradeDealReportsHref(row: { id: string; reportTargetId?: string | null }): string {
  const target = row.reportTargetId || row.id;
  return `/admin/trade/reports?scope=chat&status=all&target=${encodeURIComponent(target)}`;
}

/** 탭: 주소 `tab` 우선 → 옛 주소 `panel=complete`(/admin/chats/trade-complete) 는 완료 → 거래글 딥링크는 전체 → 진행 중 */
export function resolveTradeDealTab(sp: { get(name: string): string | null }): TradeDealTab {
  const raw = sp.get("tab");
  if (isTradeDealTab(raw)) return raw;
  if (sp.get("panel") === "complete") return "completed";
  if (sp.get("postId") || sp.get("productChatId")) return "all";
  return "in_progress";
}
