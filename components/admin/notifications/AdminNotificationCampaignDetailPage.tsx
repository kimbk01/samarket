"use client";

import { formatAdminCount } from "@/lib/admin/pagination/admin-pagination-window";
import Link from "next/link";
import { useAdminAutoRefresh } from "@/lib/admin/use-admin-auto-refresh";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { campaignCreateErrorMessage } from "@/lib/admin/notification-campaigns/campaign-create-form";
import { campaignListKindOf } from "@/lib/admin/notification-campaigns/campaign-list-kind";
import { SENT_KIND_LABEL } from "@/components/admin/notifications/AdminSentNotificationPanels";
import {
  CAMPAIGN_CHANNEL_LABEL_KEYS,
  CAMPAIGN_ALL_TARGET_LABEL_KEYS,
} from "@/lib/admin/notification-campaigns/campaign-display-labels";
import {
  notifStatusLabel,
} from "@/components/admin/points/admin-points-notifications-i18n";
import { CampaignActionConfirmDialog } from "@/components/admin/notifications/CampaignActionConfirmDialog";
import {
  formatCampaignTime,
  type CampaignConfirmAction,
  type CampaignConfirmFacts,
} from "@/lib/admin/notification-campaigns/campaign-action-confirm-copy";
import {
  campaignStatusLabel,
  type CampaignAction,
} from "@/lib/admin/notification-campaigns/campaign-status-machine";
import type { CampaignAudiencePreview } from "@/lib/admin/notification-campaigns/campaign-audience-preview";
import { isInboxDetailDestinationPayload } from "@/lib/admin/notification-campaigns/campaign-source-authority";
import { readSelectedUserIdsFromPayload } from "@/lib/admin/notification-campaigns/selected-user-ids";
import {
  BOARD_LABEL,
  parseCustomerCenterContentType,
} from "@/lib/notices/customer-center-content";
import { AdminTechId } from "@/components/admin/ui/AdminTechId";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { useAdminRouteAction, useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { confirmAdminAction } from "@/lib/admin/operator-ux/admin-confirm-action";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";
import { AdminStatusLabel } from "@/components/admin/ui/AdminStatusLabel";
import { NOTIFICATIONS_PUSH_DELIVERY_STATUS_NS } from "@/lib/admin/status-labels/notifications-status-labels";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { adminSafeErrorCode, type AdminLoadFailure } from "@/lib/admin/admin-load-failure";
import type { PushFailureBreakdown, PushFailureReason } from "@/lib/admin/notification-campaigns/campaign-push-failure-breakdown";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { sendNow } from "@/components/admin/notifications/AdminSentNotificationPanels";

function newSendIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `idem-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

type CampaignSummary = {
  occurrence_id?: string;
  status?: string;
  target_member_count?: number;
  push_eligible_member_count?: number;
  push_device_count?: number;
  in_app_member_count?: number;
  push_sent?: number;
  push_skipped?: number;
  push_failed?: number;
  in_app_sent?: number;
  in_app_skipped?: number;
  in_app_failed?: number;
  scheduled_for?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  opened?: OpenedCounts | null;
};

type OpenedCounts = { push: number; in_app: number; capped?: boolean };

type AuditLogRow = {
  id: string;
  actor_id: string | null;
  action: string;
  from_status: string | null;
  to_status: string | null;
  target_count: number | null;
  created_at: string;
};

type PendingConfirm = {
  action: CampaignConfirmAction;
  facts: CampaignConfirmFacts;
  /** 재발송(L3) 확인창 사유 — 발송 API 로 보내 감사에 남긴다. L1 동작은 null. */
  run: (reason: string | null) => Promise<void>;
};

type OccurrenceRow = {
  id: string;
  sequence_number: number;
  trigger_type: string;
  status: string;
  scheduled_for: string | null;
  push_sent: number;
  push_device_count: number;
  in_app_sent: number;
  in_app_member_count: number;
  target_member_count?: number;
  started_at: string | null;
  completed_at: string | null;
  last_error?: string | null;
  /** 발송 기록 저장 실패 건수 (확정 설계 B-9) */
  record_error_count?: number | null;
  opened?: OpenedCounts | null;
};

type DeviceLogRow = {
  userId: string;
  deviceId: string | null;
  channel: string;
  status: string;
  skipReason: string | null;
  sentAt: string | null;
  updatedAt: string | null;
};

type LinkedContent = {
  id: string;
  content_type: string;
  title: string;
  hero_image_url?: string | null;
  is_active?: boolean | null;
  created_at?: string | null;
};

import type { MessageKey } from "@/lib/i18n/messages";
import { translateBy } from "@/lib/i18n/translate-by";

type TFn = (key: MessageKey, params?: Record<string, string | number>) => string;

function sendModeLabel(t: TFn, mode: string | undefined): string {
  if (mode === "scheduled") return t("admin_notif_send_mode_scheduled");
  if (mode === "recurring") return t("admin_notif_send_mode_recurring");
  return t("admin_notif_send_mode_immediate");
}

function readLinkedContentId(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const p = payload as Record<string, unknown>;
  if (typeof p.appNoticeId === "string") return p.appNoticeId.trim();
  if (typeof p.content_id === "string") return p.content_id.trim();
  return "";
}

function readLinkedPlatformEventId(payload: unknown): string {
  if (!payload || typeof payload !== "object") return "";
  const p = payload as Record<string, unknown>;
  if (typeof p.platform_event_id === "string") return p.platform_event_id.trim();
  return "";
}

/** 푸시 실패 원인 문구 — 근거는 FCM·APNs 응답 (`campaign-push-failure-breakdown`). */
function pushFailureReasonLabel(reason: PushFailureReason, lang: "ko" | "en"): string {
  const keys: Record<PushFailureReason, MessageKey> = {
    expired_token: "admin_notifications_push_fail_expired_token",
    invalid_token: "admin_notifications_push_fail_invalid_token",
    temporary: "admin_notifications_push_fail_temporary",
    other: "admin_notifications_push_fail_other",
  };
  return translateBy(lang, keys[reason]);
}

function pushFailureReasonHelp(reason: PushFailureReason, lang: "ko" | "en"): string {
  const keys: Record<PushFailureReason, MessageKey> = {
    expired_token: "admin_notifications_push_fail_expired_token_help",
    invalid_token: "admin_notifications_push_fail_invalid_token_help",
    temporary: "admin_notifications_push_fail_temporary_help",
    other: "admin_notifications_push_fail_other_help",
  };
  return translateBy(lang, keys[reason]);
}

/**
 * 범위판(예: 정보 공유 `/admin/community/notifications/[campaignId]`) — 같은 부품·같은 API, 목록·상세·이벤트 링크만 범위판 주소로.
 * 없으면(공통 `/admin/notifications/[campaignId]`) 지금 동작 그대로.
 */
export type AdminNotificationDetailScope = {
  /** 목록 주소 (예: `/admin/community/notifications`) — 상세 주소 앞부분으로도 쓴다 */
  listHref: string;
  /** 이벤트 주소 앞부분 (예: `/admin/community/events`) */
  eventHrefBase: string;
  /** 「수정」·복제 뒤 여는 알림 보내기 주소 (예: `/admin/community/notifications/new`, `?edit=` 를 받는다) */
  composeHref: string;
};

export function AdminNotificationCampaignDetailPage({ scope }: { scope?: AdminNotificationDetailScope } = {}) {
  const listHref = scope?.listHref ?? "/admin/notifications";
  const eventHrefBase = scope?.eventHrefBase ?? "/admin/platform-events";
  const composeHref = scope?.composeHref ?? "/admin/notifications/create";
  const { t, safeT, language } = useI18n();
  const params = useParams();
  const router = useRouter();
  const id = typeof params?.campaignId === "string" ? params.campaignId : "";
  const lang = language;

  const [camp, setCamp] = useState<Record<string, unknown> | null>(null);
  const [summary, setSummary] = useState<CampaignSummary | null>(null);
  /** 푸시 실패 원인 — 실패가 있는 회차만 조회 (발송 기록의 FCM·APNs 응답). */
  const [failures, setFailures] = useState<PushFailureBreakdown | null>(null);
  const [occurrences, setOccurrences] = useState<OccurrenceRow[]>([]);
  const [deviceDeliveryLog, setDeviceDeliveryLog] = useState<DeviceLogRow[]>([]);
  const [linkedContent, setLinkedContent] = useState<LinkedContent | null>(null);
  const [linkedEvent, setLinkedEvent] = useState<{ id: string; title: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  // IA-01: 실제 수신자 발송·재개 = `manage` 키 (접근표 /admin/notifications action) — 서버 가드가 최종 판정
  const sendAction = useAdminRouteAction("/admin/notifications");
  /** 어드민 감사 5단계 NS4 — 알림함에서 회수 = 발송과 같은 `manage` 키 (서버 가드가 최종 판정) */
  const recallGuard = useAdminWriteGuard("/admin/notifications");
  const [recallNote, setRecallNote] = useState<string | null>(null);
  /** 조치 실패 = 공용 토스트 (재감사 v2 §6-12) — 화면 자리 오류는 아래 `loadErr`(AdminErrorState)만 */
  const toast = useAdminToast();
  /** 상세가 이미 보이는 중 다시 읽기 실패는 화면을 지우지 않고 토스트로 알린다 (처음 읽기 실패는 AdminErrorState) */
  const shownCampRef = useRef(false);
  /** 캠페인 불러오기 실패 — 표준 오류·빈 상태 */
  const [loadErr, setLoadErr] = useState<AdminLoadFailure | null>(null);
  const [sendConfirm, setSendConfirm] = useState<{
    audience: CampaignAudiencePreview;
    idempotencyKey: string;
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [allowedActions, setAllowedActions] = useState<CampaignAction[]>([]);
  const [effectiveStatus, setEffectiveStatus] = useState<string>("");
  const [authorName, setAuthorName] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [auditSupported, setAuditSupported] = useState(true);

  const refresh = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/notification-campaigns/${id}`, { credentials: "include" });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        campaign?: Record<string, unknown>;
        summary?: CampaignSummary | null;
        occurrences?: OccurrenceRow[];
        deviceDeliveryLog?: DeviceLogRow[];
        allowed_actions?: CampaignAction[];
        effective_status?: string;
        author_name?: string | null;
        audit_logs?: AuditLogRow[];
        audit_supported?: boolean;
      };
      if (res.ok && j?.ok) {
        setCamp(j.campaign ?? null);
        setAllowedActions(Array.isArray(j.allowed_actions) ? j.allowed_actions : []);
        setEffectiveStatus(typeof j.effective_status === "string" ? j.effective_status : "");
        setAuthorName(typeof j.author_name === "string" ? j.author_name : null);
        setAuditLogs(Array.isArray(j.audit_logs) ? j.audit_logs : []);
        setAuditSupported(j.audit_supported !== false);
        setSummary(j.summary ?? null);
        setOccurrences(Array.isArray(j.occurrences) ? j.occurrences : []);
        setDeviceDeliveryLog(Array.isArray(j.deviceDeliveryLog) ? j.deviceDeliveryLog : []);
        shownCampRef.current = j.campaign != null;
        setLoadErr(null);
      } else {
        if (shownCampRef.current) toast.error(t("admin_notif_not_found"));
        setLoadErr({ code: adminSafeErrorCode(j?.error, "load_failed"), httpStatus: res.status });
      }
    } catch {
      setLoadErr({ code: "network_error" });
    } finally {
      setLoading(false);
    }
    // `t` omitted on purpose: i18n boot recreates `t` and was re-triggering refresh → prolonged "불러오는 중…".
    // `toast` = 모듈 단위 고정 객체(useAdminToast) — 다시 만들어지지 않는다.
  }, [id, t, toast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const eventId = readLinkedPlatformEventId(camp?.target_payload);
    if (eventId) {
      let cancelled = false;
      void (async () => {
        try {
          const res = await fetch(`/api/admin/platform-events/${encodeURIComponent(eventId)}`, {
            credentials: "include",
          });
          const j = (await res.json().catch(() => ({}))) as {
            ok?: boolean;
            event?: { id?: string; title?: string };
          };
          if (cancelled) return;
          if (res.ok && j.ok && j.event?.id) {
            setLinkedEvent({
              id: j.event.id,
              title: String(j.event.title || eventId).trim() || eventId,
            });
            setLinkedContent(null);
          } else {
            setLinkedEvent({
              id: eventId,
              title: translateBy(language, "admin_campaign_cms_linked_source_unavailable"),
            });
            setLinkedContent(null);
          }
        } catch {
          if (!cancelled) {
            setLinkedEvent({
              id: eventId,
              title: translateBy(language, "admin_campaign_cms_linked_source_unavailable"),
            });
            setLinkedContent(null);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    const contentId = readLinkedContentId(camp?.target_payload);
    if (!contentId) {
      setLinkedContent(null);
      setLinkedEvent(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(`/api/admin/app-notices/${encodeURIComponent(contentId)}`, {
          credentials: "include",
        });
        const j = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          notice?: LinkedContent;
        };
        if (cancelled) return;
        setLinkedEvent(null);
        if (res.ok && j.ok && j.notice) setLinkedContent(j.notice);
        else setLinkedContent(null);
      } catch {
        if (!cancelled) {
          setLinkedEvent(null);
          setLinkedContent(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [camp?.target_payload]);

  const isSending = summary?.status === "sending" || occurrences.some((o) => o.status === "sending");

  const failureOccurrenceId = summary?.occurrence_id && (summary.push_failed ?? 0) > 0 && !isSending ? summary.occurrence_id : "";
  useEffect(() => {
    if (!failureOccurrenceId) {
      setFailures(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      const res = await fetch(
        `/api/admin/notification-campaigns/${encodeURIComponent(id)}/failures?occurrence_id=${encodeURIComponent(failureOccurrenceId)}`,
        { credentials: "include" }
      );
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean } & Partial<PushFailureBreakdown>;
      if (cancelled) return;
      setFailures(res.ok && j.ok ? { total: j.total ?? 0, byReason: j.byReason ?? [], devices: j.devices ?? [] } : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [id, failureOccurrenceId]);

  // 발송 중일 때만 5초 진행률 갱신 — 탭이 숨겨지면 멈춤 · 이전 조회 진행 중이면 건너뜀
  useAdminAutoRefresh(refresh, { intervalMs: 5000, enabled: isSending });

  const cancelOccurrence = async (occurrenceId: string) => {
    const res = await fetch(`/api/admin/notification-campaigns/occurrences/${occurrenceId}/cancel`, {
      method: "POST",
      credentials: "include",
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !j?.ok) {
      toast.error(typeof j?.error === "string" ? campaignCreateErrorMessage(j.error, lang) : t("admin_notif_err_save"));
      return;
    }
    await refresh();
  };

  /**
   * 어드민 감사 5단계 NS4 · Owner 결정 8 — 잘못 보낸 알림을 회원 알림함에서 회수 (L3: 확인 + 사유 + 제목 재입력 · 감사 기록).
   * 이미 간 푸시는 회수 대상 아님 (확인창 안내).
   */
  const recallFromInbox = async () => {
    if (busy || !recallGuard.allowed) return;
    const ko = lang !== "en";
    const confirmed = await confirmAdminAction({
      level: adminActionLevel("delete"),
      ko,
      title: t("admin_campaign_recall_title"),
      description: t("admin_campaign_recall_desc"),
      confirmLabel: t("admin_campaign_recall_btn"),
      destructive: true,
      retypeValue: String(camp?.title ?? "").trim() || undefined,
    });
    if (!confirmed.ok) return;
    setBusy(true);
    setRecallNote(null);
    try {
      const res = await fetch(`/api/admin/notification-campaigns/${id}/recall-inbox`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: confirmed.reason }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        recalled?: number;
        partial?: boolean;
        partial_reason?: string | null;
        target_cap?: number;
      };
      if (!res.ok || !j.ok) {
        toast.error(
          j.error === "notification_recall_unavailable"
            ? t("admin_campaign_recall_unavailable")
            : typeof j.error === "string"
              ? campaignCreateErrorMessage(j.error, lang)
              : t("admin_notif_err_save")
        );
        return;
      }
      // 일부 회수 (재감사 2026-12-03): 중간 실패 = 다시 누르면 남은 알림 회수 · 대상 상한 = 앞 2만 명까지만
      if (j.partial && j.partial_reason === "recall_failed") {
        toast.error(t("admin_campaign_recall_partial_failed", { n: String(j.recalled ?? 0) }));
      } else if (j.partial && j.partial_reason === "target_cap") {
        toast.error(t("admin_campaign_recall_partial_cap", { n: String(j.recalled ?? 0), cap: formatAdminCount(j.target_cap ?? 0) }));
      } else {
        setRecallNote(t("admin_campaign_recall_done", { n: String(j.recalled ?? 0) }));
      }
      await refresh();
    } catch {
      toast.error(t("admin_notif_err_save"));
    } finally {
      setBusy(false);
    }
  };

  /** Lifecycle action (ADM-03 cancel/stop, pause/resume, archive, duplicate). */
  const runLifecycleAction = async (action: CampaignAction) => {
    const res = await fetch(`/api/admin/notification-campaigns/${id}/actions`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; id?: string };
    if (!res.ok || !j?.ok) {
      toast.error(typeof j?.error === "string" ? campaignCreateErrorMessage(j.error, lang) : t("admin_notif_err_save"));
      return;
    }
    if (action === "duplicate" && typeof j.id === "string") {
      router.push(`${composeHref}?edit=${encodeURIComponent(j.id)}`);
      return;
    }
    await refresh();
  };

  /**
   * 재발송 = 목록 「다시 보내기 → 실패한 회원」과 같은 경로 (확정 설계 B-6): 실패한 회원에게 **새 알림**을 만들어 보낸다.
   * 같은 회차를 다시 돌리면 기존 알림함 행을 재사용해 앱 사용 중 회원에게 아무것도 안 보였다(I-3).
   */
  const resendFailedMembers = async (reason: string | null) => {
    const key = newSendIdempotencyKey();
    const res = await fetch(`/api/admin/notification-campaigns/${id}/resend`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "failed", send_mode: "immediate", idempotency_key: key }),
    });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; id?: string; occurrence_id?: string };
    if (!res.ok || !j?.ok || typeof j.id !== "string") {
      toast.error(typeof j?.error === "string" ? campaignCreateErrorMessage(j.error, lang) : t("admin_notif_err_save"));
      await refresh();
      return;
    }
    const sent = await sendNow(j.id, j.occurrence_id ?? null, `send:${key}`, reason);
    if (!sent.ok) toast.error(sent.error ? campaignCreateErrorMessage(sent.error, lang) : t("admin_notif_err_save"));
    router.push(`${listHref}/${encodeURIComponent(j.id)}`);
  };

  const runConfirmed = async (reason: string | null) => {
    if (!pendingConfirm || busy) return;
    setBusy(true);
    try {
      await pendingConfirm.run(reason);
      setPendingConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  // EVENT-01/02 + DEF-03: draft send allowed for selected_users when selected_user_ids were persisted.
  const draftSelectedUserIds = readSelectedUserIdsFromPayload(camp?.target_payload);
  const canSendDraft =
    String(camp?.status ?? "") === "draft" &&
    !isSending &&
    String(camp?.channel ?? "") !== "test_only" &&
    (String(camp?.target_type ?? "") !== "selected_users" || draftSelectedUserIds.length > 0) &&
    // Same guard as the server: a draft that already has a real occurrence was sent / is sending.
    !occurrences.some((o) => o.trigger_type !== "test");

  const openSendConfirm = async () => {
    if (busy || !camp) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/notification-campaigns/audience-preview", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: camp.type,
          channel: camp.channel,
          target_type: camp.target_type,
          segment_region_code: camp.segment_region_code ?? null,
          target_user_ids:
            String(camp.target_type ?? "") === "selected_users" ? draftSelectedUserIds : undefined,
        }),
      });
      const j = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        audience?: CampaignAudiencePreview;
        error?: string;
      };
      if (!res.ok || !j.ok || !j.audience) {
        toast.error(typeof j.error === "string" ? campaignCreateErrorMessage(j.error, lang) : t("admin_notif_err_save"));
        return;
      }
      setSendConfirm({ audience: j.audience, idempotencyKey: newSendIdempotencyKey() });
    } finally {
      setBusy(false);
    }
  };

  const channelText = t(CAMPAIGN_CHANNEL_LABEL_KEYS[String(camp?.channel ?? "push_and_in_app")] ?? "admin_notif_s1_channel_push_and_in_app");
  const latestReal = occurrences.find((o) => o.trigger_type !== "test") ?? null;
  const latestTargetCount =
    latestReal?.target_member_count ??
    summary?.target_member_count ??
    (camp?.target_count != null ? Number(camp.target_count) : null);
  const factsFor = (timeLabel: string, targetCount: number | null = latestTargetCount): CampaignConfirmFacts => ({
    title: String(camp?.title ?? ""),
    targetCount,
    channelLabel: channelText,
    timeLabel,
  });
  const openConfirm = (
    action: CampaignConfirmAction,
    facts: CampaignConfirmFacts,
    run: (reason: string | null) => Promise<void>
  ) => {
    setPendingConfirm({ action, facts, run });
  };
  const queuedReal = occurrences.find((o) => o.status === "queued" && o.trigger_type !== "test") ?? null;
  const failedReal = occurrences.find((o) => o.status === "failed" && o.trigger_type !== "test") ?? null;
  const can = (a: CampaignAction) => allowedActions.includes(a);
  const nowLabel = safeT("admin_campaign_cms_time_now");
  const formatOpenedCounts = (o: OpenedCounts | null | undefined) =>
    o
      ? safeT("admin_campaign_cms_push_in_app_counts", { vars: { push: `${o.push}${o.capped ? "+" : ""}`, in_app: `${o.in_app}${o.capped ? "+" : ""}` } })
      : "—";

  const confirmSend = async (reason: string | null) => {
    if (busy || !sendConfirm) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/notification-campaigns/${id}/send`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": sendConfirm.idempotencyKey,
        },
        body: JSON.stringify({ idempotency_key: sendConfirm.idempotencyKey, reason }),
      });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !j?.ok) {
        toast.error(typeof j?.error === "string" ? campaignCreateErrorMessage(j.error, lang) : t("admin_notif_err_save"));
        return;
      }
      setSendConfirm(null);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  if (!id) {
    return <p className="p-4 text-sm text-sam-muted">{t("admin_notif_err_invalid_route")}</p>;
  }

  const linkedId = readLinkedContentId(camp?.target_payload);
  const linkedType = linkedContent
    ? parseCustomerCenterContentType(linkedContent.content_type, "notice")
    : null;
  const boardLabel =
    linkedType != null ? BOARD_LABEL[linkedType][language] : "";
  const pushImage =
    typeof camp?.push_image_url === "string" && camp.push_image_url.trim()
      ? String(camp.push_image_url).trim()
      : "";
  const inAppImage =
    typeof camp?.in_app_image_url === "string" && camp.in_app_image_url.trim()
      ? String(camp.in_app_image_url).trim()
      : "";

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-4">
      <Link href={listHref} className="text-sm text-signature hover:underline">
        ← {t("admin_back_to_list")}
      </Link>
      <AdminPageHeader titleKey="admin_s7sa_notif_campaign_detail_title" />

      {loading && !camp ? (
        <AdminLoadingState ko={lang === "ko"} label={t("common_loading")} />
      ) : camp ? (
        <>
          {/* 1. Linked content */}
          <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
            <h2 className="text-sm font-semibold text-sam-fg">
              {safeT("admin_notif_section_linked_content")}
            </h2>
            {linkedEvent ? (
              <div className="space-y-2 rounded-ui-rect border border-sam-success bg-sam-success-soft/50 p-3">
                <div className="min-w-0 space-y-1">
                  <span className="inline-block rounded-ui-rect bg-sam-app px-1.5 py-0.5 text-[12px] font-medium text-sam-muted">
                    {translateBy(language, "admin_event")}
                  </span>
                  <p className="break-words text-sm font-semibold text-sam-fg">{linkedEvent.title}</p>
                </div>
                <Link
                  href={`${eventHrefBase}/${encodeURIComponent(linkedEvent.id)}`}
                  className="inline-block rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-1.5 text-xs font-medium text-signature"
                >
                  {safeT("admin_notif_btn_view_original")}
                </Link>
              </div>
            ) : linkedId && linkedContent ? (
              <div className="space-y-2 rounded-ui-rect border border-sam-warning bg-sam-warning-soft/60 p-3">
                <div className="flex flex-wrap items-start gap-3">
                  {linkedContent.hero_image_url ? (
                    <SamarketThumbnail roundedClassName="rounded-ui-rect"
                      src={String(linkedContent.hero_image_url)}
                      alt=""
                      className="h-14 w-14 shrink-0 rounded-ui-rect object-cover"
                      size={56}
                    />
                  ) : null}
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="inline-block rounded-ui-rect bg-sam-app px-1.5 py-0.5 text-[12px] font-medium text-sam-muted">
                      {boardLabel}
                    </span>
                    <p className="break-words text-sm font-semibold text-sam-fg">{linkedContent.title}</p>
                    <p className="font-mono text-[12px] text-sam-meta">
                      {safeT("admin_notif_content_id_label")}
                      : {linkedContent.id}
                    </p>
                  </div>
                </div>
                <Link
                  href={`/admin/app/notices/${encodeURIComponent(linkedContent.id)}`}
                  className="inline-block rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-1.5 text-xs font-medium text-signature"
                >
                  {safeT("admin_notif_btn_view_original")}
                </Link>
              </div>
            ) : isInboxDetailDestinationPayload(camp?.target_payload) ? (
              <p className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-sm text-sam-fg" data-admin-notif-destination="inbox_detail">
                {translateBy(language, "admin_destination_notification_detail_members_open_thi")}
              </p>
            ) : (
              <p className="rounded-ui-rect border border-dashed border-sam-border bg-sam-muted/10 px-3 py-2 text-sm text-sam-fg">
                {safeT("admin_notif_legacy_unbound_box")}
              </p>
            )}
          </section>

          {/* 2. Delivery copy + images */}
          <header className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 space-y-1">
                <p className="text-xs text-sam-muted">
                  {safeT("admin_notif_label_title")}
                </p>
                <h2 className="text-[16px] font-semibold text-sam-fg">{String(camp.title ?? "")}</h2>
              </div>
              <span className="rounded-ui-rect bg-sam-app px-2 py-1 text-xs text-sam-muted">
                {campaignStatusLabel(effectiveStatus || String(camp.status ?? ""), lang)}
                {typeof camp.archived_at === "string" && camp.archived_at ? ` · ${safeT("admin_campaign_cms_archived_badge")}` : null}
              </span>
            </div>
            <div>
              <p className="text-xs text-sam-muted">
                {safeT("admin_notif_label_body")}
              </p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-sam-fg">{String(camp.body ?? "")}</p>
            </div>
            {(pushImage || inAppImage) && (
              <div className="space-y-2">
                <p className="text-xs font-medium text-sam-muted">
                  {safeT("admin_notif_detail_delivery_images")}
                </p>
                <div className="flex flex-wrap gap-4">
                  {pushImage ? (
                    <div className="space-y-1">
                      <p className="text-[12px] text-sam-muted">{t("admin_notif_label_push_image")}</p>
                      <SamarketThumbnail roundedClassName="rounded-ui-rect"
                        src={pushImage}
                        alt=""
                        className="h-16 w-16 rounded-ui-rect object-cover"
                        size={64}
                      />
                    </div>
                  ) : null}
                  {inAppImage ? (
                    <div className="space-y-1">
                      <p className="text-[12px] text-sam-muted">{t("admin_notif_label_in_app_image")}</p>
                      <SamarketThumbnail roundedClassName="rounded-ui-rect"
                        src={inAppImage}
                        alt=""
                        className="h-16 w-16 rounded-ui-rect object-cover"
                        size={64}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </header>

          {/* 3. Policy fields */}
          <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
            <h2 className="text-sm font-semibold text-sam-fg">
              {safeT("admin_notif_section_send_policy")}
            </h2>
            <div className="grid gap-1 text-sm sm:grid-cols-2">
              <p>
                {/* 분류 4개 — 목록·작성 창과 같은 판정 (감사 E-1: 저장 유형 3종으로 보여 이벤트가 「마케팅」으로 보이던 것) */}
                <span className="text-sam-muted">{t("admin_notifications_category")}</span>{" "}
                {t(SENT_KIND_LABEL[campaignListKindOf({ type: camp.type, target_payload: camp.target_payload })])}
              </p>
              <p>
                <span className="text-sam-muted">{t("admin_notif_label_channel")}</span>{" "}
                {channelText}
              </p>
              <p>
                <span className="text-sam-muted">{t("admin_notif_label_target")}</span>{" "}
                {CAMPAIGN_ALL_TARGET_LABEL_KEYS[String(camp.target_type ?? "")] ? t(CAMPAIGN_ALL_TARGET_LABEL_KEYS[String(camp.target_type ?? "")]) : "—"}
                {String(camp.target_type ?? "") === "selected_users" ? (
                  <span className="text-sam-muted">
                    {" "}
                    ({draftSelectedUserIds.length || Number(camp.target_count ?? 0)})
                  </span>
                ) : null}
              </p>
              {String(camp.target_type ?? "") === "selected_users" && draftSelectedUserIds.length ? (
                <p className="sm:col-span-2 break-all text-xs text-sam-muted">
                  {draftSelectedUserIds.join(", ")}
                </p>
              ) : null}
              <p>
                <span className="text-sam-muted">{t("admin_notif_label_send_mode")}</span>{" "}
                {sendModeLabel(t, String(camp.send_mode ?? "immediate"))}
              </p>
              <p>
                <span className="text-sam-muted">{t("admin_notif_th_author")}</span>{" "}
                {authorName ?? (camp.created_by ? <AdminTechId id={String(camp.created_by)} /> : "—")}
              </p>
              <p>
                <span className="text-sam-muted">{t("admin_notif_detail_created_at")}</span>{" "}
                {String(camp.created_at ?? "—")}
              </p>
              <p>
                <span className="text-sam-muted">{t("admin_notif_detail_scheduled_at")}</span>{" "}
                {String(camp.scheduled_at ?? "—")}
              </p>
            </div>
            {camp.deeplink_url || camp.web_url ? (
              <p className="break-all text-xs text-signature">
                {camp.deeplink_url ? String(camp.deeplink_url) : null}
                {camp.deeplink_url && camp.web_url ? " · " : null}
                {camp.web_url ? String(camp.web_url) : null}
              </p>
            ) : null}
          </section>

          {recallNote ? <p className="text-sm text-sam-success" data-admin-campaign-recall-done="1">{recallNote}</p> : null}

          {canSendDraft ? (
            <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
              <AdminActionButton variant="primary"
                disabled={busy || !sendAction.allowed}
                title={sendAction.reason ?? undefined}
                onClick={() => void openSendConfirm()}
              >
                {safeT("admin_notif_btn_send_draft")}
              </AdminActionButton>
              {!sendAction.allowed && sendAction.reason ? (
                <p className="text-xs text-sam-muted" data-admin-action-denied="1">
                  {translateBy(lang, "admin_send_disabled_reason", { reason: sendAction.reason }, "en")}
                </p>
              ) : null}
            </section>
          ) : null}

          <CampaignActionConfirmDialog
            action={sendConfirm ? "send" : null}
            facts={
              sendConfirm
                ? {
                    title: String(camp.title ?? ""),
                    targetCount: sendConfirm.audience.totalUsers,
                    pushEligibleCount: sendConfirm.audience.pushEligibleUsers,
                    channelLabel: channelText,
                    timeLabel: safeT("admin_campaign_cms_time_immediately"),
                  }
                : null
            }
            lang={lang}
            pending={busy}
            cancelLabel={t("common_cancel")}
            onCancel={() => setSendConfirm(null)}
            onConfirm={(reason) => void confirmSend(reason)}
          />
          <CampaignActionConfirmDialog
            action={pendingConfirm?.action ?? null}
            facts={pendingConfirm?.facts ?? null}
            lang={lang}
            pending={busy}
            cancelLabel={t("common_cancel")}
            onCancel={() => setPendingConfirm(null)}
            onConfirm={(reason) => void runConfirmed(reason)}
          />

          {/* ADM-03/04: lifecycle actions — each through a confirm dialog (대상 · 채널 · 시각) */}
          <section
            className="flex flex-wrap gap-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4"
            data-admin-notif-actions="1"
          >
            {can("edit") ? (
              <Link
                href={`${composeHref}?edit=${encodeURIComponent(id)}`}
                className="rounded-ui-rect border border-sam-border px-3 py-1.5 text-sm text-sam-fg"
              >
                {safeT("admin_campaign_cms_btn_edit")}
              </Link>
            ) : null}
            {can("cancel") && String(camp.status ?? "") === "scheduled" ? (
              <AdminActionButton variant="danger" size="sm"
                disabled={busy}
                onClick={() =>
                  openConfirm(
                    "cancel",
                    factsFor(formatCampaignTime(queuedReal?.scheduled_for ?? (camp.scheduled_at as string | null))),
                    () => runLifecycleAction("cancel")
                  )
                }
              >
                {safeT("admin_campaign_cms_btn_cancel_reservation")}
              </AdminActionButton>
            ) : null}
            {can("stop_sending") ? (
              <AdminActionButton variant="danger" size="sm"
                disabled={busy}
                onClick={() => openConfirm("stop_sending", factsFor(nowLabel), () => runLifecycleAction("stop_sending"))}
              >
                {safeT("admin_campaign_cms_btn_stop_sending")}
              </AdminActionButton>
            ) : null}
            {can("pause") ? (
              <AdminActionButton variant="secondary" size="sm"
                disabled={busy}
                onClick={() =>
                  openConfirm(
                    "pause",
                    factsFor(queuedReal ? formatCampaignTime(queuedReal.scheduled_for) : nowLabel),
                    () => runLifecycleAction("pause")
                  )
                }
              >
                {safeT("admin_campaign_cms_btn_pause")}
              </AdminActionButton>
            ) : null}
            {can("resume") ? (
              <AdminActionButton variant="secondary" size="sm"
                disabled={busy || !sendAction.allowed}
                title={sendAction.reason ?? undefined}
                onClick={() => openConfirm("resume", factsFor(nowLabel), () => runLifecycleAction("resume"))}
              >
                {safeT("admin_campaign_cms_btn_resume")}
              </AdminActionButton>
            ) : null}
            {can("stop_recurring") ? (
              <AdminActionButton variant="danger" size="sm"
                disabled={busy}
                onClick={() =>
                  openConfirm("stop_recurring", factsFor(nowLabel), () => runLifecycleAction("stop_recurring"))
                }
              >
                {safeT("admin_campaign_cms_btn_stop_series")}
              </AdminActionButton>
            ) : null}
            {can("resend") && failedReal ? (
              <AdminActionButton variant="secondary" size="sm"
                disabled={busy}
                onClick={() =>
                  openConfirm(
                    "resend",
                    factsFor(
                      safeT("admin_campaign_cms_time_immediately_resend"),
                      failedReal.target_member_count ?? latestTargetCount
                    ),
                    (reason) => resendFailedMembers(reason)
                  )
                }
              >
                {safeT("admin_campaign_cms_btn_resend")}
              </AdminActionButton>
            ) : null}
            {can("duplicate") ? (
              <AdminActionButton variant="secondary" size="sm"
                disabled={busy}
                onClick={() => openConfirm("duplicate", factsFor("—"), () => runLifecycleAction("duplicate"))}
              >
                {safeT("admin_campaign_cms_btn_duplicate")}
              </AdminActionButton>
            ) : null}
            {camp.sent_at ? (
              <AdminGuardedButton
                guardPath="/admin/notifications"
                showReason
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={() => void recallFromInbox()}
                data-admin-campaign-recall-inbox="1"
              >
                {t("admin_campaign_recall_btn")}
              </AdminGuardedButton>
            ) : null}
            {can("archive") ? (
              <AdminActionButton variant="secondary" size="sm"
                disabled={busy}
                onClick={() =>
                  openConfirm(
                    "archive",
                    factsFor(formatCampaignTime((camp.sent_at as string | null) ?? (camp.created_at as string | null))),
                    () => runLifecycleAction("archive")
                  )
                }
              >
                {safeT("admin_campaign_cms_btn_archive")}
              </AdminActionButton>
            ) : null}
            {can("unarchive") ? (
              <AdminActionButton variant="secondary" size="sm"
                disabled={busy}
                onClick={() => openConfirm("unarchive", factsFor("—"), () => runLifecycleAction("unarchive"))}
              >
                {safeT("admin_campaign_cms_btn_unarchive")}
              </AdminActionButton>
            ) : null}
          </section>

          {isSending ? (
            <div className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-4 py-3 text-sm">
              <p className="font-medium text-sam-fg">{t("admin_notif_status_sending")}</p>
              <p className="mt-1 text-sam-muted">{t("admin_notif_sending_progress")}</p>
              <AdminActionButton variant="secondary" size="sm" className="mt-2"
                disabled={busy}
                onClick={() => void refresh()}
              >
                {adminCta("refresh", lang === "ko")}
              </AdminActionButton>
            </div>
          ) : null}

          {/* 4. Occurrence + summary */}
          {summary ? (
            <section className="space-y-2 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
              <h2 className="text-sm font-semibold text-sam-fg">{t("admin_notif_section_summary")}</h2>
              <div className="grid gap-2 text-sm sm:grid-cols-2">
                <p className="rounded-ui-rect bg-sam-app px-3 py-2">
                  {t("admin_notif_summary_push", {
                    sent: summary.push_sent ?? 0,
                    devices: summary.push_device_count ?? 0,
                    failed: summary.push_failed ?? 0,
                    skipped: summary.push_skipped ?? 0,
                  })}
                </p>
                <p className="rounded-ui-rect bg-sam-app px-3 py-2">
                  {t("admin_notif_summary_in_app", {
                    sent: summary.in_app_sent ?? 0,
                    members: summary.in_app_member_count ?? 0,
                    failed: summary.in_app_failed ?? 0,
                    skipped: summary.in_app_skipped ?? 0,
                  })}
                </p>
              </div>
              <div className="grid gap-2 text-sm sm:grid-cols-2" data-admin-notif-delivery-columns="1">
                <p className="rounded-ui-rect bg-sam-app px-3 py-2">
                  <span className="text-sam-muted">{safeT("admin_campaign_cms_col_delivered")}</span>{" "}
                  {safeT("admin_campaign_cms_push_in_app_counts", { vars: { push: `${summary.push_sent ?? 0}`, in_app: `${summary.in_app_sent ?? 0}` } })}
                </p>
                <p className="rounded-ui-rect bg-sam-app px-3 py-2">
                  <span className="text-sam-muted">{safeT("admin_campaign_cms_col_opened")}</span>{" "}
                  {formatOpenedCounts(summary.opened)}
                </p>
              </div>
              <p className="text-xs text-sam-muted">
                {t("admin_notif_detail_target_count")}: {summary.target_member_count ?? 0} ·{" "}
                {t("admin_notif_audience_push_users", { count: summary.push_eligible_member_count ?? 0 })}
              </p>
            </section>
          ) : null}

          {summary && ((summary.push_failed ?? 0) > 0 || (summary.push_skipped ?? 0) > 0) && !isSending ? (
            <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4" data-admin-notif-failures="1">
              <h2 className="text-sm font-semibold text-sam-fg">{translateBy(lang, "admin_why_some_pushes_did_not_arrive")}</h2>
              {(summary.push_failed ?? 0) > 0 ? (
                failures ? (
                  <ul className="space-y-2 text-sm">
                    {failures.byReason.map((b) => (
                      <li key={b.reason} className="rounded-ui-rect bg-sam-app px-3 py-2">
                        <p className="font-medium text-sam-fg">
                          {pushFailureReasonLabel(b.reason, lang)} · {translateBy(lang, "admin_count_items", { n: b.count })}
                        </p>
                        <p className="text-xs text-sam-muted">{pushFailureReasonHelp(b.reason, lang)}</p>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-sam-muted">{t("common_loading")}</p>
                )
              ) : null}
              {(summary.push_skipped ?? 0) > 0 ? (
                <p className="rounded-ui-rect bg-sam-app px-3 py-2 text-sm text-sam-fg">
                  {translateBy(lang, "admin_skipped_push_skipped_members_with_no", { push_skipped: summary.push_skipped })}
                </p>
              ) : null}
              {failures && failures.devices.length > 0 ? (
                <AdminManagementTableViewport frame="none">
                  <table className="min-w-full text-left text-xs">
                    <thead className="text-sam-muted">
                      <tr>
                        <th className="py-1 pr-3">{translateBy(lang, "admin_reason")}</th>
                        <th className="py-1 pr-3">{translateBy(lang, "admin_platform")}</th>
                        <th className="py-1 pr-3">{translateBy(lang, "admin_push_col_version")}</th>
                        <th className="py-1 pr-3">{translateBy(lang, "admin_push_col_last_seen")}</th>
                        <th className="py-1 pr-3">{translateBy(lang, "admin_device_now")}</th>
                        <th className="py-1">{translateBy(lang, "admin_provider_response")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {failures.devices.map((d, i) => (
                        <tr key={i} className="border-t border-sam-border-soft">
                          <td className="py-1 pr-3">{pushFailureReasonLabel(d.reason, lang)}</td>
                          <td className="py-1 pr-3">{d.platform ?? "—"}</td>
                          <td className="py-1 pr-3">{d.app_version ?? "—"}</td>
                          <td className="py-1 pr-3">{d.last_seen_at ? formatAdminManilaDateTime(d.last_seen_at) : "—"}</td>
                          <td className="py-1 pr-3">
                            {d.is_active === false
                              ? translateBy(lang, "admin_turned_off_excluded_next_time")
                              : d.is_active
                                ? translateBy(lang, "admin_active")
                                : "—"}
                          </td>
                          <td className="py-1 break-all text-sam-muted">
                            {d.provider ? `${d.provider} · ` : ""}
                            {d.detail || "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </AdminManagementTableViewport>
              ) : null}
            </section>
          ) : null}

          <section className="rounded-ui-rect border border-sam-border bg-sam-surface p-4">
            <h2 className="text-sm font-semibold text-sam-fg">{t("admin_notif_section_occurrences")}</h2>
            {occurrences.length === 0 ? (
              <p className="mt-2 text-xs text-sam-muted">{t("admin_notif_detail_no_delivery_log")}</p>
            ) : (
              <AdminManagementTableViewport frame="none" className="mt-2">
                <table className="min-w-full text-left text-xs">
                  <thead className="text-sam-muted">
                    <tr>
                      <th className="py-1 pr-3">{t("admin_occurrence_th_sequence")}</th>
                      <th className="py-1 pr-3">{t("admin_occurrence_th_trigger")}</th>
                      <th className="py-1 pr-3">{t("admin_notif_label_status")}</th>
                      <th className="py-1 pr-3">{t("admin_notif_detail_scheduled_at")}</th>
                      <th className="py-1 pr-3">{safeT("admin_campaign_cms_col_delivered")}</th>
                      <th className="py-1 pr-3">{safeT("admin_campaign_cms_col_opened")}</th>
                      <th className="py-1 pr-3">{safeT("admin_campaign_cms_col_note")}</th>
                      <th className="py-1">{t("admin_points_th_work")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {occurrences.map((row) => (
                      <tr key={row.id} className="border-t border-sam-border-soft">
                        <td className="py-1 pr-3 tabular-nums">{row.sequence_number}</td>
                        <td className="py-1 pr-3">{row.trigger_type}</td>
                        <td className="py-1 pr-3">
                          {row.status === "queued"
                            ? t("admin_notif_status_queued")
                            : notifStatusLabel(t, row.status)}
                        </td>
                        <td className="py-1 pr-3">{row.scheduled_for ? formatCampaignTime(row.scheduled_for) : "—"}</td>
                        <td className="py-1 pr-3">
                          {t("admin_notif_result_metrics", {
                            pushSent: row.push_sent ?? 0,
                            pushTotal: row.push_device_count ?? 0,
                            inAppSent: row.in_app_sent ?? 0,
                            inAppTotal: row.in_app_member_count ?? 0,
                          })}
                        </td>
                        <td className="py-1 pr-3">{formatOpenedCounts(row.opened)}</td>
                        <td className="py-1 pr-3 break-all text-sam-muted">
                          {(row.record_error_count ?? 0) > 0 ? (
                            <span className="mr-1 font-semibold text-sam-danger">
                              {translateBy(lang, "admin_record_error_count_record_errors", { record_error_count: row.record_error_count }, "en")}
                            </span>
                          ) : null}
                          {row.last_error ?? ((row.record_error_count ?? 0) > 0 ? "" : "—")}
                        </td>
                        <td className="py-1">
                          {row.status === "queued" && row.trigger_type !== "test" ? (
                            <AdminActionButton variant="ghost" size="sm"
                              disabled={busy}
                              onClick={() =>
                                openConfirm(
                                  String(camp.send_mode ?? "") === "recurring" ? "cancel_occurrence" : "cancel",
                                  factsFor(
                                    row.scheduled_for ? formatCampaignTime(row.scheduled_for) : nowLabel,
                                    row.target_member_count ?? latestTargetCount
                                  ),
                                  () => cancelOccurrence(row.id)
                                )
                              }
                            >
                              {t("admin_notif_btn_cancel_occurrence")}
                            </AdminActionButton>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminManagementTableViewport>
            )}
          </section>

          {/* Audit log (admin_notification_campaign_audit_logs) */}
          <details className="rounded-ui-rect border border-sam-border bg-sam-surface p-3" data-admin-notif-audit="1">
            <summary className="cursor-pointer text-sm font-medium text-sam-fg">
              {safeT("admin_campaign_cms_audit_title")}
            </summary>
            {!auditSupported ? (
              <p className="mt-2 text-xs text-sam-muted">
                {safeT("admin_campaign_cms_audit_needs_migration")}
              </p>
            ) : auditLogs.length === 0 ? (
              <p className="mt-2 text-xs text-sam-muted">—</p>
            ) : (
              <ul className="mt-2 space-y-1 text-xs text-sam-fg">
                {auditLogs.map((log) => (
                  <li key={log.id} className="flex flex-wrap gap-x-2">
                    <span className="tabular-nums text-sam-muted">{formatCampaignTime(log.created_at)}</span>
                    <span className="font-medium">{log.action}</span>
                    {log.from_status || log.to_status ? (
                      <span className="text-sam-muted">
                        {log.from_status ? campaignStatusLabel(log.from_status, lang) : "—"} →{" "}
                        {log.to_status ? campaignStatusLabel(log.to_status, lang) : "—"}
                      </span>
                    ) : null}
                    {typeof log.target_count === "number" ? (
                      <span className="text-sam-muted">
                        {safeT("admin_campaign_cms_audit_audience_count", { vars: { count: log.target_count } })}
                      </span>
                    ) : null}
                    <span className="font-mono text-sam-meta">
                      {log.actor_id ? <AdminTechId id={log.actor_id} /> : safeT("admin_campaign_cms_audit_actor_system")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </details>

          {/* 5. Device log */}
          <details className="rounded-ui-rect border border-sam-border bg-sam-app p-3">
            <summary className="cursor-pointer text-sm font-medium text-sam-fg">
              {t("admin_notif_detail_delivery_log")} (device)
            </summary>
            {deviceDeliveryLog.length === 0 ? (
              <p className="mt-2 text-xs text-sam-muted">{t("admin_notif_detail_no_delivery_log")}</p>
            ) : (
              <AdminManagementTableViewport frame="none" scrollY className="mt-2 max-h-72">
                <table className="min-w-full text-left text-xs">
                  <thead className="text-sam-muted">
                    <tr>
                      <th className="py-1 pr-3">userId</th>
                      <th className="py-1 pr-3">channel</th>
                      <th className="py-1 pr-3">{t("admin_notif_label_status")}</th>
                      <th className="py-1">time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {deviceDeliveryLog.map((row, idx) => (
                      <tr key={`${row.userId}-${row.channel}-${idx}`} className="border-t border-sam-border-soft">
                        <td className="py-1 pr-3 font-mono"><AdminTechId id={row.userId} /></td>
                        <td className="py-1 pr-3">{row.channel}</td>
                        <td className="py-1 pr-3">
                          <AdminStatusLabel namespace={NOTIFICATIONS_PUSH_DELIVERY_STATUS_NS} code={row.status} ko={lang === "ko"} />
                        </td>
                        <td className="py-1">{row.sentAt ?? row.updatedAt ?? row.skipReason ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </AdminManagementTableViewport>
            )}
          </details>
        </>
      ) : loadErr && loadErr.httpStatus !== 404 ? (
        <AdminErrorState
          ko={lang === "ko"}
          code={loadErr.code}
          httpStatus={loadErr.httpStatus}
          onRetry={() => void refresh()}
        />
      ) : (
        <AdminEmptyState ko={lang === "ko"} message={t("admin_notif_not_found")} />
      )}
    </div>
  );
}
