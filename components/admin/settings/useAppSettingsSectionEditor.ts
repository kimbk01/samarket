"use client";

import { useCallback, useMemo, useState } from "react";
import { useAdminSyncLoad } from "@/components/admin/useAdminSyncLoad";
import type { AppSettings } from "@/lib/types/admin-settings";
import { DEFAULT_APP_SETTINGS } from "@/lib/admin-settings/admin-settings-utils";
import {
  getAppSettings,
  loadAppSettingsFromServer,
  persistAppSettingsToServer,
  resetAppSettingsSectionOnServer,
} from "@/lib/admin-settings/app-settings-client";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { isAdminConflictErrorCode } from "@/lib/admin/concurrency/admin-expected-updated-at";
import { adminConflictReloadedCode } from "@/lib/admin/operator-ux/operator-labels";
import { diffAppSettings } from "@/lib/admin-settings/app-settings-patch-validation";

/**
 * 운영 설정 번들(`/api/admin/app-settings`) 의 일부 칸만 고치는 화면 공용 — 시스템 「표시 형식·공통 정책」과
 * 마켓 › 거래 정책 「상품 등록·거래 채팅·거래 반경」(감사 v3 6-3). 같은 저장 API · 같은 변경 이력.
 * `source === "default"` = 번들 행이 아직 없음 → 화면은 「기본값(저장 안 됨)」 배지.
 */
export function useAppSettingsSectionEditor(keys: readonly (keyof AppSettings)[]) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  // localStorage 는 클라 전용 — 첫 페인트는 기본값, 마운트 뒤 서버 번들
  const [settings, setSettings] = useState<AppSettings>(() => ({ ...DEFAULT_APP_SETTINGS }));
  const [draft, setDraft] = useState<Partial<AppSettings>>({});
  const [source, setSource] = useState<"db" | "default" | null>(null);
  const [saving, setSaving] = useState(false);
  const [logRefreshKey, setLogRefreshKey] = useState(0);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string } | null>(null);

  const loader = useCallback(async () => {
    const r = await loadAppSettingsFromServer();
    if (r.ok) {
      setSettings(getAppSettings());
      setSource(r.source ?? null);
    }
    return r;
  }, []);
  const { state: loadState, reload } = useAdminSyncLoad(loader);

  const display = useMemo(() => ({ ...settings, ...draft }), [settings, draft]);
  const isDirty = useMemo(() => keys.some((k) => draft[k] !== undefined), [keys, draft]);

  const handleChange = useCallback(<K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }, []);

  /**
   * 어드민 감사 5단계 SY3 — 다른 관리자·다른 화면이 먼저 저장(409 stale_updated_at): 저장된 값을 다시 읽고
   * 「다른 관리자가 먼저 바꿨습니다」 안내. 고친 값(draft)은 지워 새 값 위에서 다시 고치게 한다.
   */
  const onConflict = useCallback(
    (code: string) => {
      setDraft((prev) => {
        const next = { ...prev };
        for (const k of keys) delete next[k];
        return next;
      });
      reload();
      setResult({ ok: false, code: adminConflictReloadedCode(code) });
    },
    [keys, reload]
  );

  const save = useCallback(async () => {
    // SY3: 저장된 값과 다른 칸만 보낸다
    const toSave = diffAppSettings(settings, draft, keys);
    if (Object.keys(toSave).length === 0) return;
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("save"),
      ko,
      title: t("admin_settings_save_settings"),
      description: t("admin_settings_applies_changed_settings_to_service"),
      confirmLabel: adminCta("save", ko),
    });
    if (!confirmed.ok) return;
    setSaving(true);
    setResult(null);
    const r = await persistAppSettingsToServer(toSave);
    setSaving(false);
    if (!r.ok && isAdminConflictErrorCode(r.error)) {
      onConflict(r.error ?? "");
      return;
    }
    setResult(r.ok ? { ok: true, message: t("admin_settings_trade_saved") } : { ok: false, code: r.error ?? "save_failed" });
    if (r.ok) {
      setSettings(getAppSettings());
      setSource("db");
      setDraft((prev) => {
        const next = { ...prev };
        for (const k of keys) delete next[k];
        return next;
      });
      setLogRefreshKey((n) => n + 1);
    }
  }, [keys, draft, settings, ko, t, onConflict]);

  /** 기본값 초기화 = dataReset(L3: 사유 + 「초기화」 재입력) — 이 화면의 칸만. 사유는 저장 API 본문으로 보내 감사에 남긴다. */
  const reset = useCallback(async () => {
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
    const r = await resetAppSettingsSectionOnServer([...keys], confirmed.reason);
    setSaving(false);
    if (!r.ok && isAdminConflictErrorCode(r.error)) {
      onConflict(r.error ?? "");
      return;
    }
    setResult(r.ok ? { ok: true, message: t("admin_settings_reset_done_2") } : { ok: false, code: r.error ?? "save_failed" });
    if (r.ok) {
      setSettings(getAppSettings());
      setSource("db");
      setDraft((prev) => {
        const next = { ...prev };
        for (const k of keys) delete next[k];
        return next;
      });
      setLogRefreshKey((n) => n + 1);
    }
  }, [keys, ko, t, onConflict]);

  return { loadState, reload, display, isDirty, handleChange, save, reset, saving, result, setResult, source, logRefreshKey };
}
