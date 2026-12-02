"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AuthPhoneSettings } from "@/lib/auth/auth-phone-settings";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { adminSafeErrorCode } from "@/lib/admin/admin-load-failure";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { ADMIN_USERS_LITE_CARD } from "@/lib/ui/admin-users-lite-styles";

/**
 * 회원·권한 › 전화번호 인증 관리 「발송 설정」 (감사 v3 6-4 — 시스템 › 로그인 설정의 전화 인증 탭을 옮김).
 * 저장 API 그대로: GET/PATCH /api/admin/settings/auth-phone (settings 권한). 켜기/끄기는 이 화면 위쪽(기존).
 * 국가·발송 회사는 바꿀 수 없어 글자로만 보인다.
 */
const INPUT = "w-full rounded-ui-rect border border-sam-border px-3 py-2";

export function AdminPhoneSendSettingsSection() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [settings, setSettings] = useState<AuthPhoneSettings | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadErr(null);
    try {
      const res = await fetch("/api/admin/settings/auth-phone", { credentials: "include", cache: "no-store" });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; settings?: AuthPhoneSettings; error?: string } | null;
      if (res.status === 503 && json?.error === "phone_settings_unavailable") {
        setSettings(null);
        setUnavailable(true);
        return;
      }
      if (!res.ok || !json?.ok || !json.settings) {
        setSettings(null);
        setLoadErr({ code: adminSafeErrorCode(json?.error, "load_failed"), httpStatus: res.status });
        return;
      }
      setUnavailable(false);
      setSettings(json.settings);
    } catch {
      setLoadErr({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!settings) return;
    const c = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_phone_send_save_confirm_title"),
      description: t("admin_phone_send_save_confirm_desc"),
      confirmLabel: adminCta("save", ko),
    });
    if (!c.ok) return;
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      // 켜기/끄기는 이 섹션이 바꾸지 않는다 (위쪽 전화 인증 사용 스위치가 담당)
      const { enabled: _enabledIgnored, ...params } = settings;
      const res = await fetch("/api/admin/settings/auth-phone", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(params),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; settings?: AuthPhoneSettings; error?: string } | null;
      if (res.status === 503 && json?.error === "phone_settings_unavailable") {
        setSettings(null);
        setUnavailable(true);
        return;
      }
      if (!res.ok || !json?.ok || !json.settings) {
        setError((json?.error ? adminOperatorErrorMessage(json.error, ko) : null) || t("admin_auth_err_phone_save"));
        return;
      }
      setSettings(json.settings);
      setSuccess(t("admin_settings_saved"));
    } catch {
      setError(t("admin_auth_err_phone_save"));
    } finally {
      setSaving(false);
    }
  };

  const num = (key: "otp_ttl_seconds" | "resend_cooldown_seconds" | "max_attempts", fallback: number) => (v: string) =>
    setSettings((prev) => (prev ? { ...prev, [key]: Number(v) || fallback } : prev));

  return (
    <section className={`${ADMIN_USERS_LITE_CARD} space-y-3 p-4`} data-admin-phone-send-settings="1">
      <h2 className="text-[16px] font-bold text-sam-fg">{t("admin_phone_send_title")}</h2>
      {loading ? (
        <AdminLoadingState ko={ko} label={t("common_loading")} />
      ) : unavailable ? (
        <div
          role="alert"
          data-admin-phone-settings-unavailable="1"
          className="rounded-ui-rect border border-sam-danger bg-sam-danger-soft px-3 py-3 sam-text-body text-sam-fg"
        >
          <p>{t("admin_auth_phone_settings_unavailable")}</p>
          <AdminActionButton variant="secondary" size="sm" className="mt-3" onClick={() => void load()}>
            {adminCta("refresh", ko)}
          </AdminActionButton>
        </div>
      ) : !settings ? (
        <AdminErrorState ko={ko} code={loadErr?.code ?? "load_failed"} httpStatus={loadErr?.httpStatus} onRetry={() => void load()} />
      ) : (
        <div className="space-y-3">
          <p className="sam-text-body-secondary text-sam-muted" data-admin-phone-send-fixed="1">
            {t("admin_phone_send_fixed_line", {
              country: settings.country_code,
              provider: settings.provider === "semaphore" ? "Semaphore" : settings.provider,
            })}
          </p>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="sam-text-body text-sam-fg">
              <span className="mb-1 block sam-text-helper text-sam-muted">{t("admin_auth_settings_label_otp_ttl")}</span>
              <input type="number" min={60} value={settings.otp_ttl_seconds} onChange={(e) => num("otp_ttl_seconds", 300)(e.target.value)} className={INPUT} />
            </label>
            <label className="sam-text-body text-sam-fg">
              <span className="mb-1 block sam-text-helper text-sam-muted">{t("admin_auth_settings_label_resend_cooldown")}</span>
              <input
                type="number"
                min={10}
                value={settings.resend_cooldown_seconds}
                onChange={(e) => num("resend_cooldown_seconds", 60)(e.target.value)}
                className={INPUT}
              />
            </label>
            <label className="sam-text-body text-sam-fg">
              <span className="mb-1 block sam-text-helper text-sam-muted">{t("admin_auth_settings_label_max_attempts")}</span>
              <input type="number" min={1} value={settings.max_attempts} onChange={(e) => num("max_attempts", 5)(e.target.value)} className={INPUT} />
            </label>
          </div>
          <label className="block sam-text-body text-sam-fg">
            <span className="mb-1 block sam-text-helper text-sam-muted">{t("admin_auth_settings_label_sms_from")}</span>
            <input
              value={settings.sms_from_name ?? ""}
              onChange={(e) => setSettings((prev) => (prev ? { ...prev, sms_from_name: e.target.value } : prev))}
              className={`${INPUT} max-w-sm`}
            />
          </label>
          <label className="block sam-text-body text-sam-fg">
            <span className="mb-1 block sam-text-helper text-sam-muted">{t("admin_auth_settings_label_guide_text")}</span>
            <textarea
              rows={3}
              value={settings.guide_text}
              onChange={(e) => setSettings((prev) => (prev ? { ...prev, guide_text: e.target.value } : prev))}
              className={INPUT}
            />
          </label>
          {error ? <p className="sam-text-body-secondary text-sam-danger">{error}</p> : null}
          {success ? <p className="sam-text-body-secondary text-sam-success">{success}</p> : null}
          <div className="flex justify-end">
            <AdminActionButton variant="secondary" onClick={() => void save()} disabled={saving}>
              {saving ? t("common_saving") : adminCta("save", ko)}
            </AdminActionButton>
          </div>
        </div>
      )}
    </section>
  );
}
