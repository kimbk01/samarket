"use client";

/**
 * 어드민 감사 5단계 — 매장 상세 「사장님 알림 설정」 읽기 전용 칸.
 * GET `/api/admin/stores/[id]/owner-notification-settings` 만 부른다 (바꾸는 버튼 없음 — 사장님이 앱에서 정한다).
 */
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";

type Settings = {
  optional_push_enabled: boolean;
  optional_sound_enabled: boolean;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
};

export function AdminStoreOwnerNotificationSettingsCard({ storeId }: { storeId: string }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [state, setState] = useState<{
    loading: boolean;
    settings: Settings | null;
    saved: boolean;
    error: { code: string; status?: number } | null;
  }>({ loading: true, settings: null, saved: false, error: null });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: null }));
    void fetch(`/api/admin/stores/${encodeURIComponent(storeId)}/owner-notification-settings`, {
      credentials: "include",
      cache: "no-store",
    })
      .then(async (r) => ({ status: r.status, j: ((await r.json().catch(() => null)) ?? {}) as Record<string, unknown> }))
      .then(({ status, j }) => {
        if (cancelled) return;
        if (!j.ok || !j.settings) {
          setState({ loading: false, settings: null, saved: false, error: { code: String(j.error ?? "load_failed"), status } });
          return;
        }
        setState({ loading: false, settings: j.settings as Settings, saved: j.saved === true, error: null });
      })
      .catch(() => {
        if (!cancelled) setState({ loading: false, settings: null, saved: false, error: { code: "network_error" } });
      });
    return () => {
      cancelled = true;
    };
  }, [storeId, retry]);

  const onOff = (v: boolean) => (v ? t("admin_s5a_on") : t("admin_s5a_off"));
  const s = state.settings;

  return (
    <AdminCard titleKey="admin_s5a_owner_notify_title">
      <div className="space-y-2" data-admin-store-owner-notify="1">
        <p className="sam-text-helper text-sam-muted">{t("admin_s5a_owner_notify_desc")}</p>
        {state.loading && !s ? <AdminLoadingState ko={ko} /> : null}
        {state.error ? (
          <AdminErrorState ko={ko} code={state.error.code} httpStatus={state.error.status} onRetry={() => setRetry((n) => n + 1)} />
        ) : null}
        {s ? (
          <>
            {!state.saved ? <p className="sam-text-helper text-sam-meta">{t("admin_s5a_owner_notify_not_saved")}</p> : null}
            <dl className="grid gap-2 sam-text-body sm:grid-cols-3">
              <div>
                <dt className="sam-text-helper text-sam-muted">{t("admin_s5a_owner_notify_push")}</dt>
                <dd className="font-semibold">{onOff(s.optional_push_enabled)}</dd>
              </div>
              <div>
                <dt className="sam-text-helper text-sam-muted">{t("admin_s5a_owner_notify_sound")}</dt>
                <dd className="font-semibold">{onOff(s.optional_sound_enabled)}</dd>
              </div>
              <div>
                <dt className="sam-text-helper text-sam-muted">{t("admin_s5a_owner_notify_quiet")}</dt>
                <dd className="font-semibold">
                  {s.quiet_hours_enabled
                    ? `${onOff(true)} · ${s.quiet_hours_start ?? "—"} ~ ${s.quiet_hours_end ?? "—"}`
                    : onOff(false)}
                </dd>
              </div>
            </dl>
          </>
        ) : null}
      </div>
    </AdminCard>
  );
}
