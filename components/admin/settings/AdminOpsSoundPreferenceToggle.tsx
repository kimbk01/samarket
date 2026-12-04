"use client";

import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminSwitch } from "@/components/admin/ui/AdminSwitch";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import {
  fetchAdminNotificationPreferencesRow,
  invalidateAdminNotificationPreferencesFlight,
} from "@/lib/notifications/fetch-admin-notification-preferences-client";
import {
  notifyAdminOpsSoundPreferenceChanged,
  subscribeAdminOpsSoundPreferenceChanged,
} from "@/lib/admin/sound/admin-ops-sound-preference-sync";

/**
 * D-8 (재감사 P-12) — 본인 관리자 업무 알림 소리 켜기/끄기. 머리줄 계정 메뉴 안에 둔다 (알림 1단계 · 감사 2-7).
 * 이 브라우저의 처리 대기 알림음과 내 휴대폰 업무 푸시 소리를 함께 끈다 — 긴급(critical) 업무 푸시는 예외
 * (`admin-notification-service.ts` `adminWorkPushSoundMode`). 행이 없으면 기본 켜짐. 저장 실패 시 이전 값으로 되돌린다.
 * 재감사 v2 §6-3: 저장하면 같은 브라우저의 모든 관리자 탭에 알린다(storage·BroadcastChannel) — 다른 탭의 담당 탭이 바로 따른다.
 * 다른 탭에서 바꾼 값도 이 스위치에 다시 읽어 보인다.
 */
export function AdminOpsSoundPreferenceToggle() {
  const { t } = useI18n();
  const [enabled, setEnabled] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      const uid = getCurrentUser()?.id?.trim() ?? "";
      if (!uid) {
        setLoaded(true);
        return;
      }
      void fetchAdminNotificationPreferencesRow(uid).then((row) => {
        if (cancelled) return;
        setEnabled(row?.sound_enabled !== false);
        setLoaded(true);
      });
    };
    load();
    const off = subscribeAdminOpsSoundPreferenceChanged(load);
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const save = useCallback(
    async (next: boolean) => {
      const prev = enabled;
      setEnabled(next);
      setSaving(true);
      setFailed(false);
      try {
        const res = await fetch("/api/admin/me/notification-preferences", {
          method: "PUT",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sound_enabled: next }),
        });
        const json = (await res.json().catch(() => null)) as { ok?: boolean } | null;
        if (!res.ok || !json?.ok) throw new Error("save_failed");
        const uid = getCurrentUser()?.id?.trim() ?? "";
        if (uid) invalidateAdminNotificationPreferencesFlight(uid);
        notifyAdminOpsSoundPreferenceChanged();
      } catch {
        setEnabled(prev);
        setFailed(true);
      } finally {
        setSaving(false);
      }
    },
    [enabled]
  );

  const label = t("admin_notif_snd_ops_toggle_title");
  return (
    <div className="flex items-start justify-between gap-3" data-admin-ops-sound-toggle="1">
      <div className="min-w-0">
        <p className="text-[13px] font-semibold text-[var(--admin-console-fg)]">{label}</p>
        <p className="mt-0.5 text-[12px] leading-snug text-[var(--admin-console-muted)]">
          {t("admin_notif_snd_ops_toggle_desc")}
        </p>
        {failed ? (
          <p role="alert" className="mt-1 text-[12px] text-sam-danger">
            {t("admin_notif_snd_ops_toggle_failed")}
          </p>
        ) : null}
      </div>
      <AdminSwitch
        checked={enabled}
        onChange={(next) => void save(next)}
        disabled={!loaded || saving}
        label={label}
      />
    </div>
  );
}
