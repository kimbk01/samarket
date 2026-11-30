"use client";

/**
 * 광고 현황 (설계 plan.html v3 §4 · 시안 8-1) — 광고주 구분별 승인 대기·노출 중·3일 안에 끝남·제재 중·이번 달 포인트/Cash 수입·환급,
 * 도메인 × 종류 표. 숫자를 누르면 전체 광고가 그 조건으로 걸러진다.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleDashboard } from "@/lib/admin/ads-console/list-model";
import { adsConsoleListHref } from "@/lib/admin/ads-console/kinds";
import {
  adsConsoleClassKey,
  adsConsoleDomainKey,
  adsConsoleGroupKey,
  formatAdsConsoleMoney,
} from "@/lib/admin/ads-console/display";
import {
  ADS_CONSOLE_ADVERTISER_CLASSES,
  ADS_CONSOLE_DOMAINS,
  ADS_CONSOLE_KIND_GROUPS,
  type AdsConsoleAdvertiserClass,
} from "@/lib/admin/ads-console/types";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { ADS_CONSOLE_PAGE_CLASS } from "@/components/admin/ads-console/AdsConsoleFilters";
import { adsConsoleApprovalsHref } from "@/lib/admin/ads-console/c2/approval-rows";

const k = (s: string) => s as MessageKey;

/** 빈 자리 (설계 8-1 「빈 자리」) — 자리·순서 화면과 같은 읽기(`/api/admin/advertising/placement-inventory`) */
type FreeSlots = { feed: number; hero: number; popup: number };
type InventoryResponse = {
  ok?: boolean;
  inventory?: {
    feedPools?: Array<{ remaining?: number }>;
    hero?: { capacity?: number; slots?: Array<{ occupied?: boolean }> };
    popupSurfaces?: Array<{ hasCurrentWinner?: boolean }>;
  };
};

export function freeSlotsOf(inv: NonNullable<InventoryResponse["inventory"]>): FreeSlots {
  const feed = (inv.feedPools ?? []).reduce((n, p) => n + Math.max(0, Number(p.remaining ?? 0) || 0), 0);
  const heroCap = Number(inv.hero?.capacity ?? 0) || 0;
  const heroUsed = (inv.hero?.slots ?? []).filter((x) => x.occupied).length;
  const popup = (inv.popupSurfaces ?? []).filter((x) => !x.hasCurrentWinner).length;
  return { feed, hero: Math.max(0, heroCap - heroUsed), popup };
}

function StatCard({ label, value, href, hint }: { label: string; value: string; href: string; hint?: string | null }) {
  return (
    <Link
      href={href}
      data-ads-console-stat="1"
      className="block rounded-ui-rect border border-sam-border bg-sam-surface p-4 hover:bg-sam-fg/5"
    >
      <div className="text-[13px] text-sam-muted">{label}</div>
      <div className="mt-1 text-[20px] font-semibold text-sam-fg">{value}</div>
      {hint ? <div className="mt-1 text-[12px] text-sam-muted">{hint}</div> : null}
    </Link>
  );
}

export function AdsConsoleOverviewPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const [cls, setCls] = useState<AdsConsoleAdvertiserClass | null>(null);
  const [data, setData] = useState<{
    summary: AdsConsoleDashboard;
    truncated: boolean;
    homeBannersFailed: boolean;
    at: string;
    restrictedCount: number | null;
  } | null>(null);
  const [error, setError] = useState<{ code: string; status?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  /** undefined = 읽는 중 · null = 실패 */
  const [freeSlots, setFreeSlots] = useState<FreeSlots | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/admin/advertising/placement-inventory", { credentials: "include", cache: "no-store" });
        const j = (await res.json().catch(() => ({}))) as InventoryResponse;
        if (alive) setFreeSlots(res.ok && j.ok && j.inventory ? freeSlotsOf(j.inventory) : null);
      } catch {
        if (alive) setFreeSlots(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams({ view: "dashboard", lang });
      if (cls) q.set("advertiserClass", cls);
      const res = await fetch(`/api/admin/ads-console/list?${q.toString()}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & Partial<NonNullable<typeof data>>;
      if (!res.ok || !j.ok || !j.summary) {
        setError({ code: j.error ?? "load_failed", status: res.status });
        return;
      }
      setData({
        summary: j.summary,
        truncated: !!j.truncated,
        homeBannersFailed: !!j.homeBannersFailed,
        at: j.at ?? "",
        restrictedCount: typeof j.restrictedCount === "number" ? j.restrictedCount : null,
      });
    } catch {
      setError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [cls, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  const base = { advertiserClass: cls ?? null };
  const s = data?.summary;

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-overview="1">
      <AdminPageHeader titleKey="ads_console_menu_overview" descriptionKey="ads_console_overview_desc" />

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t(k("ads_console_filter_advertiser"))}>
        <AdminChipButton selected={cls == null} onClick={() => setCls(null)}>
          {t(k("ads_console_class_all"))}
        </AdminChipButton>
        {ADS_CONSOLE_ADVERTISER_CLASSES.map((c) => (
          <AdminChipButton key={c} selected={cls === c} onClick={() => setCls(c)}>
            {t(adsConsoleClassKey(c))}
          </AdminChipButton>
        ))}
        {data?.at ? (
          <span className="text-[12px] text-sam-muted">{t(k("ads_console_as_of"), { time: formatAdminManilaDateTime(data.at) })}</span>
        ) : null}
      </div>

      {loading && !data ? <AdminLoadingState ko={ko} /> : null}
      {error ? <AdminErrorState ko={ko} code={error.code} httpStatus={error.status} onRetry={() => void load()} /> : null}

      {s ? (
        <>
          {data?.truncated ? <p className="text-[13px] text-sam-warning">{t(k("ads_console_truncated"))}</p> : null}
          {data?.homeBannersFailed ? <p className="text-[13px] text-sam-warning">{t(k("ads_console_home_failed"))}</p> : null}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <StatCard
              label={t(k("ads_console_card_pending"))}
              value={formatAdminNumber(s.pending)}
              href={adsConsoleApprovalsHref(cls)}
            />
            <StatCard
              label={t(k("ads_console_card_live"))}
              value={formatAdminNumber(s.live)}
              href={adsConsoleListHref({ ...base, status: "live" })}
              hint={ADS_CONSOLE_ADVERTISER_CLASSES.filter((c) => s.liveByClass[c] > 0)
                .map((c) => t(k(`ads_console_card_live_${c}`), { n: formatAdminNumber(s.liveByClass[c]) }))
                .join(" · ")}
            />
            <StatCard
              label={t(k("ads_console_card_ending_soon"))}
              value={formatAdminNumber(s.endingSoon)}
              href={adsConsoleListHref({ ...base, endingSoon: "1" })}
            />
            <StatCard
              label={t(k("ads_console_card_sanctioned"))}
              value={data?.restrictedCount == null ? "—" : formatAdminNumber(data.restrictedCount)}
              href="/admin/advertising/sanctions"
              hint={t(k("ads_console_card_sanctioned_hint"))}
            />
            <StatCard
              label={t(k("ads_console_card_point_income"))}
              value={formatAdsConsoleMoney("point", s.monthPointIncome ?? 0, lang) ?? "—"}
              href="/admin/advertising/payments?currency=point"
            />
            <StatCard
              label={t(k("ads_console_card_cash_income"))}
              value={formatAdsConsoleMoney("cash", s.monthCashIncome ?? 0, lang) ?? "—"}
              href="/admin/advertising/payments?currency=cash"
              hint={t(k("ads_console_card_refund"), {
                point: formatAdsConsoleMoney("point", s.monthPointRefund ?? 0, lang) ?? "—",
                cash: formatAdsConsoleMoney("cash", s.monthCashRefund ?? 0, lang) ?? "—",
              })}
            />
            <StatCard
              label={t(k("ads_console_card_free_slots"))}
              value={freeSlots ? formatAdminNumber(freeSlots.feed + freeSlots.hero + freeSlots.popup) : "—"}
              href="/admin/advertising/placements"
              hint={
                freeSlots === undefined
                  ? null
                  : freeSlots
                    ? t(k("ads_console_card_free_slots_hint"), {
                        feed: formatAdminNumber(freeSlots.feed),
                        hero: formatAdminNumber(freeSlots.hero),
                        popup: formatAdminNumber(freeSlots.popup),
                      })
                    : t(k("ads_console_card_free_slots_unknown"))
              }
            />
          </div>
          {s.sampleExcluded > 0 ? (
            <p className="text-[12px] text-sam-muted">{t(k("ads_console_sample_excluded"), { n: formatAdminNumber(s.sampleExcluded) })}</p>
          ) : null}

          <AdminCard titleKey={k("ads_console_grid_title")}>
            <div className="overflow-x-auto px-4 py-3">
              <table className="w-full min-w-[720px] text-[13px]" data-ads-console-grid="1">
                <thead>
                  <tr className="text-left text-sam-muted">
                    <th className="py-2 pr-3 font-medium">{t(k("ads_console_grid_domain"))}</th>
                    {ADS_CONSOLE_KIND_GROUPS.map((g) => (
                      <th key={g} className="py-2 pr-3 font-medium">
                        {t(adsConsoleGroupKey(g))}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ADS_CONSOLE_DOMAINS.map((d) => (
                    <tr key={d} className="border-t border-sam-border-soft">
                      <th scope="row" className="py-2 pr-3 text-left font-medium text-sam-fg">
                        <Link href={adsConsoleListHref({ ...base, domain: d })} className="hover:underline">
                          {t(adsConsoleDomainKey(d))}
                        </Link>
                      </th>
                      {ADS_CONSOLE_KIND_GROUPS.map((g) => {
                        const cell = s.grid[d][g];
                        return (
                          <td key={g} className="py-2 pr-3">
                            {cell ? (
                              <Link
                                href={adsConsoleListHref({ ...base, domain: d, group: g })}
                                className="text-sam-fg hover:underline"
                              >
                                {formatAdminNumber(cell.active)} / {formatAdminNumber(cell.total)}
                              </Link>
                            ) : (
                              <span className="text-sam-muted">—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-2 text-[12px] text-sam-muted">{t(k("ads_console_grid_hint"))}</p>
            </div>
          </AdminCard>
        </>
      ) : null}
    </div>
  );
}
