"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  APP_BUSINESS_LOCALES,
  pickPublishedBusinessInfo,
  type AppBusinessLocale,
  type AppPlatformBusinessInfoRow,
} from "@/lib/business/app-platform-business-info";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

/** 언어 이름 키 — `admin_platform_v3_lang_<locale>` */
const localeLabelKey = (locale: AppBusinessLocale) => `admin_platform_v3_lang_${locale}` as const;

const FIELD_KEYS = [
  ["companyName", "admin_app_business_company"],
  ["representativeName", "admin_app_business_representative"],
  ["registrationNumber", "admin_app_business_reg_no"],
  ["mailOrderNumber", "admin_app_business_mail_order"],
  ["address", "admin_app_business_address"],
  ["email", "admin_app_business_email"],
  ["phone", "admin_app_business_phone"],
] as const;

/**
 * 사업자 정보 (플랫폼 감사 v3 §3-12) — 언어별 「지금 앱에 보이는 정보」 카드(앱 `GET /api/business-info` 와 같은
 * `pickPublishedBusinessInfo` 고르기) + [수정] · 아래 버전 기록 표(언어·버전·상태·게시 시각·관리).
 */
export function AdminAppBusinessInfoPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  /** G-18: 사업자 정보 추가·수정 = settings 키 (접근표 action — API 403 과 같은 판정) */
  const action = useAdminRouteAction("/admin/app/business");
  const [items, setItems] = useState<AppPlatformBusinessInfoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);
  const [loadErr, setLoadErr] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  /** 조회 실패를 빈 목록으로 숨기지 않는다 — 오류 상태 + [새로고침], 직전 목록 유지 (R7). */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/admin/app-business-info", {
          credentials: "include",
          cache: "no-store",
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          documents?: AppPlatformBusinessInfoRow[];
          table_missing?: boolean;
          error?: string;
        };
        if (cancelled) return;
        if (json.table_missing) setTableMissing(true);
        if (res.ok && json.ok && Array.isArray(json.documents)) setItems(json.documents);
        else if (!json.table_missing) setLoadErr({ code: json.error || "load_failed", httpStatus: res.status });
      } catch {
        if (!cancelled) setLoadErr({ code: "network_error" });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const reload = () => {
    setLoading(true);
    setLoadErr(null);
    setReloadKey((k) => k + 1);
  };

  const liveByLocale = new Map<AppBusinessLocale, AppPlatformBusinessInfoRow>();
  for (const locale of APP_BUSINESS_LOCALES) {
    const live = pickPublishedBusinessInfo(items.filter((d) => d.locale === locale));
    if (live) liveByLocale.set(locale, live);
  }
  const liveIds = new Set([...liveByLocale.values()].map((d) => d.id));

  const statusOf = (d: AppPlatformBusinessInfoRow) =>
    d.status !== "published" ? "draft" : liveIds.has(d.id) ? "live" : "published";

  return (
    <div className="space-y-4">
      <AdminPageHeader
        titleKey="admin_menu_business"
        actions={{
          primary: action.allowed ? (
            <AdminActionLink href="/admin/app/business/create" variant="primary">
              {adminCta("create", ko)}
            </AdminActionLink>
          ) : (
            <AdminActionButton variant="primary" disabled title={action.reason ?? undefined}>
              {adminCta("create", ko)}
            </AdminActionButton>
          ),
        }}
      />
      {!action.allowed && action.reason ? (
        <p className="sam-text-helper text-sam-muted" data-admin-action-denied="1">
          {action.reason}
        </p>
      ) : null}
      {loading ? (
        <AdminLoadingState ko={ko} label={t("admin_dashboard_loading")} />
      ) : loadErr ? (
        <AdminErrorState ko={ko} code={loadErr.code} httpStatus={loadErr.httpStatus} onRetry={reload} />
      ) : tableMissing ? (
        <AdminEmptyState ko={ko} message={t("admin_business_v3_unavailable")} />
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            {APP_BUSINESS_LOCALES.map((locale) => {
              const live = liveByLocale.get(locale);
              return (
                <section
                  key={locale}
                  data-admin-business-live={locale}
                  className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[14px] font-semibold text-sam-fg">
                      {t("admin_business_v3_live_title", { lang: t(localeLabelKey(locale)) })}
                    </h2>
                    {live ? (
                      action.allowed ? (
                        <AdminActionLink href={`/admin/app/business/${live.id}/edit`} variant="secondary" size="sm">
                          {adminCta("edit", ko)}
                        </AdminActionLink>
                      ) : (
                        <AdminActionLink href={`/admin/app/business/${live.id}/edit`} variant="ghost" size="sm">
                          {t("admin_business_v3_view")}
                        </AdminActionLink>
                      )
                    ) : null}
                  </div>
                  {live ? (
                    <>
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
                        {FIELD_KEYS.map(([field, key]) => (
                          <div key={field} className="contents">
                            <dt className="text-sam-muted">{t(key)}</dt>
                            <dd className="break-words text-sam-fg">{live[field] || "—"}</dd>
                          </div>
                        ))}
                      </dl>
                      <p className="text-[12px] text-sam-muted">
                        {t("admin_business_v3_live_meta", {
                          version: live.version || "—",
                          date: formatAdminManilaDateTime(live.publishedAt),
                        })}
                      </p>
                    </>
                  ) : (
                    <p className="text-[13px] text-sam-muted">{t("admin_business_v3_none_live")}</p>
                  )}
                </section>
              );
            })}
          </div>

          <section className="space-y-2">
            <h2 className="text-[16px] font-semibold text-sam-fg">{t("admin_business_v3_history_title")}</h2>
            {items.length === 0 ? (
              <AdminEmptyState ko={ko} message={t("admin_app_business_empty")} />
            ) : (
              <AdminManagementTableViewport>
                <table className="min-w-full text-left text-[13px]">
                  <thead className="border-b border-sam-border bg-sam-app text-[12px] text-sam-muted">
                    <tr>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_lang")}</th>
                      <th className="px-3 py-2">{t("admin_app_business_company")}</th>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_version")}</th>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_status")}</th>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_published")}</th>
                      <th className="px-3 py-2">{t("admin_notice_v3_col_updated")}</th>
                      <th className="px-3 py-2">{t("admin_notice_v3_col_manage")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((d) => {
                      const st = statusOf(d);
                      return (
                        <tr key={d.id} className="border-b border-sam-border-soft">
                          <td className="whitespace-nowrap px-3 py-2">{t(localeLabelKey(d.locale))}</td>
                          <td className="max-w-[220px] truncate px-3 py-2">{d.companyName || "—"}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[12px]">{d.version || "—"}</td>
                          <td className="whitespace-nowrap px-3 py-2">
                            <AdminToneBadge tone={st === "live" ? "success" : st === "draft" ? "waiting" : "neutral"}>
                              {t(
                                st === "live"
                                  ? "admin_business_v3_status_live"
                                  : st === "draft"
                                    ? "admin_legal_v3_status_draft"
                                    : "admin_legal_v3_status_published"
                              )}
                            </AdminToneBadge>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">
                            {formatAdminManilaDateTime(d.publishedAt)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">
                            {formatAdminManilaDateTime(d.updatedAt || d.createdAt)}
                          </td>
                          <td className="px-3 py-2">
                            <AdminActionLink href={`/admin/app/business/${d.id}/edit`} variant="ghost" size="sm">
                              {adminCta("edit", ko)}
                            </AdminActionLink>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </AdminManagementTableViewport>
            )}
          </section>
        </>
      )}
    </div>
  );
}
