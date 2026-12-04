/**
 * 주문 한 건의 메신저 방 id 조회(읽기 전용). 마무리 R1: 주문 채팅 목록 함수(listAdminStoreOrderChats · RPC
 * `admin_store_order_chats_page`)는 9단계에서 지운 목록 route 만 써서 삭제 — 남은 화면은 주문 한 건 채팅 보기뿐.
 */
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { lookupStoreOrderMessengerRoomReadOnly } from "@/lib/admin-delivery-orders/store-order-room-lookup";

function trim(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Lookup-only: resolve CM room id for an order. Never creates.
 * R1-B C-7: FK 가 비면 주문 키(identity → direct_key)로 조회만 한다.
 */
export async function lookupAdminStoreOrderMessengerRoomId(
  orderId: string
): Promise<string | null> {
  const id = trim(orderId);
  if (!id) return null;
  const sb = getSupabaseServer();
  const { data, error } = await (sb as any)
    .from("store_orders")
    .select("community_messenger_room_id")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const linked = trim((data as { community_messenger_room_id?: string | null } | null)?.community_messenger_room_id);
  if (linked) return linked;
  if (!data) return null;
  const found = await lookupStoreOrderMessengerRoomReadOnly(sb as any, id, null);
  return found.roomId;
}
