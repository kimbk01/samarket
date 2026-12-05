import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { CHAT_ROOM_ID_IN_CHUNK_SIZE, chunkIds } from "@/lib/chats/chat-list-limits";
import { getBuyerManageTabId } from "@/lib/mypage/buyer-manage-tabs";
import { loadPurchaseHistoryRows } from "@/lib/mypage/trade-history-load-server";

type Sb = SupabaseClient<any>;

/**
 * 구매 「거래중」 개수 — 구매 내역 화면(`/api/my/purchases` + `getBuyerManageTabId`)과 같은 행·같은 규칙.
 * 다른 점은 거래 상태 맞추기(쓰기)를 돌리지 않는 것뿐(숫자만 읽는 곳 — 부수효과 금지).
 * 후기는 「거래중」 후보 행만 묻는다(후기가 있으면 구매완료 — 같은 규칙).
 */
export async function countPurchaseTradingServer(sb: Sb, userId: string): Promise<number> {
  const { rows } = await loadPurchaseHistoryRows(sb, userId, { skipReconcile: true });
  const candidates = rows.filter(
    (r) =>
      getBuyerManageTabId(
        { tradeFlowStatus: String(r.trade_flow_status ?? "chatting"), status: "", soldBuyerId: null, hasBuyerReview: false } as Parameters<typeof getBuyerManageTabId>[0],
        userId
      ) === "trading"
  );
  if (candidates.length === 0) return 0;
  const reviewed = new Set<string>();
  for (const ids of chunkIds(
    candidates.map((r) => String(r.id ?? "")).filter(Boolean),
    CHAT_ROOM_ID_IN_CHUNK_SIZE
  )) {
    const { data, error } = await sb
      .from("transaction_reviews")
      .select("room_id")
      .eq("reviewer_id", userId)
      .eq("role_type", "buyer_to_seller")
      .in("room_id", ids);
    if (error) throw new Error(error.message);
    for (const x of (data ?? []) as { room_id: string | null }[]) if (x.room_id) reviewed.add(String(x.room_id));
  }
  return candidates.filter((r) => !reviewed.has(String(r.id ?? ""))).length;
}

/**
 * 받은 친구 요청(대기) 개수 — 메신저 친구 요청 목록의 받은 요청(`addressee = 나`·`pending`)과 같은 조건, 개수만.
 * (통화·메신저 서비스 파일은 통화 코드가 함께 있어 import 하지 않는다 — 통화 변경 규정)
 */
export async function countIncomingFriendRequestsServer(sb: Sb, userId: string): Promise<number> {
  const { count, error } = await sb
    .from("community_friend_requests")
    .select("id", { count: "exact", head: true })
    .eq("addressee_id", userId)
    .eq("status", "pending");
  if (error) throw new Error(error.message);
  return count ?? 0;
}
