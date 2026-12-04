"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  SANCTION_LEDGER_SOURCE_LABEL,
  type AdminSanctionLedgerRow,
  type SanctionLedgerExclusion,
  type SanctionLedgerSource,
} from "@/lib/admin-reports/admin-sanction-ledger-query";
import { sanctionLedgerReasonText } from "@/lib/admin-reports/sanction-ledger-action-label";
import { SanctionLedgerActionLabel } from "@/components/admin/reports/SanctionLedgerActionLabel";
import { ADMIN_USERS_LITE_CARD } from "@/lib/ui/admin-users-lite-styles";

type State =
  | { status: "loading" }
  | { status: "error"; code: string; httpStatus?: number }
  | {
      status: "ok";
      rows: AdminSanctionLedgerRow[];
      total: number;
      nextCursor: string | null;
      excluded: SanctionLedgerExclusion[];
      /** 이 회원 대상 신고가 상한(1,000건)을 넘어 신고 처리 기록은 최근 신고분만 */
      reportsCapped: boolean;
    };

/**
 * 회원 상세 「제재」 탭 (어드민 감사 5단계 G6) — 제재 기록과 같은 원장(신고 처리 · 기능 제한·경고 · 계정 조치 · 모임 제재)을
 * 이 회원으로 좁혀 읽기만 한다. 해제·처리는 각 행의 도메인 화면에서 (그 화면의 권한·사유·감사 그대로).
 * 원장·scope 별 열람 권한이 없으면 서버가 빼고 「일부 원장 제외」로 알린다.
 */
export function AdminMemberSanctionsPanel({ userId }: { userId: string }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [cursor, setCursor] = useState("");
  const [trail, setTrail] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    void (async () => {
      try {
        const qs = new URLSearchParams({ limit: "20", cursor });
        const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/sanctions?${qs.toString()}`, {
          credentials: "include",
          cache: "no-store",
        });
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          rows?: AdminSanctionLedgerRow[];
          total?: number;
          nextCursor?: string | null;
          excludedSources?: SanctionLedgerExclusion[];
          reportsCapped?: boolean;
        };
        if (cancelled) return;
        if (!res.ok || !json.ok) {
          setState({ status: "error", code: json.error ?? "load_failed", httpStatus: res.status });
          return;
        }
        const rows = json.rows ?? [];
        setState({
          status: "ok",
          rows,
          total: json.total ?? rows.length,
          nextCursor: json.nextCursor || null,
          excluded: json.excludedSources ?? [],
          reportsCapped: json.reportsCapped === true,
        });
      } catch {
        if (!cancelled) setState({ status: "error", code: "network_error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, cursor, reloadKey]);

  const sourceLabel = (src: SanctionLedgerSource | undefined) => {
    const l = SANCTION_LEDGER_SOURCE_LABEL[src ?? "report_actions"];
    return ko ? l.ko : l.en;
  };
  const excludedText = (reason: "permission" | "filter") =>
    state.status === "ok"
      ? state.excluded
          .filter((e) => e.reason === reason)
          .map((e) => `${sourceLabel(e.source)}${e.scope ? ` (${e.scope})` : ""}`)
          .join(", ")
      : "";
  const stateText = (r: AdminSanctionLedgerRow) => {
    if (r.revoked_at) return t("admin_member_sanctions_revoked_at", { time: `${formatAdminManilaDateTime(r.revoked_at)} PHT` });
    if (r.end_at) return t("admin_member_sanctions_until", { time: `${formatAdminManilaDateTime(r.end_at)} PHT` });
    return "—";
  };

  return (
    <section className={`${ADMIN_USERS_LITE_CARD} space-y-3`} data-member-sanctions-panel="1">
      <p className="sam-text-helper text-sam-muted">{t("admin_member_sanctions_intro")}</p>
      {excludedText("permission") ? (
        <div className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-fg">
          {t("admin_reports_some_ledgers_excluded_not_list", { ledgers: excludedText("permission") })}
        </div>
      ) : null}
      {state.status === "ok" && state.reportsCapped ? (
        <div className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-fg">
          {t("admin_member_sanctions_reports_capped")}
        </div>
      ) : null}
      {excludedText("filter") ? (
        <div className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-helper text-sam-muted">
          {t("admin_reports_member_filter_excludes_ledgers", { ledgers: excludedText("filter") })}
        </div>
      ) : null}

      {state.status === "loading" ? (
        <AdminLoadingState ko={ko} />
      ) : state.status === "error" ? (
        <AdminErrorState ko={ko} code={state.code} httpStatus={state.httpStatus} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : state.rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={t("admin_sanction_ledger_empty")} />
      ) : (
        <AdminManagementTableViewport>
          <table className="w-full min-w-[640px] border-collapse sam-text-body">
            <thead>
              <tr className="border-b border-sam-border bg-sam-app">
                <th className="px-3 py-2 text-left font-medium text-sam-fg">{t("admin_sanction_ledger_th_at")} (PHT)</th>
                <th className="px-3 py-2 text-left font-medium text-sam-fg">{t("admin_reports_ledger")}</th>
                <th className="px-3 py-2 text-left font-medium text-sam-fg">{t("admin_sanction_ledger_th_action")}</th>
                <th className="px-3 py-2 text-left font-medium text-sam-fg">{t("admin_sanction_ledger_th_reason")}</th>
                <th className="px-3 py-2 text-left font-medium text-sam-fg">{t("admin_member_sanctions_th_state")}</th>
                <th className="px-3 py-2 text-left font-medium text-sam-fg">{t("admin_reports_by")}</th>
                <th className="px-3 py-2 text-left font-medium text-sam-fg" />
              </tr>
            </thead>
            <tbody>
              {state.rows.map((r) => (
                <tr key={`${r.source ?? "report_actions"}:${r.action_id}`} className="border-b border-sam-border-soft" data-ledger-source={r.source ?? "report_actions"}>
                  <td className="whitespace-nowrap px-3 py-2 text-sam-muted">{formatAdminManilaDateTime(r.action_at)}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    <AdminToneBadge tone={r.source === "user_moderation_events" ? "danger" : r.source === "report_actions" ? "neutral" : "warning"}>
                      {sourceLabel(r.source)}
                    </AdminToneBadge>
                  </td>
                  <td className="px-3 py-2">
                    <SanctionLedgerActionLabel source={r.source} code={r.action_type} />
                  </td>
                  <td className="max-w-[200px] truncate px-3 py-2 text-sam-muted">{sanctionLedgerReasonText(t, r, "text_first")}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-sam-muted">{stateText(r)}</td>
                  <td className="px-3 py-2 text-sam-muted">{r.admin_nickname ?? "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {r.source && r.source !== "report_actions" ? (
                      r.source_href ? (
                        <Link href={r.source_href} className="font-medium text-signature hover:underline">
                          {t("admin_reports_domain_screen")}
                        </Link>
                      ) : (
                        "—"
                      )
                    ) : (
                      <Link href={`/admin/reports/${encodeURIComponent(r.report_id)}`} className="font-medium text-signature hover:underline">
                        {t("admin_reports_open_report")}
                      </Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}

      {state.status === "ok" && (trail.length > 0 || state.nextCursor) ? (
        <nav className="flex items-center justify-end gap-2">
          <AdminActionButton
            size="sm"
            disabled={trail.length === 0}
            onClick={() => {
              setCursor(trail[trail.length - 1] ?? "");
              setTrail(trail.slice(0, -1));
            }}
          >
            {t("admin_reports_prev")}
          </AdminActionButton>
          <AdminActionButton
            size="sm"
            disabled={!state.nextCursor}
            onClick={() => {
              if (!state.nextCursor) return;
              setTrail([...trail, cursor]);
              setCursor(state.nextCursor);
            }}
          >
            {t("common_next")}
          </AdminActionButton>
        </nav>
      ) : null}
    </section>
  );
}
