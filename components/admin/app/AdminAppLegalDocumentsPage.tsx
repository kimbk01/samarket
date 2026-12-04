"use client";

import { useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminToneBadge, type AdminTone } from "@/components/admin/ui/AdminToneBadge";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDate } from "@/lib/admin/metrics/manila-period";
import {
  APP_LEGAL_KINDS,
  APP_LEGAL_LOCALES,
  pickCurrentPublishedLegalDoc,
  type AppLegalDocumentRow,
  type AppLegalKind,
  type AppLegalLocale,
} from "@/lib/legal/app-legal-documents";
import { AdminLegalVersionCompare } from "@/components/admin/app/AdminLegalVersionCompare";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

/** `APP_LEGAL_KIND_LABEL` 과 같은 카탈로그 키 — 화면은 `t(key)` */
const KIND_LABEL_KEY = {
  terms: "legal_terms",
  privacy: "legal_privacy",
  marketing: "legal_benefits_events_consent_optional",
  store_partner_terms: "store_partner_terms_kind_label",
} as const satisfies Record<AppLegalKind, string>;

/** 언어 이름 키 — `admin_platform_v3_lang_<locale>` */
const localeLabelKey = (locale: AppLegalLocale) => `admin_platform_v3_lang_${locale}` as const;

/** 화면 상태 — 적용 중(고객이 지금 보는 판) / 게시됨(적용 전·지난 판) / 초안 */
type LegalRowStatus = "current" | "published" | "draft";
const LEGAL_ROW_STATUSES: readonly LegalRowStatus[] = ["current", "published", "draft"];
const STATUS_LABEL_KEY = {
  current: "admin_legal_v3_status_current",
  published: "admin_legal_v3_status_published",
  draft: "admin_legal_v3_status_draft",
} as const satisfies Record<LegalRowStatus, string>;
const STATUS_TONE: Record<LegalRowStatus, AdminTone> = {
  current: "success",
  published: "neutral",
  draft: "waiting",
};

/**
 * 약관·개인정보 (플랫폼 감사 v3 §3-11) — 위: 종류×언어 칸(「적용 중 v… · 시행 …」 + [새 버전]) ·
 * 아래: 버전 기록 표(종류·언어·버전·제목·상태·시행일·게시일·관리) + 종류·언어·상태 거름.
 * 「적용 중」 = 고객 화면과 같은 고르기(`pickCurrentPublishedLegalDoc`).
 */
export function AdminAppLegalDocumentsPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  /** 쓰기(새 버전) — 접근표 action perm("settings"). 서버 가드는 그대로. 편집 화면 열기(내용 보기)는 막지 않는다. */
  const action = useAdminRouteAction("/admin/app/legal");
  const [items, setItems] = useState<AppLegalDocumentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [tableMissing, setTableMissing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [loadStatus, setLoadStatus] = useState<number | undefined>(undefined);
  const [reloadKey, setReloadKey] = useState(0);
  const [kindFilter, setKindFilter] = useState<AppLegalKind | "all">("all");
  const [localeFilter, setLocaleFilter] = useState<AppLegalLocale | "all">("all");
  const [statusFilter, setStatusFilter] = useState<LegalRowStatus | "all">("all");

  /** 조회 실패(네트워크 포함)는 오류 상태 + [새로고침] — 직전 목록은 지우지 않는다 (R7). */
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/admin/app-legal-documents", {
          credentials: "include",
          cache: "no-store",
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          documents?: AppLegalDocumentRow[];
          table_missing?: boolean;
          error?: string;
        };
        if (cancelled) return;
        if (json.table_missing) setTableMissing(true);
        if (res.ok && json.ok && Array.isArray(json.documents)) setItems(json.documents);
        else if (!json.table_missing) {
          setLoadError(json.error || "load_failed");
          setLoadStatus(res.status);
        }
      } catch {
        if (!cancelled) {
          setLoadError("network_error");
          setLoadStatus(undefined);
        }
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
    setLoadError("");
    setLoadStatus(undefined);
    setReloadKey((k) => k + 1);
  };

  /** 종류×언어별 지금 적용 중인 문서 (고객 화면과 같은 고르기) */
  const currentByCell = useMemo(() => {
    const map = new Map<string, AppLegalDocumentRow>();
    for (const kind of APP_LEGAL_KINDS) {
      for (const locale of APP_LEGAL_LOCALES) {
        const cur = pickCurrentPublishedLegalDoc(
          items.filter((d) => d.kind === kind && d.locale === locale && d.status === "published")
        );
        if (cur) map.set(`${kind}:${locale}`, cur);
      }
    }
    return map;
  }, [items]);
  const currentIds = useMemo(() => new Set([...currentByCell.values()].map((d) => d.id)), [currentByCell]);

  const rowStatus = (d: AppLegalDocumentRow): LegalRowStatus =>
    d.status !== "published" ? "draft" : currentIds.has(d.id) ? "current" : "published";

  const filtered = items.filter(
    (d) =>
      (kindFilter === "all" || d.kind === kindFilter) &&
      (localeFilter === "all" || d.locale === localeFilter) &&
      (statusFilter === "all" || rowStatus(d) === statusFilter)
  );

  const newVersionButton = (kind: AppLegalKind, locale: AppLegalLocale) =>
    action.allowed ? (
      <AdminActionLink
        href={`/admin/app/legal/create?kind=${kind}&locale=${locale}`}
        variant="secondary"
        size="sm"
      >
        {t("admin_legal_v3_new_version")}
      </AdminActionLink>
    ) : (
      <AdminActionButton variant="secondary" size="sm" disabled title={action.reason ?? undefined}>
        {t("admin_legal_v3_new_version")}
      </AdminActionButton>
    );

  return (
    <div className="space-y-4">
      <AdminPageHeader
        titleKey="admin_menu_legal"
        actions={{
          secondary: [
            <AdminActionLink key="policy" href="/admin/app/legal/policy" variant="secondary">
              {t("admin_legal_consent_policy")}
            </AdminActionLink>,
            <AdminActionLink key="consents" href="/admin/app/legal/member-consents" variant="secondary">
              {t("admin_legal_member_consents")}
            </AdminActionLink>,
          ],
        }}
      />
      {!action.allowed && action.reason ? (
        <p className="sam-text-helper text-sam-muted" data-admin-action-denied="1">
          {t("admin_app_actions_disabled", { reason: String(action.reason) })}
        </p>
      ) : null}
      {loading ? (
        <AdminLoadingState ko={ko} label={t("admin_dashboard_loading")} />
      ) : loadError ? (
        <AdminErrorState ko={ko} code={loadError} httpStatus={loadStatus} onRetry={reload} />
      ) : tableMissing ? (
        <AdminEmptyState ko={ko} message={t("admin_legal_v3_unavailable")} />
      ) : (
        <>
          <AdminManagementTableViewport>
            <table className="min-w-full text-left text-[13px]" data-admin-legal-grid="1">
              <thead className="border-b border-sam-border bg-sam-app text-[12px] text-sam-muted">
                <tr>
                  <th className="px-3 py-2">{t("admin_legal_v3_col_kind")}</th>
                  {APP_LEGAL_LOCALES.map((locale) => (
                    <th key={locale} className="px-3 py-2">
                      {t(localeLabelKey(locale))}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {APP_LEGAL_KINDS.map((kind) => (
                  <tr key={kind} className="border-b border-sam-border-soft align-top">
                    <td className="whitespace-nowrap px-3 py-2 font-medium text-sam-fg">{t(KIND_LABEL_KEY[kind])}</td>
                    {APP_LEGAL_LOCALES.map((locale) => {
                      const cur = currentByCell.get(`${kind}:${locale}`);
                      return (
                        <td key={locale} className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            {cur ? (
                              <AdminActionLink
                                href={`/admin/app/legal/${cur.id}/edit`}
                                variant="ghost"
                                size="sm"
                                className="px-0"
                              >
                                {t("admin_legal_v3_in_effect", {
                                  version: cur.version,
                                  date: formatAdminManilaDate(cur.effective_at ?? cur.published_at),
                                })}
                              </AdminActionLink>
                            ) : (
                              <span className="text-[12px] text-sam-muted">{t("admin_legal_v3_none_in_effect")}</span>
                            )}
                            {newVersionButton(kind, locale)}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>

          <section className="space-y-2">
            <h2 className="text-[16px] font-semibold text-sam-fg">{t("admin_legal_v3_history_title")}</h2>
            <div className="flex flex-wrap items-center gap-1">
              <AdminChipButton selected={kindFilter === "all"} onClick={() => setKindFilter("all")}>
                {t("admin_legal_v3_filter_all_kinds")}
              </AdminChipButton>
              {APP_LEGAL_KINDS.map((k) => (
                <AdminChipButton key={k} selected={kindFilter === k} onClick={() => setKindFilter(k)}>
                  {t(KIND_LABEL_KEY[k])}
                </AdminChipButton>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-1">
              <AdminChipButton selected={localeFilter === "all"} onClick={() => setLocaleFilter("all")}>
                {t("admin_legal_v3_filter_all_langs")}
              </AdminChipButton>
              {APP_LEGAL_LOCALES.map((l) => (
                <AdminChipButton key={l} selected={localeFilter === l} onClick={() => setLocaleFilter(l)}>
                  {t(localeLabelKey(l))}
                </AdminChipButton>
              ))}
              <span className="mx-1 text-sam-muted">|</span>
              <AdminChipButton selected={statusFilter === "all"} onClick={() => setStatusFilter("all")}>
                {t("admin_legal_v3_filter_all_status")}
              </AdminChipButton>
              {LEGAL_ROW_STATUSES.map((s) => (
                <AdminChipButton key={s} selected={statusFilter === s} onClick={() => setStatusFilter(s)}>
                  {t(STATUS_LABEL_KEY[s])}
                </AdminChipButton>
              ))}
            </div>
            {items.length === 0 ? (
              <AdminEmptyState ko={ko} message={t("admin_app_legal_empty")} />
            ) : filtered.length === 0 ? (
              <AdminEmptyState
                ko={ko}
                onReset={() => {
                  setKindFilter("all");
                  setLocaleFilter("all");
                  setStatusFilter("all");
                }}
              />
            ) : (
              <AdminManagementTableViewport frame="none" className="rounded-ui-rect border border-sam-border">
                <table className="min-w-full text-left text-[13px]">
                  <thead className="border-b border-sam-border bg-sam-app text-[12px] text-sam-muted">
                    <tr>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_kind")}</th>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_lang")}</th>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_version")}</th>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_title")}</th>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_status")}</th>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_effective")}</th>
                      <th className="px-3 py-2">{t("admin_legal_v3_col_published")}</th>
                      <th className="px-3 py-2">{t("admin_notice_v3_col_manage")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((d) => {
                      const st = rowStatus(d);
                      return (
                        <tr key={d.id} className="border-b border-sam-border-soft">
                          <td className="whitespace-nowrap px-3 py-2">{t(KIND_LABEL_KEY[d.kind])}</td>
                          <td className="whitespace-nowrap px-3 py-2">{t(localeLabelKey(d.locale))}</td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-[12px]">{d.version}</td>
                          <td className="max-w-[260px] truncate px-3 py-2">{d.title}</td>
                          <td className="whitespace-nowrap px-3 py-2">
                            <AdminToneBadge tone={STATUS_TONE[st]}>{t(STATUS_LABEL_KEY[st])}</AdminToneBadge>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">
                            {formatAdminManilaDate(d.effective_at)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-[12px] text-sam-muted">
                            {formatAdminManilaDate(d.published_at)}
                          </td>
                          <td className="px-3 py-2">
                            <AdminActionLink href={`/admin/app/legal/${d.id}/edit`} variant="ghost" size="sm">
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
          {items.length > 0 ? <AdminLegalVersionCompare documents={items} /> : null}
        </>
      )}
    </div>
  );
}
