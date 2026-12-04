"use client";

/**
 * 광고·배너 › 제재 (설계 docs/audit/ads-contract-redesign-2026-11-30/plan.html v3 §7 · 시안 8-4 · impl-spec §6)
 * 탭 3개: 광고 제한(목록·제한 등록·해제) · 신고된 광고(피드 배너 신고 → 광고 상세) · 제재 종료 기록.
 * 제재 종료 버튼 자체는 광고 상세(C1)에 있다 — 이 화면은 기록만 보여 준다.
 */
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminTabs, adminTabButtonId, adminTabPanelId, resolveAdminTabValue } from "@/components/admin/ui/AdminTabs";
import { useAdminStorePointPendingCount } from "@/components/admin/store-points/admin-store-point-pending-context";
import { sumAdminQueueCountsForCategories } from "@/lib/admin/admin-action-queue-registry";
import { AdminActionButton, actionClassName } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { formatAdminManilaDate, formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import {
  AD_SANCTION_KIND_LABEL_KEY,
  AD_SANCTION_REASON_LABEL_KEY,
  isAdSanctionEndKind,
  type AdRestrictionListRow,
  type AdSanctionEventRow,
  type ReportedFeedAdRow,
} from "@/lib/ads/sanctions/sanction-contract";
import type { MessageKey } from "@/lib/i18n/messages";
import { adsConsoleDetailHref } from "@/lib/admin/ads-console/kinds";
import { adsConsoleCurrencyOfKind, formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import { ADS_CONSOLE_PAGE_CLASS } from "@/components/admin/ads-console/AdsConsoleFilters";
import { AdminAdRestrictionRegisterDialog } from "@/components/admin/ads-console/sanctions/AdminAdRestrictionRegisterDialog";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";

const ROUTE = "/admin/advertising/sanctions";
const API = "/api/admin/ads-console/sanctions";
const TAB_IDS = ["restrictions", "reported", "events"] as const;
type TabId = (typeof TAB_IDS)[number];

const TH = "py-1.5 pr-3 text-left font-normal text-sam-muted";
const TD = "py-2 pr-3 align-top";

function errorKey(code: string | null | undefined): MessageKey {
  switch (code) {
    case "already_restricted":
      return "ads_sanction_err_already_restricted";
    case "subject_not_found":
      return "ads_sanction_err_subject_not_found";
    case "subject_required":
      return "ads_sanction_err_subject_required";
    case "not_found":
    case "already_lifted":
      return "ads_sanction_err_not_found";
    default:
      return "ads_sanction_err_generic";
  }
}

async function getJson<T>(url: string): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { credentials: "include" });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & T;
    if (!res.ok || !j.ok) return { ok: false, error: j.error ?? (res.status === 403 ? "forbidden" : "load_failed") };
    return { ok: true, data: j };
  } catch {
    return { ok: false, error: "network_error" };
  }
}

export function AdminAdsSanctionsPage() {
  const { t } = useI18n();
  const searchParams = useSearchParams();
  // 「신고된 광고」 배지 = 처리 대기 칸 `feed_ad_reports` (종·사이드바와 같은 숫자 · 재감사 v2 §3)
  const { queueCategories } = useAdminStorePointPendingCount();
  const reportedCount = sumAdminQueueCountsForCategories(["feed_ad_reports"], queueCategories);
  const tabs = [
    { id: "restrictions", label: t("ads_sanction_tab_restrictions") },
    { id: "reported", label: t("ads_sanction_tab_reported"), count: reportedCount || null },
    { id: "events", label: t("ads_sanction_tab_events") },
  ] as const;
  // 선택 탭 = 주소 `?tab=` (AdminTabs 가 바꿈) — 새로고침·링크로 들어와도 같은 탭
  const tab = resolveAdminTabValue(searchParams?.get("tab"), tabs, TAB_IDS[0]) as TabId;

  return (
    <div className={ADS_CONSOLE_PAGE_CLASS} data-admin-ads-sanctions="1">
      {/* 제목 = 메뉴 라벨 (F6-B 계약 · C1 메뉴 키 ads-console-sanctions) */}
      <AdminPageHeader titleKey="ads_console_menu_sanctions" descriptionKey="ads_sanction_page_desc" />
      <AdminTabs tabs={tabs} ariaLabel={t("ads_console_menu_sanctions")} idBase="ads-sanctions" defaultValue={TAB_IDS[0]} />
      <div
        role="tabpanel"
        id={adminTabPanelId("ads-sanctions", tab)}
        aria-labelledby={adminTabButtonId("ads-sanctions", tab)}
      >
        {tab === "restrictions" ? <RestrictionsPanel /> : tab === "reported" ? <ReportedPanel /> : <EventsPanel />}
      </div>
    </div>
  );
}

function RestrictionsPanel() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const action = useAdminRouteAction(ROUTE);
  const [scope, setScope] = useState<"active" | "all">("active");
  const [rows, setRows] = useState<AdRestrictionListRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const toast = useAdminToast();
  const [busy, setBusy] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    const r = await getJson<{ rows: AdRestrictionListRow[] }>(`${API}/restrictions?scope=${scope}&limit=200`);
    if (!r.ok) {
      setLoadError(r.error);
      return;
    }
    setRows(r.data.rows);
  }, [scope]);

  useEffect(() => {
    setRows(null);
    void load();
  }, [load]);

  const lift = async (row: AdRestrictionListRow) => {
    if (!action.allowed) return;
    const name = row.subjectName ?? t(row.subjectType === "member" ? "ads_sanction_subject_member" : "ads_sanction_subject_store");
    const c = await confirmAdminAction({
      level: adminActionLevel("resume"),
      ko,
      title: t("ads_sanction_lift_title"),
      description: t("ads_sanction_lift_desc", { name }),
      confirmLabel: t("ads_sanction_lift_btn"),
    });
    if (!c.ok) return;
    setBusy(true);
    try {
      const res = await fetch(`${API}/restrictions/${encodeURIComponent(row.id)}/lift`, {
        method: "POST",
        credentials: "include",
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j.ok) {
        toast.error(t(errorKey(j.error)));
        return;
      }
      await load();
    } catch {
      toast.error(t("ads_sanction_err_generic"));
    } finally {
      setBusy(false);
    }
  };

  const periodText = (r: AdRestrictionListRow) =>
    r.endsAt
      ? `${formatAdminManilaDate(r.startsAt)} ~ ${t("ads_sanction_period_until", { date: formatAdminManilaDate(r.endsAt) })}`
      : `${formatAdminManilaDate(r.startsAt)} ~ ${t("ads_sanction_duration_permanent")}`;

  const stateKey = (s: AdRestrictionListRow["state"]): MessageKey =>
    s === "active" ? "ads_sanction_status_active" : s === "lifted" ? "ads_sanction_status_lifted" : "ads_sanction_status_expired";

  return (
    <AdminCard>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <AdminChipButton selected={scope === "active"} onClick={() => setScope("active")}>
          {t("ads_sanction_filter_active")}
        </AdminChipButton>
        <AdminChipButton selected={scope === "all"} onClick={() => setScope("all")}>
          {t("ads_console_filter_all")}
        </AdminChipButton>
        <div className="ml-auto">
          <AdminActionButton variant="primary" disabled={!action.allowed} onClick={() => setDialogOpen(true)}>
            {t("ads_sanction_register_btn")}
          </AdminActionButton>
        </div>
      </div>
      {loadError ? (
        <AdminErrorState ko={ko} code={loadError} onRetry={() => void load()} />
      ) : rows === null ? (
        <AdminLoadingState ko={ko} />
      ) : rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("ads_sanction_empty_restrictions")} />
      ) : (
        <AdminManagementTableViewport frame="none">
          <table className="w-full sam-text-helper" data-admin-ad-restrictions="1">
            <thead>
              <tr>
                <th className={TH}>{t("ads_sanction_col_subject")}</th>
                <th className={TH}>{t("ads_sanction_col_type")}</th>
                <th className={TH}>{t("ads_sanction_col_period")}</th>
                <th className={TH}>{t("ads_sanction_col_reason")}</th>
                <th className={TH}>{t("ads_sanction_col_admin")}</th>
                <th className={TH}>{t("ads_sanction_col_status")}</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-sam-border-soft" data-admin-ad-restriction={r.id}>
                  <td className={`${TD} text-sam-fg`}>
                    {r.subjectName ?? "—"}
                    {r.memo ? <p className="mt-0.5 text-sam-muted">{r.memo}</p> : null}
                  </td>
                  <td className={TD}>
                    {t(r.subjectType === "member" ? "ads_sanction_subject_member" : "ads_sanction_subject_store")}
                  </td>
                  <td className={`${TD} tabular-nums`}>{periodText(r)}</td>
                  <td className={TD}>{t(AD_SANCTION_REASON_LABEL_KEY[r.reasonCode])}</td>
                  <td className={TD}>
                    {r.createdByName ?? "—"}
                    <p className="mt-0.5 tabular-nums text-sam-muted">{formatAdminManilaDateTime(r.createdAt)}</p>
                  </td>
                  <td className={TD}>{t(stateKey(r.state))}</td>
                  <td className={`${TD} text-right`}>
                    {r.state === "active" ? (
                      <AdminActionButton
                        size="sm"
                        variant="secondary"
                        disabled={busy || !action.allowed}
                        onClick={() => void lift(r)}
                      >
                        {t("ads_sanction_lift_btn")}
                      </AdminActionButton>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
      <AdminAdRestrictionRegisterDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onSaved={() => {
          setDialogOpen(false);
          void load();
        }}
        errorText={(code) => t(errorKey(code))}
      />
    </AdminCard>
  );
}

function ReportedPanel() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [scope, setScope] = useState<"open" | "all">("open");
  const [rows, setRows] = useState<ReportedFeedAdRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    const r = await getJson<{ rows: ReportedFeedAdRow[] }>(`${API}/reported?scope=${scope}`);
    if (!r.ok) {
      setLoadError(r.error);
      return;
    }
    setRows(r.data.rows);
  }, [scope]);

  useEffect(() => {
    setRows(null);
    void load();
  }, [load]);

  return (
    <AdminCard>
      <div className="mb-3 flex flex-wrap gap-2">
        <AdminChipButton selected={scope === "open"} onClick={() => setScope("open")}>
          {t("ads_sanction_report_status_open")}
        </AdminChipButton>
        <AdminChipButton selected={scope === "all"} onClick={() => setScope("all")}>
          {t("ads_console_filter_all")}
        </AdminChipButton>
      </div>
      {loadError ? (
        <AdminErrorState ko={ko} code={loadError} onRetry={() => void load()} />
      ) : rows === null ? (
        <AdminLoadingState ko={ko} />
      ) : rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("ads_sanction_empty_reported")} />
      ) : (
        <AdminManagementTableViewport frame="none">
          <table className="w-full sam-text-helper" data-admin-reported-ads="1">
            <thead>
              <tr>
                <th className={TH}>{t("ads_sanction_col_ad")}</th>
                <th className={TH}>{t("ads_sanction_col_advertiser")}</th>
                <th className={`${TH} text-right`}>{t("ads_sanction_col_report_count")}</th>
                <th className={TH}>{t("ads_sanction_col_reported_at")}</th>
                <th className={TH}>{t("ads_sanction_col_report_status")}</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const href = `${adsConsoleDetailHref(r.adKind, r.adId)}${
                  r.latestOpenReportId ? `?reportId=${encodeURIComponent(r.latestOpenReportId)}` : ""
                }`;
                return (
                  <tr key={r.campaignId} className="border-t border-sam-border-soft" data-admin-reported-ad={r.campaignId}>
                    <td className={`${TD} text-sam-fg`}>
                      {r.name || "—"}
                      <p className="mt-0.5 text-sam-muted">{t("ads_console_group_feed_banner")}</p>
                    </td>
                    <td className={TD}>
                      {r.advertiserClass === "member"
                        ? r.advertiserName || t("ads_console_c2_adv_unnamed")
                        : t("ads_console_advertiser_operator")}
                    </td>
                    <td className={`${TD} text-right tabular-nums`}>
                      {formatAdminNumber(r.openCount)} / {formatAdminNumber(r.reportCount)}
                    </td>
                    <td className={`${TD} tabular-nums`}>{formatAdminManilaDateTime(r.lastReportedAt)}</td>
                    <td className={TD}>
                      {t(r.openCount > 0 ? "ads_sanction_report_status_open" : "ads_sanction_report_status_done")}
                    </td>
                    <td className={`${TD} text-right`}>
                      <Link href={href} className={actionClassName("secondary", "", "sm")}>
                        {t("ads_sanction_open_ad_btn")}
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
    </AdminCard>
  );
}

function EventsPanel() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [rows, setRows] = useState<AdSanctionEventRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    const r = await getJson<{ rows: AdSanctionEventRow[] }>(`${API}/events?limit=200`);
    if (!r.ok) {
      setLoadError(r.error);
      return;
    }
    setRows(r.data.rows);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <AdminCard>
      {loadError ? (
        <AdminErrorState ko={ko} code={loadError} onRetry={() => void load()} />
      ) : rows === null ? (
        <AdminLoadingState ko={ko} />
      ) : rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("ads_sanction_empty_events")} />
      ) : (
        <AdminManagementTableViewport frame="none">
          <table className="w-full sam-text-helper" data-admin-sanction-events="1">
            <thead>
              <tr>
                <th className={TH}>{t("ads_sanction_col_ended_at")}</th>
                <th className={TH}>{t("ads_sanction_col_kind")}</th>
                <th className={TH}>{t("ads_sanction_col_reason")}</th>
                <th className={TH}>{t("ads_sanction_col_memo")}</th>
                <th className={TH}>{t("ads_sanction_col_admin")}</th>
                <th className={`${TH} text-right`}>{t("ads_sanction_col_refund")}</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-sam-border-soft" data-admin-sanction-event={r.id}>
                  <td className={`${TD} tabular-nums`}>{formatAdminManilaDateTime(r.createdAt)}</td>
                  <td className={TD}>{isAdSanctionEndKind(r.adKind) ? t(AD_SANCTION_KIND_LABEL_KEY[r.adKind]) : "—"}</td>
                  <td className={TD}>{t(AD_SANCTION_REASON_LABEL_KEY[r.reasonCode])}</td>
                  <td className={`${TD} text-sam-muted`}>{r.memo ?? "—"}</td>
                  <td className={TD}>{r.adminName ?? "—"}</td>
                  <td className={`${TD} text-right tabular-nums`}>
                    {formatAdsConsoleMoney(adsConsoleCurrencyOfKind(r.adKind), r.refundAmount ?? 0, ko ? "ko" : "en") ??
                      t("ads_console_currency_free")}
                  </td>
                  <td className={`${TD} text-right`}>
                    <Link href={adsConsoleDetailHref(r.adKind, r.adId)} className={actionClassName("secondary", "", "sm")}>
                      {t("ads_sanction_open_ad_btn")}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
    </AdminCard>
  );
}
