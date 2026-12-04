"use client";

import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import type { MessageKey } from "@/lib/i18n/message-key";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import {
  APP_RELEASE_ADMIN_SCREEN_OUTDATED,
  appReleaseConfirmText,
} from "@/lib/app-releases/app-release-notify-policy";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type Row = {
  id: string;
  platform: string;
  version_name: string;
  version_code: number | null;
  released_at: string;
  source: string;
  rollout_status: string | null;
  notified_at: string | null;
};

/** 출시 무음 감지 상태 + 수동 동기화·발송 확정 (시안/전체화면 Host 비변경). */
/** 시스템·플랫폼 운영 감사 v2 (2026-12-01): 출시 기록의 원시값(itunes_lookup·device_seen·completed)을 운영 이름으로. 모르는 값은 그대로. */
function releaseSourceLabel(source: string | null | undefined, t: (k: MessageKey) => string): string {
  if (source === "itunes_lookup") return t("admin_app_release_source_app_store");
  if (source === "device_seen") return t("admin_app_release_source_device_seen");
  if (source === "play_api") return t("admin_app_release_source_play");
  return source ?? "—";
}

function releaseRolloutLabel(status: string | null | undefined, t: (k: MessageKey) => string): string {
  if (status === "completed") return t("admin_app_release_rollout_completed");
  if (status === "inProgress" || status === "in_progress") return t("admin_app_release_rollout_in_progress");
  return status ?? "—";
}

export function AdminAppReleasesStatus() {
  /** 어드민 감사 2단계 PM8 (2026-12-03) — 회원 전체 출시 알림 = 알림 발송 권한(manage, API 와 같은 판정). 없으면 확인창 전에 이유를 알린다 */
  const notifyGuard = useAdminWriteGuard("/admin/notifications");
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [rows, setRows] = useState<Row[] | null>(null);
  const [playKey, setPlayKey] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<"sync" | "notify" | null>(null);
  const toast = useAdminToast();

  const reload = useCallback(() => {
    setFailed(false);
    void fetch("/api/admin/app-releases", { credentials: "include", cache: "no-store" })
      .then((r) => r.json().catch(() => null))
      .then((j: { ok?: boolean; releases?: Row[]; playKeyConfigured?: boolean } | null) => {
        if (!j?.ok) {
          setFailed(true);
          return;
        }
        setRows(j.releases ?? []);
        setPlayKey(j.playKeyConfigured === true);
      })
      .catch(() => setFailed(true));
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  async function runSync() {
    setBusy("sync");
    try {
      const r = await fetch("/api/admin/app-releases/sync", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "collect_only" }),
      });
      const j = (await r.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        results?: { platform: string; inserted: number; error?: string }[];
      } | null;
      if (!j?.ok) {
        toast.error(t("admin_app_sync_failed", { errorText: errorText(j?.error, r.status) }));
        return;
      }
      const summary = (j.results ?? [])
        .map((x) => `${x.platform}: +${x.inserted}${x.error ? ` err=${x.error}` : ""}`)
        .join(" · ");
      toast.success(t("admin_app_synced_no_notifications_sent", { summary }));
      reload();
    } catch {
      toast.error(t("admin_app_sync_request_failed"));
    } finally {
      setBusy(null);
    }
  }

  function errorText(code: string | undefined, status: number): string {
    if (code === APP_RELEASE_ADMIN_SCREEN_OUTDATED) {
      return t("admin_app_admin_screen_is_outdated_refresh_page");
    }
    if (code === "confirm_text_mismatch") return t("admin_app_version_text_does_not_match");
    if (code === "reason_required") return t("admin_app_enter_reason_2_characters");
    return code ?? String(status);
  }

  async function loadNotifyPreview(
    releaseId: string
  ): Promise<{ confirmText: string; eligible: boolean; targetCount: number; maxPerRun: number } | null> {
    try {
      const r = await fetch(`/api/admin/app-releases/notify?releaseId=${encodeURIComponent(releaseId)}`, {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await r.json().catch(() => null)) as {
        ok?: boolean;
        confirmText?: string;
        eligible?: boolean;
        targetCount?: number;
        maxPerRun?: number;
      } | null;
      if (!j?.ok || typeof j.confirmText !== "string" || typeof j.targetCount !== "number") return null;
      return {
        confirmText: j.confirmText,
        eligible: j.eligible === true,
        targetCount: j.targetCount,
        maxPerRun: typeof j.maxPerRun === "number" ? j.maxPerRun : 0,
      };
    } catch {
      return null;
    }
  }

  async function runNotify(row: Row, label: string) {
    if (!notifyGuard.allowed) return;
    const releaseId = row.id;
    setBusy("notify");
    const preview = await loadNotifyPreview(releaseId);
    setBusy(null);
    if (preview && !preview.eligible) {
      toast.info(t("admin_app_this_release_cannot_be_notified"));
      return;
    }
    const confirmText = preview?.confirmText ?? appReleaseConfirmText(row);
    const countLine = preview
      ? t("admin_app_estimated_targets_outdated_users_already_notified", { targetCount: preview.targetCount, maxPerRun: preview.maxPerRun })
      : t("admin_app_estimated_targets_unavailable");
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("appReleaseNotify"),
      ko,
      title: label,
      description: t("admin_app_target_version_confirm_only_if_production", { confirmText: String(confirmText), countLine }),
      confirmLabel: t("admin_app_confirm_notify"),
      retypeValue: confirmText,
    });
    if (!confirmed.ok) return;
    setBusy("notify");
    try {
      const r = await fetch("/api/admin/app-releases/notify", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ releaseId, confirm: true, reason: confirmed.reason, confirmText }),
      });
      const j = (await r.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        created?: number;
        attempted?: number;
        incomplete?: boolean;
      } | null;
      if (!j?.ok) {
        toast.error(t("admin_app_notify_failed", { errorText: errorText(j?.error, r.status) }));
        return;
      }
      toast.success(
        t("admin_app_notify_result", { attempted: j.attempted ?? 0, created: j.created ?? 0 }) +
          (j.incomplete ? ` ${t("admin_app_notify_run_again")}` : "")
      );
      reload();
    } catch {
      toast.error(t("admin_app_notify_request_failed"));
    } finally {
      setBusy(null);
    }
  }

  const TH = "whitespace-nowrap px-2 py-2 text-left text-[12px] font-semibold text-sam-muted";
  const TD = "px-2 py-2 align-top";
  return (
    <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4 text-sm" data-admin-app-releases>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-sam-fg">{t("admin_app_app_release_detect")}</h2>
        <div className="flex flex-wrap items-center gap-2">
          {/* 알림 감사 2026-12-02 페이지 5: 보낸 업데이트 알림 결과 = 알림 › 발송 내역 › 앱 업데이트 (같은 출시 기록) */}
          <Link href="/admin/notifications/history?source=app_release" className="text-[13px] font-semibold text-sam-primary hover:underline">
            {t("admin_app_release_sent_results_link")}
          </Link>
          <AdminActionButton variant="secondary" disabled={busy != null} onClick={() => void runSync()}>
            {busy === "sync" ? t("admin_app_syncing") : t("admin_app_sync_now")}
          </AdminActionButton>
        </div>
      </div>
      <p className="sam-text-helper text-sam-muted">{t("admin_app_every_6h_checks_play_production_only")}</p>
      {playKey === false ? (
        <p className="sam-text-helper text-sam-warning">{t("admin_app_no_google_play_key_android_auto")}</p>
      ) : null}
      {failed ? (
        <p className="sam-text-helper text-sam-danger">{t("admin_app_failed_to_load")}</p>
      ) : rows == null ? null : rows.length === 0 ? (
        <p className="sam-text-helper text-sam-muted">{t("admin_app_nothing_collected_yet")}</p>
      ) : (
        <AdminManagementTableViewport frame="none">
          <table className="min-w-full text-[13px]">
            <thead className="bg-sam-app">
              <tr>
                <th className={TH}>{t("admin_app_release_col_platform")}</th>
                <th className={TH}>{t("admin_app_release_col_version")}</th>
                <th className={TH}>{t("admin_app_release_col_released_at")}</th>
                <th className={TH}>{t("admin_app_release_col_source")}</th>
                <th className={TH}>{t("admin_app_release_col_notify")}</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const version = `${r.version_name}${r.version_code != null ? ` (${r.version_code})` : ""}`;
                const label = `${r.platform} ${version}`;
                const canConfirm = !r.notified_at && (r.platform !== "android" || r.version_code != null);
                return (
                  <tr key={r.id || `${r.platform}-${r.version_name}`} className="border-t border-sam-border">
                    <td className={`${TD} text-sam-fg`}>{r.platform === "ios" ? "iOS" : r.platform === "android" ? "Android" : r.platform}</td>
                    <td className={`${TD} font-medium tabular-nums text-sam-fg`}>
                      {version}
                      <span className="block text-[12px] font-normal text-sam-muted">{releaseRolloutLabel(r.rollout_status, t)}</span>
                    </td>
                    <td className={`${TD} tabular-nums text-sam-muted`}>{formatAdminManilaDateTime(r.released_at)}</td>
                    <td className={`${TD} text-sam-muted`}>{releaseSourceLabel(r.source, t)}</td>
                    <td className={`${TD} text-sam-muted`}>{r.notified_at ? t("admin_app_notified") : t("admin_app_pending")}</td>
                    <td className={`${TD} text-right`}>
                      {canConfirm ? (
                        <AdminGuardedButton guardPath="/admin/notifications" variant="ghost" size="sm" disabled={busy != null} onClick={() => void runNotify(r, label)}>
                          {t("admin_app_confirm_notify")}
                        </AdminGuardedButton>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </AdminManagementTableViewport>
      )}
    </section>
  );
}
