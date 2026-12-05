"use client";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatMoneyPhp } from "@/lib/utils/format";
import { STORE_DETAIL_GUTTER } from "@/lib/stores/store-detail-ui";

/**
 * 매장 상세 배달 안내 띠 — `StoreDetailStorefrontPanel` 이 쓴다.
 * 디픽 S13(2026-12-05): 호출처 0 이던 `StoreDetailCommerceMetrics`·`StoreDetailCommerceStrip`·`StoreDetailInquiryActions` 삭제.
 */
export function StoreDetailPromoBanner({
  freeOverPhp,
  customText,
  embedded,
}: {
  freeOverPhp: number | null;
  customText: string;
  embedded?: boolean;
}) {
  const { t } = useI18n();
  const line =
    customText.trim() ||
    (freeOverPhp != null && freeOverPhp > 0
      ? t("store_free_delivery_threshold_line", { amount: formatMoneyPhp(freeOverPhp) })
      : "");
  if (!line) return null;
  const boxClass =
    "flex items-start gap-2.5 rounded-ui-rect border border-amber-200 bg-amber-50 px-3.5 py-3 sam-text-body-secondary font-normal leading-snug text-amber-950 shadow-sm";
  return (
    <div className={embedded ? `mt-3 ${boxClass}` : `${STORE_DETAIL_GUTTER} mt-3 ${boxClass}`}>
      <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-ui-rect bg-amber-200/80 sam-text-xxs font-bold text-amber-900">
        i
      </span>
      <p>{line}</p>
    </div>
  );
}
