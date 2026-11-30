"use client";

import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { OwnerRoutes } from "@/lib/business/owner-routes";
import { useOwnerFeeRelief } from "@/components/business/owner/OwnerFeeReliefCard";
import { feeReliefBand } from "@/lib/stores/fee-relief/fee-relief-owner-display";
import { formatReliefEndShort, formatReliefStart } from "@/lib/stores/fee-relief/fee-relief-contract";

/**
 * 사장님 매장 관리 홈 — 수수료 감면 한 줄 띠 (시안 F · 설계 §4-2 F).
 * 감면 중이거나 7일 안에 시작할 때만 보인다. 누르면 정산(감면 카드)으로. 한 번 조회 · 폴링 없음.
 */
export function OwnerFeeReliefBand({ storeId }: { storeId: string }) {
  const { t } = useI18n();
  // 홈 띠는 일정만 쓴다 — 합계 조회 없이 (?part=schedule). 실패하면 띠 없이 둔다(정산 화면 카드가 안내한다)
  const { data } = useOwnerFeeRelief(storeId, "schedule");
  const band = feeReliefBand(data?.schedule ?? null, new Date(), (pct) => t("fee_relief_fee_delivery_part", { pct }));
  if (!band) return null;
  const end = formatReliefEndShort(band.until);
  // 「무료」는 요율·고정 수수료가 모두 0 일 때만 (요율 0% 인하라도 고정 수수료가 남으면 무료가 아니다)
  const free = band.relief.kind === "free" || band.appliedFee === "0%";
  const label =
    band.phase === "current"
      ? free
        ? t("fee_relief_band_free", { end })
        : t("fee_relief_band_rate", { fee: band.appliedFee ?? "—", end })
      : free
        ? t("fee_relief_band_soon_free", { start: formatReliefStart(band.from).slice(0, 10), end })
        : t("fee_relief_band_soon_rate", { start: formatReliefStart(band.from).slice(0, 10), fee: band.appliedFee ?? "—", end });
  return (
    <Link
      href={OwnerRoutes.settlements(storeId)}
      className="flex min-h-11 items-center justify-between gap-2 rounded-ui-rect bg-sam-success-soft px-3 py-2.5 sam-text-body font-semibold text-sam-success active:opacity-80"
      data-owner-fee-relief-band={band.phase}
    >
      <span className="min-w-0 break-words">{label}</span>
      <span aria-hidden className="shrink-0">
        ›
      </span>
    </Link>
  );
}
