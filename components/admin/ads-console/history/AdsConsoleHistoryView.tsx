"use client";

/**
 * 광고·배너 › 광고 이력 (광고 설계 v4 6-11 · Owner 「권장안대로 승인」 2026-12-01).
 * 누가 언제 무엇을 했나 — 시각 · 관리자 · 광고 · 한 일(등록 / 수정 전→후 / 승인 / 반려 / 일시중지·재개 / 종료 / 삭제 / 되살리기) · 사유.
 * 거름 칩(설계 5-3 순서): 종류 → 한 일. 거름·쪽은 주소 쿼리(`?group=`·`?did=`·`?page=`·`?size=`).
 * 읽기 = `GET /api/admin/ads-console/history` (감사 기록 · 서버 쪽·건수 · 읽기 전용). 삭제됨 목록·되살리기는 전체 광고 › 삭제됨.
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import type { MessageKey } from "@/lib/i18n/messages";
import { adsConsoleDetailHref } from "@/lib/admin/ads-console/kinds";
import { adsConsoleGroupKey, adsConsoleHistoryActionKey } from "@/lib/admin/ads-console/display";
import { c2KindLabelKey } from "@/lib/admin/ads-console/c2/labels";
import { ADS_CONSOLE_KIND_GROUPS, isAdsConsoleKindGroup } from "@/lib/admin/ads-console/types";
import {
  AD_HISTORY_DID_FILTERS,
  AD_HISTORY_MAX_WINDOW,
  isAdHistoryDidFilter,
  type AdHistoryChange,
  type AdHistoryDid,
  type AdHistoryField,
  type AdHistoryRow,
} from "@/lib/admin/ads-history/admin-action-history";
import {
  ADS_CONSOLE_PAGE_CLASS,
  AdsConsoleFilterPanel,
  AdsConsoleFilterRow,
  useAdsConsoleUrlParams,
} from "@/components/admin/ads-console/AdsConsoleFilters";

const PAGE_SIZES: readonly AdminListPageSize[] = [20, 50, 100];
const didKey = (d: AdHistoryDid) => `ads_v4_f_history_did_${d}` as MessageKey;
const fieldKey = (f: AdHistoryField) => `ads_v4_f_history_field_${f}` as MessageKey;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T/;

type PageData = { rows: AdHistoryRow[]; total: number };

export function AdsConsoleHistoryView() {
  return (
    <Suspense fallback={null}>
      <HistoryInner />
    </Suspense>
  );
}

function HistoryInner() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const { sp, setParams } = useAdsConsoleUrlParams();
  const groupRaw = sp.get("group");
  const group = isAdsConsoleKindGroup(groupRaw) ? groupRaw : null;
  const didRaw = sp.get("did");
  const did = isAdHistoryDidFilter(didRaw) ? didRaw : null;
  const page = Math.max(1, Number(sp.get("page")) || 1);
  const sizeParam = Number(sp.get("size")) as AdminListPageSize;
  const size: AdminListPageSize = PAGE_SIZES.includes(sizeParam) ? sizeParam : 50;
  const [data, setData] = useState<PageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string | null; httpStatus?: number } | null>(null);

  const inflightRef = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    inflightRef.current?.abort();
    const ctrl = new AbortController();
    inflightRef.current = ctrl;
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ limit: String(size), offset: String((page - 1) * size) });
    if (group) qs.set("group", group);
    if (did) qs.set("did", did);
    try {
      const res = await fetch(`/api/admin/ads-console/history?${qs.toString()}`, {
        credentials: "include",
        cache: "no-store",
        signal: ctrl.signal,
      });
      const j = (await res.json().catch(() => ({}))) as Partial<PageData> & { ok?: boolean; error?: string };
      if (ctrl.signal.aborted) return;
      if (!res.ok || !j.ok) {
        setError({ code: j.error ?? null, httpStatus: res.status });
        return;
      }
      setData({ rows: j.rows ?? [], total: j.total ?? 0 });
    } catch {
      if (ctrl.signal.aborted) return;
      setError({ code: "network_error" });
    } finally {
      if (inflightRef.current === ctrl) {
        inflightRef.current = null;
        setLoading(false);
      }
    }
  }, [group, did, page, size]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => () => inflightRef.current?.abort(), []);

  const value = (v: string | null) => (v == null || v === "" ? t("ads_v4_f_history_empty_value") : ISO_RE.test(v) ? formatAdminManilaDateTime(v) : v);
  const changeLine = (c: AdHistoryChange) => `${t(fieldKey(c.field))}: ${value(c.before)} → ${value(c.after)}`;

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-ads-console-history="1">
      <AdminPageHeader titleKey="admin_menu_ads_authority_history" descriptionKey="ads_v4_f_history_desc" />
      <AdsConsoleFilterPanel>
        <AdsConsoleFilterRow
          labelKey="ads_v4_f_history_filter_kind"
          value={group}
          options={ADS_CONSOLE_KIND_GROUPS}
          optionKey={adsConsoleGroupKey}
          onChange={(v) => setParams({ group: v })}
        />
        <AdsConsoleFilterRow
          labelKey="ads_v4_f_history_filter_did"
          value={did}
          options={AD_HISTORY_DID_FILTERS}
          optionKey={didKey}
          onChange={(v) => setParams({ did: v })}
        />
      </AdsConsoleFilterPanel>
      {data ? (
        <p className="text-[12px] text-sam-muted" data-ads-console-history-count="1">
          {t("ads_v4_f_history_count", { total: data.total })}
        </p>
      ) : null}
      {error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={() => void load()} />
      ) : loading && !data ? (
        <AdminLoadingState ko={ko} />
      ) : !data || data.rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("ads_v4_f_history_empty")} />
      ) : (
        <AdminManagementTableViewport>
          <table className="w-full min-w-[52rem] border-collapse text-left text-[13px]" data-ads-console-history-table="1">
            <thead className="bg-sam-app text-[12px] text-sam-muted">
              <tr>
                <th className="px-3 py-2 font-semibold">{t("ads_v4_f_history_col_time")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_v4_f_history_col_admin")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_v4_f_history_col_ad")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_v4_f_history_col_did")}</th>
                <th className="px-3 py-2 font-semibold">{t("ads_v4_f_history_col_reason")}</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} className="border-t border-sam-border align-top" data-ads-console-history-row={r.did}>
                  <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">{formatAdminManilaDateTime(r.at)} PHT</td>
                  <td className="px-3 py-2">{r.actorName ?? t("ads_v4_f_history_actor_unknown")}</td>
                  <td className="px-3 py-2">
                    {r.kind && r.adId ? (
                      <Link href={adsConsoleDetailHref(r.kind, r.adId)} className="text-sam-fg underline">
                        {r.adName || t("ads_v4_f_history_ad_unnamed")}
                      </Link>
                    ) : (
                      <span className="text-sam-muted">{r.adName || t("ads_v4_f_history_ad_not_found")}</span>
                    )}
                    {r.kind ? <p className="text-[12px] text-sam-muted">{t(c2KindLabelKey(r.kind))}</p> : null}
                  </td>
                  <td className="px-3 py-2">
                    <p className="font-semibold text-sam-fg">{t(adsConsoleHistoryActionKey(r.action))}</p>
                    {r.changes.map((c) => (
                      <p key={c.field} className="text-[12px] text-sam-fg" data-ads-console-history-change={c.field}>
                        {changeLine(c)}
                      </p>
                    ))}
                    {r.otherChangeCount > 0 ? (
                      <p className="text-[12px] text-sam-muted">{t("ads_v4_f_history_other_changes", { n: r.otherChangeCount })}</p>
                    ) : null}
                  </td>
                  <td className="max-w-[18rem] break-words px-3 py-2 text-[12px] text-sam-fg">{r.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
      {data && data.total > 0 ? (
        <AdminPagination
          ko={ko}
          page={page}
          size={size}
          total={Math.min(data.total, AD_HISTORY_MAX_WINDOW)}
          onPageChange={(p) => setParams({ page: String(p) })}
          onSizeChange={(s) => setParams({ size: String(s), page: null })}
          disabled={loading}
        />
      ) : null}
    </div>
  );
}
