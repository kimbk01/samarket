"use client";

import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import {
  OpsTradePolicyPanel,
  resolveSavedOpsTradePolicy,
  type OpsTradePolicyValues,
} from "@/components/admin/settings/OpsTradePolicyPanel";
import { AdminTradeAppSettingsCard } from "@/components/admin/trade/AdminTradeAppSettingsCard";
import { AdminCard } from "@/components/admin/AdminCard";
import type { TradeDetailOpsSettings } from "@/services/trade/trade-settings.service";
import { AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import type { AppSettings } from "@/lib/types/admin-settings";
import { DEFAULT_APP_SETTINGS, TRADE_APP_SETTINGS_KEYS } from "@/lib/admin-settings/admin-settings-utils";
import {
  getAppSettings,
  loadAppSettingsFromServer,
  persistAppSettingsToServer,
  resetAppSettingsSectionOnServer,
} from "@/lib/admin-settings/app-settings-client";
import { adminSafeErrorCode } from "@/lib/admin/admin-load-failure";
import { isAdminConflictErrorCode } from "@/lib/admin/concurrency/admin-expected-updated-at";
import { adminConflictReloadedCode } from "@/lib/admin/operator-ux/operator-labels";
import { diffAppSettings } from "@/lib/admin-settings/app-settings-patch-validation";
import {
  OWNER_STORE_ADMIN_FOOTER_ACTIONS_ROW_CLASS,
} from "@/lib/business/owner-admin-footer-actions";
import {
  runTradeSettingsSaveSequence,
  type TradeSettingsSavePart,
} from "@/components/admin/trade/trade-settings-save-sequence";
import type { MessageKey } from "@/lib/i18n/messages";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminDateTime } from "@/components/admin/i18n/admin-date-locale";
import { TRADE_SOLD_VISIBLE_DAYS_MAX } from "@/services/trade/trade-settings.service";

const PART_TITLE: Record<TradeSettingsSavePart, MessageKey> = {
  detail: "admin_trade_settings_card_title",
  confirm: "admin_settings_trade_title",
  app: "admin_trade_settings_app_card_title",
};

const pickTradeAppSettings = (all: AppSettings): Partial<AppSettings> =>
  Object.fromEntries(TRADE_APP_SETTINGS_KEYS.map((k) => [k, all[k]])) as Partial<AppSettings>;

type HistoryRow = { id: string; at: string; adminLabel: string | null; beforeDays: number | null; afterDays: number | null };

function regionGroupsToText(groups: Record<string, string>): string {
  return Object.entries(groups)
    .map(([region, group]) => `${region}:${group}`)
    .join("\n");
}

function parseRegionGroupText(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(":");
    if (idx <= 0) continue;
    const region = trimmed.slice(0, idx).trim().toLowerCase();
    const group = trimmed.slice(idx + 1).trim().toLowerCase();
    if (!region || !group) continue;
    out[region] = group;
  }
  return out;
}

export function AdminTradeSettingsPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  /** 거래 상세·지역 (`trade_detail_ops`) — 화면 값과 마지막으로 읽은 값(취소·바뀜 판정) */
  const [settings, setSettings] = useState<TradeDetailOpsSettings | null>(null);
  const [baseSettings, setBaseSettings] = useState<TradeDetailOpsSettings | null>(null);
  const [regionGroupsText, setRegionGroupsText] = useState("");
  /** 구매 확정·평가 (`ops_trade_policy`) */
  const [policy, setPolicy] = useState<OpsTradePolicyValues | null>(null);
  const [basePolicy, setBasePolicy] = useState<OpsTradePolicyValues | null>(null);
  /** 상품 등록·거래 채팅·거래 반경 (`app_settings` 번들 일부) */
  const [appValues, setAppValues] = useState<AppSettings | null>(null);
  const [baseApp, setBaseApp] = useState<AppSettings | null>(null);
  const [appSource, setAppSource] = useState<"db" | "default" | null>(null);
  /** 판매완료 노출 기간 변경 내역 (감사 로그) */
  const [history, setHistory] = useState<HistoryRow[]>([]);
  /** 조회 실패 (오류 코드·HTTP 상태 — 권한 없음 구분). 세 곳 중 하나라도 못 읽으면 저장하지 않는다(기본값 덮어쓰기 방지). */
  const [loadErr, setLoadErr] = useState<{ code: string; httpStatus: number } | null>(null);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string; message?: string } | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  const applyDetail = useCallback((next: TradeDetailOpsSettings) => {
    setSettings(next);
    setBaseSettings(next);
    setRegionGroupsText(regionGroupsToText(next.regionGroups));
  }, []);
  const applyApp = useCallback((all: AppSettings) => {
    setAppValues({ ...all });
    setBaseApp({ ...all });
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadErr(null);
    (async () => {
      try {
        const [detailRes, policyRes, appRes] = await Promise.all([
          fetch("/api/admin/trade/settings", { credentials: "include", cache: "no-store" }),
          fetch("/api/admin/ops-trade-policy", { credentials: "include", cache: "no-store" }),
          loadAppSettingsFromServer(),
        ]);
        const data = (await detailRes.json().catch(() => ({}))) as {
          ok?: boolean;
          settings?: TradeDetailOpsSettings;
          history?: HistoryRow[];
          error?: string;
        };
        const policyData = (await policyRes.json().catch(() => ({}))) as {
          buyerAutoConfirmDays?: number;
          buyerReviewDeadlineDays?: number;
          error?: string;
        };
        if (cancelled) return;
        if (!(detailRes.ok && data.ok && data.settings)) {
          setLoadErr({ code: data.error || `http_${detailRes.status}`, httpStatus: detailRes.status });
          return;
        }
        if (!policyRes.ok || typeof policyData.buyerAutoConfirmDays !== "number") {
          setLoadErr({ code: adminSafeErrorCode(policyData.error, "load_failed"), httpStatus: policyRes.status });
          return;
        }
        if (!appRes.ok) {
          setLoadErr({ code: appRes.error ?? "load_failed", httpStatus: appRes.httpStatus ?? 0 });
          return;
        }
        applyDetail(data.settings);
        setHistory(Array.isArray(data.history) ? data.history : []);
        const p = {
          buyerAutoConfirmDays: policyData.buyerAutoConfirmDays,
          buyerReviewDeadlineDays: policyData.buyerReviewDeadlineDays ?? 14,
        };
        setPolicy(p);
        setBasePolicy(p);
        applyApp({ ...DEFAULT_APP_SETTINGS, ...getAppSettings() });
        setAppSource(appRes.source ?? null);
      } catch {
        if (!cancelled) setLoadErr({ code: "network_error", httpStatus: 0 });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tick, applyDetail, applyApp]);

  const detailDirty = useMemo(
    () =>
      settings != null &&
      baseSettings != null &&
      JSON.stringify({ ...settings, regionGroups: parseRegionGroupText(regionGroupsText) }) !==
        JSON.stringify({ ...baseSettings, regionGroups: parseRegionGroupText(regionGroupsToText(baseSettings.regionGroups)) }),
    [settings, baseSettings, regionGroupsText]
  );
  const policyDirty = useMemo(
    () =>
      policy != null &&
      basePolicy != null &&
      (policy.buyerAutoConfirmDays !== basePolicy.buyerAutoConfirmDays ||
        policy.buyerReviewDeadlineDays !== basePolicy.buyerReviewDeadlineDays),
    [policy, basePolicy]
  );
  const appDirty = useMemo(
    () =>
      appValues != null &&
      baseApp != null &&
      JSON.stringify(pickTradeAppSettings(appValues)) !== JSON.stringify(pickTradeAppSettings(baseApp)),
    [appValues, baseApp]
  );
  const dirty = detailDirty || policyDirty || appDirty;

  const onAppChange = useCallback(<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setAppValues((prev) => (prev ? { ...prev, [key]: value } : prev));
  }, []);

  /** 취소 = 저장하지 않은 바뀐 값을 마지막으로 읽은 값으로 되돌림 (서버 호출 없음) */
  function onCancel() {
    if (baseSettings) {
      setSettings(baseSettings);
      setRegionGroupsText(regionGroupsToText(baseSettings.regionGroups));
    }
    if (basePolicy) setPolicy(basePolicy);
    if (baseApp) setAppValues({ ...baseApp });
    setResult(null);
  }

  /** 상품 등록·채팅·반경 기본값 초기화 = dataReset(L3: 사유 + 재입력) — 저장과 다른 동작 */
  async function onResetApp() {
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("dataReset"),
      ko,
      title: t("admin_settings_reset_this_tab_s_settings"),
      description: t("admin_settings_restores_this_tab_s_settings_to"),
      confirmLabel: adminCta("reset", ko),
      destructive: true,
      retypeValue: t("admin_settings_reset_2"),
    });
    if (!confirmed.ok) return;
    setSaving(true);
    setResult(null);
    const r = await resetAppSettingsSectionOnServer([...TRADE_APP_SETTINGS_KEYS], confirmed.reason);
    setSaving(false);
    if (r.ok) {
      applyApp({ ...DEFAULT_APP_SETTINGS, ...getAppSettings() });
      setAppSource("db");
      setResult({ ok: true, message: t("admin_settings_reset_done_2") });
    } else if (isAdminConflictErrorCode(r.error)) {
      // SY3: 다른 관리자가 먼저 저장 — 저장된 값을 다시 읽고 안내
      const again = await loadAppSettingsFromServer();
      if (again.ok) applyApp({ ...DEFAULT_APP_SETTINGS, ...getAppSettings() });
      setResult({ ok: false, code: adminConflictReloadedCode(r.error) });
    } else {
      setResult({ ok: false, code: r.error ?? "save_failed" });
    }
  }

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings || !policy || !appValues || !dirty || saving) return;
    // 설정 저장 = L1 확인 (표준 확인창) — 저장 하나가 바뀐 곳을 모두 저장
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_trade_settings_save_confirm_title"),
      description: t("admin_trade_settings_save_confirm_desc"),
      confirmLabel: adminCta("save", ko),
    });
    if (!confirmed.ok) return;
    setSaving(true);
    setResult(null);
    try {
      const outcome = await runTradeSettingsSaveSequence([
        {
          part: "detail",
          dirty: detailDirty,
          run: async () => {
            const payload: TradeDetailOpsSettings = { ...settings, regionGroups: parseRegionGroupText(regionGroupsText) };
            const res = await fetch("/api/admin/trade/settings", {
              method: "PUT",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            });
            const data = (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              settings?: TradeDetailOpsSettings;
              history?: HistoryRow[];
              error?: string;
            };
            /** 다른 관리자가 먼저 저장 → 새 값으로 다시 그림, 덮어쓰지 않음 (뒤 저장처도 멈춤) */
            if (res.status === 409 && data.error === "revision_conflict" && data.settings) {
              applyDetail(data.settings);
              if (Array.isArray(data.history)) setHistory(data.history);
              return { ok: false, conflict: true };
            }
            if (!res.ok || !data.ok || !data.settings) return { ok: false, code: adminSafeErrorCode(data.error, "save_failed") };
            applyDetail(data.settings);
            if (Array.isArray(data.history)) setHistory(data.history);
            return { ok: true };
          },
        },
        {
          part: "confirm",
          dirty: policyDirty,
          run: async () => {
            const res = await fetch("/api/admin/ops-trade-policy", {
              method: "PUT",
              credentials: "include",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(policy),
            });
            const data = (await res.json().catch(() => ({}))) as {
              ok?: boolean;
              error?: string;
              buyerAutoConfirmDays?: number;
              buyerReviewDeadlineDays?: number;
            };
            if (!res.ok || !data.ok) {
              return { ok: false, code: res.status === 403 ? "forbidden" : adminSafeErrorCode(data.error, "save_failed") };
            }
            // D20: 서버가 고친(범위 1~365) 값으로 화면·기준값을 맞춘다
            const saved = resolveSavedOpsTradePolicy(policy, data);
            setPolicy(saved);
            setBasePolicy(saved);
            return { ok: true };
          },
        },
        {
          part: "app",
          dirty: appDirty,
          run: async () => {
            // 어드민 감사 5단계 SY3: 마지막으로 읽은 값과 다른 칸만 보낸다 (서버는 판이 다르면 409)
            const r = await persistAppSettingsToServer(
              diffAppSettings(baseApp ?? DEFAULT_APP_SETTINGS, pickTradeAppSettings(appValues), TRADE_APP_SETTINGS_KEYS)
            );
            if (!r.ok && isAdminConflictErrorCode(r.error)) {
              /** 다른 관리자·시스템 설정 화면이 먼저 저장 → 저장된 값을 다시 읽어 그림, 덮어쓰지 않음 */
              const again = await loadAppSettingsFromServer();
              if (again.ok) applyApp({ ...DEFAULT_APP_SETTINGS, ...getAppSettings() });
              return { ok: false, conflict: true };
            }
            if (!r.ok) return { ok: false, code: r.error ?? "save_failed" };
            applyApp({ ...DEFAULT_APP_SETTINGS, ...getAppSettings() });
            setAppSource("db");
            return { ok: true };
          },
        },
      ]);
      if (!outcome.failed) {
        setResult({ ok: true, message: t("admin_stores_saved") });
        return;
      }
      const failedTitle = t(PART_TITLE[outcome.failed.part]);
      const savedLine = outcome.saved.length
        ? ` ${t("admin_trade_v2_d_settings_saved_parts", { parts: outcome.saved.map((p) => t(PART_TITLE[p])).join(", ") })}`
        : "";
      setResult({
        ok: false,
        code: outcome.failed.code ?? "save_failed",
        message: `${
          outcome.failed.conflict ? t("admin_trade_settings_conflict") : t("admin_trade_v2_d_settings_part_failed", { part: failedTitle })
        }${savedLine}`,
      });
    } finally {
      setSaving(false);
    }
  }

  if (!settings || !policy || !appValues || loadErr) {
    return (
      <div className="space-y-4" data-admin>
        <AdminPageHeader titleKey="admin_trade_v2_d_settings_title" backHref="/admin/trade" />
        {loadErr ? (
          <AdminErrorState ko={ko} code={loadErr.code} httpStatus={loadErr.httpStatus} onRetry={reload} />
        ) : loading ? (
          <AdminLoadingState ko={ko} label={t("common_loading")} />
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-admin>
      <AdminPageHeader titleKey="admin_trade_v2_d_settings_title" backHref="/admin/trade" />
      <AdminCard titleKey="admin_trade_settings_card_title">
        <p className="mb-4 sam-text-body-secondary text-sam-muted">
          {t("admin_trade_settings_rules_intro")}
          <span className="font-medium text-sam-fg">{t("admin_trade_settings_rules_fallback_span")}</span>
          {t("admin_trade_settings_rules_outro")}
        </p>
        <form id="trade-settings-form" onSubmit={onSave} className="space-y-4 sam-text-body-secondary">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.regionEnabled}
                onChange={(e) => setSettings({ ...settings, regionEnabled: e.target.checked })}
              />
              <span className="text-sam-fg">{t("admin_trade_settings_region_filter")}</span>
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={settings.regionRequired}
                onChange={(e) => setSettings({ ...settings, regionRequired: e.target.checked })}
              />
              <span className="text-sam-fg">{t("admin_trade_settings_region_required")}</span>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-sam-muted">{t("admin_trade_settings_similar_count")}</span>
              <input
                type="number"
                min={1}
                max={24}
                className="rounded border border-sam-border px-2 py-1.5"
                value={settings.similarCount}
                onChange={(e) =>
                  setSettings({ ...settings, similarCount: Math.max(1, Math.min(24, Number(e.target.value) || 1)) })
                }
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sam-muted">{t("admin_trade_settings_ads_count")}</span>
              <input
                type="number"
                min={1}
                max={24}
                className="rounded border border-sam-border px-2 py-1.5"
                value={settings.adsCount}
                onChange={(e) =>
                  setSettings({ ...settings, adsCount: Math.max(1, Math.min(24, Number(e.target.value) || 1)) })
                }
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sam-muted">{t("admin_trade_settings_fallback_count")}</span>
              <input
                type="number"
                min={1}
                max={24}
                className="rounded border border-sam-border px-2 py-1.5"
                value={settings.fallbackCount}
                onChange={(e) =>
                  setSettings({ ...settings, fallbackCount: Math.max(1, Math.min(24, Number(e.target.value) || 1)) })
                }
              />
            </label>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1">
              <span className="text-sam-muted">{t("admin_trade_settings_sold_visible_days")}</span>
              <input
                type="number"
                min={1}
                max={TRADE_SOLD_VISIBLE_DAYS_MAX}
                className="rounded border border-sam-border px-2 py-1.5"
                value={settings.completedVisibleDays}
                onChange={(e) =>
                  setSettings({
                    ...settings,
                    completedVisibleDays: Math.max(1, Math.min(TRADE_SOLD_VISIBLE_DAYS_MAX, Number(e.target.value) || 1)),
                  })
                }
              />
              <span className="sam-text-helper text-sam-muted">{t("admin_trade_settings_sold_visible_hint")}</span>
            </label>
          </div>
          {history.length > 0 ? (
            <div className="space-y-1" data-trade-settings-history>
              <p className="sam-text-helper font-medium text-sam-fg">{t("admin_trade_settings_history")}</p>
              <ul className="space-y-0.5 sam-text-helper text-sam-muted">
                {history.map((h) => (
                  <li key={h.id} className="tabular-nums">
                    {formatAdminDateTime(h.at, language)} · {h.adminLabel ?? "—"} ·{" "}
                    {t("admin_trade_settings_history_days", {
                      before: h.beforeDays == null ? "—" : String(h.beforeDays),
                      after: h.afterDays == null ? "—" : String(h.afterDays),
                    })}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <label className="flex flex-col gap-1">
            <span className="font-medium text-sam-fg">{t("admin_trade_settings_region_map_label")}</span>
            <textarea
              value={regionGroupsText}
              onChange={(e) => setRegionGroupsText(e.target.value)}
              className="min-h-[140px] rounded border border-sam-border px-2 py-2 font-mono sam-text-helper"
              placeholder="quezon city:metro-manila"
            />
            <span className="sam-text-helper text-sam-muted">{t("admin_trade_settings_region_map_example")}</span>
          </label>

        </form>
      </AdminCard>
      {/* 구매 확정·평가 — 거래 설정 한 곳 (거래 Admin 설계 v2 §C-10 · 감사 v3 6-3). 저장은 아래 하나 (재감사 v2 G-2) */}
      <OpsTradePolicyPanel values={policy} onChange={(patch) => setPolicy((prev) => (prev ? { ...prev, ...patch } : prev))} />
      {/* 상품 등록·거래 채팅·거래 반경 — 시스템 설정관리에서 옮김 (감사 v3 6-3) */}
      <AdminTradeAppSettingsCard values={appValues} onChange={onAppChange} source={appSource} busy={saving} onReset={() => void onResetApp()} />
      {result ? <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} /> : null}
      {/* 하단 취소·저장 하나 (매장 어드민 셸과 같은 divide-x 바 · 흰 바 + 그린 저장) */}
      <div className="sticky bottom-0 z-10 border-t border-sam-border bg-sam-surface" data-trade-settings-footer="1">
        {dirty ? (
          <p className="border-b border-sam-border px-2 py-1.5 text-center text-[12px] text-sam-warning">{t("admin_settings_unsaved")}</p>
        ) : null}
        <div className={OWNER_STORE_ADMIN_FOOTER_ACTIONS_ROW_CLASS}>
          <AdminActionButton variant="secondary" className="flex-1" disabled={!dirty || saving} onClick={onCancel}>
            {adminCta("cancel", ko)}
          </AdminActionButton>
          <AdminActionButton type="submit" form="trade-settings-form" variant="primary" className="flex-1" disabled={!dirty || saving}>
            {adminCta("save", ko)}
          </AdminActionButton>
        </div>
      </div>
    </div>
  );
}
