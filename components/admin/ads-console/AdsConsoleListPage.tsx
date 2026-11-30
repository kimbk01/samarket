"use client";

/**
 * 전체 광고 (설계 plan.html v3 §4 · 시안 8-2) — 광고 15종 한 목록.
 * 거름: 광고주 구분 · 도메인 · 종류 · 상태 · 결제 (주소 쿼리와 같다 — 광고 현황 숫자·도메인 메뉴 링크가 그대로 연다).
 * 칸: 광고주 구분 · 광고주 · 광고 · 종류·나오는 곳 · 기간(PHT) · 결제 · 상태 · 상세.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleRow } from "@/lib/admin/ads-console/types";
import {
  ADS_CONSOLE_ADVERTISER_CLASSES,
  ADS_CONSOLE_CURRENCIES,
  ADS_CONSOLE_DOMAINS,
  ADS_CONSOLE_KIND_GROUPS,
  ADS_CONSOLE_STATUSES,
} from "@/lib/admin/ads-console/types";
import { adsConsoleDetailHref } from "@/lib/admin/ads-console/kinds";
import {
  adsConsoleClassKey,
  adsConsoleCurrencyKey,
  adsConsoleDomainKey,
  adsConsoleGroupKey,
  adsConsoleLocationLabel,
  adsConsoleStatusKey,
  adsConsoleStatusTone,
  formatAdsConsoleMoney,
  formatAdsConsolePeriod,
} from "@/lib/admin/ads-console/display";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";

const k = (s: string) => s as MessageKey;

const FILTERS = [
  { param: "advertiserClass", labelKey: "ads_console_filter_advertiser", values: ADS_CONSOLE_ADVERTISER_CLASSES, key: adsConsoleClassKey },
  { param: "domain", labelKey: "ads_console_filter_domain", values: ADS_CONSOLE_DOMAINS, key: adsConsoleDomainKey },
  { param: "group", labelKey: "ads_console_filter_kind", values: ADS_CONSOLE_KIND_GROUPS, key: adsConsoleGroupKey },
  { param: "status", labelKey: "ads_console_filter_status", values: ADS_CONSOLE_STATUSES, key: adsConsoleStatusKey },
  { param: "currency", labelKey: "ads_console_filter_currency", values: ADS_CONSOLE_CURRENCIES, key: adsConsoleCurrencyKey },
] as const;

type ListResponse = {
  ok?: boolean;
  error?: string;
  total?: number;
  page?: number;
  size?: number;
  rows?: AdsConsoleRow[];
  truncated?: boolean;
  homeBannersFailed?: boolean;
};

export function AdsConsoleListPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const lang = ko ? "ko" : "en";
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const query = sp.toString();
  const [data, setData] = useState<ListResponse | null>(null);
  const [error, setError] = useState<{ code: string; status?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [qDraft, setQDraft] = useState(sp.get("q") ?? "");

  const setParams = useCallback(
    (patch: Record<string, string | null>) => {
      const next = new URLSearchParams(query);
      for (const [key, v] of Object.entries(patch)) {
        if (v) next.set(key, v);
        else next.delete(key);
      }
      if (!("page" in patch)) next.delete("page");
      const s = next.toString();
      router.replace(s ? `${pathname}?${s}` : pathname);
    },
    [pathname, query, router]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams(query);
      q.set("lang", lang);
      const res = await fetch(`/api/admin/ads-console/list?${q.toString()}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as ListResponse;
      if (!res.ok || !j.ok) {
        setError({ code: j.error ?? "load_failed", status: res.status });
        return;
      }
      setData(j);
    } catch {
      setError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [query, lang]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setQDraft(sp.get("q") ?? "");
  }, [sp]);

  const rows = useMemo(() => data?.rows ?? [], [data]);
  const size = (Number(sp.get("size")) || 20) as AdminListPageSize;
  const page = Math.max(1, Number(sp.get("page")) || 1);

  return (
    <div className="space-y-4" data-ads-console-list="1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <AdminPageHeader titleKey="ads_console_menu_all" descriptionKey="ads_console_list_desc" />
        <AdminActionLink href="/admin/advertising/new" variant="primary">
          {t(k("ads_console_c2_new_title"))}
        </AdminActionLink>
      </div>

      <div className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-3">
        {FILTERS.map((f) => {
          const current = sp.get(f.param);
          return (
            <div key={f.param} className="flex flex-wrap items-center gap-2" role="group" aria-label={t(k(f.labelKey))}>
              <span className="w-16 shrink-0 text-[13px] text-sam-muted">{t(k(f.labelKey))}</span>
              <AdminChipButton selected={!current} onClick={() => setParams({ [f.param]: null })}>
                {t(k("ads_console_filter_all"))}
              </AdminChipButton>
              {(f.values as readonly string[]).map((v) => (
                <AdminChipButton key={v} selected={current === v} onClick={() => setParams({ [f.param]: v })}>
                  {t((f.key as (x: string) => MessageKey)(v))}
                </AdminChipButton>
              ))}
            </div>
          );
        })}
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setParams({ q: qDraft.trim() || null });
          }}
        >
          <input
            value={qDraft}
            onChange={(e) => setQDraft(e.target.value)}
            placeholder={t(k("ads_console_filter_q_placeholder"))}
            className="h-10 min-w-0 flex-1 rounded-ui-rect border border-sam-border bg-sam-surface px-3 text-[14px] text-sam-fg"
          />
          <AdminActionButton type="submit">{t(k("ads_console_filter_apply"))}</AdminActionButton>
          <AdminChipButton selected={sp.get("endingSoon") === "1"} onClick={() => setParams({ endingSoon: sp.get("endingSoon") === "1" ? null : "1" })}>
            {t(k("ads_console_filter_ending_soon"))}
          </AdminChipButton>
          <AdminActionButton variant="ghost" onClick={() => router.replace(pathname)}>
            {t(k("ads_console_filter_reset"))}
          </AdminActionButton>
        </form>
      </div>

      {data?.truncated ? <p className="text-[13px] text-sam-warning">{t(k("ads_console_truncated"))}</p> : null}
      {data?.homeBannersFailed ? <p className="text-[13px] text-sam-warning">{t(k("ads_console_home_failed"))}</p> : null}
      {loading && !data ? <AdminLoadingState ko={ko} /> : null}
      {error ? <AdminErrorState ko={ko} code={error.code} httpStatus={error.status} onRetry={() => void load()} /> : null}

      {data && !error ? (
        rows.length === 0 ? (
          <AdminEmptyState ko={ko} message={t(k("ads_console_empty"))} />
        ) : (
          <div className="overflow-x-auto rounded-ui-rect border border-sam-border bg-sam-surface">
            <table className="w-full min-w-[960px] text-[13px]" data-ads-console-table="1">
              <thead>
                <tr className="border-b border-sam-border text-left text-sam-muted">
                  <th className="px-3 py-2 font-medium">{t(k("ads_console_col_class"))}</th>
                  <th className="px-3 py-2 font-medium">{t(k("ads_console_col_advertiser"))}</th>
                  <th className="px-3 py-2 font-medium">{t(k("ads_console_col_ad"))}</th>
                  <th className="px-3 py-2 font-medium">{t(k("ads_console_col_kind_location"))}</th>
                  <th className="px-3 py-2 font-medium">{t(k("ads_console_col_period"))}</th>
                  <th className="px-3 py-2 font-medium">{t(k("ads_console_col_pay"))}</th>
                  <th className="px-3 py-2 font-medium">{t(k("ads_console_col_status"))}</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const period = formatAdsConsolePeriod(r.startAt, r.endAt);
                  const location = adsConsoleLocationLabel(r, ko);
                  const money = formatAdsConsoleMoney(r.currency, r.payAmount, lang);
                  const href = adsConsoleDetailHref(r.kind, r.id);
                  return (
                    <tr key={`${r.kind}:${r.id}`} className="border-b border-sam-border-soft" data-ads-console-row={r.kind}>
                      <td className="px-3 py-2">{t(adsConsoleClassKey(r.advertiserClass))}</td>
                      <td className="px-3 py-2">
                        {r.advertiserClass === "operator" && !r.advertiserName
                          ? t(k("ads_console_advertiser_operator"))
                          : r.advertiserName || t(k("ads_console_advertiser_unnamed"))}
                      </td>
                      <td className="max-w-[240px] truncate px-3 py-2 font-medium text-sam-fg">
                        <Link href={href} className="hover:underline">
                          {r.title || t(k("ads_console_advertiser_unnamed"))}
                        </Link>
                      </td>
                      <td className="px-3 py-2">
                        {t(adsConsoleGroupKey(r.group))}
                        {location ? ` · ${location}` : ` · ${t(adsConsoleDomainKey(r.domain))}`}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {period.start ?? "—"} ~ {period.end ?? t(k("ads_console_period_open"))}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {r.currency === "free" ? t(k("ads_console_currency_free")) : money ?? t(adsConsoleCurrencyKey(r.currency))}
                      </td>
                      <td className="px-3 py-2">
                        <AdminToneBadge tone={adsConsoleStatusTone(r.status)}>
                          {r.status === "ended" && r.expired ? t(k("ads_console_status_ended_expired")) : t(adsConsoleStatusKey(r.status))}
                        </AdminToneBadge>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <AdminActionLink href={href} size="sm" variant="ghost">
                          {t(k("ads_console_detail"))}
                        </AdminActionLink>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      ) : null}

      {data && (data.total ?? 0) > 0 ? (
        <AdminPagination
          ko={ko}
          page={page}
          size={size}
          total={data.total ?? 0}
          onPageChange={(p) => setParams({ page: String(p) })}
          onSizeChange={(sz) => setParams({ size: String(sz), page: null })}
        />
      ) : null}
    </div>
  );
}
