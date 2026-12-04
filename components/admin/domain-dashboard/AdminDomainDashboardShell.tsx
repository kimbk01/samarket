"use client";

/**
 * ARO-OPS-UX-002-B2 — Shared Domain Dashboard shell (operator presentation).
 * Frequency taxonomy / raw owner keys / duplicate queues must not surface as primary UI.
 */

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AdminDomainDashboardModel } from "@/lib/admin/domain-dashboard/types";
import {
  adminOperatorLabel,
  adminRecentTitle,
} from "@/lib/admin/operator-ux/operator-labels";
import { translate, type MessageKey } from "@/lib/i18n/messages";

/** 언어 SSOT B4 — 불리언 언어 값으로 카탈로그 문구를 고른다(원래 `ko ? "…" : "…"` 와 같은 결과). */
function tx(ko: unknown, key: MessageKey, vars?: Record<string, string | number>): string {
  return translate(ko ? "ko" : "en", key, vars);
}

function MetricGrid({
  items,
  ko,
  unavailableLabel,
}: {
  items: AdminDomainDashboardModel["currentState"];
  ko: boolean;
  unavailableLabel: string;
}) {
  if (!items.length) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-5">
      {items.map((m) => {
        const body = (
          <>
            <p className="sam-text-helper text-sam-muted">{ko ? m.labelKo : m.labelEn}</p>
            <p className="mt-1 text-[20px] font-semibold tabular-nums text-sam-fg">
              {m.value == null ? (
                <span className="text-sm font-bold text-sam-warning">{unavailableLabel}</span>
              ) : (
                m.value
              )}
            </p>
          </>
        );
        const className =
          "min-h-[5.5rem] rounded-ui-rect border border-sam-border bg-sam-surface px-4 py-3";
        if (m.href) {
          return (
            <Link
              key={m.id}
              href={m.href}
              prefetch={false}
              className={`${className} transition-colors hover:border-signature/40 hover:bg-sam-app`}
              data-admin-domain-metric={m.id}
              data-source={m.source}
            >
              {body}
            </Link>
          );
        }
        return (
          <div key={m.id} className={className} data-admin-domain-metric={m.id} data-source={m.source}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

function ActionGrid({
  items,
  ko,
  unavailableLabel,
  emptyLabel,
  ctaLabel,
}: {
  items: AdminDomainDashboardModel["actionRequired"];
  ko: boolean;
  unavailableLabel: string;
  emptyLabel: string;
  ctaLabel: string;
}) {
  if (!items.length) {
    return (
      <p className="rounded-ui-rect border border-dashed border-sam-border bg-sam-surface px-4 py-6 text-center sam-text-body text-sam-muted">
        {emptyLabel}
      </p>
    );
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {items.map((a) => {
        const body = (
          <>
          <div>
            <p className="mt-1 text-[14px] font-semibold text-sam-fg">{ko ? a.labelKo : a.labelEn}</p>
            {(ko ? a.subKo : a.subEn) ? (
              <p className="mt-1 sam-text-helper text-sam-muted" data-admin-domain-action-sub>
                {ko ? a.subKo : a.subEn}
              </p>
            ) : null}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            {a.href ? (
              <span className="text-[13px] font-semibold text-sam-primary">
                {(ko ? a.ctaKo : a.ctaEn) || ctaLabel}
              </span>
            ) : (
              <span className="text-[13px] text-sam-muted">{tx(ko, "admin_domain_dashboard_list_coming_soon")}</span>
            )}
            {a.count == null ? (
              <span className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-2 py-0.5 text-[12px] font-bold text-sam-warning">
                {unavailableLabel}
              </span>
            ) : (
              <span className="rounded-full bg-sam-primary px-2 py-0.5 text-[12px] font-bold text-sam-on-primary tabular-nums">
                {a.count}
              </span>
            )}
          </div>
          </>
        );
        const cls =
          "flex min-h-[7rem] flex-col justify-between rounded-ui-rect border border-sam-border bg-sam-surface px-4 py-3";
        return a.href ? (
          <Link
            key={a.id}
            href={a.href}
            prefetch={false}
            className={`${cls} transition-colors hover:border-signature/40 hover:bg-sam-app`}
            data-admin-domain-action={a.id}
            data-source={a.source}
            data-owner={a.owner}
          >
            {body}
          </Link>
        ) : (
          <div key={a.id} className={cls} data-admin-domain-action={a.id} data-source={a.source} data-owner={a.owner}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

/** telRING SSOT: 현재 상태 표 — 숫자는 같은 조건 목록으로, 0 은 누를 수 없음 (시안 「대시보드」). */
function StateMatrix({
  matrix,
  ko,
  unavailableLabel,
}: {
  matrix: NonNullable<AdminDomainDashboardModel["stateMatrix"]>;
  ko: boolean;
  unavailableLabel: string;
}) {
  return (
    <div className="space-y-1" data-admin-domain-state-matrix>
      {(ko ? matrix.noteKo : matrix.noteEn) ? (
        <p className="sam-text-helper text-sam-muted">{ko ? matrix.noteKo : matrix.noteEn}</p>
      ) : null}
      <AdminManagementTableViewport>
        <table className="w-full min-w-[36rem] border-collapse text-left sam-text-body">
          <thead className="border-b border-sam-border bg-sam-app text-xs font-medium text-sam-muted">
            <tr>
              <th className="px-3 py-2" />
              {matrix.columns.map((c) => (
                <th key={c.id} className="px-3 py-2">
                  {ko ? c.labelKo : c.labelEn}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-sam-border-soft">
            {matrix.rows.map((r) => (
              <tr key={r.id} data-admin-domain-state-row={r.id}>
                <th scope="row" className="px-3 py-2 font-medium text-sam-fg">
                  {ko ? r.labelKo : r.labelEn}
                </th>
                {r.cells.map((cell, i) => (
                  <td key={matrix.columns[i]?.id ?? i} className="px-3 py-2 tabular-nums">
                    {cell.value == null ? (
                      <span className="sam-text-helper font-bold text-sam-warning">{unavailableLabel}</span>
                    ) : cell.href && cell.value > 0 ? (
                      <Link href={cell.href} prefetch={false} className="font-semibold text-signature underline">
                        {cell.value}
                      </Link>
                    ) : (
                      <span className="text-sam-fg">{cell.value}</span>
                    )}
                    {(ko ? cell.noteKo : cell.noteEn) ? (
                      <span className="ml-1 sam-text-xxs text-sam-muted">{ko ? cell.noteKo : cell.noteEn}</span>
                    ) : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </AdminManagementTableViewport>
    </div>
  );
}

function EntryList({
  items,
  ko,
}: {
  items: AdminDomainDashboardModel["primaryEntries"];
  ko: boolean;
}) {
  if (!items.length) return null;
  return (
    <ul className="divide-y divide-sam-border-soft rounded-ui-rect border border-sam-border bg-sam-surface">
      {items.map((e) => (
        <li key={e.id}>
          <Link
            href={e.href}
            prefetch={false}
            className="flex items-center justify-between gap-3 px-3 py-2.5 hover:bg-sam-app"
            data-admin-domain-entry={e.id}
            data-frequency={e.frequency}
          >
            <span className="sam-text-body text-sam-fg">{ko ? e.labelKo : e.labelEn}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function dedupeIssuesAgainstActions(
  actionRequired: AdminDomainDashboardModel["actionRequired"],
  issues: AdminDomainDashboardModel["issues"]
): AdminDomainDashboardModel["issues"] {
  const actionIds = new Set(actionRequired.map((a) => a.id));
  const actionHrefs = new Set(actionRequired.map((a) => a.href));
  return issues.filter((i) => !actionIds.has(i.id) && !actionHrefs.has(i.href));
}

export function AdminDomainDashboardShell({
  model,
}: {
  model: AdminDomainDashboardModel;
}) {
  const { language, t } = useI18n();
  const ko = language !== "en";
  const unavailableLabel = t("admin_dashboard_unavailable");
  const uniqueIssues = dedupeIssuesAgainstActions(model.actionRequired, model.issues);

  return (
    <div
      className="space-y-5 text-sam-fg"
      data-admin-domain-dashboard={model.domain}
      data-aro-ops-ux-002-b2="1"
      data-operator-ux="1"
    >
      <header data-admin-cp-header="domain">
        <AdminPageHeader
          title={ko ? model.titleKo : model.titleEn}
          description={ko ? model.descriptionKo : model.descriptionEn}
          titleClassName="sam-text-page-title font-semibold tracking-tight text-sam-fg"
          descriptionClassName="mt-1 sam-text-body text-sam-muted"
        />
      </header>

      {model.sectionErrors.length > 0 ? (
        <div
          className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-warning"
          data-admin-domain-section-errors="1"
        >
          {t("admin_domain_dashboard_some_sources_unavailable")}
        </div>
      ) : null}

      <section className="space-y-2" data-admin-domain-section="action-required">
        <h2 className="sam-text-body font-semibold text-sam-fg">
          {t("admin_domain_dashboard_action_required")}
        </h2>
        <ActionGrid
          items={model.actionRequired}
          ko={ko}
          unavailableLabel={unavailableLabel}
          emptyLabel={t("admin_domain_dashboard_no_action_items")}
          ctaLabel={model.actionCta ? (ko ? model.actionCta.ko : model.actionCta.en) : t("admin_domain_dashboard_cta_review")}
        />
      </section>

      <section className="space-y-2" data-admin-domain-section="current-state">
        <h2 className="sam-text-body font-semibold text-sam-fg">
          {t("admin_domain_dashboard_current_state")}
        </h2>
        {model.stateMatrix ? (
          <StateMatrix matrix={model.stateMatrix} ko={ko} unavailableLabel={unavailableLabel} />
        ) : (
          <MetricGrid items={model.currentState} ko={ko} unavailableLabel={unavailableLabel} />
        )}
      </section>

      {model.domainHealth.length > 0 ? (
        <section className="space-y-2" data-admin-domain-section="domain-health">
          <h2 className="sam-text-body font-semibold text-sam-fg">
            {t("admin_domain_dashboard_domain_status")}
          </h2>
          <MetricGrid items={model.domainHealth} ko={ko} unavailableLabel={unavailableLabel} />
        </section>
      ) : null}

      {uniqueIssues.length > 0 ? (
        <section className="space-y-2" data-admin-domain-section="issues">
          <h2 className="sam-text-body font-semibold text-sam-fg">
            {t("admin_domain_dashboard_issues_reports")}
          </h2>
          <ActionGrid
            items={uniqueIssues}
            ko={ko}
            unavailableLabel={unavailableLabel}
            emptyLabel={t("admin_domain_dashboard_no_issues")}
            ctaLabel={model.issuesCta ? (ko ? model.issuesCta.ko : model.issuesCta.en) : t("admin_domain_dashboard_cta_review_report")}
          />
        </section>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="space-y-2" data-admin-domain-section="primary-entries">
          <h2 className="sam-text-body font-semibold text-sam-fg">
            {t("admin_domain_dashboard_quick_management")}
          </h2>
          <EntryList items={model.primaryEntries} ko={ko} />
        </section>
        <section className="space-y-2" data-admin-domain-section="context-entries">
          <h2 className="sam-text-body font-semibold text-sam-fg">
            {t("admin_domain_dashboard_ops_settings")}
          </h2>
          <EntryList items={model.contextEntries} ko={ko} />
        </section>
      </div>

      {model.recent.length > 0 ? (
        <section className="space-y-2" data-admin-domain-section="recent">
          <h2 className="sam-text-body font-semibold text-sam-fg">
            {t("admin_domain_dashboard_recent_activity")}
          </h2>
          <AdminManagementTableViewport>
            <table className="w-full min-w-[36rem] table-fixed text-left sam-text-body-secondary">
              <thead className="border-b border-sam-border sam-text-xxs text-sam-muted">
                <tr>
                  <th className="px-3 py-2">{t("admin_domain_dashboard_item")}</th>
                  <th className="px-3 py-2">{t("admin_domain_dashboard_detail")}</th>
                  <th className="px-3 py-2">{t("admin_domain_dashboard_when")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sam-border-soft">
                {model.recent.map((r) => {
                  const title = adminRecentTitle(
                    r.title,
                    (ko ? r.metaKo : r.metaEn) || t("admin_domain_dashboard_recent_activity_fallback"),
                    r.metaEn || "Recent activity",
                    ko
                  );
                  const metaRaw = (ko ? r.metaKo : r.metaEn) || "";
                  const meta = metaRaw
                    .split(" · ")
                    .map((part) => adminOperatorLabel(part.trim(), ko))
                    .join(" · ");
                  return (
                    <tr key={r.id} className="hover:bg-sam-app/60">
                      <td className="truncate px-3 py-2">
                        {r.href ? (
                          <Link
                            href={r.href}
                            prefetch={false}
                            className="font-medium text-signature hover:underline"
                          >
                            {title}
                          </Link>
                        ) : (
                          title
                        )}
                      </td>
                      <td className="truncate px-3 py-2 text-sam-muted">{meta}</td>
                      <td className="px-3 py-2 sam-text-xxs text-sam-muted">
                        {r.at ? formatAdminManilaDateTime(r.at) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        </section>
      ) : null}
    </div>
  );
}
