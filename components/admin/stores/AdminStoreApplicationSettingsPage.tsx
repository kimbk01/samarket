"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminConfigAuditHistoryPanel } from "@/components/admin/delivery/AdminConfigAuditHistoryPanel";
import { AdminGlobalAlertSoundSection } from "@/components/admin/stores/AdminGlobalAlertSoundSection";
import {
  AdminStoreTaxonomyManager,
  type AdminStoreTaxonomyFocus,
} from "@/components/admin/stores/AdminStoreTaxonomyManager";
import {
  adminConflictReloadedMessage,
  adminOperatorErrorMessage,
} from "@/lib/admin/operator-ux/operator-labels";
import { isAdminConflictErrorCode } from "@/lib/admin/concurrency/admin-expected-updated-at";

/** 오류 코드 → 운영자 문구 (원시 코드·HTTP 상태 노출 금지) */
function settingsErrText(code: string, ko: boolean): string {
  return adminOperatorErrorMessage(/^[a-z][a-z0-9_]*$/i.test(code) ? code : "update_failed", ko);
}

/** 저장 충돌(409) 또는 버전 누락 — 최신 설정을 다시 불러와야 하는 코드. */
function isSettingsConflict(code: string): boolean {
  return isAdminConflictErrorCode(code) || code === "expected_updated_at_required";
}
import { invalidateStoreDeliveryAlertSoundCache } from "@/lib/business/store-order-alert-sound";
import { bustOrderMatchAlertSoundCache } from "@/lib/notifications/play-order-match-alert";

export function AdminStoreApplicationSettingsPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const searchParams = useSearchParams();
  const menu = (searchParams.get("menu") ?? "").trim().toLowerCase();
  /** 연동-2 (DIPICK 감사 v2 2026-12-02): `?menu=ride` = 「배달 설정 › 배달 시간 기준」 한 칸만. */
  const activeMenu: "alerts" | "stores" | "ride" = menu === "stores" ? "stores" : menu === "ride" ? "ride" : "alerts";
  const focusRaw = (searchParams.get("focus") ?? "").trim().toLowerCase();
  const taxonomyFocus: AdminStoreTaxonomyFocus =
    focusRaw === "category" || focusRaw === "topic" ? focusRaw : null;
  /** DEF-50: 제목 = 메뉴 라벨 키 (업종 1차/2차 · 매장 알림 설정). */
  const pageTitleKey: MessageKey =
    activeMenu === "ride"
      ? "admin_menu_delivery_ride_time"
      : activeMenu === "stores"
      ? taxonomyFocus === "category"
        ? "admin_menu_stores_industry_primary"
        : taxonomyFocus === "topic"
          ? "admin_menu_stores_industry_secondary"
          : "admin_page_store_settings_taxonomy"
      : "admin_menu_store_settings_alerts";
  /** 탭 전환 시 언마운트하지 않고 hidden — 업종 목록·선택·썸네일 유지 */
  const [storesPanelMounted, setStoresPanelMounted] = useState(activeMenu === "stores");

  const [msg, setMsg] = useState<string | null>(null);
  const msgTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [riderLocationEnabled, setRiderLocationEnabled] = useState(false);
  const [riderLocationLoading, setRiderLocationLoading] = useState(false);
  const [deliverySettingsReady, setDeliverySettingsReady] = useState(false);
  const [riderLocationSaving, setRiderLocationSaving] = useState(false);
  const [riderLocationError, setRiderLocationError] = useState<string | null>(null);
  const [rideTimeSourceSaved, setRideTimeSourceSaved] = useState<"store" | "google">("store");
  const [rideTimeSourceDraft, setRideTimeSourceDraft] = useState<"store" | "google">("store");
  const [rideTimeSourceSaving, setRideTimeSourceSaving] = useState(false);
  const [rideTimeSourceError, setRideTimeSourceError] = useState<string | null>(null);
  /** admin_settings 행 버전 (`settings_updated_at`) — PUT expected_updated_at (CAS). */
  const settingsVersionsRef = useRef<Record<string, string | null> | null>(null);

  const rideTimeSourceDirty = useMemo(
    () => rideTimeSourceDraft !== rideTimeSourceSaved,
    [rideTimeSourceDraft, rideTimeSourceSaved]
  );

  const showMessage = useCallback((text: string) => {
    if (msgTimerRef.current != null) clearTimeout(msgTimerRef.current);
    setMsg(text);
    msgTimerRef.current = setTimeout(() => {
      msgTimerRef.current = null;
      setMsg(null);
    }, 4000);
  }, []);

  useEffect(() => {
    if (activeMenu === "stores") setStoresPanelMounted(true);
  }, [activeMenu]);

  useEffect(() => {
    return () => {
      if (msgTimerRef.current != null) clearTimeout(msgTimerRef.current);
    };
  }, []);

  const loadRiderLocationSetting = useCallback(async () => {
    setRiderLocationLoading(true);
    setRiderLocationError(null);
    setRideTimeSourceError(null);
    try {
      const res = await fetch("/api/admin/delivery/settings", { credentials: "include" });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        rider_location_enabled?: unknown;
        ride_time_source?: unknown;
        settings_updated_at?: Record<string, string | null> | null;
      };
      if (!res.ok || !j?.ok) {
        setRiderLocationError(settingsErrText(typeof j?.error === "string" ? j.error : res.status === 403 ? "forbidden" : "update_failed", ko));
        return;
      }
      settingsVersionsRef.current = j.settings_updated_at ?? null;
      setRiderLocationEnabled(j.rider_location_enabled === true);
      const src = j.ride_time_source === "google" ? "google" : "store";
      setRideTimeSourceSaved(src);
      setRideTimeSourceDraft(src);
    } catch {
      setRiderLocationError(settingsErrText("network_error", ko));
    } finally {
      setRiderLocationLoading(false);
      setDeliverySettingsReady(true);
    }
  }, [ko]);

  const saveRiderLocationSetting = useCallback(async (next: boolean) => {
    setRiderLocationSaving(true);
    setRiderLocationError(null);
    try {
      const res = await fetch("/api/admin/delivery/settings", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rider_location_enabled: next,
          expected_updated_at: settingsVersionsRef.current ?? {},
        }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        rider_location_enabled?: unknown;
        ride_time_source?: unknown;
        settings_updated_at?: Record<string, string | null> | null;
      };
      if (!res.ok || !j?.ok) {
        const code = typeof j?.error === "string" ? j.error : res.status === 403 ? "forbidden" : "update_failed";
        if (isSettingsConflict(code)) {
          await loadRiderLocationSetting();
          setRiderLocationError(adminConflictReloadedMessage(code, ko));
          return;
        }
        setRiderLocationError(settingsErrText(code, ko));
        return;
      }
      settingsVersionsRef.current = j.settings_updated_at ?? settingsVersionsRef.current;
      setRiderLocationEnabled(j.rider_location_enabled === true);
      if (j.ride_time_source === "google" || j.ride_time_source === "store") {
        setRideTimeSourceSaved(j.ride_time_source);
        setRideTimeSourceDraft(j.ride_time_source);
      }
      showMessage(t("admin_stores_saved"));
    } catch {
      setRiderLocationError(settingsErrText("network_error", ko));
    } finally {
      setRiderLocationSaving(false);
    }
  }, [loadRiderLocationSetting, showMessage, t, ko]);

  const commitRideTimeSource = useCallback(async () => {
    const next = rideTimeSourceDraft;
    setRideTimeSourceSaving(true);
    setRideTimeSourceError(null);
    try {
      const res = await fetch("/api/admin/delivery/settings", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ride_time_source: next,
          expected_updated_at: settingsVersionsRef.current ?? {},
        }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        ride_time_source?: unknown;
        settings_updated_at?: Record<string, string | null> | null;
      };
      if (!res.ok || !j?.ok) {
        const code = typeof j?.error === "string" ? j.error : res.status === 403 ? "forbidden" : "update_failed";
        if (isSettingsConflict(code)) {
          await loadRiderLocationSetting();
          setRideTimeSourceError(adminConflictReloadedMessage(code, ko));
          return;
        }
        setRideTimeSourceError(settingsErrText(code, ko));
        return;
      }
      settingsVersionsRef.current = j.settings_updated_at ?? settingsVersionsRef.current;
      const src = j.ride_time_source === "google" ? "google" : "store";
      setRideTimeSourceSaved(src);
      setRideTimeSourceDraft(src);
      showMessage(t("admin_stores_app_ride_time_saved"));
    } catch {
      setRideTimeSourceError(settingsErrText("network_error", ko));
    } finally {
      setRideTimeSourceSaving(false);
    }
  }, [rideTimeSourceDraft, loadRiderLocationSetting, showMessage, t, ko]);

  useEffect(() => {
    void loadRiderLocationSetting();
  }, [loadRiderLocationSetting]);

  /** 배달 시간 기준 (매장 입력 / Google) — `?menu=ride` 단독 화면과 업종 화면에서 같은 상태를 쓴다. */
  const rideTimeSection = (
      <section className="mt-6 rounded-ui-rect border border-sam-border bg-sam-surface p-4 shadow-sm">
        <h2 className="sam-text-body font-semibold text-sam-fg">{t("admin_stores_app_ride_time_title")}</h2>
        {/* 시안 시트 10: 어느 고객 화면에 쓰이는지 한 줄 (DIPICK 감사 v2 연동-2) */}
        <p className="mt-1 sam-text-helper text-sam-muted">{t("admin_stores_app_ride_time_desc")}</p>
        {rideTimeSourceError ? (
          <p role="alert" className="mt-2 sam-text-body-secondary text-sam-danger">
            {rideTimeSourceError}
          </p>
        ) : null}
        <fieldset className="mt-3 space-y-2" disabled={!deliverySettingsReady || rideTimeSourceSaving}>
          <legend className="sr-only">{t("admin_stores_app_ride_time_legend")}</legend>
          <label className="flex cursor-pointer items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2">
            <input
              type="radio"
              name="ride_time_source"
              checked={rideTimeSourceDraft === "store"}
              onChange={() => setRideTimeSourceDraft("store")}
            />
              <span className="flex flex-col">
                <span className="font-semibold text-sam-fg">{t("admin_stores_app_ride_time_store")}</span>
                <span className="sam-text-helper text-sam-muted">{t("admin_stores_app_ride_time_store_desc")}</span>
              </span>
          </label>
          <label className="flex cursor-pointer items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2">
            <input
              type="radio"
              name="ride_time_source"
              checked={rideTimeSourceDraft === "google"}
              onChange={() => setRideTimeSourceDraft("google")}
            />
              <span className="flex flex-col">
                <span className="font-semibold text-sam-fg">{t("admin_stores_app_ride_time_google")}</span>
                <span className="sam-text-helper text-sam-muted">{t("admin_stores_app_ride_time_google_desc")}</span>
              </span>
          </label>
        </fieldset>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <AdminActionButton
            variant="secondary"
            disabled={riderLocationLoading || rideTimeSourceSaving || !rideTimeSourceDirty}
            onClick={() => setRideTimeSourceDraft(rideTimeSourceSaved)}
          >
            {adminCta("cancel", ko)}
          </AdminActionButton>
          <AdminActionButton
            variant="primary"
            disabled={riderLocationLoading || rideTimeSourceSaving || !rideTimeSourceDirty}
            onClick={() => void commitRideTimeSource()}
          >
            {adminCta("save", ko)}
          </AdminActionButton>
        </div>
      </section>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <AdminPageHeader titleKey={pageTitleKey} />

      {msg ? (
        <p className="mt-4 rounded-ui-rect border border-sam-success bg-sam-success-soft px-3 py-2 sam-text-body-secondary text-sam-success">
          {msg}
        </p>
      ) : null}

      {activeMenu === "alerts" ? (
        <>
          <section className="mt-6 rounded-ui-rect border border-sam-border bg-sam-surface p-4 shadow-sm">
            <h2 className="sam-text-body font-semibold text-sam-fg">{t("admin_stores_app_rider_tracking")}</h2>
            {riderLocationError ? (
              <p role="alert" className="mt-2 sam-text-body-secondary text-sam-danger">
                {riderLocationError}
              </p>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <AdminChipButton
                selected={riderLocationEnabled}
                disabled={riderLocationLoading || riderLocationSaving}
                onClick={() => void saveRiderLocationSetting(!riderLocationEnabled)}
              >
                {riderLocationLoading
                  ? t("common_loading")
                  : riderLocationSaving
                    ? t("admin_stores_saving")
                    : riderLocationEnabled
                      ? t("admin_stores_app_rider_on")
                      : t("admin_stores_app_rider_off")}
              </AdminChipButton>
              <AdminActionButton
                variant="secondary"
                size="sm"
                disabled={riderLocationLoading || riderLocationSaving}
                onClick={() => void loadRiderLocationSetting()}
              >
                {adminCta("refresh", ko)}
              </AdminActionButton>
            </div>
          </section>

          <p className="sam-text-body-secondary text-sam-muted">
            {t("admin_stores_app_alert_ssot_hint")}{" "}
            <Link href="/admin/settings/notifications" className="text-sam-primary underline">
              {t("admin_settings_notifications_open")}
            </Link>
          </p>

          <AdminGlobalAlertSoundSection
            titleKey="admin_stores_app_alert_delivery_title"
            descriptionKey="admin_stores_app_alert_delivery_desc"
            codeKey="admin_settings.store_delivery_alert_sound"
            apiPath="/api/admin/store-delivery-alert-sound"
            onAfterMutation={invalidateStoreDeliveryAlertSoundCache}
          />

          <AdminGlobalAlertSoundSection
            titleKey="admin_stores_app_alert_match_title"
            descriptionKey="admin_stores_app_alert_match_desc"
            codeKey="admin_settings.order_match_chat_alert_sound"
            apiPath="/api/admin/order-match-chat-alert-sound"
            onAfterMutation={bustOrderMatchAlertSoundCache}
          />
        </>
      ) : null}

      {activeMenu === "ride" ? rideTimeSection : null}

      {storesPanelMounted ? (
        <div className={activeMenu === "stores" ? undefined : "hidden"} aria-hidden={activeMenu !== "stores"}>
          {/* 같은 이름 라디오가 두 번 그려지지 않게 — 배달 시간 기준 화면에서는 위 단독 칸만 */}
          {activeMenu === "ride" ? null : rideTimeSection}

          <AdminStoreTaxonomyManager onMessage={showMessage} focus={activeMenu === "stores" ? taxonomyFocus : null} />
          {/* DEF-40: 업종 추가·수정·숨김 감사 기록 */}
          <section className="rounded-ui-rect border border-sam-border bg-sam-surface p-4">
            <AdminConfigAuditHistoryPanel scope="taxonomy" limit={20} refreshToken={msg ? 1 : 0} />
          </section>
        </div>
      ) : null}
    </div>
  );
}
