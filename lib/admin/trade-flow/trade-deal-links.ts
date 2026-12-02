/**
 * 「거래 내역」 화면 주소·탭 규칙 (클라이언트 안전 — 서버 전용 모듈 import 금지). 재감사 v2 F-2·B-4.
 */
import { withAdminReturnTo } from "@/lib/admin/admin-operation-return-context";
import { adminCmRoomDetailHref } from "@/lib/admin-community-messenger/room-domain-links";
import { isTradeDealTab, type TradeDealTab } from "@/lib/admin/trade-admin/trade-deal-status";
import type { MessageKey } from "@/lib/i18n/messages";

/** 관리자 「완료 확정」 가능 상태 (confirm-buyer API 와 같은 값) */
export const TRADE_DEAL_ADMIN_CONFIRMABLE_FLOWS: readonly string[] = ["seller_marked_done", "dispute"];

/**
 * 관리자 「거래 되돌리기」 가능 상태 — revert API 와 화면 버튼이 같은 목록을 쓴다 (최종 감사 D18).
 * 대화 중·취소 등 여기 없는 상태는 버튼을 보이지 않고 서버도 409.
 */
export const TRADE_DEAL_REVERTABLE_FLOWS: readonly string[] = [
  "seller_marked_done",
  "buyer_confirmed",
  "review_pending",
  "review_completed",
  "archived",
  "dispute",
];

export function isTradeDealRevertable(flow: string | null | undefined): boolean {
  return TRADE_DEAL_REVERTABLE_FLOWS.includes(String(flow ?? "").trim() || "chatting");
}

/**
 * 같은 글의 「다른 거래」가 이 상태면 되돌리기를 막는다 (최종 감사 D4 — 대상 거래만 되돌리므로
 * 다른 거래가 완료 상태면 글 판매 상태와 어긋난다).
 */
export const TRADE_DEAL_REVERT_BLOCKING_SIBLING_FLOWS: readonly string[] = [
  "seller_marked_done",
  "buyer_confirmed",
  "review_pending",
  "review_completed",
  // 재감사: 판매자 완료 뒤 분쟁 중인 다른 거래도 완료 흐름에 있다
  "dispute",
];

/** 「진행 중」 안의 「구매자 확정 대기」 거름 (최종 감사 M3 — 옛 거래 완료 화면 /admin/chats/trade-complete) */
export const TRADE_DEAL_AWAITING_BUYER_STAGE = "awaiting_buyer" as const;
export const TRADE_DEAL_AWAITING_BUYER_FLOWS: readonly string[] = ["seller_marked_done"];
export type TradeDealStage = "" | typeof TRADE_DEAL_AWAITING_BUYER_STAGE;

/** 주소 `stage` → 거름. 옛 주소 `panel=complete` 도 「구매자 확정 대기」 */
export function resolveTradeDealStage(sp: { get(name: string): string | null }): TradeDealStage {
  if (sp.get("stage") === TRADE_DEAL_AWAITING_BUYER_STAGE) return TRADE_DEAL_AWAITING_BUYER_STAGE;
  if (sp.get("panel") === "complete") return TRADE_DEAL_AWAITING_BUYER_STAGE;
  return "";
}

/** 거래 조치(완료 확정·되돌리기) 오류 코드 → 문구 키 (최종 감사 E4 — 영어·DB 원문을 화면에 그대로 쓰지 않는다) */
export const TRADE_DEAL_ACTION_ERROR_KEYS: Readonly<Record<string, MessageKey>> = {
  conflict: "admin_trade_v2_g_err_conflict",
  reason_required: "admin_trade_v2_g_err_reason_required",
  service_role_required: "admin_trade_v2_g_err_server_config",
  review_read_failed: "admin_trade_v2_g_err_review_read",
  review_snapshot_failed: "admin_trade_v2_g_err_review_snapshot",
  review_delete_failed: "admin_trade_v2_g_err_review_delete",
  post_update_failed: "admin_trade_v2_g_err_post_update",
  trade_update_failed: "admin_trade_v2_g_err_trade_update",
  sibling_check_failed: "admin_trade_v2_g_err_trade_update",
  post_read_failed: "admin_trade_v2_g_err_post_read",
  stale_state: "admin_trade_v2_g_err_conflict",
  save_failed: "admin_trade_v2_g_err_trade_update",
};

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

/**
 * 탭: 주소 `tab` 우선 → 옛 주소 `panel=complete`(/admin/chats/trade-complete = 판매자 완료·구매자 미확정 큐)는
 * 「진행 중 › 구매자 확정 대기」(최종 감사 M3) → 거래글 딥링크는 전체 → 진행 중
 */
export function resolveTradeDealTab(sp: { get(name: string): string | null }): TradeDealTab {
  const raw = sp.get("tab");
  if (isTradeDealTab(raw)) return raw;
  if (sp.get("panel") === "complete" || sp.get("stage") === TRADE_DEAL_AWAITING_BUYER_STAGE) return "in_progress";
  if (sp.get("postId") || sp.get("productChatId")) return "all";
  return "in_progress";
}
