"use client";

/**
 * 광고 등록 ① 자리 고르기 (설계 plan-v4 §6-5) — 자리 지도와 같은 카드(도메인별) · 사용 / 최대.
 * 자리 목록 = C 의 `placement-registry.ts` · 사용 수 = 자리·순서 API(`/api/admin/ads-console/placements`).
 * 운영 등록이 없는 자리(상위노출 · 매장 홍보 · 검색 상단)는 흐리게 두고 이유를 적는다.
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import {
  PLACEMENT_DOMAINS,
  PLACEMENT_DOMAIN_NAME_KEY,
  placementSpotsOfDomain,
  type PlacementDomain,
  type PlacementSpot,
} from "@/lib/admin/ads-console/placements/placement-registry";
import { adsFormSpotPreset } from "@/lib/admin/ads-console/new-kinds";

export type AdsSpotUsage = Record<string, { used: number; max: number | null }>;

/** 자리·순서 API 한 번 — 실패하면 빈 값(숫자 「…」) */
export function useAdsSpotUsage(): AdsSpotUsage | null {
  const [usage, setUsage] = useState<AdsSpotUsage | null>(null);
  useEffect(() => {
    let cancelled = false;
    void fetch("/api/admin/ads-console/placements", { credentials: "include", cache: "no-store" })
      .then((r) => r.json().catch(() => ({})))
      .then((j: { spots?: Array<{ key: string; used: number; max: number | null }> }) => {
        if (cancelled) return;
        const out: AdsSpotUsage = {};
        for (const s of j.spots ?? []) out[s.key] = { used: Number(s.used ?? 0), max: s.max ?? null };
        setUsage(out);
      })
      .catch(() => {
        if (!cancelled) setUsage({});
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return usage;
}

export function adsSpotUsageText(
  t: ReturnType<typeof useI18n>["t"],
  usage: AdsSpotUsage | null,
  spot: Pick<PlacementSpot, "key">
): string {
  const u = usage?.[spot.key];
  if (!u) return "…";
  return u.max == null ? t("ads_v4_b_spot_used_open", { used: String(u.used) }) : t("ads_v4_b_spot_used", { used: String(u.used), max: String(u.max) });
}

export function AdsSpotPicker({
  selected,
  onPick,
  usage,
  domains = PLACEMENT_DOMAINS,
}: {
  selected: string | null;
  onPick: (spotKey: string) => void;
  usage: AdsSpotUsage | null;
  /** 보여 줄 도메인 — 범위판은 고정 도메인 하나 · 없으면 전체 */
  domains?: readonly PlacementDomain[];
}) {
  const { t } = useI18n();
  return (
    <div className="space-y-4" data-ads-spot-picker="1">
      {domains.map((d) => (
        <section key={d} className="space-y-2" data-ads-spot-domain={d}>
          <h2 className="text-[14px] font-semibold text-sam-fg">{t(PLACEMENT_DOMAIN_NAME_KEY[d])}</h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {placementSpotsOfDomain(d).map((spot) => {
              const preset = adsFormSpotPreset(spot.key);
              /** notSold = 「매장이 살 수 없음」 — 운영 등록 금지가 아님 (디픽 감사 A5 · 검색 상단) */
              const operatorOk = Boolean(preset) && spot.posters.includes("operator");
              return (
                <div key={spot.key} className="space-y-1">
                  <AdminActionButton
                    variant="secondary"
                    disabled={!operatorOk}
                    aria-pressed={selected === spot.key}
                    className={`!flex h-auto min-h-[64px] w-full !justify-between px-3 py-2 text-left !whitespace-normal${selected === spot.key ? " ring-2 ring-sam-primary" : ""}`}
                    data-ads-spot={spot.key}
                    onClick={() => operatorOk && onPick(spot.key)}
                  >
                    <span className="text-[14px] font-semibold">{t(spot.nameKey)}</span>
                    <span className="text-[13px] font-normal tabular-nums text-sam-muted">{adsSpotUsageText(t, usage, spot)}</span>
                  </AdminActionButton>
                  {!operatorOk ? (
                    <p className="text-[12px] text-sam-muted">
                      {t(spot.notSold ? "ads_v4_b_spot_not_sold" : "ads_v4_b_spot_no_operator")}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
