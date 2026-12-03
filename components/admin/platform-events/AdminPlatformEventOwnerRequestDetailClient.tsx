"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatPromotionAdminSchedule } from "@/lib/admin/promotion-operation-status";
import { useAdminRouteAction } from "@/components/admin/access/use-admin-route-access";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { ownerRequestStatusLabelKey } from "@/lib/platform-event-owner-requests/types";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import { PlatformEventDetailContent } from "@/components/platform-events/PlatformEventDetailContent";
import type { PlatformEventOwnerRequestRow } from "@/lib/platform-event-owner-requests/types";
import type { PlatformEventRow } from "@/lib/platform-events/types";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";

type Props = { requestId: string };

const CHANNEL_KEYS: readonly { key: keyof PlatformEventOwnerRequestRow["requestedChannels"]; label: MessageKey }[] = [
  { key: "popup", label: "admin_platform_events_channel_popup" },
  { key: "banner", label: "admin_platform_events_channel_banner" },
  { key: "push", label: "admin_platform_events_summary_push" },
  { key: "bell", label: "admin_platform_events_summary_bell" },
];

function previewFromRequest(req: PlatformEventOwnerRequestRow): PlatformEventRow {
  const now = new Date().toISOString();
  const sections = [];
  if (req.body?.trim()) sections.push({ type: "text" as const, body: req.body.trim() });
  if (req.benefitTitle?.trim()) {
    sections.push({
      type: "benefit" as const,
      title: req.benefitTitle.trim(),
      body: req.benefitBody?.trim() || undefined,
    });
  }
  return {
    id: "preview",
    title: req.title,
    subtitle: req.subtitle,
    heroImageUrl: req.heroImageUrl,
    heroImagePath: req.heroImagePath,
    sections,
    terms: null,
    status: "draft",
    startsAt: req.requestedStartsAt,
    endsAt: req.requestedEndsAt,
    timezone: req.timezone,
    /** 승인 시 저장값과 같게 빈 값 — 미리보기는 `sourceOwnerRequestId` 로 기본 이름을 그린다 */
    ctaLabel: null,
    ctaType: req.destinationType === "store" ? "store" : "internal_page",
    ctaTarget: req.destinationTarget || req.storeId,
    ctaExternalUrl: null,
    publishedAt: null,
    sourceOwnerRequestId: req.id,
    sourceStoreId: req.storeId,
    createdBy: null,
    updatedBy: null,
    createdAt: now,
    updatedAt: now,
  };
}

export function AdminPlatformEventOwnerRequestDetailClient({ requestId }: Props) {
  const { safeT, language, t } = useI18n();
  const [request, setRequest] = useState<PlatformEventOwnerRequestRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 처음 불러오기 실패 — 표준 오류 상태 + [새로고침] (조치 오류 `error` 와 분리) */
  const [loadErr, setLoadErr] = useState<{ code: string; httpStatus?: number } | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 재감사 D-5: 심사 조치 = business 키 (서버 `platform-event-owner-requests/[id]/actions` 와 같음) */
  const reviewAction = useAdminRouteAction("/admin/platform-event-owner-requests");

  const load = useCallback(async () => {
    setError(null);
    setLoadErr(null);
    try {
      const res = await fetch(
        `/api/admin/platform-event-owner-requests/${encodeURIComponent(requestId)}`,
        { credentials: "same-origin" }
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        request?: PlatformEventOwnerRequestRow;
        error?: string;
      };
      if (!res.ok || !json.ok || !json.request) {
        setLoadErr({ code: json.error || "load_failed", httpStatus: res.status });
        return;
      }
      setRequest(json.request);
    } catch {
      setLoadErr({ code: "network_error" });
    }
  }, [requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = useCallback(
    async (action: "approve" | "reject" | "start_review" | "revision_required") => {
      // R2: 승인·반려 = L2 (사유 → API → 감사), 심사 시작 = L1.
      const ko = language !== "en";
      // 보류(수정 요청)도 서버가 사유를 요구한다 — 반려와 같은 L2
      const kind = action === "approve" ? "approve" : action === "start_review" ? "save" : "reject";
      const confirmed = await confirmAdminAction({
        level: adminActionLevel(kind),
        ko,
        title:
          action === "approve"
            ? t("admin_platform_events_approve_event_request")
            : action === "start_review"
              ? t("admin_platform_events_start_review")
              : action === "revision_required"
                ? t("admin_pv3_owner_req_hold_title")
                : t("admin_platform_events_reject_event_request"),
        description:
          action === "approve"
            ? t("admin_platform_events_approval_links_event_draft_distribution")
            : action === "start_review"
              ? undefined
              : t("admin_platform_events_reason_sent_store_owner"),
        confirmLabel:
          action === "approve"
            ? adminCta("approve", ko)
            : action === "start_review"
              ? t("admin_platform_events_start_review_2")
              : action === "revision_required"
                ? adminCta("hold", ko)
                : adminCta("reject", ko),
        destructive: action === "reject" || action === "revision_required",
      });
      if (!confirmed.ok) return;
      setBusy(true);
      setError(null);
      setInfo(null);
      try {
        const res = await fetch(
          `/api/admin/platform-event-owner-requests/${encodeURIComponent(requestId)}/actions`,
          {
            method: "POST",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action,
              reason: confirmed.reason ?? undefined,
            }),
          }
        );
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          platformEventId?: string;
          pushDispatchCount?: number;
          distributionHandoffPath?: string;
          request?: PlatformEventOwnerRequestRow;
        };
        if (!res.ok || !json.ok) {
          setError(json.error || "action_failed");
          return;
        }
        if (json.request) setRequest(json.request);
        if (typeof json.pushDispatchCount === "number" && json.pushDispatchCount !== 0) {
          setError("push_dispatch_on_approve_forbidden");
          return;
        }
        if (json.distributionHandoffPath) {
          setInfo(
            safeT("admin_event_owner_approve_handoff")
          );
        }
      } catch {
        setError("action_failed");
      } finally {
        setBusy(false);
      }
    },
    [requestId, safeT, language, t]
  );

  const ko = language !== "en";
  const backLink = (
    <Link
      href="/admin/platform-event-owner-requests"
      className="inline-block text-[13px] text-sam-muted underline"
      data-admin-owner-request-back="1"
    >
      {t("admin_pv3_owner_req_back")}
    </Link>
  );

  if (loadErr) {
    return (
      <div className="space-y-3 p-4">
        {backLink}
        <AdminErrorState ko={ko} code={loadErr.code} httpStatus={loadErr.httpStatus} onRetry={() => void load()} />
      </div>
    );
  }
  if (!request) {
    return (
      <div className="space-y-3 p-4">
        {backLink}
        <AdminLoadingState ko={ko} />
      </div>
    );
  }

  const status = request.requestStatus;
  const channels = CHANNEL_KEYS.filter((c) => request.requestedChannels[c.key]);
  const actionTitle = reviewAction.reason ?? undefined;
  const actionDisabled = busy || !reviewAction.allowed;

  return (
    <div className="grid gap-6 p-4 lg:grid-cols-2" data-admin-event-owner-request-detail="1">
      <div className="space-y-3">
        {backLink}
        <AdminPageHeader title={request.title} titleClassName="text-[20px] font-semibold" />
        <div className="flex flex-wrap items-center gap-2 text-sm text-sam-muted">
          <AdminToneBadge tone={status === "approved" ? "success" : status === "rejected" || status === "cancelled" ? "danger" : status === "revision_required" ? "warning" : "waiting"}>
            {safeT((ownerRequestStatusLabelKey(status) ?? "admin_platform_events_unknown_status") as MessageKey)}
          </AdminToneBadge>
          <span data-admin-owner-request-store="1">
            {t("admin_pv3_owner_req_col_store")}:{" "}
            <Link
              href={`/admin/stores?q=${encodeURIComponent(request.storeName ?? "")}`}
              className="font-medium text-sam-fg underline"
            >
              {request.storeName || t("admin_pv3_owner_req_store_unknown")}
            </Link>
          </span>
        </div>
        <p className="text-sm text-sam-muted">
          {t("admin_pv3_owner_req_col_period")}: {formatPromotionAdminSchedule(request.requestedStartsAt, ko ? "ko" : "en")} –{" "}
          {formatPromotionAdminSchedule(request.requestedEndsAt, ko ? "ko" : "en")}
        </p>
        {error ? <p className="text-sm text-sam-danger">{adminOperatorErrorMessage(error, ko)}</p> : null}
        {info ? <p className="text-sm text-sam-muted">{info}</p> : null}
        <div className="flex flex-wrap items-center gap-1.5 text-sm" data-admin-owner-request-channels="1">
          <span>{safeT("admin_event_owner_requested_channels")}:</span>
          {channels.length > 0 ? (
            channels.map((c) => (
              <AdminToneBadge key={c.key} tone="neutral">
                {t(c.label)}
              </AdminToneBadge>
            ))
          ) : (
            <span className="text-sam-muted">{t("admin_stores_fee_ladder_unset")}</span>
          )}
        </div>
        {/* 플랫폼 감사 v3 §3-2: 상태별 버튼만 — 제출 → [심사 시작] / 심사 중 → [승인][반려][보류] */}
        {status === "submitted" ? (
          <div className="flex flex-wrap gap-2">
            <AdminActionButton variant="primary" disabled={actionDisabled} title={actionTitle} onClick={() => void act("start_review")}>
              {t("admin_platform_events_start_review_2")}
            </AdminActionButton>
          </div>
        ) : status === "under_review" ? (
          <div className="flex flex-wrap gap-2">
            <AdminActionButton variant="primary" disabled={actionDisabled} title={actionTitle} onClick={() => void act("approve")}>
              {adminCta("approve", ko)}
            </AdminActionButton>
            <AdminActionButton variant="danger" disabled={actionDisabled} title={actionTitle} onClick={() => void act("reject")}>
              {adminCta("reject", ko)}
            </AdminActionButton>
            <AdminActionButton variant="secondary" disabled={actionDisabled} title={actionTitle} onClick={() => void act("revision_required")}>
              {adminCta("hold", ko)}
            </AdminActionButton>
          </div>
        ) : null}
        {request.platformEventId ? (
          <Link
            href={`/admin/platform-events/${encodeURIComponent(request.platformEventId)}`}
            className="inline-block text-sm font-semibold underline"
          >
            {safeT("admin_event_owner_open_event")}
          </Link>
        ) : null}
      </div>
      <div className="rounded-ui-rect border border-sam-border bg-sam-app">
        <div className="border-b border-sam-border px-3 py-2 text-xs font-semibold text-sam-muted">
          {safeT("admin_event_owner_preview")}
        </div>
        <PlatformEventDetailContent
          event={previewFromRequest(request)}
          language={language === "en" ? "en" : "ko"}
        />
      </div>
    </div>
  );
}
