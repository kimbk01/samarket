"use client";

import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import {
  deliveryReleaseGateManualCheckLabel,
  isRetiredDeliveryReleaseGateManualCheck,
} from "@/lib/admin/delivery-release-gate/manual-check-labels";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { Sam } from "@/lib/ui/sam-component-classes";
import {
  AdminErrorState,
  AdminLoadingState,
  AdminTechDetails,
  AdminEmptyState,
} from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { catalogPair } from "@/lib/i18n/catalog-pair";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

/** 서버가 내려주는 영어 링크 이름 → 운영자 문구 (경로 기준). */
const LINK_LABELS: Record<string, { ko: string; en: string }> = {
  "/admin/runtime-health": catalogPair("admin_menu_runtime_health"),
  "/admin/ops-console": catalogPair("admin_ops_console_page_title"),
  "/admin/delivery-operations": catalogPair("admin_delivery_operations"),
  "/admin/delivery-auto-actions": catalogPair("admin_menu_delivery_auto_actions"),
  "/admin/delivery-alerts": catalogPair("admin_del_alert_page_title"),
  "/admin/stores/orders": catalogPair("admin_orders"),
};

const OVERALL_LABELS: Record<string, { ko: string; en: string }> = {
  READY: catalogPair("admin_rel_readiness_ready"),
  WARNING: catalogPair("admin_system_health_status_warning"),
  BLOCKED: catalogPair("admin_ops_tools_runbook_btn_block"),
};

const STATUS_LABELS: Record<GateStatus, { ko: string; en: string }> = {
  pass: catalogPair("admin_pass"),
  warn: catalogPair("admin_system_health_status_warning"),
  fail: catalogPair("admin_fail"),
  needs_check: catalogPair("admin_needs_check"),
};

function errCode(status: number, j: { error?: unknown } | null, fallback: string): string {
  const e = j?.error;
  if (typeof e === "string" && /^[a-z][a-z0-9_]*$/i.test(e.trim())) return e.trim();
  if (status === 403) return "forbidden";
  return fallback;
}

/** 수동 점검 저장 오류 코드 → 운영자 문구 (감사 T-16). 모르는 코드는 공통 배너 일반 문구. */
const GATE_SAVE_ERROR_KEYS: Record<string, MessageKey> = {
  checked_required: "admin_dipick_final_c_gate_err_checked_required",
  retired_check: "admin_dipick_final_c_gate_err_retired_check",
  row_missing: "admin_dipick_final_c_gate_err_row_missing",
  missing_key: "admin_dipick_final_c_gate_err_missing_key",
};

function fmtTs(v: string | null | undefined): string {
  return formatAdminManilaDateTime(v);
}

type GateStatus = "pass" | "warn" | "fail" | "needs_check";

type GateItem = {
  key: string;
  status: GateStatus;
  title: string;
  description: string;
  howTo: string;
  links: { label: string; href: string }[];
  checked_at?: string | null;
  /** 서버 기술 정보 (DB 함수명 등) — 접힌 「기술 정보」에만 */
  tech?: string | null;
};

type ManualRow = {
  key: string;
  label: string;
  checked: boolean;
  checked_at: string | null;
  checked_by: string | null;
  note: string | null;
  updated_at: string | null;
};

type GatePayload = {
  ok?: boolean;
  error?: string;
  hint?: string;
  generated_at?: string;
  gate?: {
    overall?: "READY" | "WARNING" | "BLOCKED";
    items?: GateItem[];
    manual?: ManualRow[];
  };
};

function badgeClass(st: GateStatus): string {
  if (st === "pass") return "bg-sam-success-soft text-sam-success border-sam-success/40";
  if (st === "warn") return "bg-sam-warning-soft text-sam-warning border-sam-warning/40";
  if (st === "fail") return "bg-sam-danger-soft text-sam-danger border-sam-danger/40";
  return "bg-sam-surface-muted text-sam-muted border-sam-border";
}

function overallClass(o: string | undefined): string {
  if (o === "READY") return "text-sam-success";
  if (o === "BLOCKED") return "text-sam-danger";
  return "text-sam-warning";
}

export function AdminDeliveryReleaseGatePage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [loadErrStatus, setLoadErrStatus] = useState<number | undefined>(undefined);
  const toast = useAdminToast();
  const [data, setData] = useState<GatePayload | null>(null);
  /** 수동 점검 체크 = 최고관리자 (접근표 action · 서버 PATCH requireSuperAdmin) */
  const writeAction = useAdminRouteAction("/admin/delivery-release-gate");

  const load = useCallback(async () => {
    setLoadErr(null);
    setLoadErrStatus(undefined);
    try {
      const r = await fetch("/api/admin/delivery-release-gate", { cache: "no-store" });
      const j = (await r.json().catch(() => null)) as GatePayload | null;
      if (!r.ok || !j?.ok) {
        setLoadErr(errCode(r.status, j, "load_failed"));
        setLoadErrStatus(r.status);
        /** 갱신 실패 시 직전 정상 판정은 유지 (지시서 §8-5) — 힌트만 갱신. */
        setData((prev) => (prev?.gate ? { ...prev, hint: j?.hint } : j));
        return;
      }
      setData(j);
    } catch {
      setLoadErr("network_error");
    }
  }, []);

  // 진입 때 1회 · [새로고침] 때 다시 읽는다 (운영 점검 화면 — 주기 조회 없음, 관리자 자동 갱신 정책).
  useEffect(() => {
    let alive = true;
    void (async () => {
      setLoading(true);
      await load();
      if (alive) setLoading(false);
    })();
    return () => {
      alive = false;
    };
  }, [load]);

  const gate = data?.gate;
  const items = gate?.items ?? [];
  // 수동 체크 이름 = key 기준 카탈로그 문구 · 폐지된 체크는 숨김 (감사 v3 5절 A안 — API 와 같은 표)
  const manual = (gate?.manual ?? [])
    .filter((m) => !isRetiredDeliveryReleaseGateManualCheck(m.key))
    .map((m) => ({ ...m, label: deliveryReleaseGateManualCheckLabel(m.key, m.label, t) }));
  const overall = gate?.overall ?? "WARNING";

  /** 자동 점검 판정 필터 (화면 안 — 점검 항목은 서버가 한 번에 판정해 준다). */
  const [statusFilter, setStatusFilter] = useState<"" | GateStatus>("");
  const sortedItems = useMemo(() => {
    const rank = (s: GateStatus) => (s === "fail" ? 3 : s === "warn" ? 2 : s === "needs_check" ? 1 : 0);
    return [...items]
      .filter((it) => !statusFilter || it.status === statusFilter)
      .sort((a, b) => rank(b.status) - rank(a.status));
  }, [items, statusFilter]);

  const onToggleManual = async (
    key: string,
    checked: boolean,
    note: string | null,
    /** 체크 변경 = L1 확인 처리 (§2.8). 메모 저장(onBlur)은 내부 메모라 확인 없이 저장한다. */
    confirmLabel?: string
  ) => {
    if (busyKey || !writeAction.allowed) return;
    if (confirmLabel) {
      const confirmed = await confirmAdminAction({
        level: adminActionLevel("save"),
        ko,
        title: checked
          ? t("admin_system_mark_manual_check_done")
          : t("admin_system_clear_manual_check"),
        description: confirmLabel,
        confirmLabel: checked ? t("admin_system_mark_done") : t("admin_system_clear"),
      });
      if (!confirmed.ok) return;
    }
    setBusyKey(key);
    try {
      const r = await fetch("/api/admin/delivery-release-gate", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, checked, note }),
      });
      const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!r.ok || !j?.ok) throw new Error(errCode(r.status, j, "update_failed"));
      await load();
    } catch (e) {
      const code = e instanceof Error && /^[a-z][a-z0-9_]*$/i.test(e.message) ? e.message : "network_error";
      toast.error(GATE_SAVE_ERROR_KEYS[code] ? t(GATE_SAVE_ERROR_KEYS[code]) : adminOperatorErrorMessage(code, ko));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className={`${Sam.page} bg-sam-app min-h-[75vh] px-4 py-8`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <AdminPageHeader titleKey="admin_menu_delivery_release_gate" descriptionKey="admin_delivery_gate_subtitle" />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <AdminActionLink href="/admin/ops-console" variant="secondary">
            {t("admin_system_ops_console")}
          </AdminActionLink>
          <AdminActionLink href="/admin/runtime-health" variant="secondary">
            {t("admin_system_runtime_health")}
          </AdminActionLink>
          <AdminActionButton variant="secondary" onClick={() => void load()} disabled={!!busyKey}>
            {adminCta("refresh", ko)}
          </AdminActionButton>
        </div>
      </div>

      {!writeAction.allowed && writeAction.reason ? (
        <p data-admin-action-denied="1" className="mt-3 sam-text-helper text-sam-muted">
          {t("admin_system_manual_checks_disabled", { reason: writeAction.reason })}
        </p>
      ) : null}

      <div className={`mt-6 ${Sam.card.base} ${Sam.card.pad}`}>
        <div className="text-sm text-sam-muted">{t("admin_system_overall")}</div>
        <div className={`mt-1 text-[20px] font-semibold ${overallClass(overall)}`}>
          {OVERALL_LABELS[overall] ? (ko ? OVERALL_LABELS[overall].ko : OVERALL_LABELS[overall].en) : overall}
        </div>
        <div className="mt-2 text-xs text-sam-muted">
          {t("admin_system_generated_at")}: {fmtTs(data?.generated_at)}
        </div>
      </div>

      {loading ? (
        <div className="mt-6">
          <AdminLoadingState ko={ko} label={t("common_loading")} />
        </div>
      ) : null}
      {loadErr ? (
        <div className="mt-6">
          <AdminErrorState ko={ko} code={loadErr} httpStatus={loadErrStatus} onRetry={() => void load()} />
          {data?.hint ? <AdminTechDetails ko={ko}>{data.hint}</AdminTechDetails> : null}
        </div>
      ) : null}

      <div className={`mt-6 ${Sam.card.base} ${Sam.card.pad}`}>
        <div className="font-medium text-sam-fg">{t("admin_delivery_gate_auto_checks")}</div>
        {gate && items.length > 0 ? (
          <AdminFilterBar
            ko={ko}
            className="mt-3"
            draft={{ q: "", from: "", to: "" }}
            onDraftChange={() => {}}
            onSubmit={() => void load()}
            onReset={() => setStatusFilter("")}
            pending={loading || !!busyKey}
            showPeriod={false}
            showSearch={false}
            status={{
              value: statusFilter,
              onChange: (v) => setStatusFilter(v as "" | GateStatus),
              label: t("admin_system_status"),
              options: (Object.keys(STATUS_LABELS) as GateStatus[]).map((v) => ({
                value: v,
                label: ko ? STATUS_LABELS[v].ko : STATUS_LABELS[v].en,
              })),
            }}
          />
        ) : null}
        {sortedItems.length === 0 ? (
          gate ? (
            <div className="mt-3">
              {statusFilter ? (
                <AdminEmptyState ko={ko} onReset={() => setStatusFilter("")} />
              ) : (
                <AdminEmptyState ko={ko} message={t("admin_delivery_gate_no_items")} />
              )}
            </div>
          ) : null
        ) : (
          <AdminManagementTableViewport frame="none" className="mt-3">
            <table className="w-full min-w-[48rem] border-collapse text-left sam-text-body-secondary" data-release-gate-auto-table="1">
              <thead>
                <tr className="border-b border-sam-border text-left sam-text-xxs text-sam-muted">
                  <th className="py-2 pr-2 font-medium">{t("admin_system_status")}</th>
                  <th className="py-2 pr-2 font-medium">{t("admin_system_check")}</th>
                  <th className="py-2 pr-2 font-medium">{t("admin_system_how")}</th>
                  <th className="py-2 pr-2 font-medium">{t("admin_system_checked_at")}</th>
                  <th className="py-2 pr-2 font-medium">{t("admin_system_links")}</th>
                </tr>
              </thead>
              <tbody>
                {sortedItems.map((it) => (
                  <tr key={it.key} className="border-b border-sam-border/70 align-top" data-release-gate-item={it.key}>
                    <td className="py-2 pr-2">
                      <span className={`inline-block whitespace-nowrap rounded-ui-rect border px-2 py-1 text-xs font-medium ${badgeClass(it.status)}`}>
                        {STATUS_LABELS[it.status] ? (ko ? STATUS_LABELS[it.status].ko : STATUS_LABELS[it.status].en) : it.status}
                      </span>
                    </td>
                    <td className="py-2 pr-2">
                      <div className="font-medium text-sam-fg">{it.title}</div>
                      <div className="mt-1 text-xs text-sam-muted break-all">{it.description}</div>
                      {it.tech ? <AdminTechDetails ko={ko}>{it.tech}</AdminTechDetails> : null}
                    </td>
                    <td className="py-2 pr-2 text-xs text-sam-muted">{it.howTo}</td>
                    <td className="whitespace-nowrap py-2 pr-2 text-xs text-sam-muted">
                      {it.checked_at ? fmtTs(it.checked_at) : "—"}
                    </td>
                    <td className="py-2 pr-2">
                      {it.links?.length ? (
                        <div className="flex flex-wrap gap-2">
                          {it.links.map((l) => (
                            <AdminActionLink key={l.href + l.label} href={l.href} variant="secondary" size="sm">
                              {LINK_LABELS[l.href] ? (ko ? LINK_LABELS[l.href].ko : LINK_LABELS[l.href].en) : l.label}
                            </AdminActionLink>
                          ))}
                        </div>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
      </div>

      <div className={`mt-6 ${Sam.card.base} ${Sam.card.pad}`}>
        <div className="font-medium text-sam-fg">{t("admin_delivery_gate_manual_checks")}</div>
        {manual.length === 0 ? (
          gate ? (
            <div className="mt-3">
              <AdminEmptyState ko={ko} message={t("admin_delivery_gate_manual_empty")} />
            </div>
          ) : null
        ) : (
          <AdminManagementTableViewport frame="none" className="mt-3">
            <table className="w-full min-w-[40rem] border-collapse text-left sam-text-body-secondary" data-release-gate-manual-table="1">
              <thead>
                <tr className="border-b border-sam-border text-left sam-text-xxs text-sam-muted">
                  <th className="py-2 pr-2 font-medium">{t("admin_system_check_2")}</th>
                  <th className="py-2 pr-2 font-medium">{t("admin_system_checked_at")}</th>
                  <th className="py-2 pr-2 font-medium">{t("admin_system_memo")}</th>
                </tr>
              </thead>
              <tbody>
                {manual.map((m) => (
                  <tr key={m.key} className="border-b border-sam-border/70 align-top" data-release-gate-manual={m.key}>
                    <td className="py-2 pr-2">
                      <label className="flex items-center gap-2 text-sam-fg">
                        <input
                          type="checkbox"
                          checked={m.checked}
                          disabled={busyKey === m.key || !writeAction.allowed}
                          onChange={(e) => void onToggleManual(m.key, e.target.checked, m.note, m.label)}
                        />
                        {m.label}
                      </label>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-2 text-xs text-sam-muted">
                      {m.checked_at ? fmtTs(m.checked_at) : t("admin_delivery_gate_unchecked")}
                    </td>
                    <td className="py-2 pr-2">
                      <input
                        className="w-full rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-sm"
                        placeholder={t("admin_delivery_gate_memo_placeholder")}
                        defaultValue={m.note ?? ""}
                        onBlur={(e) => {
                          const next = e.target.value.trim();
                          if (next === (m.note ?? "")) return;
                          void onToggleManual(m.key, m.checked, next || null);
                        }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
      </div>
    </div>
  );
}
