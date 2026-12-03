"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { CustomerCenterSafeMarkdownBody } from "@/components/notices/CustomerCenterSafeMarkdownBody";
import { parseCustomerCenterContentType } from "@/lib/notices/customer-center-content";
import { buildCustomerCenterBoardDetailPath } from "@/lib/notices/customer-center-content-paths";
import { notifStatusLabel } from "@/components/admin/points/admin-points-notifications-i18n";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge, type AdminTone } from "@/components/admin/ui/AdminToneBadge";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  APP_NOTICE_ADMIN_STATUS_LABEL_KEY,
  resolveAppNoticeAdminStatus,
  type AppNoticeAdminStatus,
} from "@/lib/notices/admin-app-notice-status";
import type { AppNoticeCampaignGroup, AppNoticeCampaignSummary } from "@/lib/notices/admin-app-notice-campaigns";
import {
  APP_NOTICE_BOARD_LABEL_KEY,
  APP_NOTICE_DEFAULT_AUTHOR_KEY,
  patchAdminAppNotice,
} from "@/components/admin/app/admin-app-notice-actions";
import { isOwnerAnnouncementAudience } from "@/lib/notices/app-notice-audience";
import { adminOwnerNoticeEditPath } from "@/lib/notices/admin-owner-notices-model";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";


type NoticeRow = {
  id: string;
  content_type?: string | null;
  title: string;
  body: string;
  hero_image_url?: string | null;
  author_label?: string | null;
  is_active?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  archived_at?: string | null;
  view_count?: number;
  comment_count?: number;
  comment_enabled?: boolean;
  created_at?: string;
  updated_at?: string;
  published_at?: string | null;
  /** 보는 사람 — 사장님 전용 공지는 어드민 「매장 공지」 화면에서 다룬다 */
  audience?: string | null;
};

const STATUS_TONE: Record<AppNoticeAdminStatus, AdminTone> = {
  live: "success",
  scheduled: "progress",
  ended: "neutral",
  hidden: "warning",
};

/**
 * 공지 상세 (플랫폼 감사 v3 §3-10) — 상태(게시 중/예약/종료/숨김)·게시 기간(PHT)·알림 기록(이 공지에 연결된 캠페인 전부, 서버 조회)
 * · 수정·숨기기/보이기·보관·삭제(사유+재입력).
 */
export function AdminAppNoticeDetailPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const params = useParams();
  const router = useRouter();
  const writeAction = useAdminRouteAction("/admin/app/notices");
  const id = typeof params?.id === "string" ? params.id.trim() : "";

  const [noticeRow, setNoticeRow] = useState<NoticeRow | null>(null);
  const [campaigns, setCampaigns] = useState<AppNoticeCampaignSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useAdminToast();
  /** 사장님 전용 공지 → 「매장 공지」 로 옮기는 중 (오류 화면을 잠깐 보이지 않게) */
  const [redirecting, setRedirecting] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`/api/admin/app-notices/${encodeURIComponent(id)}`, {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        notice?: NoticeRow;
        error?: string;
      };
      if (!res.ok || !j.ok || !j.notice) {
        setNoticeRow(null);
        setErr({ code: typeof j.error === "string" ? j.error : "not_found", httpStatus: res.status });
        return;
      }
      // 사장님 전용 공지(audience ≠ all)는 「앱 공지」(회원) 화면에서 다루지 않는다 — 「매장 공지」 수정 화면으로
      if (isOwnerAnnouncementAudience(j.notice.audience)) {
        setRedirecting(true);
        router.replace(adminOwnerNoticeEditPath(id));
        return;
      }
      setNoticeRow(j.notice);

      // 알림 기록 — 이 공지에 연결된 캠페인(모든 상태)을 서버에서 조회 (예전: 최근 캠페인 목록에서 거름 → 누락)
      const cr = await fetch(
        `/api/admin/app-notices/campaign-status?ids=${encodeURIComponent(id)}&history=1`,
        { credentials: "include", cache: "no-store" }
      );
      const cj = (await cr.json().catch(() => ({}))) as {
        ok?: boolean;
        byNotice?: Record<string, AppNoticeCampaignGroup>;
      };
      setCampaigns(cr.ok && cj.ok ? (cj.byNotice?.[id]?.items ?? []) : []);
    } catch {
      setErr({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, [id, router]);

  useEffect(() => {
    void load();
  }, [load]);

  const runPatch = async (body: Record<string, unknown>, after?: () => void) => {
    if (!noticeRow) return;
    setBusy(true);
    const r = await patchAdminAppNotice(noticeRow.id, body);
    setBusy(false);
    if (!r.ok) {
      toast.error(t("admin_notice_v3_action_failed"));
      return;
    }
    if (after) after();
    else void load();
  };

  const backLink = (
    <AdminActionLink href="/admin/app/notices" variant="ghost" size="sm" className="px-0">
      ← {t("admin_cc_back_list")}
    </AdminActionLink>
  );

  if (!id) {
    return (
      <div className="mx-auto max-w-4xl space-y-3 p-4">
        {backLink}
        <p className="text-[14px] text-sam-muted">{t("admin_notice_v3_not_found")}</p>
      </div>
    );
  }

  if (loading || redirecting) {
    return <AdminLoadingState ko={ko} label={t("admin_dashboard_loading")} />;
  }

  if (err || !noticeRow) {
    return (
      <div className="mx-auto max-w-4xl space-y-3 p-4">
        {backLink}
        {err && err.code !== "not_found" ? (
          <AdminErrorState ko={ko} code={err.code} httpStatus={err.httpStatus} onRetry={() => void load()} />
        ) : (
          <p className="text-[14px] text-sam-muted">{t("admin_notice_v3_not_found")}</p>
        )}
      </div>
    );
  }

  const contentType = parseCustomerCenterContentType(noticeRow.content_type, "notice");
  const boardLabel = t(APP_NOTICE_BOARD_LABEL_KEY[contentType]);
  const author = (noticeRow.author_label && noticeRow.author_label.trim()) || t(APP_NOTICE_DEFAULT_AUTHOR_KEY[contentType]);
  const canonical = buildCustomerCenterBoardDetailPath(contentType, noticeRow.id);
  const status = resolveAppNoticeAdminStatus(noticeRow);
  const start = noticeRow.starts_at ?? noticeRow.published_at ?? noticeRow.created_at ?? null;
  const period = `${start ? formatAdminManilaDateTime(start) : "—"} ~ ${
    noticeRow.ends_at ? formatAdminManilaDateTime(noticeRow.ends_at) : t("admin_notice_v3_period_open")
  }`;
  const visible = noticeRow.is_active !== false;
  const canWrite = writeAction.allowed;
  const actionDisabled = busy || !canWrite;
  const actionTitle = canWrite ? undefined : (writeAction.reason ?? undefined);
  const campaignHref = `/admin/notifications/create?${new URLSearchParams({
    type: contentType,
    deeplink: canonical,
    appNoticeId: noticeRow.id,
  }).toString()}`;

  const onToggleVisible = async () => {
    const c = await confirmAdminAction({
      ko,
      action: visible ? "exposeStop" : "resume",
      title: t(visible ? "admin_notice_v3_confirm_hide_title" : "admin_notice_v3_confirm_show_title"),
      description: `${noticeRow.title}\n${t(visible ? "admin_notice_v3_confirm_hide_desc" : "admin_notice_v3_confirm_show_desc")}`,
      confirmLabel: t(visible ? "admin_notice_v3_action_hide" : "admin_notice_v3_action_show"),
    });
    if (c.ok) await runPatch({ is_active: !visible });
  };

  const onArchive = async () => {
    const c = await confirmAdminAction({
      ko,
      action: "disable",
      title: t("admin_notice_v3_confirm_archive_title"),
      description: `${noticeRow.title}\n${t("admin_notice_v3_confirm_archive_desc")}`,
      confirmLabel: t("admin_notice_v3_action_archive"),
    });
    if (c.ok) await runPatch({ archived: true });
  };

  const onDelete = async () => {
    const c = await confirmAdminAction({
      ko,
      action: "delete",
      destructive: true,
      retypeValue: noticeRow.title,
      title: t("admin_notice_v3_confirm_delete_title"),
      description: `${noticeRow.title}\n${t("admin_notice_v3_confirm_delete_desc")}`,
      confirmLabel: adminCta("delete", ko),
    });
    if (c.ok) await runPatch({ soft_delete: true, reason: c.reason ?? "" }, () => router.replace("/admin/app/notices"));
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      {backLink}

      <article className="space-y-4 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
        <header className="space-y-2">
          <p className="text-[12px] font-semibold text-sam-muted">{boardLabel}</p>
          <AdminPageHeader
            title={noticeRow.title}
            titleClassName="text-[20px] font-semibold break-words text-sam-fg"
          />
          <div className="flex flex-wrap items-center gap-2 text-[12px] text-sam-meta">
            <AdminToneBadge tone={STATUS_TONE[status]}>{t(APP_NOTICE_ADMIN_STATUS_LABEL_KEY[status])}</AdminToneBadge>
            {noticeRow.archived_at ? <span>{t("admin_notice_v3_archived")}</span> : null}
            <span>
              {t("admin_notice_v3_col_period")}: {period}
            </span>
          </div>
          <p className="text-[12px] text-sam-meta">
            {[
              author,
              `${t("admin_cc_meta_views")} ${Number(noticeRow.view_count ?? 0)}`,
              `${t("admin_cc_meta_comments")} ${Number(noticeRow.comment_count ?? 0)}`,
              `${t("admin_notice_v3_col_updated")} ${formatAdminManilaDateTime(noticeRow.updated_at ?? noticeRow.created_at ?? null)}`,
            ].join(" · ")}
          </p>
        </header>

        {noticeRow.hero_image_url ? (
          <div className="relative aspect-[16/9] w-full overflow-hidden rounded-ui-rect border border-sam-border">
            <SamarketThumbnail
              src={String(noticeRow.hero_image_url)}
              alt=""
              fill
              fetchDisplayPx={800}
              className="h-full w-full"
              imageClassName="object-cover"
              roundedClassName="rounded-ui-rect"
            />
          </div>
        ) : null}

        <CustomerCenterSafeMarkdownBody body={noticeRow.body || ""} />
      </article>


      <div className="flex flex-wrap gap-2">
        <AdminActionLink href={campaignHref} variant="primary">
          {t("admin_cc_send_notification")}
        </AdminActionLink>
        <AdminActionLink href={`/admin/app/notices/${encodeURIComponent(noticeRow.id)}/edit`} variant="secondary">
          {adminCta("edit", ko)}
        </AdminActionLink>
        <AdminActionButton variant="secondary" disabled={actionDisabled} title={actionTitle} onClick={() => void onToggleVisible()}>
          {t(visible ? "admin_notice_v3_action_hide" : "admin_notice_v3_action_show")}
        </AdminActionButton>
        {!noticeRow.archived_at ? (
          <AdminActionButton variant="secondary" disabled={actionDisabled} title={actionTitle} onClick={() => void onArchive()}>
            {t("admin_notice_v3_action_archive")}
          </AdminActionButton>
        ) : null}
        <AdminActionButton variant="danger" disabled={actionDisabled} title={actionTitle} onClick={() => void onDelete()}>
          {adminCta("delete", ko)}
        </AdminActionButton>
        <AdminActionLink href={canonical} target="_blank" variant="neutral">
          {t("admin_cc_view_member")}
        </AdminActionLink>
      </div>

      <section id="send-history" className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
        <h2 className="text-[14px] font-semibold text-sam-fg">{t("admin_cc_send_history")}</h2>
        {campaigns.length === 0 ? (
          <p className="text-[12px] text-sam-muted">{t("admin_cc_send_history_empty")}</p>
        ) : (
          <ul className="space-y-2">
            {campaigns.map((c) => (
              <li
                key={c.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-ui-rect border border-sam-border-soft bg-sam-app px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-medium text-sam-fg">{c.title}</p>
                  <p className="text-[12px] text-sam-muted">
                    {notifStatusLabel(t, c.status)}
                    {c.at ? ` · ${formatAdminManilaDateTime(c.at)}` : ""}
                  </p>
                </div>
                <AdminActionLink href={`/admin/notifications/${encodeURIComponent(c.id)}`} variant="ghost" size="sm">
                  {t("admin_cc_open_campaign")}
                </AdminActionLink>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
