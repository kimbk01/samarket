"use client";

/**
 * 광고 현황 — 자리 지도 한 장 (광고 설계 v4 §6-1 · 결함 7-16 · Owner 「권장안대로 승인」 2026-12-01).
 *  - 요약 숫자 4개: 처리할 것 · 노출 중 · 3일 안에 끝남 · 이번 달 수입 (`/api/admin/ads-console/list?view=dashboard` — 원장 집계 그대로)
 *  - 자리 지도: 자리 정의(`placement-registry`)의 **모든 자리** 카드에 사용/최대 막대 (`/api/admin/ads-console/placements`).
 *    카드 이름을 누르면 자리·순서 화면의 그 자리로, 숫자를 누르면 전체 광고가 그 도메인·종류로 걸러진다.
 *  - 확인 필요: 판매 표시와 가격 불일치 · 최대 초과 · 자리가 꺼졌는데 노출 중
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleDashboard } from "@/lib/admin/ads-console/list-model";
import { adsConsoleListHref } from "@/lib/admin/ads-console/kinds";
import { adsConsoleClassKey, formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import { ADS_CONSOLE_ADVERTISER_CLASSES, type AdsConsoleAdvertiserClass } from "@/lib/admin/ads-console/types";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { ADS_CONSOLE_PAGE_CLASS } from "@/components/admin/ads-console/AdsConsoleFilters";
import { adsConsoleApprovalsHref } from "@/lib/admin/ads-console/c2/approval-rows";
import {
  PLACEMENT_DOMAINS,
  PLACEMENT_DOMAIN_NAME_KEY,
  placementSpot,
  placementSpotsOfDomain,
  placementsHref,
  type PlacementSpot,
} from "@/lib/admin/ads-console/placements/placement-registry";
import {
  placementListHref,
  placementUsageRatio,
  type PlacementCheck,
  type PlacementSpotView,
} from "@/lib/admin/ads-console/placements/placement-model";
import { useAdsPlacements } from "@/components/admin/ads-console/placements/use-ads-placements";

const k = (s: string) => s as MessageKey;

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

function SpotCard({ spot, view, cls }: { spot: PlacementSpot; view: PlacementSpotView | undefined; cls: AdsConsoleAdvertiserClass | null }) {
  const { t } = useI18n();
  const used = view?.used ?? 0;
  const max = view?.max ?? spot.max.value;
  const perTarget = spot.max.per === "target";
  const ratio = perTarget ? null : placementUsageRatio(used, max);
  const usage =
    max == null
      ? formatAdminNumber(used)
      : perTarget
        ? `${formatAdminNumber(used)} / ${t("ads_v4_c_spec_max_each", { n: max })}`
        : `${formatAdminNumber(used)} / ${formatAdminNumber(max)}`;
  const tags: string[] = [];
  if (view?.switchOff) tags.push(t("ads_v4_c_switch_off"));
  else if (view?.switchOffTargets) tags.push(`${t("ads_v4_c_switch_off")} ${formatAdminNumber(view.switchOffTargets)}`);
  if (spot.notSold) tags.push(t("ads_v4_c_not_sold"));
  if (perTarget && view && view.targets.length > 0) tags.push(t("ads_v4_c_map_target_count", { n: view.targets.length }));
  return (
    <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-3" data-ads-overview-spot={spot.key}>
      <Link href={placementsHref(spot.key)} className="block text-[13px] font-medium text-sam-fg hover:underline">
        {t(spot.nameKey)}
      </Link>
      <Link
        href={placementListHref(spot, cls)}
        className="mt-1 block text-[16px] font-semibold text-sam-fg hover:underline"
        data-ads-overview-usage={`${used}/${max ?? ""}`}
      >
        {usage}
      </Link>
      {ratio != null ? (
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-sam-surface-muted" aria-hidden>
          <div
            className={`h-full rounded-full ${ratio >= 1 ? "bg-sam-warning" : "bg-sam-primary"}`}
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </div>
      ) : null}
      {tags.length ? <div className="mt-1 text-[12px] text-sam-muted">{tags.join(" · ")}</div> : null}
    </div>
  );
}

function checkText(c: PlacementCheck, t: (key: MessageKey, vars?: Record<string, string | number>) => string): string {
  const spot = placementSpot(c.spot);
  const name = `${t(PLACEMENT_DOMAIN_NAME_KEY[spot.domain])} ${t(spot.nameKey)}${"target" in c && c.target ? ` (${c.target})` : ""}`;
  if (c.kind === "sellable_no_price") return t("ads_v4_c_check_sellable_no_price", { spot: name });
  if (c.kind === "over_max") return t("ads_v4_c_check_over_max", { spot: name, max: c.max, used: c.used });
  return t("ads_v4_c_check_switch_off_live", { spot: name, n: c.n });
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
  } | null>(null);
  const [error, setError] = useState<{ code: string; status?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const placements = useAdsPlacements();
  const viewByKey = useMemo(() => new Map((placements.data?.spots ?? []).map((s) => [s.key, s])), [placements.data]);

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
  const checks = placements.data?.checks ?? [];

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-overview="1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <AdminPageHeader titleKey="ads_console_menu_overview" descriptionKey="ads_v4_c_overview_desc" />
        <AdminActionLink href="/admin/advertising/new" variant="primary">
          {t("ads_v4_c_register")}
        </AdminActionLink>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t(k("ads_console_filter_advertiser"))}>
        <AdminChipButton selected={cls == null} onClick={() => setCls(null)}>
          {t(k("ads_console_class_all"))}
        </AdminChipButton>
        {ADS_CONSOLE_ADVERTISER_CLASSES.map((c) => (
          <AdminChipButton key={c} selected={cls === c} onClick={() => setCls(c)}>
            {t(adsConsoleClassKey(c))}
          </AdminChipButton>
        ))}
        {data?.at ? <span className="text-[12px] text-sam-muted">{t("ads_v4_c_as_of", { time: formatAdminManilaDateTime(data.at) })}</span> : null}
      </div>

      {loading && !data ? <AdminLoadingState ko={ko} /> : null}
      {error ? <AdminErrorState ko={ko} code={error.code} httpStatus={error.status} onRetry={() => void load()} /> : null}

      {s ? (
        <>
          {data?.truncated ? <p className="text-[13px] text-sam-warning">{t(k("ads_console_truncated"))}</p> : null}
          {data?.homeBannersFailed ? <p className="text-[13px] text-sam-warning">{t(k("ads_console_home_failed"))}</p> : null}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4" data-ads-overview-kpi="1">
            <StatCard
              label={t("ads_v4_c_kpi_todo")}
              value={formatAdminNumber(s.pending)}
              href={adsConsoleApprovalsHref(cls)}
              hint={t("ads_v4_c_kpi_todo_hint", { pending: formatAdminNumber(s.pending) })}
            />
            <StatCard
              label={t("ads_v4_c_kpi_live")}
              value={formatAdminNumber(s.live)}
              href={adsConsoleListHref({ ...base, status: "live" })}
              hint={ADS_CONSOLE_ADVERTISER_CLASSES.filter((c) => s.liveByClass[c] > 0)
                .map((c) => t(k(`ads_console_card_live_${c}`), { n: formatAdminNumber(s.liveByClass[c]) }))
                .join(" · ")}
            />
            <StatCard
              label={t("ads_v4_c_kpi_ending")}
              value={formatAdminNumber(s.endingSoon)}
              href={adsConsoleListHref({ ...base, endingSoon: "1" })}
            />
            <StatCard
              label={t("ads_v4_c_kpi_income")}
              value={t("ads_v4_c_kpi_income_value", {
                point: formatAdsConsoleMoney("point", s.monthPointIncome ?? 0, lang) ?? "—",
                cash: formatAdsConsoleMoney("cash", s.monthCashIncome ?? 0, lang) ?? "—",
              })}
              href="/admin/advertising/payments"
              hint={t("ads_v4_c_kpi_income_refund", {
                point: formatAdsConsoleMoney("point", s.monthPointRefund ?? 0, lang) ?? "—",
                cash: formatAdsConsoleMoney("cash", s.monthCashRefund ?? 0, lang) ?? "—",
              })}
            />
          </div>
          {s.sampleExcluded > 0 ? (
            <p className="text-[12px] text-sam-muted">{t(k("ads_console_sample_excluded"), { n: formatAdminNumber(s.sampleExcluded) })}</p>
          ) : null}
        </>
      ) : null}

      <section className="space-y-3" data-ads-overview-map="1">
        <h2 className="text-[16px] font-semibold text-sam-fg">{t("ads_v4_c_map_title")}</h2>
        {placements.error ? (
          <AdminErrorState
            ko={ko}
            code={placements.error.code}
            httpStatus={placements.error.status}
            onRetry={() => void placements.reload()}
          />
        ) : null}
        {placements.loading && !placements.data ? <AdminLoadingState ko={ko} /> : null}
        {placements.data
          ? PLACEMENT_DOMAINS.map((d) => (
              <div key={d}>
                <h3 className="mb-1 text-[13px] font-semibold text-sam-muted">{t(PLACEMENT_DOMAIN_NAME_KEY[d])}</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                  {placementSpotsOfDomain(d).map((spot) => (
                    <SpotCard key={spot.key} spot={spot} view={viewByKey.get(spot.key)} cls={cls} />
                  ))}
                </div>
              </div>
            ))
          : null}
      </section>

      {placements.data ? (
        <section
          className={`rounded-ui-rect border p-3 ${checks.length ? "border-sam-warning bg-sam-warning-soft" : "border-sam-border bg-sam-surface"}`}
          data-ads-overview-checks={checks.length}
        >
          <h2 className="text-[14px] font-semibold text-sam-fg">
            {checks.length ? t("ads_v4_c_check_title", { n: checks.length }) : t("ads_v4_c_check_none")}
          </h2>
          {checks.length ? (
            <ul className="mt-1 space-y-1">
              {checks.map((c, i) => (
                <li key={`${c.kind}:${c.spot}:${i}`} className="flex flex-wrap items-center gap-2 text-[13px] text-sam-fg">
                  <span>{checkText(c, t)}</span>
                  <Link
                    href={placementsHref(c.spot, "target" in c && c.target ? c.target : null)}
                    className="text-[13px] font-medium text-sam-primary hover:underline"
                  >
                    {t("ads_v4_c_check_go")}
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
