"use client";

import Link from "next/link";
import { useAdminAutoRefresh } from "@/lib/admin/use-admin-auto-refresh";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { DeliveryAlertLogTimeline } from "@/components/admin/delivery-alerts/DeliveryAlertLogTimeline";
import { AUTO_ACTION_TYPE_KEYS } from "@/components/admin/i18n/admin-delivery-alerts-label-keys";
import { fetchAdminDeliveryOperationAlertsDeduped } from "@/lib/admin/fetch-admin-delivery-operation-alerts-deduped";
import { invalidateAdminFetchCache } from "@/lib/admin/admin-fetch-client";
import { emitAdminQueueChanged } from "@/lib/admin/admin-queue-events";
import {
  AdminEmptyState,
  AdminErrorState,
  AdminLoadingState,
  AdminResultBanner,
  AdminTechDetails,
} from "@/components/admin/ui/AdminStateViews";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminDetailDrawer } from "@/components/admin/ui/AdminDetailDrawer";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminStatusLabel } from "@/lib/admin/status-labels/delivery-status-labels";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import type { MessageKey } from "@/lib/i18n/messages";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type ResultState = { ok: true; message: string } | { ok: false; code: string; message?: string } | null;

type RuleRow = {
  id: string;
  rule_key: string;
  rule_name: string;
  threshold_minutes: number;
  repeat_minutes: number;
  is_active: boolean;
  warning_level: string;
  escalation_level: number;
  escalate_after_minutes?: number;
  max_escalation_level?: number;
  notify_admin: boolean;
  auto_action_enabled?: boolean;
  auto_action_type?: string | null;
  auto_action_delay_minutes?: number | null;
  auto_action_min_escalation_count?: number;
  auto_action_requires_approval?: boolean;
  /** CAS — 저장 시 expected_updated_at 로 보낸다 (DEF-41) */
  updated_at?: string | null;
};

/** C-9: `auto_hold_settlement`(레거시 정산 보류)는 중단 — 선택지에서 제외 (서버도 거부). */
const AUTO_ACTION_VALUES = [
  "",
  "auto_flag_order",
  "auto_reassign_rider",
  "auto_escalate",
  "auto_assign_admin",
  "auto_mark_attention",
  "auto_mute",
] as const;

/** 승인 없이 실행하면 위험한 자동 조치 — 항상 승인 필요. */
const RISKY_AUTO_ACTIONS = new Set(["auto_hold_settlement", "auto_reassign_rider", "auto_mute"]);

/** 규칙 편집 초안 — 저장 버튼을 누르기 전까지 서버에 보내지 않는다 (DEF-41). */
type RuleDraft = {
  threshold_minutes: string;
  repeat_minutes: string;
  escalate_after_minutes: string;
  max_escalation_level: string;
  auto_action_type: string;
  auto_action_delay_minutes: string;
  auto_action_min_escalation_count: string;
  instant: boolean;
  is_active: boolean;
};

function ruleToDraft(ru: RuleRow): RuleDraft {
  const type = ru.auto_action_enabled && ru.auto_action_type ? ru.auto_action_type : "";
  return {
    threshold_minutes: String(ru.threshold_minutes ?? ""),
    repeat_minutes: String(ru.repeat_minutes ?? ""),
    escalate_after_minutes: String(ru.escalate_after_minutes ?? 30),
    max_escalation_level: String(ru.max_escalation_level ?? 3),
    auto_action_type: type,
    auto_action_delay_minutes: ru.auto_action_delay_minutes == null ? "" : String(ru.auto_action_delay_minutes),
    auto_action_min_escalation_count: String(ru.auto_action_min_escalation_count ?? 0),
    instant: !!type && ru.auto_action_requires_approval === false,
    is_active: ru.is_active,
  };
}

function sameDraft(a: RuleDraft, b: RuleDraft): boolean {
  return (Object.keys(a) as (keyof RuleDraft)[]).every((k) => a[k] === b[k]);
}

function apiErr(status: number, j: unknown, fallback: string): string {
  const e = j != null && typeof j === "object" ? (j as { error?: unknown }).error : undefined;
  // 코드 형태(snake_case)만 사용 — DB 원문 메시지 등은 화면에 노출하지 않는다.
  if (typeof e === "string" && /^[a-z][a-z0-9_]*$/i.test(e.trim())) return e.trim();
  if (status === 403) return "forbidden";
  return fallback;
}

/** 요약 숫자 — null = 조회 실패(「—」), 0 으로 바꾸지 않는다 (감사 E-2). */
/** 경고·규칙 처리 오류 코드 → 운영자 문구 (감사 T-16). 모르는 코드는 공통 배너가 일반 문구로 바꾼다. */
const ALERT_ACTION_ERROR_KEYS: Record<string, MessageKey> = {
  handling_note_required: "admin_dipick_final_c_alert_err_handling_note_required",
  cannot_assign_resolved: "admin_dipick_final_c_alert_err_cannot_assign_resolved",
  cannot_unassign_resolved: "admin_dipick_final_c_alert_err_cannot_unassign_resolved",
  assigned_admin_id_required: "admin_dipick_final_c_alert_err_assignee_required",
  invalid_auto_action_type: "admin_dipick_final_c_alert_err_invalid_auto_action_type",
  invalid_auto_action_delay_minutes: "admin_dipick_final_c_alert_err_invalid_auto_action_delay",
  invalid_auto_action_min_escalation_count: "admin_dipick_final_c_alert_err_invalid_auto_action_min_escalation",
  empty_patch: "admin_dipick_final_c_err_nothing_changed",
  rule_not_found: "admin_dipick_final_c_alert_err_rule_not_found",
};

function alertActionFailure(
  code: string,
  t: (k: MessageKey) => string
): { ok: false; code: string; message?: string } {
  const key = ALERT_ACTION_ERROR_KEYS[code];
  return key ? { ok: false, code, message: t(key) } : { ok: false, code };
}

type Summary = {
  mine_open: number | null;
  unassigned_open: number | null;
  escalated_active: number | null;
  today_resolved_mine: number | null;
  avg_handle_minutes_today_mine: number | null;
};

const EMPTY_SUMMARY: Summary = {
  mine_open: null,
  unassigned_open: null,
  escalated_active: null,
  today_resolved_mine: null,
  avg_handle_minutes_today_mine: null,
};

function summaryNum(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

type OperatorRow = { id: string; nickname: string; username: string; role: string };

type EventRow = {
  id: string;
  rule_id: string;
  order_id: string | null;
  store_id: string | null;
  severity: string;
  event_status: string;
  first_triggered_at: string;
  last_triggered_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
  assigned_admin_id?: string | null;
  assigned_at?: string | null;
  assignment_note?: string | null;
  escalation_count?: number;
  escalated_at?: string | null;
  handling_note?: string | null;
  acknowledge_note?: string | null;
  resolve_note?: string | null;
  mute_note?: string | null;
  repeat_fire_count?: number;
  rule: RuleRow | null;
  store_name: string;
  order_no: string;
  assigned_label?: string;
};

function parsePayload(json: unknown): { rules: RuleRow[]; events: EventRow[]; eventsTotal: number; summary: Summary } | null {
  if (json == null || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  const rules = Array.isArray(o.rules) ? o.rules : [];
  const events = Array.isArray(o.events) ? o.events : [];
  const s = o.summary;
  const so = s != null && typeof s === "object" && !Array.isArray(s) ? (s as Record<string, unknown>) : null;
  const summary: Summary = so
    ? {
        mine_open: summaryNum(so.mine_open),
        unassigned_open: summaryNum(so.unassigned_open),
        escalated_active: summaryNum(so.escalated_active),
        today_resolved_mine: summaryNum(so.today_resolved_mine),
        avg_handle_minutes_today_mine: summaryNum(so.avg_handle_minutes_today_mine),
      }
    : EMPTY_SUMMARY;
  return {
    rules: rules.filter((x): x is RuleRow => x != null && typeof x === "object"),
    events: events.filter((x): x is EventRow => x != null && typeof x === "object"),
    eventsTotal: Number(o.events_total ?? events.length) || 0,
    summary,
  };
}

/** URL 필터 (`filter=open|all`, `assignment=all|mine|unassigned`) — 대시보드·상황판 링크가 그대로 열린다. */
/** 목록 조건 = 주소 (기존 키 `filter`(open 기본)·`assignment`(all 기본) 유지 + `page`·`size`). */
const LIST_CONFIG = {
  extras: ["filter", "assignment"] as const,
  extraDefaults: { filter: "open", assignment: "all" },
};

export function AdminDeliveryAlertsPage() {
  return (
    <Suspense fallback={null}>
      <AdminDeliveryAlertsPageInner />
    </Suspense>
  );
}

function AdminDeliveryAlertsPageInner() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const dash = t("admin_del_common_dash");
  /** 감사 P-2 — 처리 버튼 = 접근표 action(business) */
  const canWrite = useAdminRouteAction("/admin/delivery-alerts").allowed;

  const elapsedLabel = useCallback(
    (fromIso: string): string => {
      const ts = Date.parse(fromIso);
      if (!Number.isFinite(ts)) return dash;
      const ms = Date.now() - ts;
      const m = Math.floor(ms / 60000);
      if (m < 60) return t("admin_del_alert_elapsed_min", { n: m });
      const h = Math.floor(m / 60);
      if (h < 48) return t("admin_del_alert_elapsed_hour", { n: h });
      const d = Math.floor(h / 24);
      return t("admin_del_alert_elapsed_day", { n: d });
    },
    [t, dash]
  );

  const summaryCards = useMemo(
    () =>
      [
        { key: "admin_del_alert_kpi_mine_open" as const, value: (s: Summary) => (s.mine_open == null ? dash : s.mine_open) },
        { key: "admin_del_alert_kpi_unassigned_open" as const, value: (s: Summary) => (s.unassigned_open == null ? dash : s.unassigned_open) },
        { key: "admin_del_alert_kpi_escalated" as const, value: (s: Summary) => (s.escalated_active == null ? dash : s.escalated_active) },
        { key: "admin_del_alert_kpi_today_resolved" as const, value: (s: Summary) => (s.today_resolved_mine == null ? dash : s.today_resolved_mine) },
        {
          key: "admin_del_alert_kpi_avg_handle_min" as const,
          value: (s: Summary) =>
            s.avg_handle_minutes_today_mine == null ? dash : String(s.avg_handle_minutes_today_mine),
        },
      ],
    [dash]
  );

  const ruleTableHeaders = useMemo(
    () =>
      [
        "admin_del_alert_th_name",
        "admin_del_alert_th_threshold",
        "admin_del_alert_th_repeat",
        "admin_del_alert_th_escalate_after",
        "admin_del_alert_th_max_level",
        "admin_del_alert_th_display_level",
        "admin_del_alert_th_auto_action",
        "admin_del_alert_th_auto_delay",
        "admin_del_alert_th_auto_min_esc",
        "admin_del_alert_th_instant",
        "admin_del_alert_th_active",
      ] as const,
    []
  );

  const eventTableHeaders = useMemo(
    () =>
      [
        "admin_del_alert_th_log",
        "admin_del_alert_th_kind",
        "admin_del_alert_th_order",
        "admin_del_alert_th_store",
        "admin_del_alert_th_assignee",
        "admin_del_alert_th_status",
        "admin_del_alert_th_severity",
        "admin_del_alert_th_escal",
        "admin_del_alert_th_repeat_count",
        "admin_del_alert_th_elapsed",
        "admin_del_alert_th_handling",
      ] as const,
    []
  );

  const lq = useAdminListQuery(LIST_CONFIG);
  const filter: "open" | "all" = lq.query.extras.filter === "all" ? "all" : "open";
  const assignmentRaw = lq.query.extras.assignment;
  const assignment: "all" | "mine" | "unassigned" =
    assignmentRaw === "mine" || assignmentRaw === "unassigned" ? assignmentRaw : "all";
  const pageLimit = lq.query.size;
  const pageOffset = (lq.query.page - 1) * lq.query.size;
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [eventsTotal, setEventsTotal] = useState(0);
  /** 경고 처리 Drawer — 행 버튼은 「처리」 하나, 배정·메모·확인·끄기·해결은 Drawer 에서. */
  const [openEventId, setOpenEventId] = useState<string | null>(null);
  const [summary, setSummary] = useState<Summary>(EMPTY_SUMMARY);
  const [operators, setOperators] = useState<OperatorRow[]>([]);
  /** 재감사 D-5: 담당자 목록 조회 실패를 빈 목록처럼 보이지 않게 */
  const [operatorsFailed, setOperatorsFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<{ code: string; status?: number } | null>(null);
  const [result, setResult] = useState<ResultState>(null);
  const [handlingDraft, setHandlingDraft] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [ruleBusyId, setRuleBusyId] = useState<string | null>(null);
  const [ruleDrafts, setRuleDrafts] = useState<Record<string, RuleDraft>>({});
  const [actionNotes, setActionNotes] = useState<Record<string, string>>({});
  const [assignPick, setAssignPick] = useState<Record<string, string>>({});
  const [assignMemo, setAssignMemo] = useState<Record<string, string>>({});
  const [logPanelOpen, setLogPanelOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    void fetch("/api/admin/delivery-operation-alerts/operators", { cache: "no-store" })
      .then(async (r) => {
        const d = await r.json().catch(() => null);
        if (!r.ok || !Array.isArray(d?.operators)) {
          setOperatorsFailed(true);
          setOperators([]);
          return;
        }
        setOperatorsFailed(false);
        setOperators((d.operators as unknown[]).filter((x: unknown): x is OperatorRow => x != null && typeof x === "object"));
      })
      .catch(() => {
        setOperatorsFailed(true);
        setOperators([]);
      });
  }, []);

  const load = useCallback((opts?: { silent?: boolean }) => {
    // 자동 갱신은 로딩 표시를 바꾸지 않는다 (깜빡임 방지)
    if (opts?.silent !== true) setLoading(true);
    // 처리·동기화 직후 재조회가 10초 GET 캐시의 이전 목록을 받지 않도록 매번 무효화한다.
    invalidateAdminFetchCache("admin:delivery-operation-alerts:");
    return fetchAdminDeliveryOperationAlertsDeduped(filter, assignment, { limit: pageLimit, offset: pageOffset }).then(({ status, json }) => {
      const parsed = parsePayload(json);
      if (status === 200 && parsed) {
        setRules(parsed.rules);
        setEvents(parsed.events);
        setEventsTotal(parsed.eventsTotal);
        setSummary(parsed.summary);
        setLoadErr(null);
        setLoading(false);
        return;
      }
      // 실패해도 직전 목록은 지우지 않는다 (§8-5).
      setLoadErr({ code: status === 503 ? "schema_missing" : apiErr(status, json, "load_failed"), status });
      setLoading(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshKey 는 같은 조건 다시 불러오기 포함
  }, [filter, assignment, pageLimit, pageOffset, lq.refreshKey]);

  useEffect(() => {
    load();
  }, [load]);

  // 60초 자동 갱신 — 탭이 숨겨지면 멈춤 · 이전 조회가 끝나지 않았으면 건너뜀
  const autoRefresh = useCallback(() => load({ silent: true }), [load]);
  // 10분 동안 손대지 않으면 멈춤 (감사 C-9)
  useAdminAutoRefresh(autoRefresh, { intervalMs: 60_000, idlePauseMs: 10 * 60_000 });

  const runSync = useCallback(() => {
    setResult(null);
    void fetch("/api/admin/delivery-operation-alerts/sync", { method: "POST", cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const j = await res.json().catch(() => null);
          setResult({ ok: false, code: apiErr(res.status, j, "action_failed") });
          return;
        }
        setResult({ ok: true, message: t("admin_r4d_alert_sync_done") });
        load();
      })
      .catch(() => setResult({ ok: false, code: "network_error" }));
  }, [load, t]);

  /** 경고 처리 — 서버는 business 권한·상태 CAS(409)·감사 기록. 결과 배너 후 재조회. */
  const patchEventJson = useCallback(
    async (eventId: string, body: Record<string, unknown>, okMessage: string): Promise<boolean> => {
      setBusyId(eventId);
      setResult(null);
      try {
        const res = await fetch(`/api/admin/delivery-operation-alerts/events/${encodeURIComponent(eventId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => null);
          setResult(alertActionFailure(apiErr(res.status, j, "action_failed"), t));
          load();
          return false;
        }
        setResult({ ok: true, message: okMessage });
        load();
        // N-12 — 처리 즉시 종·사이드바 Action Queue 숫자 갱신 (RT 는 INSERT 만 구독)
        emitAdminQueueChanged("delivery_alerts");
        return true;
      } catch {
        setResult({ ok: false, code: "network_error" });
        return false;
      } finally {
        setBusyId(null);
      }
    },
    [load, t]
  );

  const draftFor = useCallback((ru: RuleRow): RuleDraft => ruleDrafts[ru.id] ?? ruleToDraft(ru), [ruleDrafts]);

  const editDraft = useCallback((ru: RuleRow, patch: Partial<RuleDraft>) => {
    setRuleDrafts((m) => {
      const cur = m[ru.id] ?? ruleToDraft(ru);
      const next = { ...cur, ...patch };
      if (!next.auto_action_type || RISKY_AUTO_ACTIONS.has(next.auto_action_type)) next.instant = false;
      return { ...m, [ru.id]: next };
    });
  }, []);

  const resetDraft = useCallback((ruleId: string) => {
    setRuleDrafts((m) => {
      const { [ruleId]: _omit, ...rest } = m;
      void _omit;
      return rest;
    });
  }, []);

  /** 명시적 「저장」 — 즉시 실행·활성 변경은 L2(사유), 그 외 L1 확인. */
  const saveRule = useCallback(
    async (ru: RuleRow) => {
      if (ruleBusyId) return;
      const base = ruleToDraft(ru);
      const d = ruleDrafts[ru.id];
      if (!d || sameDraft(d, base)) return;

      const intField = (v: string, min: number): number | null => {
        const n = Math.floor(Number(v));
        return Number.isFinite(n) && n >= min ? n : null;
      };
      const patch: Record<string, unknown> = {};
      const numFields: [keyof RuleDraft, number][] = [
        ["threshold_minutes", 1],
        ["repeat_minutes", 1],
        ["escalate_after_minutes", 1],
        ["max_escalation_level", 1],
      ];
      for (const [k, min] of numFields) {
        if (d[k] === base[k]) continue;
        const n = intField(String(d[k]), min);
        if (n == null) {
          setResult({ ok: false, code: "invalid_rule_number" });
          return;
        }
        patch[k] = n;
      }
      const autoChanged =
        d.auto_action_type !== base.auto_action_type ||
        d.auto_action_delay_minutes !== base.auto_action_delay_minutes ||
        d.auto_action_min_escalation_count !== base.auto_action_min_escalation_count ||
        d.instant !== base.instant;
      if (autoChanged) {
        if (!d.auto_action_type) {
          patch.auto_action_enabled = false;
        } else {
          const delay = d.auto_action_delay_minutes.trim() === "" ? 60 : intField(d.auto_action_delay_minutes, 1);
          const minEsc = intField(d.auto_action_min_escalation_count, 0);
          if (delay == null || minEsc == null) {
            setResult({ ok: false, code: "auto_action_requires_type_and_delay" });
            return;
          }
          patch.auto_action_enabled = true;
          patch.auto_action_type = d.auto_action_type;
          patch.auto_action_delay_minutes = delay;
          patch.auto_action_min_escalation_count = minEsc;
          patch.auto_action_requires_approval = RISKY_AUTO_ACTIONS.has(d.auto_action_type) ? true : !d.instant;
        }
      }
      if (d.is_active !== base.is_active) patch.is_active = d.is_active;
      if (Object.keys(patch).length === 0) {
        resetDraft(ru.id);
        return;
      }

      const sensitive = d.instant !== base.instant || d.is_active !== base.is_active;
      const name = ru.rule_name || (t("admin_delivery_alerts_this_rule"));
      const notes: string[] = [];
      if (d.instant !== base.instant) {
        notes.push(
          d.instant
            ? t("admin_delivery_alerts_auto_actions_run_immediately_without")
            : t("admin_delivery_alerts_auto_actions_wait_approval")
        );
      }
      if (d.is_active !== base.is_active) {
        notes.push(
          d.is_active
            ? t("admin_delivery_alerts_rule_active_create_alerts")
            : t("admin_delivery_alerts_rule_inactive_stop_creating_alerts")
        );
      }
      const c = await confirmAdminAction({
        level: adminActionLevel(sensitive ? "runtimeSettingChange" : "save"),
        ko,
        title: t("admin_delivery_alerts_save_rule", { name }),
        description: notes.length ? notes.join("\n") : t("admin_delivery_alerts_save_your_changes"),
        confirmLabel: t("common_save"),
        destructive: sensitive && (d.instant || !d.is_active),
      });
      if (!c.ok) return;
      if (c.reason) patch.reason = c.reason;
      // CAS — 화면이 본 규칙 버전 (다른 관리자 저장 시 409)
      patch.expected_updated_at = ru.updated_at ?? "";

      setRuleBusyId(ru.id);
      setResult(null);
      try {
        const res = await fetch(`/api/admin/delivery-operation-alerts/rules/${encodeURIComponent(ru.id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          const j = await res.json().catch(() => null);
          setResult(alertActionFailure(apiErr(res.status, j, "update_failed"), t));
          return;
        }
        resetDraft(ru.id);
        setResult({ ok: true, message: t("admin_delivery_alerts_saved_rule", { name }) });
        load();
      } catch {
        setResult({ ok: false, code: "network_error" });
      } finally {
        setRuleBusyId(null);
      }
    },
    [ruleBusyId, ruleDrafts, ko, load, resetDraft, t]
  );

  const openEvent = openEventId ? events.find((e) => e.id === openEventId) ?? null : null;

  const rowStress = (ev: EventRow) =>
    ev.severity === "critical" || (typeof ev.escalation_count === "number" && ev.escalation_count > 0);

  return (
    <div className="sam-page-stack">
      <AdminPageHeader title={t("admin_delivery_alerts_delivery_alerts")} description={t("admin_del_alert_page_desc")} />

      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {loadErr ? (
        loadErr.status === 503 ? (
          <div role="alert" className="rounded-ui-rect border border-sam-warning/20 bg-sam-warning-soft px-4 py-3 text-sam-warning sam-text-body-secondary">
            {t("admin_r4d_alert_not_ready")}
          </div>
        ) : (
          <AdminErrorState ko={ko} code={loadErr.code} httpStatus={loadErr.status} onRetry={() => load()} />
        )
      ) : null}

      <section className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {summaryCards.map((c) => (
          <div key={c.key} className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2">
            <p className="sam-text-xxs text-sam-muted">{t(c.key)}</p>
            <p className="tabular-nums font-semibold text-sam-fg">{loading ? "…" : c.value(summary)}</p>
          </div>
        ))}
      </section>

      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end lg:justify-between">
        <AdminFilterBar
          ko={ko}
          draft={lq.draft}
          onDraftChange={lq.setDraft}
          onSubmit={lq.submit}
          onReset={lq.reset}
          pending={loading}
          showPeriod={false}
          showSearch={false}
        >
          <label className="flex flex-col gap-1 sam-text-xxs text-sam-muted">
            {t("admin_delivery_alerts_status")}
            <select
              className="h-10 rounded-ui-rect border border-sam-border bg-sam-surface px-2 sam-text-helper text-sam-fg"
              value={filter}
              onChange={(e) => lq.setExtra("filter", e.target.value)}
            >
              <option value="open">{t("admin_del_alert_filter_open")}</option>
              <option value="all">{t("common_all")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 sam-text-xxs text-sam-muted">
            {t("admin_delivery_alerts_assignee")}
            <select
              className="h-10 rounded-ui-rect border border-sam-border bg-sam-surface px-2 sam-text-helper text-sam-fg"
              value={assignment}
              onChange={(e) => lq.setExtra("assignment", e.target.value)}
            >
              <option value="all">{t("admin_del_alert_filter_assign_all")}</option>
              <option value="mine">{t("admin_del_alert_filter_assign_mine")}</option>
              <option value="unassigned">{t("admin_del_alert_filter_assign_unassigned")}</option>
            </select>
          </label>
        </AdminFilterBar>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/delivery-auto-actions" className="sam-btn sam-btn--outline sam-btn--sm">
            {t("admin_del_alert_link_auto_actions")}
          </Link>
          <AdminActionButton type="button" variant="secondary" size="sm" onClick={runSync} disabled={loading || !canWrite}>
            {t("admin_del_alert_btn_sync_now")}
          </AdminActionButton>
          <AdminActionButton type="button" variant="secondary" size="sm" onClick={() => load()} disabled={loading}>
            {adminCta("refresh", ko)}
          </AdminActionButton>
        </div>
      </div>

      <section className="rounded-ui-rect border border-sam-border bg-sam-surface p-4">
        <h2 className="mb-1 sam-text-body font-medium text-sam-fg">{t("admin_del_alert_section_rules")}</h2>
        <p className="mb-3 sam-text-xxs text-sam-muted">
          {t("admin_delivery_alerts_changes_apply_only_after_you")}
        </p>
        <AdminManagementTableViewport frame="none">
          <table className="min-w-[1260px] w-full border-collapse sam-text-body-secondary">
            <thead>
              <tr className="border-b border-sam-border text-left sam-text-xxs text-sam-muted">
                {ruleTableHeaders.map((key) => (
                  <th
                    key={key}
                    className="py-2 pr-2 font-medium"
                    title={key === "admin_del_alert_th_instant" ? t("admin_del_alert_title_instant_exec") : undefined}
                  >
                    {t(key)}
                  </th>
                ))}
                <th className="py-2 pr-2 font-medium">{t("common_save")}</th>
              </tr>
            </thead>
            <tbody>
              {rules.map((ru) => {
                const d = draftFor(ru);
                const dirty = !!ruleDrafts[ru.id] && !sameDraft(ruleDrafts[ru.id], ruleToDraft(ru));
                // 감사 P-2 — business 권한이 없으면 규칙 칸·저장 잠금 (서버도 403)
                const busy = ruleBusyId === ru.id || !canWrite;
                return (
                <tr key={ru.id} className={`border-b border-sam-border/70 ${dirty ? "bg-sam-warning-soft/20" : ""}`}>
                  <td className="py-2 pr-2 text-sam-fg">
                    <div>{ru.rule_name || (t("admin_delivery_alerts_unnamed_rule"))}</div>
                    <AdminTechDetails ko={ko}>{ru.rule_key}</AdminTechDetails>
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      className="sam-input h-8 w-20 !px-2 text-sm"
                      value={d.threshold_minutes}
                      disabled={busy}
                      onChange={(ev) => editDraft(ru, { threshold_minutes: ev.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      className="sam-input h-8 w-20 !px-2 text-sm"
                      value={d.repeat_minutes}
                      disabled={busy}
                      onChange={(ev) => editDraft(ru, { repeat_minutes: ev.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      className="sam-input h-8 w-20 !px-2 text-sm"
                      value={d.escalate_after_minutes}
                      disabled={busy}
                      onChange={(ev) => editDraft(ru, { escalate_after_minutes: ev.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      className="sam-input h-8 w-16 !px-2 text-sm"
                      value={d.max_escalation_level}
                      disabled={busy}
                      onChange={(ev) => editDraft(ru, { max_escalation_level: ev.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-2 tabular-nums">{ru.escalation_level}</td>
                  <td className="py-2 pr-2">
                    <select
                      className="sam-input h-8 min-w-[6.5rem] max-w-[9.5rem] !pl-2 !pr-7 text-xs"
                      disabled={busy}
                      value={d.auto_action_type}
                      onChange={(ev) => {
                        const v = ev.target.value;
                        editDraft(ru, {
                          auto_action_type: v,
                          auto_action_delay_minutes: v && !d.auto_action_delay_minutes ? "60" : d.auto_action_delay_minutes,
                        });
                      }}
                    >
                      {AUTO_ACTION_VALUES.map((value) => (
                        <option key={value || "off"} value={value}>
                          {t(AUTO_ACTION_TYPE_KEYS[value] ?? "admin_del_alert_auto_off")}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      className="sam-input h-8 w-16 !px-2 text-sm"
                      value={d.auto_action_delay_minutes}
                      disabled={busy || !d.auto_action_type}
                      title={t("admin_del_alert_title_auto_delay_from_first")}
                      onChange={(ev) => editDraft(ru, { auto_action_delay_minutes: ev.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      className="sam-input h-8 w-14 !px-2 text-sm"
                      value={d.auto_action_min_escalation_count}
                      disabled={busy || !d.auto_action_type}
                      title={t("admin_del_alert_title_min_escalation")}
                      onChange={(ev) => editDraft(ru, { auto_action_min_escalation_count: ev.target.value })}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <label className="inline-flex cursor-pointer items-center gap-1 sam-text-xxs">
                      <input
                        type="checkbox"
                        checked={d.instant}
                        disabled={busy || !d.auto_action_type || RISKY_AUTO_ACTIONS.has(d.auto_action_type)}
                        title={t("admin_del_alert_title_risk_requires_approval")}
                        onChange={(ev) => editDraft(ru, { instant: ev.target.checked })}
                      />
                    </label>
                  </td>
                  <td className="py-2 pr-2">
                    <label className="inline-flex cursor-pointer items-center gap-2 sam-text-xxs">
                      <input
                        type="checkbox"
                        checked={d.is_active}
                        disabled={busy}
                        onChange={(ev) => editDraft(ru, { is_active: ev.target.checked })}
                      />
                      {t("admin_del_alert_state_on")}
                    </label>
                  </td>
                  <td className="py-2 pr-2">
                    <div className="flex flex-col gap-1">
                      <AdminActionButton
                        type="button"
                        variant="secondary" size="sm"
                        disabled={busy || !dirty || (ruleBusyId !== null && ruleBusyId !== ru.id)}
                        onClick={() => void saveRule(ru)}
                      >
                        {adminCta("save", ko)}
                      </AdminActionButton>
                      {dirty ? (
                        <AdminActionButton
                          type="button"
                          variant="ghost" size="sm"
                          disabled={busy}
                          onClick={() => resetDraft(ru.id)}
                        >
                          {adminCta("cancel", ko)}
                        </AdminActionButton>
                      ) : null}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
        {loading && rules.length === 0 ? (
          <AdminLoadingState ko={ko} />
        ) : rules.length === 0 && !loadErr ? (
          <AdminEmptyState ko={ko} message={t("admin_del_alert_empty_rules")} />
        ) : null}
      </section>

      <section className="rounded-ui-rect border border-sam-border bg-sam-surface p-4">
        <h2 className="mb-3 sam-text-body font-medium text-sam-fg">{t("admin_del_alert_section_events")}</h2>
        <AdminManagementTableViewport frame="none">
          <table className="min-w-[1180px] w-full border-collapse sam-text-body-secondary">
            <thead>
              <tr className="border-b border-sam-border text-left sam-text-xxs text-sam-muted">
                {eventTableHeaders.map((key) => (
                  <th key={key} className={`py-2 pr-2 font-medium${key === "admin_del_alert_th_log" ? " w-24" : ""}`}>
                    {t(key)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr
                  key={ev.id}
                  className={`border-b border-sam-border/70 align-top ${rowStress(ev) ? "bg-sam-warning-soft/25" : ""}`}
                >
                  <td className="py-2 pr-2 align-top">
                    <details
                      className="max-w-[14rem]"
                      onToggle={(e) => {
                        const open = e.currentTarget.open;
                        setLogPanelOpen((p) => ({ ...p, [ev.id]: open }));
                      }}
                    >
                      <summary className="cursor-pointer text-signature underline sam-text-xxs">{t("admin_del_alert_timeline")}</summary>
                      {logPanelOpen[ev.id] ? (
                        <div className="mt-2 max-h-64 overflow-y-auto rounded-ui-rect border border-sam-border bg-sam-surface-muted/30 p-2">
                          <DeliveryAlertLogTimeline eventId={ev.id} />
                        </div>
                      ) : null}
                    </details>
                  </td>
                  <td className="py-2 pr-2">
                    <span className="font-medium text-sam-fg">{ev.rule?.rule_name || (ev.rule ? (t("admin_delivery_alerts_unnamed_rule")) : dash)}</span>
                  </td>
                  <td className="py-2 pr-2">
                    {ev.order_id ? (
                      <Link
                        href={`/admin/stores/orders/${encodeURIComponent(ev.order_id)}`}
                        className="text-signature underline sam-text-xxs"
                      >
                        {ev.order_no || (t("admin_delivery_alerts_order_detail"))}
                      </Link>
                    ) : (
                      dash
                    )}
                  </td>
                  <td className="py-2 pr-2">
                    {ev.store_id ? (
                      <Link
                        href={`/admin/stores/orders/by-store/${encodeURIComponent(ev.store_id)}`}
                        className="block max-w-[8rem] truncate text-signature underline sam-text-xxs"
                        title={ev.store_name}
                      >
                        {ev.store_name || formatAdminShortId(ev.store_id)}
                      </Link>
                    ) : (
                      dash
                    )}
                  </td>
                  <td className="py-2 pr-2 sam-text-xxs">
                    <div className="max-w-[10rem]">{ev.assigned_label || dash}</div>
                  </td>
                  <td className="py-2 pr-2">{adminStatusLabel("alert_event", ev.event_status, ko).label}</td>
                  <td className="py-2 pr-2 font-medium">{adminStatusLabel("alert_severity", ev.severity, ko).label}</td>
                  <td className="py-2 pr-2 tabular-nums">{ev.escalation_count ?? 0}</td>
                  <td className="py-2 pr-2 tabular-nums">{ev.repeat_fire_count ?? 0}</td>
                  <td className="py-2 pr-2 tabular-nums">{elapsedLabel(ev.first_triggered_at)}</td>
                  <td className="py-2 pr-2">
                    {ev.handling_note ? (
                      <p className="mb-1 line-clamp-2 max-w-[12rem] sam-text-xxs text-sam-muted">{ev.handling_note}</p>
                    ) : null}
                    {/* 행 버튼 = ghost/sm 1개 — 배정·메모·확인·알림 끄기·해결은 「처리」 Drawer 에서 */}
                    <AdminActionButton type="button" variant="ghost" size="sm" onClick={() => setOpenEventId(ev.id)}>
                      {t("admin_delivery_alerts_handle")}
                    </AdminActionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AdminManagementTableViewport>
        {loading && events.length === 0 ? (
          <AdminLoadingState ko={ko} />
        ) : events.length === 0 && !loadErr ? (
          <AdminEmptyState
            ko={ko}
            message={lq.isFiltered ? undefined : t("admin_del_alert_empty_events")}
            onReset={lq.isFiltered ? lq.reset : undefined}
          />
        ) : null}
        {events.length > 0 ? (
          <AdminPagination
            ko={ko}
            page={lq.query.page}
            size={lq.query.size}
            total={eventsTotal}
            onPageChange={lq.setPage}
            onSizeChange={lq.setSize}
            disabled={loading}
          />
        ) : null}
      </section>

      <AdminDetailDrawer
        open={openEvent != null}
        onClose={() => setOpenEventId(null)}
        ko={ko}
        pending={openEvent != null && busyId === openEvent.id}
        title={openEvent?.rule?.rule_name || (t("admin_delivery_alerts_handle_alert"))}
        subtitle={
          openEvent
            ? `${adminStatusLabel("alert_event", openEvent.event_status, ko).label} · ${adminStatusLabel("alert_severity", openEvent.severity, ko).label}`
            : undefined
        }
        dangerActions={
          <AdminActionButton type="button" variant="secondary" disabled={openEvent != null && busyId === openEvent.id} onClick={() => setOpenEventId(null)}>
            {adminCta("close", ko)}
          </AdminActionButton>
        }
        primaryActions={
          openEvent && openEvent.event_status !== "resolved" ? (
            <AdminActionButton
              type="button"
              variant="primary"
              disabled={!canWrite || busyId === openEvent.id}
              onClick={async () => {
                const ev = openEvent;
                const c = await confirmAdminAction({
                  level: adminActionLevel("save"),
                  ko,
                  title: t("admin_r4d_alert_resolve_title"),
                  description: ev.rule?.rule_name || undefined,
                  confirmLabel: t("admin_del_alert_btn_resolve"),
                });
                if (!c.ok) return;
                void patchEventJson(
                  ev.id,
                  { action: "resolve", note: actionNotes[ev.id] || undefined },
                  t("admin_r4d_alert_resolve_done")
                );
              }}
            >
              {t("admin_del_alert_btn_resolve")}
            </AdminActionButton>
          ) : null
        }
      >
        {openEvent ? (() => {
          const ev = openEvent;
          return (
            <div className="space-y-4 sam-text-body-secondary">
              <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5">
                <dt className="text-sam-muted">{t("admin_del_alert_th_order")}</dt>
                <dd>
                  {ev.order_id ? (
                    <Link href={`/admin/stores/orders/${encodeURIComponent(ev.order_id)}`} className="text-signature underline">
                      {ev.order_no || (t("admin_delivery_alerts_order_detail"))}
                    </Link>
                  ) : (
                    dash
                  )}
                </dd>
                <dt className="text-sam-muted">{t("admin_del_alert_th_store")}</dt>
                <dd>{ev.store_name || (ev.store_id ? formatAdminShortId(ev.store_id) : dash)}</dd>
                <dt className="text-sam-muted">{t("admin_del_alert_th_assignee")}</dt>
                <dd>{ev.assigned_label || dash}</dd>
                <dt className="text-sam-muted">{t("admin_del_alert_th_elapsed")}</dt>
                <dd className="tabular-nums">{elapsedLabel(ev.first_triggered_at)}</dd>
              </dl>

              {ev.event_status !== "resolved" ? (
                <section className="space-y-2">
                  <h3 className="sam-text-helper font-semibold text-sam-fg">{t("admin_del_alert_th_assignee")}</h3>
                  {operatorsFailed ? (
                    <p role="alert" className="sam-text-helper text-sam-danger">{t("admin_del_alert_operators_load_failed")}</p>
                  ) : null}
                  <select
                    className="sam-input h-9 w-full"
                    value={assignPick[ev.id] ?? ""}
                    onChange={(e) => setAssignPick((p) => ({ ...p, [ev.id]: e.target.value }))}
                  >
                    <option value="">{t("admin_del_alert_select_assignee")}</option>
                    {operators.map((op) => (
                      <option key={op.id} value={op.id}>
                        {(op.nickname || op.username || op.id).slice(0, 24)}
                      </option>
                    ))}
                  </select>
                  <input
                    className="sam-input h-9 w-full"
                    placeholder={t("admin_del_alert_ph_assign_memo")}
                    value={assignMemo[ev.id] ?? ""}
                    onChange={(e) => setAssignMemo((m) => ({ ...m, [ev.id]: e.target.value }))}
                  />
                  <div className="flex flex-wrap gap-2">
                    <AdminActionButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!canWrite || busyId === ev.id || !assignPick[ev.id]}
                      onClick={() =>
                        void patchEventJson(
                          ev.id,
                          {
                            action: "assign",
                            assigned_admin_id: assignPick[ev.id],
                            assignment_note: assignMemo[ev.id] || undefined,
                          },
                          t("admin_r4d_alert_assign_done")
                        )
                      }
                    >
                      {t("admin_del_alert_btn_assign")}
                    </AdminActionButton>
                    <AdminActionButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={!canWrite || busyId === ev.id || !ev.assigned_admin_id}
                      onClick={() => void patchEventJson(ev.id, { action: "unassign" }, t("admin_r4d_alert_unassign_done"))}
                    >
                      {t("admin_del_alert_btn_unassign")}
                    </AdminActionButton>
                  </div>
                </section>
              ) : null}

              {ev.event_status !== "resolved" ? (
                // 명시적 저장 — 입력 이탈 시 자동 저장하지 않는다
                <section className="space-y-2">
                  <h3 className="sam-text-helper font-semibold text-sam-fg">{t("admin_del_alert_th_handling")}</h3>
                  <div className="flex gap-2">
                    <input
                      className="sam-input h-9 w-full"
                      placeholder={t("admin_del_alert_ph_handling_note")}
                      value={handlingDraft[ev.id] ?? ev.handling_note ?? ""}
                      onChange={(e) => setHandlingDraft((m) => ({ ...m, [ev.id]: e.target.value }))}
                    />
                    <AdminActionButton
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="shrink-0"
                      disabled={
                        !canWrite ||
                        busyId === ev.id ||
                        !(handlingDraft[ev.id] ?? "").trim() ||
                        (handlingDraft[ev.id] ?? "").trim() === (ev.handling_note ?? "").trim()
                      }
                      onClick={async () => {
                        const ok = await patchEventJson(
                          ev.id,
                          { action: "handling", handling_note: (handlingDraft[ev.id] ?? "").trim() },
                          t("admin_r4d_handling_saved")
                        );
                        if (ok) setHandlingDraft(({ [ev.id]: _done, ...rest }) => (void _done, rest));
                      }}
                    >
                      {t("admin_r4d_handling_save")}
                    </AdminActionButton>
                  </div>
                </section>
              ) : null}

              <section className="space-y-2">
                <input
                  className="sam-input h-9 w-full"
                  placeholder={t("admin_del_alert_ph_action_note")}
                  value={actionNotes[ev.id] ?? ""}
                  onChange={(e) => setActionNotes((n) => ({ ...n, [ev.id]: e.target.value }))}
                />
                <div className="flex flex-wrap gap-2">
                  <AdminActionButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!canWrite || busyId === ev.id || ev.event_status !== "open"}
                    onClick={() =>
                      void patchEventJson(
                        ev.id,
                        { action: "acknowledge", note: actionNotes[ev.id] || undefined },
                        t("admin_r4d_alert_ack_done")
                      )
                    }
                  >
                    {t("admin_del_alert_btn_acknowledge")}
                  </AdminActionButton>
                  <AdminActionButton
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={!canWrite || busyId === ev.id || (ev.event_status !== "open" && ev.event_status !== "acknowledged")}
                    onClick={async () => {
                      const c = await confirmAdminAction({
                        level: adminActionLevel("disable"),
                        ko,
                        title: t("admin_r4d_alert_mute_title"),
                        description: t("admin_r4d_alert_mute_desc"),
                        confirmLabel: t("admin_delivery_alerts_mute_alerts"),
                      });
                      if (!c.ok) return;
                      void patchEventJson(
                        ev.id,
                        { action: "mute", note: actionNotes[ev.id] || undefined },
                        t("admin_r4d_alert_mute_done")
                      );
                    }}
                  >
                    {t("admin_delivery_alerts_mute_alerts")}
                  </AdminActionButton>
                </div>
              </section>

              <section className="space-y-2">
                <h3 className="sam-text-helper font-semibold text-sam-fg">{t("admin_del_alert_timeline")}</h3>
                <div className="max-h-64 overflow-y-auto rounded-ui-rect border border-sam-border p-2">
                  <DeliveryAlertLogTimeline eventId={ev.id} />
                </div>
              </section>
            </div>
          );
        })() : null}
      </AdminDetailDrawer>
    </div>
  );
}
