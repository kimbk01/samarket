import { redirect } from "next/navigation";
import { CustomerCommerceHubPage } from "@/components/orders/customer-commerce/CustomerCommerceHubPage";
import { GuestIntroPanelGate } from "@/components/auth/GuestIntroPanelGate";
import { parseStoreOrdersHubFilter } from "@/lib/delivery/customer/store-orders-hub-filter";
import { buyerStoreOrdersRedirectForLegacyQuery } from "@/lib/delivery/customer/buyer-store-order-routes";

type ActivitySearchParams = {
  tab?: string | string[];
  expand?: string | string[];
  orderFilter?: string | string[];
};

function firstQueryString(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) return v[0];
  return v;
}

/**
 * 쿠폰·상품권 함(`?tab=coupons|gifts`)만 이 화면 — 비회원은 소개 패널(비회원 둘러보기 계약 2026-12-01).
 * 주문 내역(`tab` 없음·`orders`)은 정본 `/mypage/store-orders` 로 (디픽 S6 · 충돌 C-4).
 */
export default async function DeliveryActivityPage({ searchParams }: { searchParams: Promise<ActivitySearchParams> }) {
  const sp = await searchParams;
  const tab = firstQueryString(sp.tab)?.trim().toLowerCase();
  if (tab !== "coupons" && tab !== "gifts") {
    const rawFilter = firstQueryString(sp.orderFilter);
    redirect(
      buyerStoreOrdersRedirectForLegacyQuery({
        expand: firstQueryString(sp.expand),
        orderFilter: rawFilter ? parseStoreOrdersHubFilter(rawFilter) : null,
      })
    );
  }
  return (
    <GuestIntroPanelGate surface="orders" source="orders-activity-page">
      <CustomerCommerceHubPage legacyAlias="activity" />
    </GuestIntroPanelGate>
  );
}
