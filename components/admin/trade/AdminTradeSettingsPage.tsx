"use client";

import { dibayAlert } from "@/components/ui/dibay-overlay";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { OpsTradePolicyPanel } from "@/components/admin/settings/OpsTradePolicyPanel";
import { AdminTradeAppSettingsCard } from "@/components/admin/trade/AdminTradeAppSettingsCard";
import { AdminCard } from "@/components/admin/AdminCard";
import type { TradeDetailOpsSettings } from "@/services/trade/trade-settings.service";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminDateTime } from "@/components/admin/i18n/admin-date-locale";
import { TRADE_SOLD_VISIBLE_DAYS_MAX } from "@/services/trade/trade-settings.service";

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
  const [settings, setSettings] = useState<TradeDetailOpsSettings | null>(null);
  const [regionGroupsText, setRegionGroupsText] = useState("");
  /** 판매완료 노출 기간 변경 내역 (감사 로그) */
  const [history, setHistory] = useState<HistoryRow[]>([]);
  /** 설정 조회 실패 (오류 코드·HTTP 상태 — 권한 없음 구분) */
  const [loadErr, setLoadErr] = useState<{ code: string; httpStatus: number } | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadErr(null);
    (async () => {
      try {
        const res = await fetch("/api/admin/trade/settings", {
          credentials: "include",
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          settings?: TradeDetailOpsSettings;
          history?: HistoryRow[];
          error?: string;
        };
        if (cancelled) return;
        if (res.ok && data.ok && data.settings) {
          setSettings(data.settings);
          setHistory(Array.isArray(data.history) ? data.history : []);
          setRegionGroupsText(regionGroupsToText(data.settings.regionGroups));
        } else {
          setLoadErr({ code: data.error || `http_${res.status}`, httpStatus: res.status });
        }
      } catch {
        if (!cancelled) setLoadErr({ code: "network_error", httpStatus: 0 });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const canSave = useMemo(() => settings != null && !saving, [settings, saving]);

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    // 설정 저장 = L1 확인 (표준 확인창)
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_trade_settings_save_confirm_title"),
      description: t("admin_trade_settings_save_confirm_desc"),
      confirmLabel: adminCta("save", ko),
    });
    if (!confirmed.ok) return;
    setSaving(true);
    try {
      const payload: TradeDetailOpsSettings = {
        ...settings,
        regionGroups: parseRegionGroupText(regionGroupsText),
      };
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
      /** 다른 관리자가 먼저 저장 → 새 값으로 다시 그림, 덮어쓰지 않음 */
      if (res.status === 409 && data.error === "revision_conflict" && data.settings) {
        setSettings(data.settings);
        setRegionGroupsText(regionGroupsToText(data.settings.regionGroups));
        if (Array.isArray(data.history)) setHistory(data.history);
        await dibayAlert({ title: t("admin_trade_settings_conflict") });
        return;
      }
      if (!data.ok || !data.settings) {
        await dibayAlert({ title: data.error ?? t("admin_trade_settings_save_failed") });
        return;
      }
      setSettings(data.settings);
      setRegionGroupsText(regionGroupsToText(data.settings.regionGroups));
      if (Array.isArray(data.history)) setHistory(data.history);
      await dibayAlert({ title: t("admin_stores_saved") });
    } finally {
      setSaving(false);
    }
  }

  if (!settings) {
    return (
      <div className="space-y-4" data-admin>
        <AdminPageHeader titleKey="admin_menu_trade_settings" backHref="/admin/trade" />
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
      <AdminPageHeader titleKey="admin_menu_trade_settings" backHref="/admin/trade" />
      <AdminCard titleKey="admin_trade_settings_card_title">
        <p className="mb-4 sam-text-body-secondary text-sam-muted">
          {t("admin_trade_settings_rules_intro")}
          <span className="font-medium text-sam-fg">{t("admin_trade_settings_rules_fallback_span")}</span>
          {t("admin_trade_settings_rules_outro")}
        </p>
        <form onSubmit={onSave} className="space-y-4 sam-text-body-secondary">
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

          <AdminActionButton type="submit" variant="primary" disabled={!canSave}>
            {t("common_save")}
          </AdminActionButton>
        </form>
      </AdminCard>
      {/* 구매 확정·평가 — 거래 정책 한 곳 (거래 Admin 설계 v2 §C-10 · 감사 v3 6-3: 시스템 설정관리 중복 칸 삭제).
          화면의 주 동작은 위 「저장」 하나 — 이 패널 저장은 보조 (화면당 primary 1개) */}
      <OpsTradePolicyPanel saveVariant="secondary" />
      {/* 상품 등록·거래 채팅·거래 반경 — 시스템 설정관리에서 옮김 (감사 v3 6-3) */}
      <AdminTradeAppSettingsCard />
    </div>
  );
}
