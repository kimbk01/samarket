"use client";

/**
 * 발송 내역 › 앱 업데이트 줄 「받은 사람」 창 — 옛 「업데이트 내역」 탭(AppReleaseNoticesPanel)의 받은 사람 창과 같은 정보
 * (출시 기록 시각·출처 · 받은 회원·읽음 · 누르면 열리는 화면 · 회원별 안내·읽은 시각·지금 설치 버전) + 회원별 푸시 도착(감사 C-1).
 * 불러오기 실패를 「받은 회원 없음」으로 보이지 않는다(재감사 2026-11-02 A5).
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { DibayOverlayButton, DibayOverlayRoot } from "@/components/ui/dibay-overlay";
import { OverlayUi } from "@/lib/ui/dibay-overlay-contract";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import type { HistoryRow } from "@/lib/admin/notification-history/history-model";
import type { MessageKey } from "@/lib/i18n/messages";

type Recipient = {
  user_id: string;
  name: string | null;
  notified_at: string;
  read_at: string | null;
  push_ok: boolean;
  installed_version: string | null;
  installed_seen_at: string | null;
};

const RELEASE_SOURCE_LABEL: Record<string, MessageKey> = {
  play_api: "admin_notif_hist_release_play",
  itunes_lookup: "admin_notif_hist_release_app_store",
  device_seen: "admin_notif_hist_release_device",
};

export function AppReleaseHistoryRecipientsModal({
  row,
  title,
  note,
  onClose,
}: {
  row: HistoryRow;
  title: string;
  note: string | null;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const rel = row.app_release;
  const [recipients, setRecipients] = useState<Recipient[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!rel) return;
    let cancelled = false;
    setRecipients(null);
    setErr(null);
    const sp = new URLSearchParams({
      recipients: "app_release",
      platform: rel.platform,
      ...(rel.version_code != null ? { version_code: String(rel.version_code) } : {}),
      ...(rel.version_code == null && rel.version_name ? { version: rel.version_name } : {}),
    });
    void fetch(`/api/admin/notification-history?${sp}`, { credentials: "include", cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; recipients?: Recipient[]; truncated?: boolean };
        if (cancelled) return;
        if (!r.ok || !j.ok) setErr(j.error ?? "load_failed");
        else {
          setRecipients(j.recipients ?? []);
          setTruncated(j.truncated === true);
        }
      })
      .catch(() => {
        if (!cancelled) setErr("network_error");
      });
    return () => {
      cancelled = true;
    };
  }, [rel, tick]);

  if (!rel) return null;
  const sourceKey = rel.release_source ? RELEASE_SOURCE_LABEL[rel.release_source] : undefined;

  return (
    <DibayOverlayRoot open onClose={onClose} dismissible placement="center" zRole="dialog">
      <div
        className={`${OverlayUi.dialogPanel} !max-w-5xl flex max-h-[88vh] w-full flex-col overflow-hidden !p-0`}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={title}
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-[color:var(--overlay-border)] px-4 py-3">
          <h3 className={`${OverlayUi.title} min-w-0 flex-1 !text-left`}>{title}</h3>
          <DibayOverlayButton
            roleTone="text"
            className="!min-h-9 !w-auto !flex-none !px-2"
            onClick={onClose}
            aria-label={t("admin_notif_hist_close")}
          >
            ✕
          </DibayOverlayButton>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
          {note ? <p className="mb-2 text-[12px] text-sam-muted">{note}</p> : null}
          <dl className="mb-3 grid grid-cols-[140px_1fr] gap-x-3 gap-y-1.5 text-[13px]">
            <dt className="text-sam-muted">{t("admin_notif_hist_rcpt_released")}</dt>
            <dd>
              {rel.released_at ? formatAdminManilaDateTime(rel.released_at) : "—"}
              {sourceKey ? ` · ${t(sourceKey)}` : ""}
            </dd>
            <dt className="text-sam-muted">{t("admin_notif_hist_rcpt_notified")}</dt>
            <dd>
              {formatAdminNumber(row.received ?? 0)} · {t("admin_notif_hist_rcpt_read")} {formatAdminNumber(row.read ?? 0)} ·{" "}
              {t("admin_notif_hist_rcpt_push")} {formatAdminNumber(row.push_ok ?? 0)}
            </dd>
            <dt className="text-sam-muted">{t("admin_notif_hist_rcpt_opens")}</dt>
            <dd>{t("admin_notif_hist_rcpt_opens_value")}</dd>
          </dl>
          {truncated ? <p className="mb-2 text-[12px] text-sam-muted">{t("admin_notif_hist_rcpt_truncated")}</p> : null}
          {err ? (
            <AdminErrorState ko={ko} code={err} onRetry={() => setTick((n) => n + 1)} />
          ) : !recipients ? (
            <AdminLoadingState ko={ko} />
          ) : recipients.length === 0 ? (
            <AdminEmptyState ko={ko} message={t("admin_notif_hist_rcpt_empty")} />
          ) : (
            <AdminManagementTableViewport>
              <table className="w-full min-w-[720px] text-left text-[13px]">
                <thead className="border-b border-sam-border bg-sam-app text-[12px] text-sam-muted">
                  <tr>
                    <th className="px-3 py-2">{t("admin_notif_hist_rcpt_member")}</th>
                    <th className="px-3 py-2">{t("admin_notif_hist_rcpt_notified_at")}</th>
                    <th className="px-3 py-2">{t("admin_notif_hist_rcpt_read_at")}</th>
                    <th className="px-3 py-2">{t("admin_notif_hist_rcpt_push_col")}</th>
                    <th className="px-3 py-2">{t("admin_notif_hist_rcpt_installed")}</th>
                  </tr>
                </thead>
                <tbody>
                  {recipients.map((r) => (
                    <tr key={`${r.user_id}-${r.notified_at}`} className="border-b border-sam-border-soft">
                      <td className="px-3 py-2">
                        <Link href={`/admin/users/${encodeURIComponent(r.user_id)}`} className="hover:underline">
                          {r.name ?? t("admin_notif_hist_no_name")}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">{formatAdminManilaDateTime(r.notified_at)}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {r.read_at ? formatAdminManilaDateTime(r.read_at) : t("admin_notif_hist_rcpt_unread")}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {r.push_ok ? t("admin_notif_hist_rcpt_push_ok") : t("admin_notif_hist_rcpt_push_none")}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {r.installed_version ?? "—"}
                        {r.installed_seen_at ? (
                          <span className="ml-1 text-[12px] text-sam-muted">
                            ({t("admin_notif_hist_rcpt_seen")} {formatAdminManilaDateTime(r.installed_seen_at)})
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </AdminManagementTableViewport>
          )}
        </div>
      </div>
    </DibayOverlayRoot>
  );
}
