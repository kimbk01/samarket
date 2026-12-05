"use client";

import { DibayPendingSpinner } from "@/components/ui/DibaySpinner";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import Link from "next/link";
import { useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { StoreCommerceCartPageShell } from "@/components/stores/cart/StoreCommerceCartPageShell";
import { STORE_GLOBAL_CART_SCROLL_BODY_INNER_CLASS } from "@/lib/stores/store-cart-page-layout";
import { StoreCartTopBar } from "@/components/stores/cart/sections/StoreCartTopBar";
import { useStoreCartBack } from "@/components/stores/cart/use-store-cart-back";
import { useStoreCommerceCartOptional } from "@/contexts/StoreCommerceCartContext";
import { formatMoneyPhp } from "@/lib/utils/format";
import { sortedNonemptyCommerceBuckets } from "@/lib/stores/store-commerce-cart-nav";

/**
 * `/stores/cart` — 통합 장바구니 진입.
 * 담긴 매장이 있으면 해당 매장 카트로 replace, 없으면 빈 장바구니(앱 공통 하단 탭 그대로).
 * 한 매장 장바구니 계약(`store-cart-conflict-meta` — 다른 매장 담기는 충돌 창)이라 「첫 매장」은 사실상 유일한 매장.
 */
export function StoreGlobalCartEntry() {
  const { t } = useI18n();
  const router = useRouter();
  const cart = useStoreCommerceCartOptional();

  const buckets = useMemo(
    () => (cart?.hydrated ? sortedNonemptyCommerceBuckets(cart.listCartBuckets()) : []),
    [cart]
  );
  const cartSlug = buckets[0]?.storeSlug?.trim() ?? "";
  const goCartBack = useStoreCartBack(cartSlug);

  const target = useMemo(() => {
    const first = buckets[0] ?? null;
    const slug = first?.storeSlug?.trim() ?? "";
    if (!slug) return null;
    return `/stores/${encodeURIComponent(slug)}/cart`;
  }, [buckets]);

  useEffect(() => {
    if (!target) return;
    router.replace(target, { scroll: false });
  }, [router, target]);

  if (!cart?.hydrated) {
    return (
      <StoreCommerceCartPageShell
        storeSlug={cartSlug || undefined}
        header={<StoreCartTopBar onBack={goCartBack} />}
        scrollInnerClassName={STORE_GLOBAL_CART_SCROLL_BODY_INNER_CLASS}
      >
        <DibayPendingSpinner layout="inline" />
      </StoreCommerceCartPageShell>
    );
  }

  if (target) {
    return (
      <StoreCommerceCartPageShell
        storeSlug={cartSlug}
        header={<StoreCartTopBar onBack={goCartBack} />}
        scrollInnerClassName={STORE_GLOBAL_CART_SCROLL_BODY_INNER_CLASS}
      >
        <div className="px-4 py-12 text-center sam-text-body text-sam-muted">{t("store_navigating")}</div>
      </StoreCommerceCartPageShell>
    );
  }

  return (
    <StoreCommerceCartPageShell
      header={<StoreCartTopBar onBack={goCartBack} />}
      scrollInnerClassName={STORE_GLOBAL_CART_SCROLL_BODY_INNER_CLASS}
    >
      <div className="px-4 py-10">
        <div className="text-center">
          <p className="sam-text-body-lg font-semibold text-sam-fg">{t("store_cart_empty")}</p>
          <p className="mt-1 sam-text-body text-sam-muted">{t("store_cart_empty_hint")}</p>
        </div>
        <div className="mt-6 flex flex-col items-center gap-3">
          <Link
            href="/stores"
            className="delivery-btn-primary w-auto min-w-[11.5rem] px-6" /* UI-09 X7: 빈 상태 「둘러보기」 = 배달 primary rect (pill·흰 outline 금지) */
          >
            {t("store_browse_stores")}
          </Link>
        </div>
      </div>
    </StoreCommerceCartPageShell>
  );
}
