"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  AUTO_ACTION_TYPE_KEYS,
  DELIVERY_ALERT_LOG_ACTION_KEYS,
} from "@/components/admin/i18n/admin-delivery-alerts-label-keys";
import { AdminTechDetails } from "@/components/admin/ui/AdminStateViews";
import { adminStatusLabel } from "@/lib/admin/status-labels/delivery-status-labels";
import { formatManilaDateTime } from "@/lib/stores/commission/store-commission-ledger-query";

export type AuditLogRow = {
  id: string;
  action_type: string;
  actor_label?: string;
  previous_status: string | null;
  next_status: string | null;
  previous_assignee_label?: string;
  next_assignee_label?: string;
  note: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
};

export function DeliveryAlertLogTimeline({ eventId }: { eventId: string }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const dash = t("admin_del_common_dash");
  const statusText = (v: string | null) => (v ? adminStatusLabel("alert_event", v, ko).label : dash);
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [state, setState] = useState<"idle" | "loading" | "ready" | "error">("idle");

  /** 감사 C-13 — 닫힌 뒤·다른 경고로 바뀐 뒤 늦게 온 응답은 버린다 */
  const abortRef = useRef<AbortController | null>(null);
  const load = useCallback(() => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setState("loading");
    void fetch(
      `/api/admin/delivery-operation-alerts/events/${encodeURIComponent(eventId)}/logs?order=asc&limit=100`,
      { cache: "no-store", credentials: "include", signal: ac.signal }
    )
      .then(async (res) => {
        const j = await res.json().catch(() => null);
        if (ac.signal.aborted) return;
        if (!res.ok) {
          setState("error");
          setLogs([]);
          return;
        }
        const list = Array.isArray(j?.logs) ? j.logs : [];
        setLogs(list.filter((x: unknown): x is AuditLogRow => x != null && typeof x === "object"));
        setState("ready");
      })
      .catch(() => {
        if (ac.signal.aborted) return;
        setState("error");
        setLogs([]);
      });
  }, [eventId]);

  useEffect(() => {
    load();
    return () => {
      abortRef.current?.abort();
    };
  }, [load]);

  if (state === "loading" || state === "idle") {
    return <p className="sam-text-xxs text-sam-muted">{t("admin_del_alert_log_loading")}</p>;
  }
  if (state === "error") {
    return <p className="sam-text-xxs text-sam-warning">{t("admin_del_alert_log_error")}</p>;
  }

  if (!logs.length) {
    return <p className="sam-text-xxs text-sam-muted">{t("admin_del_alert_log_empty")}</p>;
  }

  return (
    <ol className="space-y-2 border-l border-sam-border pl-3 sam-text-xxs text-sam-muted">
      {logs.map((log) => (
        <li key={log.id} className="relative">
          <span className="absolute -left-[5px] top-1.5 h-2 w-2 rounded-full bg-signature/60" aria-hidden />
          <div className="text-sam-fg">
            <span className="font-medium">
              {t(DELIVERY_ALERT_LOG_ACTION_KEYS[log.action_type] ?? "admin_del_alert_log_act_unknown")}
            </span>
            {log.action_type === "auto_action" && typeof log.metadata?.auto_action_type === "string" ? (
              <span className="ml-1 font-normal text-signature">
                ({t(AUTO_ACTION_TYPE_KEYS[String(log.metadata.auto_action_type)] ?? "admin_del_alert_log_act_unknown")})
              </span>
            ) : null}
            {log.actor_label ? <span className="ml-2 text-signature">· {log.actor_label}</span> : null}
            <span className="ml-2 whitespace-nowrap tabular-nums text-sam-muted">
              {formatManilaDateTime(log.created_at)}
            </span>
          </div>
          <div className="mt-0.5">
            {(log.previous_status || log.next_status) && (
              <span>
                {t("admin_del_alert_log_status_change", {
                  prev: statusText(log.previous_status),
                  next: statusText(log.next_status),
                })}
              </span>
            )}
            {(log.previous_assignee_label || log.next_assignee_label) && (
              <span className="ml-2">
                {t("admin_del_alert_log_assignee_change", {
                  prev: log.previous_assignee_label || dash,
                  next: log.next_assignee_label || dash,
                })}
              </span>
            )}
          </div>
          {log.note ? <p className="mt-1 whitespace-pre-wrap text-sam-fg">{log.note}</p> : null}
          {log.metadata && Object.keys(log.metadata).length > 0 ? (
            <AdminTechDetails ko={ko}>
              <pre className="max-h-24 overflow-auto whitespace-pre-wrap">{JSON.stringify(log.metadata)}</pre>
            </AdminTechDetails>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
