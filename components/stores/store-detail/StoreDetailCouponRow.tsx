"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DibayBottomSheet } from "@/components/ui/dibay-overlay/DibayBottomSheet";
import { promptLoginAfterUnauthorized } from "@/lib/auth/require-auth-action";
import {
  claimStoreCoupon,
  countClaimableStoreCoupons,
  fetchStoreClaimableCoupons,
  type StoreDetailClaimableCouponCard,
} from "@/lib/stores/store-detail-claimable-coupons-client";
import { showStoreDetailToast } from "@/lib/stores/store-detail-toast-ui-store";
import { cancelScheduledWhenBrowserIdle, scheduleWhenBrowserIdle } from "@/lib/ui/network-policy";
import { formatMoneyPhp } from "@/lib/utils/format";
import { useRegionViewerUserId } from "@/hooks/useRegionViewerUserId";

function CouponGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M3 8a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-2a2 2 0 0 0 0-4V8Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M14 7v10" stroke="currentColor" strokeWidth="1.8" strokeDasharray="2 2" />
    </svg>
  );
}

/**
 * S22 (2026-12-05) — 매장 상세 공지 줄 아래 「받을 수 있는 쿠폰」 한 줄 + 바텀시트.
 * - 받기 가능 쿠폰 1장 이상일 때만 그린다 (0장 = 아무것도 없음, 자리도 잡지 않음).
 * - `enabled=false`(샘플·판매 차단·요약 로딩 중)이면 부르지 않는다 — 쿠폰을 받아도 주문할 수 없음.
 * - 첫 그림 뒤 유휴 시 1회 조회 (`/api/me/store-coupons/claimable`, 기기 메모리 60초).
 * - 비로그인 「받기」 → 서버 401 → 기존 로그인 창.
 * - 기억은 사용자별(`useRegionViewerUserId`, 새 요청 없음) — 로그인하면 다시 조회 (D13).
 * - 마지막 쿠폰을 받아도 열린 시트는 유지 — 닫은 뒤에 줄이 사라진다 (D14).
 */
export function StoreDetailCouponRow({ storeId, enabled }: { storeId: string; enabled: boolean }) {
  const { t, safeT } = useI18n();
  const [cards, setCards] = useState<StoreDetailClaimableCouponCard[]>([]);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const viewerId = useRegionViewerUserId();
  const userId = viewerId === "guest" ? "" : viewerId;

  useEffect(() => {
    if (!enabled || !storeId) return;
    let cancelled = false;
    const id = scheduleWhenBrowserIdle(() => {
      void fetchStoreClaimableCoupons(storeId, { userId }).then((r) => {
        if (!cancelled && r) setCards(r.cards);
      });
    });
    return () => {
      cancelled = true;
      cancelScheduledWhenBrowserIdle(id);
    };
  }, [enabled, storeId, userId]);

  const onClaim = useCallback(
    async (card: StoreDetailClaimableCouponCard) => {
      if (busyId) return;
      setBusyId(card.campaignId);
      const r = await claimStoreCoupon(card.campaignId, storeId, { userId });
      setBusyId(null);
      if (r.ok) {
        setCards((prev) => prev.map((c) => (c.campaignId === card.campaignId ? { ...c, detailState: "held" } : c)));
        showStoreDetailToast(storeId, t("store_detail_coupon_claim_done"));
        return;
      }
      if (r.status === 401) {
        setOpen(false);
        const next = typeof window !== "undefined" ? `${window.location.pathname}${window.location.search}` : undefined;
        promptLoginAfterUnauthorized("delivery_order", next);
        return;
      }
      showStoreDetailToast(storeId, t("store_detail_coupon_claim_failed"));
    },
    [busyId, storeId, t, userId]
  );

  const claimable = countClaimableStoreCoupons(cards);
  if (!enabled || (claimable === 0 && !open)) return null;
  const lead = cards.find((c) => c.detailState === "claim") ?? null;
  const leadBenefit = lead?.benefitLabel ? safeT("store_coupon_face_benefit", { vars: { amount: lead.benefitLabel } }) : "";

  return (
    <>
      {claimable > 0 ? (
        <div className="delivery-ui border-b border-[color:var(--delivery-border)] bg-white px-4 py-3" data-store-detail-coupon-row>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex min-h-[48px] w-full touch-manipulation items-center gap-2.5 rounded-ui-rect border border-[color:var(--delivery-border)] bg-white px-3 py-2.5 text-left active:bg-[color:var(--delivery-primary-soft)]"
          >
            <span className="shrink-0 text-[color:var(--delivery-primary)]">
              <CouponGlyph />
            </span>
            <p className="min-w-0 flex-1 line-clamp-1 text-[14px] font-bold leading-snug text-sam-fg">
              {t("store_detail_coupon_row_count", { count: claimable })}
              {leadBenefit ? <span className="font-semibold text-sam-muted"> · {leadBenefit}</span> : null}
            </p>
            <span className="shrink-0 rounded-ui-rect bg-[color:var(--delivery-primary)] px-3 py-1.5 text-[13px] font-bold text-white">
              {t("store_detail_coupon_row_claim")}
            </span>
          </button>
        </div>
      ) : null}
      <DibayBottomSheet open={open} onClose={() => setOpen(false)} title={t("store_detail_coupon_sheet_title")}>
        <ul className="flex flex-col gap-2 pb-2" data-store-detail-coupon-sheet>
          {cards
            .filter((c) => c.detailState !== "hidden")
            .map((c) => {
              const benefit = c.benefitLabel ? safeT("store_coupon_face_benefit", { vars: { amount: c.benefitLabel } }) : "";
              const meta = [
                c.minOrderPhp != null ? `${t("store_coupon_min_order")} ${formatMoneyPhp(c.minOrderPhp)}` : "",
                c.validUntilLabel ? safeT("store_coupon_face_valid_until", { vars: { date: c.validUntilLabel } }) : "",
              ]
                .filter(Boolean)
                .join(" · ");
              return (
                <li
                  key={c.campaignId}
                  className="flex items-center gap-3 rounded-ui-rect border border-sam-border bg-sam-surface p-3"
                  data-store-detail-coupon-card={c.detailState}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[16px] font-bold text-[color:var(--delivery-primary)]">{benefit}</p>
                    {c.title && !c.titleIsCustomerOpaque ? (
                      <p className="mt-0.5 truncate text-[13px] font-semibold text-sam-fg">{c.title}</p>
                    ) : null}
                    {meta ? <p className="mt-0.5 text-[12px] text-sam-muted">{meta}</p> : null}
                  </div>
                  {c.detailState === "claim" ? (
                    <button
                      type="button"
                      disabled={busyId != null}
                      onClick={() => void onClaim(c)}
                      className="shrink-0 rounded-ui-rect bg-[color:var(--delivery-primary)] px-3 py-2 text-[13px] font-bold text-white disabled:opacity-60"
                      data-store-detail-coupon-claim={c.campaignId}
                    >
                      {t("store_detail_coupon_row_claim")}
                    </button>
                  ) : (
                    <span className="shrink-0 text-[13px] font-semibold text-sam-muted">
                      {c.detailState === "held" ? t("store_detail_coupon_claimed") : t("store_coupon_unusable")}
                    </span>
                  )}
                </li>
              );
            })}
        </ul>
      </DibayBottomSheet>
    </>
  );
}
