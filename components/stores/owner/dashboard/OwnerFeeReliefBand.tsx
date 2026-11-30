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
  const data = useOwnerFeeRelief(storeId);
  const band = feeReliefBand(data?.schedule ?? null);
  if (!band) return null;
  const end = formatReliefEndShort(band.until);
  const free = band.relief.kind === "free" || band.appliedPercent === 0;
  const label =
    band.phase === "current"
      ? free
        ? t("fee_relief_band_free", { end })
        : t("fee_relief_band_rate", { pct: band.appliedPercent ?? "—", end })
      : free
        ? t("fee_relief_band_soon_free", { start: formatReliefStart(band.from).slice(0, 10), end })
        : t("fee_relief_band_soon_rate", { start: formatReliefStart(band.from).slice(0, 10), pct: band.appliedPercent ?? "—", end });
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
