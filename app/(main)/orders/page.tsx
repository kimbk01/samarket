import { redirect } from "next/navigation";
import { parseRoomId } from "@/lib/validate-params";
import { parseStoreOrdersHubFilter } from "@/lib/delivery/customer/store-orders-hub-filter";
import {
  BUYER_STORE_ORDERS_LIST_PATH,
  buyerStoreOrdersRedirectForLegacyQuery,
} from "@/lib/delivery/customer/buyer-store-order-routes";

function firstQueryString(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) return v[0];
  return v;
}

type OrdersSearchParams = {
  tab?: string | string[];
  room?: string | string[];
  review?: string | string[];
  expand?: string | string[];
  orderFilter?: string | string[];
};

/**
 * 옛 구매자 주문 허브 주소 — 정본은 내정보 주문 내역 (디픽 S6 · 충돌 C-4 · 2026-12-05).
 * - `tab=chat&room=` 딥링크 → 채팅방 (그대로) · `tab=purchases` → 거래 구매 내역 (그대로)
 * - `expand=` → `/mypage/store-orders/{id}` · 그 외 → `/mypage/store-orders` (+ `orderFilter` → `?tab=`)
 * 이미 보낸 알림·푸시(DB 에 `/orders?expand=` 저장)도 이 redirect 로 새 상세에 도착한다.
 */
export default async function OrdersPage({ searchParams }: { searchParams: Promise<OrdersSearchParams> }) {
  const sp = await searchParams;
  const tab = firstQueryString(sp.tab)?.trim().toLowerCase();
  if (tab === "chat") {
    const roomId = parseRoomId(firstQueryString(sp.room) ?? "");
    if (roomId) {
      const p = new URLSearchParams();
      /** 배달·매장 주문 채팅 = 통합 `chat_rooms` — 부트스트랩 메시지 갈래 힌트 */
      p.set("source", "chat_room");
      if (firstQueryString(sp.review) === "1") p.set("review", "1");
      return redirect(`/chats/${encodeURIComponent(roomId)}?${p.toString()}`);
    }
    return redirect(BUYER_STORE_ORDERS_LIST_PATH);
  }

  if (tab === "purchases") {
    return redirect("/mypage/trade");
  }

  const rawFilter = firstQueryString(sp.orderFilter);
  return redirect(
    buyerStoreOrdersRedirectForLegacyQuery({
      expand: firstQueryString(sp.expand),
      orderFilter: rawFilter ? parseStoreOrdersHubFilter(rawFilter) : null,
    })
  );
}
