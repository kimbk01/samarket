"use client";

/**
 * 채팅방 상세 (`/admin/chats/messenger/[id]`) — 일반 1:1 · 그룹 · 거래 · 배달 주문 한 화면.
 * telRING SSOT (Owner 2026-12-02 「설계안과 시안대로 구현」 · `docs/audit/telring-admin-audit-2026-12-02.md` §6-3·§6-4,
 * 시안 `docs/audit/telring-admin-mockup-2026-12-02.html` 「방 상세」 3종):
 * 대화 가능 여부 → 방·거래·주문 정보 + 운영 메모 → 방 조치 → 참여자(내보내기·채팅 이용 제한) → 메시지 → 통화 · 운영 열람·조치 기록 → 이 방의 신고.
 * 버튼 숨김: 삭제됨 방 = 「삭제 복구」만 / 방 삭제 = 비공개 그룹만 / 내보내기·그룹 정보 수정 = 그룹만 /
 * 채팅 이용 제한 = 배달 주문 제외 / 모임 방 = 방 조치 대신 모임 어드민 안내(R5 D5).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import Link from "next/link";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import type { AdminCommunityMessengerRoomDetail } from "@/lib/admin-community-messenger/service";
import { getSupabaseClient } from "@/lib/supabase/client";
import { messengerPrivateBroadcastChannelOptions } from "@/lib/community-messenger/realtime/private-broadcast-client";
import { useCmAdminLabels } from "./useCmAdminLabels";
import { emitAdminQueueChanged } from "@/lib/admin/admin-queue-events";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  AdminErrorState,
  AdminForbiddenState,
  AdminLoadingState,
  AdminResultBanner,
  isAdminForbiddenCode,
} from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import type { AdminChatSheetSettle } from "@/components/admin/chats/AdminChatActionSheet";
import { AdminChatBanLiftSheet, AdminChatBanSheet } from "@/components/admin/chats/AdminChatBanSheets";
import {
  AdminChatContentUnlockSheet,
  AdminChatForceEndSheet,
  AdminChatGroupEditSheet,
  AdminChatKickSheet,
  AdminChatMessageHideSheet,
  AdminChatReportSheet,
  AdminChatRoomActionSheet,
  adminChatRoomActionIsDestructive,
  type AdminChatReportSheetInput,
  type AdminChatRoomAction,
} from "@/components/admin/chats/AdminChatSheets";
import { adminChatLabel } from "@/lib/admin/status-labels/chat-status-labels";
import { adminStatusLabel } from "@/lib/admin/status-labels/delivery-status-labels";
import { adminStatusLabelText } from "@/lib/admin/status-labels/admin-status-label-registry";
import { TRADE_FLOW_STATUS_NAMESPACE } from "@/lib/admin/status-labels/pr3-trade-status-labels";
import { adminUserDetailHref } from "@/lib/admin/chat-admin/admin-chat-links";
import {
  CHAT_ADMIN_REASON_QUERY_PARAM,
  type ChatAdminContentBasis,
  type ChatAdminContentDenial,
} from "@/lib/admin/chat-admin/chat-content-access-policy";
import type { MessageKey } from "@/lib/i18n/messages";
import { useCanChatBan } from "@/components/admin/chats/use-can-chat-ban";
import { chatBanAppliesToRoom } from "@/lib/community-messenger/chat-ban/chat-ban-period";
import { chatReportBucketOf } from "@/lib/admin/chat-admin/admin-chat-report-queue-model";
import type { AdminRoomAuditKind } from "@/lib/admin-community-messenger/admin-room-audit-kinds";
import { AdminCmMessageBody, AdminCmMessageKindBadge } from "@/components/admin/chats/AdminCmMessageBody";
import { useAdminOlderMessages } from "@/components/admin/chats/use-admin-older-messages";
import { useAdminLocationReturnTo } from "@/components/admin/chats/use-admin-location-return-to";
import { AdminTechId } from "@/components/admin/ui/AdminTechId";
import { MoimAdminGatedLink } from "@/components/admin/moim/admin-moim-shared";
import {
  adminStoreOrderAppPaths,
  adminStoreOrderChatHref,
  adminStoreOrderDetailHref,
  adminTradeFlowHref,
  publicTradePostPath,
} from "@/lib/admin-community-messenger/room-domain-links";
import {
  adminGroupEditable,
  adminGroupKickable,
  adminRoomDeletable,
  adminRoomNoDeleteReason,
} from "@/lib/admin-community-messenger/admin-room-manage-rules";
import { formatAdminCallDuration } from "@/lib/admin/chat-admin/format-call-duration";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { MESSENGER_REPORT_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";

type Detail = AdminCommunityMessengerRoomDetail;
type CmMessageItem = Detail["messages"][number];
type Participant = Detail["participants"][number];

/** R1-A: 서버가 본문 열람 판정을 함께 내려준다 (본문 열람 감사는 이 GET 내부에서 서버가 기록). */
type ContentAccess =
  | { granted: true; basis: ChatAdminContentBasis; ghost: boolean; domain: string }
  | { granted: false; denial: ChatAdminContentDenial; ghost: true; domain: string; reasonMinLength?: number };
type DetailResponse = Detail & { ok?: boolean; error?: string; contentAccess?: ContentAccess };
type ActiveCall = NonNullable<Detail["activeCalls"]>[number];
type CmReport = Detail["reports"][number];

/** 한 번에 하나의 시트 (설계 §5·§6-4). */
type OpenSheet =
  | { kind: "unlock" }
  | { kind: "room"; action: AdminChatRoomAction }
  | { kind: "message"; message: CmMessageItem; hidden: boolean }
  | { kind: "force_end"; call: ActiveCall }
  | { kind: "report"; report: CmReport }
  | { kind: "edit_group" }
  | { kind: "kick"; member: Participant }
  | { kind: "ban"; member: Participant }
  | { kind: "ban_lift"; member: Participant };

const CM_REPORT_OPEN: ReadonlySet<string> = new Set(MESSENGER_REPORT_ADMIN_ACTIONABLE);
const NO_DELETE_HINT_KEY: Record<ReturnType<typeof adminRoomNoDeleteReason>, MessageKey> = {
  trade_order: "admin_telring_room_actions_no_delete_hint",
  open_group: "admin_telring_room_actions_no_delete_hint_open_group",
  direct: "admin_telring_room_actions_no_delete_hint_direct",
};

const SEND_REASON_KEY: Record<string, MessageKey> = {
  room_blocked: "admin_telring_send_reason_blocked",
  room_archived: "admin_telring_send_reason_archived",
  room_readonly: "admin_telring_send_reason_readonly",
  trade_chat_mode_locked: "admin_telring_send_reason_readonly",
  trade_seller_left: "admin_telring_send_reason_trade_seller_left",
};

function cmReportSheetInput(
  report: CmReport,
  reasonLabel: string,
  reportedUserHref: string | null,
  managedByMoim: boolean,
  chatDomain: string | null
): AdminChatReportSheetInput {
  return {
    source: "messenger",
    id: report.id,
    /** 신고 상태 묶기 = 신고 큐 모델 단일 원본 (최종 감사 C5) */
    bucket: chatReportBucketOf("messenger", report.status),
    reasonLabel,
    detail: report.reasonDetail,
    reporterLabel: report.reporterLabel,
    reportedLabel: report.reportedUserLabel,
    createdAt: report.createdAt,
    cmMessageId: report.messageId,
    cmRoomId: report.roomId,
    /** R5 D5: 모임 방 신고는 방 정지 선택지 없음 */
    cmRoomManagedByMoim: managedByMoim,
    reportedUserHref,
    reportedUserId: report.reportedUserId ?? null,
    cmRoomDomain: chatDomain,
  };
}

export function AdminCommunityMessengerDetailPage({ roomId }: { roomId: string }) {
  const { t, formatDateTime } = useCmAdminLabels();
  const { language } = useI18n();
  const ko = language !== "en";
  const [detail, setDetail] = useState<Detail | null>(null);
  /** 훅은 이른 return 전에 — chats 권한 (채팅 이용 제한 버튼) */
  const canChatBan = useCanChatBan();
  const [contentAccess, setContentAccess] = useState<ContentAccess | null>(null);
  const [forbiddenCode, setForbiddenCode] = useState<string | null>(null);
  /** 고스트 열람 사유 — 서버 GET 에 `?reason=` 으로 전달 (서버가 검증·감사). */
  const viewReasonRef = useRef("");
  const [loading, setLoading] = useState(true);
  /** C-10: 불러오기 실패(네트워크·서버) ≠ 「방 없음」(404). */
  const [loadError, setLoadError] = useState<{ code: string; status?: number } | null>(null);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [result, setResult] = useState<{ ok: true; message: string } | { ok: false; code: string } | null>(null);
  const [memo, setMemo] = useState("");
  const [memoSaving, setMemoSaving] = useState(false);
  const refreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** 최종 감사 B11: 늦게 온 이전 응답이 최신 화면을 덮지 않게 — 마지막 요청 번호만 반영 */
  const refreshSeqRef = useRef(0);
  /** 화면을 여는(조용하지 않은) 요청이 진행 중이면 실시간 조용한 새로 고침은 건너뛴다 — 그 요청이 최신 값을 가져온다 */
  const loadingInFlightRef = useRef(false);
  const refresh = useCallback(async (silent = false) => {
    if (silent && loadingInFlightRef.current) return;
    const seq = ++refreshSeqRef.current;
    if (!silent) {
      loadingInFlightRef.current = true;
      setLoading(true);
    }
    try {
      const reason = viewReasonRef.current;
      const qs = reason ? `?${CHAT_ADMIN_REASON_QUERY_PARAM}=${encodeURIComponent(reason)}` : "";
      const res = await fetch(`/api/admin/community-messenger/rooms/${encodeURIComponent(roomId)}${qs}`, {
        cache: "no-store",
      });
      const json = (await res.json().catch(() => ({}))) as DetailResponse;
      if (seq !== refreshSeqRef.current) return;
      if (res.ok && json.ok) {
        setForbiddenCode(null);
        setLoadError(null);
        setDetail(json);
        setMemo(json.room.adminNote ?? "");
        setContentAccess(json.contentAccess ?? null);
      } else if (!silent) {
        const forbidden = isAdminForbiddenCode(json.error, res.status);
        setForbiddenCode(forbidden ? (json.error ?? "forbidden") : null);
        setLoadError(forbidden || res.status === 404 ? null : { code: json.error || "load_failed", status: res.status });
        setDetail(null);
        setContentAccess(null);
      }
    } catch {
      if (!silent) setLoadError({ code: "network_error" });
    } finally {
      /** 조용한 요청은 화면 여는 요청을 앞지를 수 없으므로(위에서 건너뜀), 마지막 화면 여는 요청이 로딩을 끈다 */
      if (!silent && seq === refreshSeqRef.current) {
        loadingInFlightRef.current = false;
        setLoading(false);
      }
    }
  }, [roomId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // R1-B C-6: 최신 페이지 + id 커서 「이전 메시지 더 보기」 (본문 열람 판정은 서버가 같은 정책으로 다시 한다)
  const fetchOlderCm = useCallback(
    async (beforeId: string) => {
      const qs = new URLSearchParams({ before: beforeId, limit: "80" });
      if (viewReasonRef.current) qs.set(CHAT_ADMIN_REASON_QUERY_PARAM, viewReasonRef.current);
      const res = await fetch(
        `/api/admin/community-messenger/rooms/${encodeURIComponent(roomId)}/messages?${qs.toString()}`,
        { cache: "no-store" }
      );
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; messages?: CmMessageItem[]; hasMore?: boolean };
      if (!res.ok || !json.ok) throw new Error(json.error ?? "load_failed");
      return { items: json.messages ?? [], hasMore: json.hasMore === true };
    },
    [roomId]
  );
  const contentGranted = contentAccess?.granted !== false;
  const olderMsgs = useAdminOlderMessages<CmMessageItem>({
    resetKey: roomId,
    latest: contentGranted ? (detail?.messages ?? []) : [],
    latestHasMore: contentGranted && detail?.messagesHasMore === true,
    fetchOlder: fetchOlderCm,
  });
  const { patchOlder } = olderMsgs;
  const returnCtx = useAdminLocationReturnTo();

  // R1-A: 본문 열람 감사는 서버 GET 내부에서 기록한다 — 사유는 시트 S1 에서 받는다.
  const unlockContent = useCallback(
    async (reason: string): Promise<boolean> => {
      viewReasonRef.current = reason;
      await refresh();
      return true;
    },
    [refresh]
  );

  useEffect(() => {
    const sb = getSupabaseClient();
    if (!sb) return;
    /**
     * 최종 감사 B4: 이벤트마다 상세 전체(~16회 조회)를 다시 받지 않게 — 2초 안의 변경은 1번으로 묶는다
     * (예전: 300ms 마다 미뤄지는 방식이라 대화 중인 방에서는 메시지마다 다시 받았다).
     */
    const scheduleRefresh = () => {
      if (refreshTimeoutRef.current) return;
      refreshTimeoutRef.current = setTimeout(() => {
        refreshTimeoutRef.current = null;
        void refresh(true);
      }, 2000);
    };
    const channel: RealtimeChannel = sb
      .channel(`admin-community-messenger-room:${roomId}`, messengerPrivateBroadcastChannelOptions())
      .on("postgres_changes", { event: "*", schema: "public", table: "community_messenger_rooms", filter: `id=eq.${roomId}` }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "community_messenger_participants", filter: `room_id=eq.${roomId}` }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "community_messenger_messages", filter: `room_id=eq.${roomId}` }, scheduleRefresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "community_messenger_call_sessions", filter: `room_id=eq.${roomId}` }, scheduleRefresh)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "community_messenger_call_session_participants",
          filter: `room_id=eq.${roomId}`,
        },
        scheduleRefresh
      )
      /** audit_logs·reports 는 운영 실시간 전송 표에 없어 이벤트가 오지 않는다(2026-12-02 확인) — 구독하지 않음. 조치 뒤에는 시트가 직접 새로 고침 */
      .subscribe();
    return () => {
      if (refreshTimeoutRef.current) clearTimeout(refreshTimeoutRef.current);
      refreshTimeoutRef.current = null;
      void sb.removeChannel(channel);
    };
  }, [refresh, roomId]);

  /** 시트 결과 공통 처리 (설계 §5 실패·충돌). */
  const onSheetSettled = useCallback(
    (kind: AdminChatSheetSettle, opts?: { reportQueue?: boolean }) => {
      setSheet(null);
      setResult({
        ok: true,
        message: kind === "done" ? t("admin_chat_sheet_done") : kind === "stale" ? t("admin_chat_sheet_stale") : t("admin_chat_sheet_gone"),
      });
      if (opts?.reportQueue) emitAdminQueueChanged("messenger_actionable");
      void refresh(true);
    },
    [refresh, t]
  );

  const saveMemo = useCallback(async () => {
    setMemoSaving(true);
    try {
      const res = await fetch(`/api/admin/community-messenger/rooms/${encodeURIComponent(roomId)}/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save_memo", memo, memoBefore: detail?.room.adminNote ?? "" }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      setResult(res.ok && json.ok ? { ok: true, message: t("admin_telring_memo_saved") } : { ok: false, code: json.error || `http_${res.status}` });
      if (res.ok && json.ok) void refresh(true);
    } catch {
      setResult({ ok: false, code: "network_error" });
    } finally {
      setMemoSaving(false);
    }
  }, [detail?.room.adminNote, memo, refresh, roomId, t]);

  const openReports = useMemo(() => (detail?.reports ?? []).filter((r) => CM_REPORT_OPEN.has(r.status)), [detail?.reports]);

  if (loading) return <AdminLoadingState ko={ko} />;
  if (forbiddenCode) return <AdminForbiddenState ko={ko} code={forbiddenCode} />;
  if (loadError) return <AdminErrorState ko={ko} code={loadError.code} httpStatus={loadError.status} onRetry={() => void refresh()} />;
  if (!detail) return <div className="py-10 text-center sam-text-body text-sam-muted">{t("admin_cm_empty_room_not_found")}</div>;

  const room = detail.room;
  const roomLabel = room.title || room.id;
  const chatDomain = contentAccess?.domain || room.chatDomain;
  const isDeleted = Boolean(room.deletedAt);
  const isMoim = room.isMoimRoom || Boolean(detail.moimRef);
  const domainLabel = adminChatLabel("chat_domain", chatDomain, ko);
  const statusLabel = isDeleted ? adminChatLabel("room_status", "deleted", ko) : adminChatLabel("room_status", room.roomStatus, ko);
  const deletable = adminRoomDeletable({ roomType: room.roomType, chatDomain, isMoimRoom: isMoim });
  const groupEditable = adminGroupEditable({ roomType: room.roomType, isMoimRoom: isMoim });
  const groupKickable = adminGroupKickable({ roomType: room.roomType, isMoimRoom: isMoim });
  /** 채팅 이용 제한 버튼 — 배달 주문 방 제외(제한 적용 규칙 단일 원본) + chats 권한 (최종 감사 A4·C5) */
  const banAllowed = canChatBan && chatBanAppliesToRoom({ chatDomain, hasStoreOrderLink: false });
  /** 삭제 안 되는 방의 안내 — 방 종류별 이유 (1:1·공개 그룹·거래/주문). 근거 `admin-room-manage-rules.ts` */
  const noDeleteHintKey = NO_DELETE_HINT_KEY[adminRoomNoDeleteReason({ roomType: room.roomType, chatDomain })];
  const send = detail.sendState;

  const roomActions: AdminChatRoomAction[] = isDeleted
    ? ["restore_room"]
    : [
        !room.isReadonly ? "readonly_on" : "readonly_off",
        room.roomStatus !== "archived" ? "archive_room" : "unarchive_room",
        room.roomStatus !== "blocked" ? "block_room" : "unblock_room",
        ...(deletable ? (["delete_room"] as const) : []),
      ];

  const sendText = (() => {
    if (send.ok) return send.note === "trade_buyer_left" ? t("admin_telring_send_note_buyer_left") : t("admin_telring_send_ok_desc");
    if (send.reason === "room_deleted") {
      return t("admin_telring_send_reason_room_deleted", {
        who:
          send.deletedBy === "owner"
            ? t("admin_telring_send_reason_room_deleted_by_owner")
            : t("admin_telring_send_reason_room_deleted_by_admin"),
        at: send.deletedAt ? formatDateTime(send.deletedAt) : "—",
      });
    }
    if (send.reason === "store_order_chat_closed") {
      return t("admin_telring_send_reason_order_closed", { status: adminStatusLabel("store_order", send.status ?? "", ko).label });
    }
    if (send.reason === "trade_flow_not_chatting") {
      return t("admin_telring_send_reason_trade_not_chatting", {
        status: adminStatusLabelText(TRADE_FLOW_STATUS_NAMESPACE, send.status ?? "", ko),
      });
    }
    return t(SEND_REASON_KEY[send.reason] ?? "admin_telring_send_blocked");
  })();
  const sendTone = send.ok
    ? send.note
      ? "bg-sam-warning-soft"
      : "bg-sam-success-soft"
    : send.reason === "room_deleted" || send.reason === "room_blocked"
      ? "bg-sam-danger-soft"
      : "bg-sam-warning-soft";

  const basisNote = contentAccess?.granted && contentAccess.basis !== "ghost" ? t("admin_telring_messages_basis_linked") : null;
  const activeMembers = detail.participants.filter((p) => !p.leftAt).length;

  return (
    <div className="space-y-4" data-admin-chat-room-detail={room.id}>
      <AdminPageHeader
        titleKey="admin_cm_page_detail_title"
        backHref={returnCtx.returnTo ?? "/admin/chats"}
        descriptionKey="admin_cm_page_detail_desc"
      />

      <AdminResultBanner ko={ko} result={result} onClose={() => setResult(null)} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="truncate sam-text-section-title font-semibold text-sam-fg">{roomLabel}</h2>
          <AdminToneBadge tone={domainLabel.tone}>{domainLabel.label}</AdminToneBadge>
          <AdminToneBadge tone={statusLabel.tone}>{statusLabel.label}</AdminToneBadge>
          {room.isReadonly && !isDeleted ? (
            <AdminToneBadge tone="warning">{adminChatLabel("room_status", "readonly", ko).label}</AdminToneBadge>
          ) : null}
        </div>
        {openReports.length > 0 ? (
          <AdminActionButton variant="primary" disabled={sheet !== null} onClick={() => setSheet({ kind: "report", report: openReports[0] })}>
            {t("admin_telring_report_cta")} {openReports.length}
          </AdminActionButton>
        ) : null}
      </div>

      {/* R1-A (O-C1): 운영 열람 안내 — 참여자에게 보이지 않음 · 본문 열람 근거 */}
      <div className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-4 py-3">
        <p className="sam-text-body font-semibold text-sam-fg">{t("admin_chat_r1_ghost_banner_title")}</p>
        <p className="mt-1 sam-text-helper text-sam-warning">{t("admin_chat_r1_ghost_banner_body")}</p>
      </div>

      <div className={`rounded-ui-rect px-4 py-3 sam-text-body ${sendTone}`} data-admin-chat-send-state={send.ok ? "ok" : send.reason}>
        <span className="font-semibold text-sam-fg">{send.ok ? t("admin_telring_send_ok") : t("admin_telring_send_blocked")}</span>
        <span className="text-sam-fg"> — {sendText}</span>
      </div>

      {detail.moimRef ? (
        /* R5 D23: 모임 방·일정 방이면 바로 알 수 있게 + 모임 어드민으로 */
        <div className="flex flex-wrap items-center gap-2" data-admin-cm-moim-room={detail.moimRef.moimId}>
          <AdminToneBadge tone="progress">
            {t(detail.moimRef.scheduleId ? "admin_cm_moim_schedule_room_badge" : "admin_cm_moim_room_badge")}
          </AdminToneBadge>
          <MoimAdminGatedLink
            href={`/admin/community/moims/${encodeURIComponent(detail.moimRef.moimId)}?tab=chats`}
            className="sam-text-helper text-signature underline"
          >
            {t("admin_cm_moim_room_open_admin")}
          </MoimAdminGatedLink>
        </div>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <InfoCard detail={detail} chatDomain={chatDomain} here={returnCtx.here} />
        <AdminCard titleKey="admin_telring_memo_title">
          <textarea
            value={memo}
            maxLength={2000}
            rows={4}
            onChange={(e) => setMemo(e.target.value)}
            placeholder={t("admin_telring_memo_placeholder")}
            className="w-full rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[16px] text-sam-fg"
            data-admin-chat-room-memo
          />
          <div className="mt-2 flex justify-end">
            <AdminActionButton
              variant="secondary"
              disabled={memoSaving || memo.trim() === (room.adminNote ?? "").trim()}
              onClick={() => void saveMemo()}
            >
              {memoSaving ? t("admin_telring_memo_saving") : t("admin_telring_memo_save")}
            </AdminActionButton>
          </div>
        </AdminCard>
      </div>

      <AdminCard titleKey="admin_telring_room_actions_title">
        {isMoim ? (
          /* R5 D5: 모임 방의 차단·보관·읽기 전용·삭제는 모임 상태에 따라 모임 함수만 — 버튼 대신 안내 (서버도 422) */
          <p className="sam-text-helper text-sam-muted" data-admin-chat-room-actions-moim>
            {t("admin_cm_moim_room_managed_by_moim")}
          </p>
        ) : (
          <>
            <div className="flex flex-wrap justify-end gap-2" data-admin-chat-room-actions>
              {groupEditable && !isDeleted ? (
                <AdminActionButton variant="secondary" disabled={sheet !== null} onClick={() => setSheet({ kind: "edit_group" })}>
                  {t("admin_telring_action_edit_group")}
                </AdminActionButton>
              ) : null}
              {roomActions.map((action) => (
                <AdminActionButton
                  key={action}
                  variant={adminChatRoomActionIsDestructive(action) ? "danger" : action === "restore_room" ? "primary" : "secondary"}
                  disabled={sheet !== null}
                  onClick={() => setSheet({ kind: "room", action })}
                >
                  {t(ROOM_ACTION_LABEL[action])}
                </AdminActionButton>
              ))}
            </div>
            {isDeleted || !deletable ? (
              <p className="mt-2 sam-text-helper text-sam-muted">
                {isDeleted ? t("admin_telring_room_actions_deleted_hint") : t(noDeleteHintKey)}
              </p>
            ) : null}
          </>
        )}
      </AdminCard>

      <AdminCard title={t("admin_telring_participants_title", { count: activeMembers })}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse sam-text-body">
            <thead>
              <tr className="border-b border-sam-border bg-sam-app text-left text-xs font-medium text-sam-muted">
                <th className="px-3 py-2">{t("admin_telring_col_member")}</th>
                <th className="px-3 py-2">{t("admin_telring_col_role")}</th>
                <th className="px-3 py-2">{t("admin_telring_col_joined")}</th>
                <th className="px-3 py-2">{t("admin_telring_col_read")}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {detail.participants.map((p) => {
                const role = adminChatLabel("participant_role", p.displayRole, ko);
                const canKick = groupKickable && !isDeleted && !p.leftAt && p.role !== "owner";
                return (
                  <tr key={p.id} className="border-b border-sam-border/70 last:border-0" data-admin-chat-participant={p.userId}>
                    <td className="px-3 py-2.5 align-top">
                      {p.userId ? (
                        <Link href={adminUserDetailHref(p.userId, returnCtx.here)} className="text-signature underline">
                          {p.label}
                        </Link>
                      ) : (
                        p.label
                      )}
                      <div className="mt-1 flex flex-wrap gap-1">
                        {p.leftAt ? <AdminToneBadge tone="neutral">{t("admin_telring_left_badge")}</AdminToneBadge> : null}
                        {p.chatBan ? (
                          <AdminToneBadge tone="danger">
                            {p.chatBan.endAt
                              ? t("admin_telring_chat_banned_until", { until: formatDateTime(p.chatBan.endAt) })
                              : t("admin_telring_chat_banned_forever")}
                          </AdminToneBadge>
                        ) : null}
                        {p.tradeChatRestriction ? (
                          <AdminToneBadge tone="danger" data-admin-chat-member-block="trade_restriction">
                            {p.tradeChatRestriction.endAt
                              ? t("admin_telring_trade_restricted_until", { until: formatDateTime(p.tradeChatRestriction.endAt) })
                              : t("admin_telring_trade_restricted_forever")}
                          </AdminToneBadge>
                        ) : null}
                        {p.groupBanned ? (
                          <AdminToneBadge tone="danger" data-admin-chat-member-block="group_ban">
                            {t("admin_telring_group_banned_badge")}
                          </AdminToneBadge>
                        ) : null}
                        {p.blockedPeer ? (
                          <AdminToneBadge tone="warning" data-admin-chat-member-block="blocked_peer">
                            {t("admin_telring_blocked_peer_badge")}
                          </AdminToneBadge>
                        ) : null}
                        {p.rejectedByPeer ? (
                          <AdminToneBadge tone="warning" data-admin-chat-member-block="rejected_by_peer">
                            {t("admin_telring_rejected_by_peer_badge")}
                          </AdminToneBadge>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 align-top">{role.label}</td>
                    <td className="px-3 py-2.5 align-top text-sam-muted">{p.joinedAt ? formatDateTime(p.joinedAt) : "—"}</td>
                    <td className="px-3 py-2.5 align-top text-sam-muted">{p.lastReadAt ? formatDateTime(p.lastReadAt) : "—"}</td>
                    <td className="px-3 py-2.5 text-right align-top">
                      <div className="flex flex-wrap justify-end gap-2">
                        {canKick ? (
                          <AdminActionButton variant="danger" size="sm" disabled={sheet !== null} onClick={() => setSheet({ kind: "kick", member: p })}>
                            {t("admin_telring_action_kick")}
                          </AdminActionButton>
                        ) : null}
                        {banAllowed && p.userId ? (
                          p.chatBan ? (
                            <AdminActionButton
                              variant="secondary"
                              size="sm"
                              disabled={sheet !== null}
                              onClick={() => setSheet({ kind: "ban_lift", member: p })}
                            >
                              {t("admin_telring_action_chat_ban_lift")}
                            </AdminActionButton>
                          ) : (
                            <AdminActionButton variant="danger" size="sm" disabled={sheet !== null} onClick={() => setSheet({ kind: "ban", member: p })}>
                              {t("admin_telring_action_chat_ban")}
                            </AdminActionButton>
                          )
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </AdminCard>

      <AdminCard titleKey="admin_telring_messages_title">
        <div className="space-y-2">
          {basisNote ? <p className="sam-text-helper text-sam-muted">{basisNote}</p> : null}
          {contentAccess && !contentAccess.granted ? (
            <div
              data-admin-chat-content-locked={contentAccess.denial}
              className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft px-4 py-4 sam-text-body text-sam-fg"
            >
              <p className="font-medium">{t("admin_chat_r1_content_locked_title")}</p>
              <p className="mt-1 sam-text-helper">
                {contentAccess.denial === "super_admin_only"
                  ? t("admin_chat_r1_content_locked_super_admin")
                  : t("admin_chat_r1_content_locked_reason")}
              </p>
              {contentAccess.denial === "ghost_reason_required" ? (
                <AdminActionButton className="mt-3" onClick={() => setSheet({ kind: "unlock" })}>
                  {t("admin_chat_r1_content_unlock_cta")}
                </AdminActionButton>
              ) : null}
            </div>
          ) : null}
          {olderMsgs.hasMore ? (
            <div className="flex flex-col items-center gap-1 py-1">
              <AdminActionButton disabled={olderMsgs.loading} onClick={() => void olderMsgs.loadOlder()}>
                {olderMsgs.loading ? t("admin_chat_r1b_loading_older") : t("admin_chat_r1b_load_older")}
              </AdminActionButton>
              {olderMsgs.error ? <p className="sam-text-xxs text-sam-danger">{t("admin_chat_r1b_load_older_failed")}</p> : null}
            </div>
          ) : null}
          {olderMsgs.messages.map((message) => (
            <div key={message.id} className="flex items-start justify-between gap-3 rounded-ui-rect border border-sam-border-soft px-3 py-3">
              <div className="min-w-0">
                <p className="sam-text-body-secondary font-medium text-sam-fg">
                  {message.senderLabel}
                  <span className="ml-2 sam-text-helper font-normal text-sam-muted">{formatDateTime(message.createdAt)}</span>
                  <span className="ml-2 inline-flex align-middle">
                    <AdminCmMessageKindBadge kind={message.display?.kind ?? "text"} />
                  </span>
                  {message.isHiddenByAdmin ? (
                    <span className="ml-2 inline-flex align-middle">
                      <AdminToneBadge tone="danger">{t("admin_cm_badge_hidden")}</AdminToneBadge>
                    </span>
                  ) : null}
                  {message.reportCount > 0 ? (
                    <span className="ml-2 inline-flex align-middle">
                      <AdminToneBadge tone="warning">{t("admin_cm_badge_reports", { count: message.reportCount })}</AdminToneBadge>
                    </span>
                  ) : null}
                </p>
                <div className="mt-1 sam-text-body">
                  <AdminCmMessageBody
                    display={message.display}
                    fallbackText={message.content || t("admin_cm_empty_message")}
                    mediaReason={viewReasonRef.current}
                  />
                </div>
              </div>
              {message.senderId ? (
                <AdminActionButton
                  variant={message.isHiddenByAdmin ? "secondary" : "danger"}
                  size="sm"
                  disabled={sheet !== null}
                  onClick={() => setSheet({ kind: "message", message, hidden: !message.isHiddenByAdmin })}
                >
                  {message.isHiddenByAdmin ? t("admin_telring_unhide") : t("admin_cm_action_hide_message")}
                </AdminActionButton>
              ) : null}
            </div>
          ))}
        </div>
      </AdminCard>

      <div className="grid gap-4 xl:grid-cols-2">
        <AdminCard titleKey="admin_telring_calls_title">
          <div className="space-y-2">
            {(detail.activeCalls ?? []).map((call) => (
              <div
                key={call.id}
                className="flex items-start justify-between gap-3 rounded-ui-rect border border-sam-warning px-3 py-2"
                data-admin-chat-active-call={call.id}
              >
                <p className="sam-text-body text-sam-fg">
                  {t("admin_telring_calls_active_title")} · {adminChatLabel("call_kind", call.callKind, ko).label} ·{" "}
                  {adminChatLabel("call_status", call.status, ko).label} · {call.initiatorLabel}
                </p>
                <AdminActionButton variant="danger" size="sm" disabled={sheet !== null} onClick={() => setSheet({ kind: "force_end", call })}>
                  {t("admin_cm_action_force_end")}
                </AdminActionButton>
              </div>
            ))}
            {detail.calls.length === 0 && (detail.activeCalls ?? []).length === 0 ? (
              <p className="sam-text-helper text-sam-muted">{t("admin_telring_calls_empty")}</p>
            ) : (
              <ul className="divide-y divide-sam-border-soft">
                {detail.calls.slice(0, 20).map((call) => (
                  <li key={call.id} className="flex items-start justify-between gap-3 py-2 sam-text-helper">
                    <span className="text-sam-fg">
                      {call.callerLabel} → {call.peerLabel}
                      <span className="block text-sam-muted">
                        {t("admin_telring_call_line", {
                          kind: adminChatLabel("call_kind", call.callKind, ko).label,
                          status: adminChatLabel("call_status", call.status, ko).label,
                          duration: call.durationSeconds > 0 ? formatAdminCallDuration(call.durationSeconds, ko) : "—",
                        })}
                      </span>
                    </span>
                    <span className="shrink-0 text-sam-muted">{formatDateTime(call.startedAt)}</span>
                  </li>
                ))}
              </ul>
            )}
            {detail.callAudits.length > 0 ? (
              <div className="border-t border-sam-border-soft pt-2">
                <p className="sam-text-helper font-medium text-sam-fg">{t("admin_telring_force_end_title")}</p>
                <ul className="mt-1 space-y-1">
                  {detail.callAudits.slice(0, 10).map((log) => (
                    <li key={log.id} className="sam-text-helper text-sam-muted">
                      {formatDateTime(log.createdAt)} · {log.actorLabel} · {log.reasonLabel}
                      {log.note ? ` · ${log.note}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </AdminCard>

        <AdminCard titleKey="admin_cm_ghost_audits_title">
          {(detail.actionAudits?.length ?? 0) === 0 ? (
            <p className="sam-text-helper text-sam-muted">{t("admin_telring_audit_empty")}</p>
          ) : (
            <ul className="space-y-1" data-admin-chat-room-audits>
              {(detail.actionAudits ?? []).slice(0, 20).map((row) => {
                const member = row.targetUserId ? detail.participants.find((p) => p.userId === row.targetUserId) : null;
                const result =
                  row.kind === "report_action" && row.reportResult && row.reportResult in AUDIT_REPORT_RESULT_KEY
                    ? t(AUDIT_REPORT_RESULT_KEY[row.reportResult as keyof typeof AUDIT_REPORT_RESULT_KEY])
                    : null;
                return (
                  <li key={row.id} className="sam-text-helper text-sam-fg" data-admin-chat-room-audit={row.kind}>
                    <span className="font-medium">{t(AUDIT_KIND_KEY[row.kind])}</span>
                    {result ? ` · ${result}` : ""}
                    {member ? ` · ${member.label}` : ""}
                    {" · "}
                    {formatDateTime(row.createdAt)}
                    {row.actorId ? (
                      <>
                        {" · "}
                        <AdminTechId id={row.actorId} />
                      </>
                    ) : null}
                    {row.reason ? ` · ${row.reason}` : ""}
                  </li>
                );
              })}
            </ul>
          )}
        </AdminCard>
      </div>

      <AdminCard titleKey="admin_telring_reports_title">
        <div className="space-y-2">
          {detail.reports.length === 0 ? (
            <p className="sam-text-helper text-sam-muted">{t("admin_cm_empty_room_reports")}</p>
          ) : (
            detail.reports.map((report) => (
              <div key={report.id} className="flex items-start justify-between gap-3 rounded-ui-rect border border-sam-border-soft px-3 py-3">
                <div>
                  <p className="sam-text-body font-medium text-sam-fg">
                    {adminChatLabel("report_target", report.reportType, ko).label} · {report.reporterLabel} → {report.reportedUserLabel || "—"}
                  </p>
                  <p className="mt-1 sam-text-helper text-sam-muted">
                    {adminChatLabel("report_status", report.status, ko).label} · {formatDateTime(report.createdAt)}
                  </p>
                  <p className="mt-1 sam-text-helper text-sam-fg">
                    {adminChatLabel("report_reason", report.reasonType, ko).label}
                    {report.reasonDetail ? ` · ${report.reasonDetail}` : ""}
                  </p>
                </div>
                {CM_REPORT_OPEN.has(report.status) ? (
                  <AdminActionButton variant="primary" size="sm" disabled={sheet !== null} onClick={() => setSheet({ kind: "report", report })}>
                    {t("admin_chat_report_process_cta")}
                  </AdminActionButton>
                ) : null}
              </div>
            ))
          )}
        </div>
      </AdminCard>

      {sheet?.kind === "unlock" ? (
        <AdminChatContentUnlockSheet roomLabel={roomLabel} onUnlock={unlockContent} onClose={() => setSheet(null)} />
      ) : null}
      {sheet?.kind === "room" ? (
        <AdminChatRoomActionSheet
          roomId={room.id}
          roomLabel={roomLabel}
          currentStatus={isDeleted ? "deleted" : room.roomStatus}
          isReadonly={room.isReadonly}
          action={sheet.action}
          onClose={() => setSheet(null)}
          onSettled={(kind) => onSheetSettled(kind)}
        />
      ) : null}
      {sheet?.kind === "edit_group" ? (
        <AdminChatGroupEditSheet
          roomId={room.id}
          initial={{ title: room.title, notice: room.noticeText ?? "", summary: room.summary ?? "" }}
          before={{ title: room.titleRaw ?? "", notice: room.noticeText ?? "", summary: room.summary ?? "" }}
          onClose={() => setSheet(null)}
          onSettled={(kind) => onSheetSettled(kind)}
        />
      ) : null}
      {sheet?.kind === "kick" ? (
        <AdminChatKickSheet
          roomId={room.id}
          roomLabel={roomLabel}
          member={{ userId: sheet.member.userId, label: sheet.member.label }}
          onClose={() => setSheet(null)}
          onSettled={(kind) => onSheetSettled(kind)}
        />
      ) : null}
      {sheet?.kind === "ban" ? (
        <AdminChatBanSheet
          member={{ userId: sheet.member.userId, label: sheet.member.label }}
          onClose={() => setSheet(null)}
          onSettled={(kind) => onSheetSettled(kind)}
        />
      ) : null}
      {sheet?.kind === "ban_lift" && sheet.member.chatBan ? (
        <AdminChatBanLiftSheet
          sanctionId={sheet.member.chatBan.id}
          memberLabel={sheet.member.label}
          untilLabel={sheet.member.chatBan.endAt ? formatDateTime(sheet.member.chatBan.endAt) : t("admin_telring_s9_period_forever")}
          onClose={() => setSheet(null)}
          onSettled={(kind) => onSheetSettled(kind)}
        />
      ) : null}
      {sheet?.kind === "message" ? (
        <AdminChatMessageHideSheet
          roomId={room.id}
          messageId={sheet.message.id}
          senderLabel={sheet.message.senderLabel}
          createdAt={sheet.message.createdAt}
          preview={sheet.message.display?.text || sheet.message.content}
          hidden={sheet.hidden}
          onClose={() => setSheet(null)}
          onSettled={(kind) => {
            if (kind === "done") patchOlder(sheet.message.id, { isHiddenByAdmin: sheet.hidden });
            onSheetSettled(kind);
          }}
        />
      ) : null}
      {sheet?.kind === "force_end" ? (
        <AdminChatForceEndSheet
          sessionId={sheet.call.id}
          callLabel={`${sheet.call.sessionMode === "group" ? t("admin_cm_call_group") : t("admin_cm_call_direct")} · ${adminChatLabel("call_kind", sheet.call.callKind, ko).label}`}
          initiatorLabel={sheet.call.initiatorLabel}
          participantsLabel={t("admin_cm_common_participants_joined", {
            joined: sheet.call.joinedCount,
            invited: sheet.call.invitedCount,
            total: sheet.call.participantCount,
          })}
          startedAt={sheet.call.startedAt}
          onClose={() => setSheet(null)}
          onSettled={(kind) => onSheetSettled(kind)}
        />
      ) : null}
      {sheet?.kind === "report" ? (
        <AdminChatReportSheet
          report={cmReportSheetInput(
            sheet.report,
            adminChatLabel("report_reason", sheet.report.reasonType, ko).label,
            sheet.report.reportedUserId ? adminUserDetailHref(sheet.report.reportedUserId, returnCtx.here) : null,
            isMoim,
            chatDomain
          )}
          onClose={() => setSheet(null)}
          onSettled={(kind) => onSheetSettled(kind, { reportQueue: true })}
        />
      ) : null}
    </div>
  );
}

const POST_STATUS_KEY: Record<string, MessageKey> = {
  active: "admin_trade_post_status_active",
  reserved: "admin_trade_post_status_reserved",
  sold: "admin_trade_post_status_sold",
  hidden: "admin_trade_post_status_hidden",
};

const DL = "grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-2 sam-text-body";

/** 방·거래·주문 정보 카드 — 방 소개 JSON 원문 대신 실제 데이터 (설계 §3-6). */
function InfoCard({ detail, chatDomain, here }: { detail: Detail; chatDomain: string; here: string | null }) {
  const { t, formatDateTime } = useCmAdminLabels();
  const { language } = useI18n();
  const ko = language !== "en";
  const room = detail.room;
  const info = detail.domainInfo;
  const [copied, setCopied] = useState<string | null>(null);
  const roomIdRow = (
    <>
      <dt className="text-sam-muted">{t("admin_telring_room_id")}</dt>
      <dd className="break-all font-mono sam-text-helper">{room.id}</dd>
    </>
  );

  if (info?.kind === "trade") {
    return (
      <AdminCard titleKey="admin_telring_card_trade_info">
        <dl className={DL} data-admin-chat-room-domain="trade">
          <dt className="text-sam-muted">{t("admin_telring_trade_product")}</dt>
          <dd className="min-w-0">
            {info.postId ? (
              <Link href={`/admin/products/${encodeURIComponent(info.postId)}`} className="text-signature underline">
                {info.title || info.postId}
              </Link>
            ) : (
              info.title || "—"
            )}
          </dd>
          <dt className="text-sam-muted">{t("admin_telring_trade_price_php")}</dt>
          <dd>{info.price != null && Number.isFinite(info.price) ? formatAdminNumber(Math.round(info.price)) : "—"}</dd>
          <dt className="text-sam-muted">{t("admin_telring_trade_item_state")}</dt>
          <dd>{POST_STATUS_KEY[info.postStatus] ? t(POST_STATUS_KEY[info.postStatus]) : "—"}</dd>
          <dt className="text-sam-muted">{t("admin_telring_trade_flow")}</dt>
          <dd>{info.flow ? adminStatusLabelText(TRADE_FLOW_STATUS_NAMESPACE, info.flow, ko) : "—"}</dd>
          <dt className="text-sam-muted">{t("admin_telring_links")}</dt>
          <dd className="flex flex-wrap gap-3">
            {info.postId ? (
              <>
                <Link href={`/admin/products/${encodeURIComponent(info.postId)}`} className="text-signature underline">
                  {t("admin_telring_link_product")}
                </Link>
                <Link href={adminTradeFlowHref(info.postId, here)} className="text-signature underline">
                  {t("admin_telring_link_trade_flow")}
                </Link>
                <a href={publicTradePostPath(info.postId)} target="_blank" rel="noopener noreferrer" className="text-signature underline">
                  {t("admin_chat_link_public_post")}
                </a>
              </>
            ) : (
              "—"
            )}
          </dd>
          {roomIdRow}
        </dl>
      </AdminCard>
    );
  }

  if (info?.kind === "store_order") {
    const paths = adminStoreOrderAppPaths(info.orderId);
    const fulfillment =
      info.fulfillmentType === "pickup" ? t("admin_do_order_type_pickup") : info.fulfillmentType ? t("admin_do_order_type_delivery") : "—";
    const copy = (key: string, path: string) => {
      void navigator.clipboard?.writeText(path).then(
        () => setCopied(key),
        () => setCopied(null)
      );
    };
    return (
      <AdminCard titleKey="admin_telring_card_order_info">
        <dl className={DL} data-admin-chat-room-domain="store_order">
          <dt className="text-sam-muted">{t("admin_telring_order_store")}</dt>
          <dd>{info.storeName || "—"}</dd>
          <dt className="text-sam-muted">{t("admin_telring_order_no")}</dt>
          <dd>
            <Link href={adminStoreOrderDetailHref(info.orderId, here)} className="text-signature underline">
              {info.orderNo || info.orderId}
            </Link>
          </dd>
          <dt className="text-sam-muted">{t("admin_telring_order_status")}</dt>
          <dd>{adminStatusLabel("store_order", info.orderStatus, ko).label}</dd>
          <dt className="text-sam-muted">{t("admin_telring_order_amount")}</dt>
          <dd>{info.amount != null && Number.isFinite(info.amount) ? formatAdminNumber(Math.round(info.amount)) : "—"}</dd>
          <dt className="text-sam-muted">{t("admin_telring_order_fulfillment")}</dt>
          <dd>{fulfillment}</dd>
          <dt className="text-sam-muted">{t("admin_telring_links")}</dt>
          <dd className="flex flex-wrap gap-3">
            <Link href={adminStoreOrderDetailHref(info.orderId, here)} className="text-signature underline">
              {t("admin_chat_r1b_link_order")}
            </Link>
            <Link href={adminStoreOrderChatHref(info.orderId, here)} className="text-signature underline">
              {t("admin_chat_r1b_link_order_chat")}
            </Link>
          </dd>
          <dt className="text-sam-muted">{t("admin_chat_app_paths_notice")}</dt>
          <dd className="space-y-1">
            {(
              [
                ["owner", t("admin_chat_app_path_owner"), paths.owner],
                ["buyer", t("admin_chat_app_path_buyer"), paths.buyer],
              ] as const
            ).map(([key, label, path]) => (
              <div key={key} className="flex flex-wrap items-center gap-2 sam-text-helper">
                <span className="text-sam-muted">{label}</span>
                <AdminActionButton variant="ghost" size="sm" onClick={() => copy(key, path)}>
                  {copied === key ? t("admin_chat_copied") : t("admin_chat_copy")}
                </AdminActionButton>
              </div>
            ))}
          </dd>
          {roomIdRow}
        </dl>
      </AdminCard>
    );
  }

  // 배달 주문 방인데 연결된 주문 기록이 없음(서버 조회 성공 + 0건) — 일반 방처럼 보이지 않게 「연결된 주문 없음」
  if (info?.kind === "store_order_missing") {
    return (
      <AdminCard titleKey="admin_telring_card_order_info">
        <dl className={DL} data-admin-chat-room-domain="store_order" data-admin-chat-room-order-missing>
          <dt className="text-sam-muted">{t("admin_telring_order_no")}</dt>
          <dd>
            <span className="font-medium text-sam-warning">{t("admin_telring_order_not_linked")}</span>
            <p className="mt-1 sam-text-helper text-sam-muted">{t("admin_telring_order_not_linked_hint")}</p>
          </dd>
          <dt className="text-sam-muted">{t("admin_telring_room_created_at")}</dt>
          <dd>{room.createdAt ? formatDateTime(room.createdAt) : "—"}</dd>
          <dt className="text-sam-muted">{t("admin_telring_last_message")}</dt>
          <dd>{room.lastMessageAt ? formatDateTime(room.lastMessageAt) : "—"}</dd>
          {roomIdRow}
        </dl>
      </AdminCard>
    );
  }

  // 일반 1:1 · 그룹 (거래 정보를 읽지 못한 경우도 기본 정보)
  const isGroup = room.roomType === "private_group" || room.roomType === "open_group";
  const kind =
    room.roomType === "private_group"
      ? t("admin_telring_room_kind_private_group")
      : room.roomType === "open_group"
        ? room.requiresPassword
          ? t("admin_telring_room_kind_open_group_password")
          : t("admin_telring_room_kind_open_group_free")
        : t("admin_telring_room_kind_direct");
  return (
    <AdminCard titleKey="admin_cm_card_room_info">
      <dl className={DL} data-admin-chat-room-domain={chatDomain}>
        <dt className="text-sam-muted">{t("admin_telring_room_kind")}</dt>
        <dd>{kind}</dd>
        {isGroup ? (
          <>
            <dt className="text-sam-muted">{t("admin_telring_room_owner")}</dt>
            <dd>{room.ownerLabel}</dd>
            <dt className="text-sam-muted">{t("admin_telring_room_members")}</dt>
            <dd>
              {room.memberLimit
                ? t("admin_telring_members_count", { count: room.memberCount, limit: room.memberLimit })
                : t("admin_telring_members_count_nolimit", { count: room.memberCount })}
            </dd>
            <dt className="text-sam-muted">{t("admin_cm_label_readonly")}</dt>
            <dd>{room.isReadonly ? t("admin_telring_on") : t("admin_telring_off")}</dd>
            {room.noticeText ? (
              <>
                <dt className="text-sam-muted">{t("admin_telring_s7_notice")}</dt>
                <dd className="whitespace-pre-wrap">{room.noticeText}</dd>
              </>
            ) : null}
            {room.summary ? (
              <>
                <dt className="text-sam-muted">{t("admin_telring_s7_summary")}</dt>
                <dd className="whitespace-pre-wrap">{room.summary}</dd>
              </>
            ) : null}
          </>
        ) : null}
        <dt className="text-sam-muted">{t("admin_telring_room_created_at")}</dt>
        <dd>{room.createdAt ? formatDateTime(room.createdAt) : "—"}</dd>
        <dt className="text-sam-muted">{t("admin_telring_last_message")}</dt>
        <dd>{room.lastMessageAt ? formatDateTime(room.lastMessageAt) : "—"}</dd>
        {roomIdRow}
      </dl>
    </AdminCard>
  );
}

/** 운영 열람·조치 기록 종류 → 문구 (최종 감사 A1) */
const AUDIT_KIND_KEY: Record<AdminRoomAuditKind, MessageKey> = {
  ghost_enter: "admin_cm_ghost_action_enter",
  ghost_exit: "admin_cm_ghost_action_exit",
  content_view: "admin_telring_audit_view",
  block_room: "admin_cm_action_block_chat",
  unblock_room: "admin_cm_action_unblock_chat",
  archive_room: "admin_cm_action_archive",
  unarchive_room: "admin_cm_action_unarchive",
  readonly_on: "admin_cm_action_readonly_on",
  readonly_off: "admin_cm_action_readonly_off",
  delete_room: "admin_telring_action_delete_room",
  restore_room: "admin_telring_action_restore_room",
  edit_group: "admin_telring_action_edit_group",
  kick_member: "admin_telring_action_kick",
  memo_save: "admin_telring_memo_save",
  message_hide: "admin_telring_audit_message_hide",
  message_unhide: "admin_telring_unhide",
  report_action: "admin_telring_audit_report",
  chat_ban: "admin_telring_action_chat_ban",
  chat_ban_lift: "admin_telring_s9_lift_title",
  other: "admin_chat_audit_action_other",
};

const AUDIT_REPORT_RESULT_KEY = {
  reviewing: "admin_cm_action_reviewing",
  resolved: "admin_cm_action_resolve",
  rejected: "admin_cm_action_dismiss",
} as const satisfies Record<string, MessageKey>;

const ROOM_ACTION_LABEL: Record<AdminChatRoomAction, MessageKey> = {
  block_room: "admin_cm_action_block_chat",
  unblock_room: "admin_cm_action_unblock_chat",
  archive_room: "admin_cm_action_archive",
  unarchive_room: "admin_cm_action_unarchive",
  readonly_on: "admin_cm_action_readonly_on",
  readonly_off: "admin_cm_action_readonly_off",
  delete_room: "admin_telring_action_delete_room",
  restore_room: "admin_telring_action_restore_room",
};
