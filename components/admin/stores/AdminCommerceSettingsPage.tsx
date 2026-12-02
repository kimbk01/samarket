"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminErrorState, AdminLoadingState, AdminResultBanner } from "@/components/admin/ui/AdminStateViews";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminConflictReloadedCode } from "@/lib/admin/operator-ux/operator-labels";
import { isAdminConflictErrorCode } from "@/lib/admin/concurrency/admin-expected-updated-at";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import {
  POPULAR_MENU_FIELD_RANGE,
  POPULAR_MENU_FIELDS,
  type PopularMenuField,
} from "@/lib/stores/commerce-settings-keys";
import type { MessageKey } from "@/lib/i18n/messages";

type Overridden = {
  store_auto_complete_days: boolean;
  store_settlement_fee_bp: boolean;
  store_settlement_delay_days: boolean;
} & Partial<Record<PopularMenuField, boolean>>;

type PopularValues = Record<PopularMenuField, string>;

const EMPTY_POPULAR: PopularValues = {
  popular_menu_window_days: "",
  popular_menu_min_qty: "",
  popular_menu_top_n: "",
  popular_menu_recommended_max: "",
};

/** 연동-3 — 앱이 읽는 인기 메뉴 기준 4칸 이름 */
const POPULAR_LABEL_KEY: Record<PopularMenuField, MessageKey> = {
  popular_menu_window_days: "admin_dipick_v2_commerce_popular_window_days",
  popular_menu_min_qty: "admin_dipick_v2_commerce_popular_min_qty",
  popular_menu_top_n: "admin_dipick_v2_commerce_popular_top_n",
  popular_menu_recommended_max: "admin_dipick_v2_commerce_popular_recommended_max",
};

/** 정수·범위 안이면 숫자, 아니면 null (서버와 같은 규칙 — 반올림하지 않는다). */
/** 저장 검사 오류 코드 → 운영자 문구 (감사 T-16). 모르는 코드는 공통 배너 일반 문구. */
const COMMERCE_SETTINGS_ERROR_KEYS: Record<string, MessageKey> = {
  invalid_auto_complete_days: "admin_dipick_final_c_commerce_err_auto_complete_days",
  invalid_order_match_sound_url: "admin_dipick_final_c_commerce_err_sound_url",
  order_match_sound_url_too_long: "admin_dipick_final_c_commerce_err_sound_url_too_long",
  invalid_popular_menu_value: "admin_dipick_final_c_commerce_err_popular_menu_value",
  legacy_setting_retired: "admin_dipick_final_c_commerce_err_legacy_retired",
  no_fields: "admin_dipick_final_c_err_nothing_changed",
  invalid_json: "admin_dipick_final_c_commerce_err_invalid_request",
};

function parsePopularInput(field: PopularMenuField, raw: string): number | null {
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  const { min, max } = POPULAR_MENU_FIELD_RANGE[field];
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
}

/** 필드별 admin_settings 행 버전 (GET/PUT `settings_updated_at`) — 저장 시 expected_updated_at 으로 전송. */
type SettingsVersions = Record<string, string | null>;

/**
 * 주문 기본값 — 자동 완료 일수 · 인기 메뉴 기준 4칸(연동-3)을 편집한다.
 * C-9 · DUP-4 · DEF-4: 「정산 수수료(만분율)」(수수료 정책 SSOT)·「지급 예정일」(레거시 정산 writer 중단)은
 * 더 이상 적용되지 않으므로 숨기고 안내만 한다. 서버도 값 저장을 거부한다(null 정리만 허용).
 */
export function AdminCommerceSettingsPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  /** 쓰기(저장·기본값 복원) — 접근표 action perm("business"). 서버 가드는 그대로. */
  const action = useAdminRouteAction("/admin/commerce-settings");
  const [autoDays, setAutoDays] = useState("");
  const [popular, setPopular] = useState<PopularValues>(EMPTY_POPULAR);
  /** 불러온(저장된) 인기 메뉴 값 — 바뀐 칸만 보낸다 (안 바꾼 기본값 칸이 「직접 설정값」 행이 되지 않게). */
  const [popularLoaded, setPopularLoaded] = useState<PopularValues>(EMPTY_POPULAR);
  const [popularError, setPopularError] = useState<string | null>(null);
  const [overridden, setOverridden] = useState<Overridden | null>(null);
  const [versions, setVersions] = useState<SettingsVersions | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ code: string; status?: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<
    { ok: true; message: string } | { ok: false; code: string; message?: string } | null
  >(null);

  const applyResponse = (json: {
    effective?: { store_auto_complete_days?: number } & Partial<Record<PopularMenuField, number>>;
    overridden_in_db?: Overridden;
    settings_updated_at?: SettingsVersions | null;
  }) => {
    setAutoDays(String(json.effective?.store_auto_complete_days ?? ""));
    const nextPopular = { ...EMPTY_POPULAR };
    for (const f of POPULAR_MENU_FIELDS) {
      const v = json.effective?.[f];
      nextPopular[f] = typeof v === "number" ? String(v) : "";
    }
    setPopular(nextPopular);
    setPopularLoaded(nextPopular);
    setPopularError(null);
    setOverridden((json.overridden_in_db as Overridden) ?? null);
    setVersions(json.settings_updated_at ?? null);
  };

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch("/api/admin/commerce-settings", { credentials: "include", cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        setLoadError({ code: typeof json?.error === "string" ? json.error : "load_failed", status: res.status });
        return;
      }
      applyResponse(json);
    } catch {
      setLoadError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(partial: Record<string, number | string | null>, successMessage: string) {
    if (saving || !action.allowed) return;
    setSaving(true);
    setResult(null);
    try {
      const res = await fetch("/api/admin/commerce-settings", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...partial, expected_updated_at: versions ?? {} }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        const code = typeof json?.error === "string" ? json.error : res.status === 403 ? "forbidden" : "update_failed";
        if (isAdminConflictErrorCode(code) || code === "expected_updated_at_required") {
          // 다른 관리자가 먼저 저장 — 최신 값을 다시 불러온 뒤 안내.
          await load();
          setResult({ ok: false, code: adminConflictReloadedCode(code) });
          return;
        }
        const msgKey = COMMERCE_SETTINGS_ERROR_KEYS[code];
        setResult(msgKey ? { ok: false, code, message: t(msgKey) } : { ok: false, code });
        return;
      }
      applyResponse(json);
      setResult({ ok: true, message: successMessage });
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setSaving(false);
    }
  }

  const sourceBadge = (inDb: boolean | undefined) =>
    inDb ? (
      <span className="text-signature">{t("admin_r4c_commerce_badge_custom")}</span>
    ) : (
      <span className="text-sam-meta">{t("admin_r4c_commerce_badge_default")}</span>
    );

  const legacyStored = Boolean(overridden?.store_settlement_fee_bp || overridden?.store_settlement_delay_days);

  return (
    <div className="max-w-lg space-y-6">
      <AdminPageHeader titleKey="admin_menu_commerce_settings" />
      {/* 용어 (DIPICK 감사 v2 §3-5): 개발 용어(.env·DB 제거·환경변수·프리셋) 없이 — 저장값 우선 · 「기본값으로 되돌리기」 */}
      <p className="sam-text-body-secondary text-sam-muted">{t("admin_dipick_v2_commerce_desc")}</p>
      <p className="sam-text-helper text-sam-muted">
        {t("admin_dipick_v2_commerce_alert_sound_where")}{" "}
        <Link href="/admin/notifications/sounds?tab=owner" className="text-signature underline">
          {t("admin_notif_snd_store_card_link")}
        </Link>
      </p>
      {!action.allowed && action.reason ? (
        <p className="sam-text-helper text-sam-muted" data-admin-action-denied="1">
          {t("admin_stores_actions_disabled", { reason: action.reason })}
        </p>
      ) : null}
      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />
      {loading ? (
        <AdminLoadingState ko={ko} />
      ) : loadError ? (
        <AdminErrorState ko={ko} code={loadError.code} httpStatus={loadError.status} onRetry={() => void load()} />
      ) : (
        <>
          <form
            className="space-y-5 rounded-ui-rect border border-sam-border bg-sam-surface p-4 shadow-sm"
            onSubmit={(e) => {
              e.preventDefault();
              if (!action.allowed) return;
              void save({ store_auto_complete_days: Math.round(Number(autoDays)) }, t("admin_stores_saved"));
            }}
          >
            <label className="block">
              <span className="text-xs font-medium text-sam-fg">
                {t("admin_stores_commerce_auto_complete_days")} {sourceBadge(overridden?.store_auto_complete_days)}
              </span>
              <input
                type="number"
                min={1}
                max={90}
                required
                className="mt-1 w-full rounded-ui-rect border border-sam-border px-3 py-2 text-sm"
                value={autoDays}
                onChange={(e) => setAutoDays(e.target.value)}
              />
              <span className="mt-0.5 block sam-text-xxs text-sam-meta">1~90</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <AdminActionButton type="submit" variant="primary" disabled={saving || !action.allowed}>
                {saving ? t("admin_stores_saving") : t("common_save")}
              </AdminActionButton>
            </div>
          </form>

          <form
            className="space-y-4 rounded-ui-rect border border-sam-border bg-sam-surface p-4 shadow-sm"
            data-commerce-popular-menu="1"
            onSubmit={(e) => {
              e.preventDefault();
              if (!action.allowed) return;
              const partial: Record<string, number> = {};
              for (const f of POPULAR_MENU_FIELDS) {
                if (popular[f].trim() === popularLoaded[f].trim()) continue;
                const n = parsePopularInput(f, popular[f]);
                if (n === null) {
                  const r = POPULAR_MENU_FIELD_RANGE[f];
                  setPopularError(
                    t("admin_dipick_v2_commerce_popular_invalid", { label: t(POPULAR_LABEL_KEY[f]), min: r.min, max: r.max })
                  );
                  return;
                }
                partial[f] = n;
              }
              setPopularError(null);
              if (Object.keys(partial).length === 0) return;
              void save(partial, t("admin_stores_saved"));
            }}
          >
            <div>
              <h2 className="text-sm font-semibold text-sam-fg">{t("admin_dipick_v2_commerce_popular_title")}</h2>
              <p className="mt-0.5 sam-text-helper text-sam-muted">{t("admin_dipick_v2_commerce_popular_desc")}</p>
            </div>
            {POPULAR_MENU_FIELDS.map((f) => {
              const r = POPULAR_MENU_FIELD_RANGE[f];
              return (
                <label key={f} className="block">
                  <span className="text-xs font-medium text-sam-fg">
                    {t(POPULAR_LABEL_KEY[f])} {sourceBadge(overridden?.[f])}
                  </span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={r.min}
                    max={r.max}
                    step={1}
                    required
                    name={f}
                    className="mt-1 w-full rounded-ui-rect border border-sam-border px-3 py-2 text-sm"
                    value={popular[f]}
                    onChange={(e) => setPopular((p) => ({ ...p, [f]: e.target.value }))}
                  />
                  <span className="mt-0.5 block sam-text-xxs text-sam-meta">
                    {t("admin_dipick_v2_commerce_range_default", { min: r.min, max: r.max, def: r.defaultValue })}
                  </span>
                </label>
              );
            })}
            {popularError ? (
              <p role="alert" className="sam-text-helper text-sam-danger">
                {popularError}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <AdminActionButton
                type="submit"
                variant="primary"
                disabled={saving || !action.allowed || POPULAR_MENU_FIELDS.every((f) => popular[f].trim() === popularLoaded[f].trim())}
              >
                {saving ? t("admin_stores_saving") : t("common_save")}
              </AdminActionButton>
            </div>
          </form>

          <section
            data-legacy-commerce-fields="retired"
            className="space-y-1 rounded-ui-rect border border-sam-border-soft bg-sam-app p-4 sam-text-helper text-sam-muted"
          >
            <p className="font-medium text-sam-fg">{t("admin_r4c_commerce_retired_title")}</p>
            <p>{t("admin_r4c_commerce_retired_fee")}</p>
            <p>{t("admin_r4c_commerce_retired_delay")}</p>
            <Link href="/admin/store-fee-policies" className="text-signature underline">
              {t("admin_r4c_commerce_go_fee_policies")}
            </Link>
          </section>

          <div className="space-y-2 border-t border-sam-border-soft pt-4">
            <p className="sam-text-xxs text-sam-muted">
              {legacyStored ? t("admin_dipick_v2_commerce_reset_desc_with_legacy") : t("admin_dipick_v2_commerce_reset_desc")}
            </p>
            <AdminActionButton
              variant="secondary"
              size="sm"
              disabled={saving || !action.allowed}
              onClick={async () => {
                if (saving || !action.allowed) return;
                // DEF-46: L2 확인 + 사유 (작업 기록).
                const c = await confirmAdminAction({
                  level: adminActionLevel("approve"),
                  ko,
                  title: t("admin_r4c_commerce_reset_confirm_title"),
                  description: legacyStored
                    ? t("admin_dipick_v2_commerce_reset_desc_with_legacy")
                    : t("admin_dipick_v2_commerce_reset_desc"),
                  confirmLabel: t("admin_r4c_commerce_reset_cta"),
                  destructive: true,
                });
                if (!c.ok) return;
                void save(
                  {
                    store_auto_complete_days: null,
                    store_settlement_fee_bp: null,
                    store_settlement_delay_days: null,
                    popular_menu_window_days: null,
                    popular_menu_min_qty: null,
                    popular_menu_top_n: null,
                    popular_menu_recommended_max: null,
                    reason: c.reason,
                  },
                  t("admin_r4c_commerce_reset_done")
                );
              }}
            >
              {t("admin_r4c_commerce_reset_cta")}
            </AdminActionButton>
          </div>
        </>
      )}
    </div>
  );
}
