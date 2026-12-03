"use client";

import { AdminAppReleasesStatus } from "@/components/admin/app/AdminAppReleasesStatus";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminSwitch } from "@/components/admin/ui/AdminSwitch";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { AppMetaKey } from "@/lib/admin-app-meta/app-meta-keys";
import { isAppMetaToggleKey, normalizeAppMetaValue } from "@/lib/admin-app-meta/app-meta-keys";
import type { MessageKey } from "@/lib/i18n/message-key";

type Item = { key: AppMetaKey; value: string; updatedAt: string | null };

const KEY_HELP: Record<AppMetaKey, MessageKey> = {
  android_min_version_code: "admin_app_meta_help_android_min_version_code",
  android_immediate_update: "admin_app_meta_help_android_immediate_update",
};

/** 시스템·플랫폼 운영 감사 v2 (2026-12-01): 저장 키 이름(app_version 등) 대신 운영 이름을 보여 준다. */
const KEY_LABEL: Partial<Record<AppMetaKey, MessageKey>> = {
  android_min_version_code: "admin_app_meta_label_android_min_version_code",
};

/**
 * 앱 버전·업데이트 (감사 v3 6-6 · 시안 v3 13절): 「Android 업데이트 정책」 카드(최소 버전·강제 업데이트) + 「출시 기록」 표.
 * 빈 값 저장 = 기본 동작. 표시 버전·표시 빌드 번호는 앱이 읽지 않아 뺐다.
 */
export function AdminAppMetaPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  /** 어드민 감사 2단계 PM6 (2026-12-03) — 강제 업데이트·최소 버전 저장 = settings 권한(API app-meta PUT 과 같은 판정) */
  const action = useAdminRouteAction("/admin/app/meta");
  const [items, setItems] = useState<Item[] | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<AppMetaKey, string>>>({});
  const [loadError, setLoadError] = useState(false);
  const [busyKey, setBusyKey] = useState<AppMetaKey | null>(null);
  const [message, setMessage] = useState<{ key: AppMetaKey; ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    try {
      const res = await fetch("/api/admin/app-meta", { credentials: "include", cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; items?: Item[] };
      if (!res.ok || !json.ok || !Array.isArray(json.items)) throw new Error("load_failed");
      setItems(json.items);
      setDrafts({});
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (key: AppMetaKey, raw: string) => {
    const value = normalizeAppMetaValue(key, raw);
    if (value === null) {
      setMessage({ key, ok: false, text: t("admin_app_meta_invalid") });
      return;
    }
    // 설정 저장 = L1 확인 (§2.8 CTA 등급) — 앱 버전 화면·인앱 업데이트 정책에 바로 반영된다.
    const toggle = isAppMetaToggleKey(key);
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_app_save", { key: KEY_LABEL[key] ? t(KEY_LABEL[key]!) : t("admin_app_meta_immediate_label") }),
      description: toggle
        ? t(value === "true" ? "admin_app_meta_immediate_confirm_on" : "admin_app_meta_immediate_confirm_off")
        : t("admin_app_meta_value", { value: value === "" ? t("admin_app_meta_value_empty_default") : value }),
      confirmLabel: t("common_save"),
    });
    if (!confirmed.ok) return;
    setBusyKey(key);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/app-meta", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, value }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean };
      if (!res.ok || !json.ok) throw new Error("save_failed");
      setItems((prev) => prev?.map((it) => (it.key === key ? { ...it, value, updatedAt: new Date().toISOString() } : it)) ?? prev);
      setDrafts((prev) => ({ ...prev, [key]: undefined }));
      setMessage({ key, ok: true, text: t("admin_app_meta_saved") });
    } catch {
      setMessage({ key, ok: false, text: t("admin_app_meta_save_failed") });
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div>
      <AdminPageHeader titleKey="admin_menu_app_meta" />
      {!action.allowed && action.reason ? (
        <p className="sam-text-helper text-sam-muted" data-admin-action-denied="1">
          {action.reason}
        </p>
      ) : null}
      <p className="mb-4 sam-text-body-secondary text-sam-muted">{t("admin_app_meta_intro")}</p>
      <section className="mb-4 space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4" data-app-meta-policy-card="1">
      <h2 className="font-semibold text-sam-fg">{t("admin_app_meta_policy_title")}</h2>
      {loadError ? (
        <AdminErrorState ko={ko} code="load_failed" onRetry={() => void load()} />
      ) : items == null ? (
        <AdminLoadingState ko={ko} />
      ) : items.length === 0 ? (
        <AdminEmptyState ko={ko} />
      ) : (
        <ul className="space-y-3">
          {items.map((it) => {
            const draft = drafts[it.key] ?? it.value;
            const toggle = isAppMetaToggleKey(it.key);
            // 켜기/끄기 항목: 켜짐 = "true", 꺼짐 = 빈 값(행 삭제 → 기본 동작). 예전 "false" 행도 꺼짐.
            const draftOn = draft.trim().toLowerCase() === "true";
            const savedOn = it.value.trim().toLowerCase() === "true";
            const dirty = toggle ? draftOn !== savedOn : draft.trim() !== it.value;
            return (
              <li key={it.key} className="rounded-ui-rect border border-sam-border-soft p-3" data-app-meta-key={it.key}>
                {toggle ? (
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="font-medium text-sam-fg">{t("admin_app_meta_immediate_label")}</span>
                      <span className="mt-0.5 block sam-text-helper text-sam-muted">{t(KEY_HELP[it.key])}</span>
                      <span
                        className={`mt-1 block sam-text-helper ${savedOn ? "text-sam-success" : "text-sam-meta"}`}
                        data-app-meta-saved-state={savedOn ? "on" : "off"}
                      >
                        {t(savedOn ? "admin_app_meta_state_on" : "admin_app_meta_state_off")}
                      </span>
                    </div>
                    <AdminSwitch
                      checked={draftOn}
                      disabled={busyKey === it.key || !action.allowed}
                      label={t("admin_app_meta_immediate_label")}
                      onChange={(next) => setDrafts((prev) => ({ ...prev, [it.key]: next ? "true" : "" }))}
                    />
                  </div>
                ) : (
                  <label className="block">
                    <span className="font-medium text-sam-fg">{KEY_LABEL[it.key] ? t(KEY_LABEL[it.key]!) : it.key}</span>
                    <span className="mt-0.5 block sam-text-helper text-sam-muted">{t(KEY_HELP[it.key])}</span>
                    <input
                      className="sam-input mt-2 w-full"
                      value={draft}
                      inputMode="numeric"
                      placeholder={t("admin_app_meta_empty_placeholder")}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [it.key]: e.target.value }))}
                    />
                  </label>
                )}
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span
                    className={`sam-text-helper ${message?.key === it.key ? (message.ok ? "text-sam-success" : "text-sam-danger") : "text-sam-meta"}`}
                  >
                    {message?.key === it.key
                      ? message.text
                      : it.updatedAt
                        ? formatAdminManilaDateTime(it.updatedAt)
                        : t("admin_app_meta_default")}
                  </span>
                  <AdminActionButton
                    variant="primary"
                    size="sm"
                    disabled={!dirty || busyKey === it.key || !action.allowed}
                    onClick={() => void save(it.key, toggle ? (draftOn ? "true" : "") : draft)}
                  >
                    {t("common_save")}
                  </AdminActionButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      </section>
      <AdminAppReleasesStatus />
    </div>
  );
}
