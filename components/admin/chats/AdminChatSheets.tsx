"use client";

/**
 * 채팅 Admin 조치 시트 S1~S6 (설계 §5) — 방 상세·신고 큐·통화·레거시 기록·도메인 화면이 같은 시트를 쓴다.
 * 서버 규칙(권한·사유 길이·CAS·감사)은 API 가 최종 판정한다. 시트는 입력·2단계 확인·실패 표시만 한다.
 */
import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { OverlayUi } from "@/lib/ui/dibay-overlay-contract";
import { formatAdminDateTime } from "@/components/admin/i18n/admin-date-locale";
import {
  AdminChatActionSheet,
  adminChatSheetFetch,
  type AdminChatSheetSettle,
} from "@/components/admin/chats/AdminChatActionSheet";
import {
  CHAT_ADMIN_ACTION_REASON_MIN_LENGTH,
  CHAT_ADMIN_GHOST_REASON_MIN_LENGTH,
  CHAT_ROOM_HARD_DELETE_CONFIRM_TEXT,
  CHAT_ROOM_HARD_DELETE_REASON_MIN_LENGTH,
} from "@/lib/admin/chat-admin/chat-content-access-policy";
import { adminChatLabel } from "@/lib/admin/status-labels/chat-status-labels";
import {
  COMMUNITY_MESSENGER_CALL_FORCE_END_REASONS,
  type CommunityMessengerCallForceEndReasonCode,
} from "@/lib/admin-community-messenger/call-force-end-reasons";
import type { MessageKey } from "@/lib/i18n/messages";
import type { ChatReportSource } from "@/lib/admin/chat-admin/admin-chat-report-queue-model";
import { CHAT_BAN_PERIOD_DAYS, type ChatBanPeriod } from "@/lib/community-messenger/chat-ban/chat-ban-period";

type SettleProps = { onClose: () => void; onSettled: (kind: AdminChatSheetSettle) => void };

/* ───────────── S1 본문 열람 (고스트) ───────────── */

export function AdminChatContentUnlockSheet({
  roomLabel,
  onUnlock,
  onClose,
}: {
  roomLabel: string;
  /** 사유를 받아 상세를 다시 불러온다 (서버 GET 이 검증·감사). */
  onUnlock: (reason: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <AdminChatActionSheet
      title={t("admin_chat_s1_title")}
      rows={[{ label: t("admin_chat_sheet_target"), value: roomLabel }]}
      notice={t("admin_chat_s1_notice", { min: CHAT_ADMIN_GHOST_REASON_MIN_LENGTH })}
      reason={{ minLength: CHAT_ADMIN_GHOST_REASON_MIN_LENGTH, placeholder: t("admin_chat_r1_content_reason_placeholder") }}
      confirmLabel={t("admin_chat_r1_content_unlock_cta")}
      onSubmit={async (reason) =>
        (await onUnlock(reason)) ? { ok: true } : { ok: false, status: 403, code: "forbidden_permission" }
      }
      onClose={onClose}
      onSettled={() => onClose()}
    />
  );
}

/* ───────────── S2 방 조치 ───────────── */

export type AdminChatRoomAction =
  | "block_room"
  | "unblock_room"
  | "archive_room"
  | "unarchive_room"
  | "readonly_on"
  | "readonly_off"
  /** telRING SSOT (Owner 2026-12-02): 비공개 그룹방만 — 사용자 화면에서 숨김(복구 가능) */
  | "delete_room"
  | "restore_room";

const ROOM_ACTION_KEYS: Record<AdminChatRoomAction, { label: MessageKey; app: MessageKey; after: string }> = {
  block_room: { label: "admin_cm_action_block_chat", app: "admin_chat_s2_app_blocked", after: "blocked" },
  unblock_room: { label: "admin_cm_action_unblock_chat", app: "admin_chat_s2_app_restored", after: "active" },
  archive_room: { label: "admin_cm_action_archive", app: "admin_chat_s2_app_archived", after: "archived" },
  unarchive_room: { label: "admin_cm_action_unarchive", app: "admin_chat_s2_app_restored", after: "active" },
  readonly_on: { label: "admin_cm_action_readonly_on", app: "admin_chat_s2_app_readonly", after: "readonly" },
  readonly_off: { label: "admin_cm_action_readonly_off", app: "admin_chat_s2_app_restored", after: "active" },
  delete_room: { label: "admin_telring_action_delete_room", app: "admin_telring_s2_delete_notice", after: "deleted" },
  restore_room: { label: "admin_telring_action_restore_room", app: "admin_telring_s2_restore_notice", after: "active" },
};

export function adminChatRoomActionIsDestructive(action: AdminChatRoomAction): boolean {
  return action === "block_room" || action === "archive_room" || action === "readonly_on" || action === "delete_room";
}

export function AdminChatRoomActionSheet({
  roomId,
  roomLabel,
  currentStatus,
  isReadonly,
  action,
  onClose,
  onSettled,
}: SettleProps & {
  roomId: string;
  roomLabel: string;
  currentStatus: string;
  isReadonly: boolean;
  action: AdminChatRoomAction;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const meta = ROOM_ACTION_KEYS[action];
  const before =
    action === "restore_room" ? "deleted" : isReadonly && action.startsWith("readonly") ? "readonly" : currentStatus;
  return (
    <AdminChatActionSheet
      title={t(meta.label)}
      rows={[
        { label: t("admin_chat_sheet_target"), value: roomLabel },
        {
          label: t("admin_chat_sheet_state_change"),
          value: `${adminChatLabel("room_status", before, ko).label} → ${adminChatLabel("room_status", meta.after, ko).label}`,
        },
      ]}
      notice={t(meta.app)}
      reason={{ minLength: CHAT_ADMIN_ACTION_REASON_MIN_LENGTH }}
      destructive={adminChatRoomActionIsDestructive(action)}
      confirmLabel={t(meta.label)}
      onSubmit={(reason) =>
        adminChatSheetFetch(`/api/admin/community-messenger/rooms/${encodeURIComponent(roomId)}/action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, reason }),
        })
      }
      onClose={onClose}
      onSettled={onSettled}
    />
  );
}

/* ───────────── S3 메시지 숨김·해제 ───────────── */

export function AdminChatMessageHideSheet({
  roomId,
  messageId,
  senderLabel,
  createdAt,
  preview,
  hidden,
  onClose,
  onSettled,
}: SettleProps & {
  roomId: string;
  messageId: string;
  senderLabel: string;
  createdAt: string;
  preview: string;
  /** true = 숨김, false = 해제 */
  hidden: boolean;
}) {
  const { t, language } = useI18n();
  const label = hidden ? t("admin_cm_action_hide_message") : t("admin_cm_action_unhide_message");
  return (
    <AdminChatActionSheet
      title={label}
      rows={[
        { label: t("admin_chat_sheet_sender"), value: senderLabel || "—" },
        { label: t("admin_chat_sheet_sent_at"), value: createdAt ? formatAdminDateTime(createdAt, language) : "—" },
        { label: t("admin_chat_sheet_message"), value: preview.slice(0, 200) || "—" },
      ]}
      notice={hidden ? t("admin_chat_s3_notice_hide") : t("admin_chat_s3_notice_unhide")}
      reason={{ minLength: CHAT_ADMIN_ACTION_REASON_MIN_LENGTH }}
      destructive={hidden}
      confirmLabel={label}
      onSubmit={(reason) =>
        adminChatSheetFetch(
          `/api/admin/community-messenger/rooms/${encodeURIComponent(roomId)}/messages/${encodeURIComponent(messageId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ hidden, reason }),
          }
        )
      }
      onClose={onClose}
      onSettled={onSettled}
    />
  );
}

/* ───────────── S4 통화 강제 종료 ───────────── */

export const FORCE_END_REASON_KEYS: Record<CommunityMessengerCallForceEndReasonCode, MessageKey> = {
  policy_violation: "admin_cm_force_end_reason_policy_violation",
  abuse_report: "admin_cm_force_end_reason_abuse_report",
  spam_or_ad: "admin_cm_force_end_reason_spam_or_ad",
  safety_risk: "admin_cm_force_end_reason_safety_risk",
  user_request: "admin_cm_force_end_reason_user_request",
  other: "admin_cm_force_end_reason_other",
};

export function AdminChatForceEndSheet({
  sessionId,
  callLabel,
  initiatorLabel,
  participantsLabel,
  startedAt,
  onClose,
  onSettled,
}: SettleProps & {
  sessionId: string;
  callLabel: string;
  initiatorLabel: string;
  participantsLabel: string;
  startedAt: string;
}) {
  const { t, language } = useI18n();
  const [reasonCode, setReasonCode] = useState<CommunityMessengerCallForceEndReasonCode | "">("");
  return (
    <AdminChatActionSheet
      title={t("admin_cm_modal_force_end_title")}
      rows={[
        { label: t("admin_cm_modal_target_call"), value: callLabel },
        { label: t("admin_cm_modal_initiator"), value: initiatorLabel || "—" },
        { label: t("admin_cm_modal_participants"), value: participantsLabel },
        { label: t("admin_chat_sheet_started_at"), value: startedAt ? formatAdminDateTime(startedAt, language) : "—" },
        ...(reasonCode ? [{ label: t("admin_cm_modal_reason_code"), value: t(FORCE_END_REASON_KEYS[reasonCode]) }] : []),
      ]}
      notice={t("admin_cm_modal_force_end_warning")}
      reason={{ minLength: CHAT_ADMIN_ACTION_REASON_MIN_LENGTH, placeholder: t("admin_cm_placeholder_ops_note") }}
      ready={reasonCode !== ""}
      destructive
      confirmLabel={t("admin_cm_action_force_end_confirm")}
      onSubmit={(adminNote) =>
        adminChatSheetFetch(`/api/admin/community-messenger/calls/${encodeURIComponent(sessionId)}/action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "force_end", reasonCode, adminNote }),
        })
      }
      onClose={onClose}
      onSettled={onSettled}
    >
      <label className="block">
        <span className="sam-text-helper font-medium text-sam-fg">{t("admin_cm_modal_reason_code")}</span>
        <select
          value={reasonCode}
          onChange={(e) => setReasonCode(e.target.value as CommunityMessengerCallForceEndReasonCode | "")}
          className={`mt-1 w-full ${OverlayUi.input}`}
        >
          <option value="">{t("admin_cm_select_force_end_reason")}</option>
          {COMMUNITY_MESSENGER_CALL_FORCE_END_REASONS.map(({ code }) => (
            <option key={code} value={code}>
              {t(FORCE_END_REASON_KEYS[code])}
            </option>
          ))}
        </select>
      </label>
    </AdminChatActionSheet>
  );
}

/* ───────────── S5 신고 처리 ───────────── */

export type AdminChatReportSheetAction =
  | "reviewing"
  | "resolved"
  | "rejected"
  | "sanction_message_hide"
  | "sanction_room_block";

export type AdminChatReportSheetInput = {
  source: ChatReportSource;
  id: string;
  /** 정규화 상태 묶음 */
  bucket: "received" | "reviewing" | "resolved" | "dismissed";
  reasonLabel: string;
  detail: string;
  reporterLabel: string;
  reportedLabel: string;
  createdAt: string;
  /** CM 메시지 id (메시지 숨김 제재 가능) */
  cmMessageId: string | null;
  /** CM 방 id (방 정지 제재 가능) */
  cmRoomId: string | null;
  /** R5 D5: 모임 방이면 방 정지 제재를 고를 수 없다 (차단·보관은 모임 상태에 따라 모임 함수만 — 서버도 422) */
  cmRoomManagedByMoim?: boolean;
  reportedUserHref: string | null;
  /** telRING SSOT: 피신고 회원 id (있으면 「채팅 이용 제한」 제재를 함께 고를 수 있다) */
  reportedUserId?: string | null;
};

const REPORT_ACTION_KEYS: Record<AdminChatReportSheetAction, MessageKey> = {
  reviewing: "admin_cm_action_reviewing",
  resolved: "admin_cm_action_resolve",
  rejected: "admin_cm_action_dismiss",
  sanction_message_hide: "admin_cm_action_sanction_hide",
  sanction_room_block: "admin_cm_action_sanction_block_room",
};

const SOURCE_KEYS: Record<ChatReportSource, MessageKey> = {
  messenger: "admin_chat_report_source_messenger",
  trade_chat: "admin_chat_report_source_trade_chat",
  trade_report: "admin_chat_report_source_trade_report",
};

/** 원천·상태별 가능한 처리 (서버 `report-queue/action` 과 같은 규칙). */
export function adminChatReportActionsFor(input: AdminChatReportSheetInput): AdminChatReportSheetAction[] {
  if (input.bucket !== "received" && input.bucket !== "reviewing") return [];
  const out: AdminChatReportSheetAction[] = [];
  if (input.bucket === "received") out.push("reviewing");
  out.push("resolved", "rejected");
  if (input.cmMessageId) out.push("sanction_message_hide");
  if (input.cmRoomId && !input.cmRoomManagedByMoim) out.push("sanction_room_block");
  return out;
}

/** telRING SSOT (Owner 2026-12-02 · 시트 S5 확장): 처리 결과 1개 + 「처리 완료」일 때 함께 할 제재 여러 개 */
type ReportResult = "reviewing" | "resolved" | "rejected";

export function AdminChatReportSheet({
  report,
  onClose,
  onSettled,
}: SettleProps & { report: AdminChatReportSheetInput }) {
  const { t, language } = useI18n();
  const actions = adminChatReportActionsFor(report);
  const results = actions.filter((a): a is ReportResult => a === "reviewing" || a === "resolved" || a === "rejected");
  const [result, setResult] = useState<ReportResult | "">(results.length === 1 ? results[0] : "");
  const canHide = actions.includes("sanction_message_hide");
  const canBlock = actions.includes("sanction_room_block");
  const canBan = report.source === "messenger" && Boolean(report.reportedUserId);
  const sanctionsAllowed = result === "resolved" && (canHide || canBlock || canBan);
  const [hide, setHide] = useState(false);
  const [block, setBlock] = useState(false);
  const [ban, setBan] = useState(false);
  const [banPeriod, setBanPeriod] = useState<ChatBanPeriod>(7);
  const sanctionCount = sanctionsAllowed ? (hide && canHide ? 1 : 0) + (block && canBlock ? 1 : 0) + (ban && canBan ? 1 : 0) : 0;
  const destructive = result === "rejected" || sanctionCount > 0;
  const resultLabel = result ? t(REPORT_ACTION_KEYS[result]) : "";
  const confirmLabel = !result
    ? t("admin_chat_sheet_next")
    : sanctionCount > 0
      ? t("admin_telring_s5_confirm_with_sanctions", { action: resultLabel, count: sanctionCount })
      : resultLabel;
  const sanctionSummary = [
    sanctionsAllowed && hide && canHide ? t("admin_telring_s5_sanction_hide") : "",
    sanctionsAllowed && block && canBlock ? t("admin_cm_action_sanction_block_room") : "",
    sanctionsAllowed && ban && canBan
      ? `${t("admin_telring_action_chat_ban")} · ${banPeriod === "forever" ? t("admin_telring_s9_period_forever") : t("admin_telring_s9_period_days", { days: banPeriod })}`
      : "",
  ].filter(Boolean);
  return (
    <AdminChatActionSheet
      title={t("admin_chat_s5_title")}
      rows={[
        { label: t("admin_chat_sheet_source"), value: t(SOURCE_KEYS[report.source]) },
        { label: t("admin_chat_sheet_report_reason"), value: [report.reasonLabel, report.detail].filter(Boolean).join(" · ") || "—" },
        { label: t("admin_chat_sheet_reporter"), value: `${report.reporterLabel || "—"} → ${report.reportedLabel || "—"}` },
        { label: t("admin_chat_sheet_received_at"), value: report.createdAt ? formatAdminDateTime(report.createdAt, language) : "—" },
        ...(result ? [{ label: t("admin_telring_s5_result"), value: resultLabel }] : []),
        ...(sanctionSummary.length ? [{ label: t("admin_telring_s5_sanctions"), value: sanctionSummary.join(" · ") }] : []),
      ]}
      notice={sanctionsAllowed ? t("admin_telring_s5_footer") : undefined}
      reason={{ minLength: CHAT_ADMIN_ACTION_REASON_MIN_LENGTH }}
      ready={result !== ""}
      destructive={destructive}
      confirmLabel={confirmLabel}
      onSubmit={(reason) =>
        adminChatSheetFetch("/api/admin/chat/report-queue/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source: report.source,
            id: report.id,
            action: result,
            reason,
            ...(sanctionCount > 0
              ? {
                  sanctions: {
                    hideMessage: hide && canHide,
                    blockRoom: block && canBlock,
                    chatBan: ban && canBan ? { period: banPeriod } : null,
                  },
                }
              : {}),
          }),
        })
      }
      onClose={onClose}
      onSettled={onSettled}
    >
      <fieldset className="space-y-1" data-admin-chat-report-result>
        <legend className="sam-text-helper font-medium text-sam-fg">{t("admin_telring_s5_result")}</legend>
        {results.map((a) => (
          <label key={a} className="flex min-h-10 items-center gap-2 rounded-ui-rect border border-sam-border px-3 sam-text-body">
            <input type="radio" name="admin-chat-report-result" checked={result === a} onChange={() => setResult(a)} />
            {t(REPORT_ACTION_KEYS[a])}
          </label>
        ))}
      </fieldset>
      {canHide || canBlock || canBan ? (
        <fieldset className="space-y-1" data-admin-chat-report-sanctions disabled={result !== "resolved"}>
          <legend className="sam-text-helper font-medium text-sam-fg">{t("admin_telring_s5_sanctions")}</legend>
          <p className="sam-text-xxs text-sam-muted">{t("admin_telring_s5_sanctions_hint")}</p>
          {canHide ? (
            <label className="flex min-h-10 items-center gap-2 rounded-ui-rect border border-sam-border px-3 sam-text-body">
              <input type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
              {t("admin_telring_s5_sanction_hide")}
            </label>
          ) : null}
          {canBlock ? (
            <label className="flex min-h-10 items-center gap-2 rounded-ui-rect border border-sam-border px-3 sam-text-body">
              <input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} />
              {t("admin_telring_s5_sanction_block")}
            </label>
          ) : null}
          {canBan ? (
            <label className="flex min-h-10 flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border px-3 py-1 sam-text-body">
              <input type="checkbox" checked={ban} onChange={(e) => setBan(e.target.checked)} />
              {t("admin_telring_s5_sanction_ban", { name: report.reportedLabel || t("admin_telring_s5_reported_member") })}
              <ChatBanPeriodSelect value={banPeriod} onChange={setBanPeriod} />
            </label>
          ) : null}
        </fieldset>
      ) : null}
      {report.reportedUserHref ? (
        <a href={report.reportedUserHref} className="block sam-text-helper font-medium text-signature underline">
          {t("admin_chat_s5_member_sanction_link")}
        </a>
      ) : null}
    </AdminChatActionSheet>
  );
}

/* ───────────── S7 그룹 정보 수정 (telRING SSOT) ───────────── */

export function AdminChatGroupEditSheet({
  roomId,
  initial,
  onClose,
  onSettled,
}: SettleProps & { roomId: string; initial: { title: string; notice: string; summary: string } }) {
  const { t } = useI18n();
  const [title, setTitle] = useState(initial.title);
  const [notice, setNotice] = useState(initial.notice);
  const [summary, setSummary] = useState(initial.summary);
  const changed = title.trim() !== initial.title.trim() || notice.trim() !== initial.notice.trim() || summary.trim() !== initial.summary.trim();
  return (
    <AdminChatActionSheet
      title={t("admin_telring_s7_title")}
      rows={[
        { label: t("admin_telring_s7_name"), value: title.trim() || "—" },
        ...(notice.trim() !== initial.notice.trim() ? [{ label: t("admin_telring_s7_notice"), value: notice.trim() || "—" }] : []),
        ...(summary.trim() !== initial.summary.trim() ? [{ label: t("admin_telring_s7_summary"), value: summary.trim() || "—" }] : []),
      ]}
      notice={t("admin_telring_s7_hint")}
      reason={{ minLength: CHAT_ADMIN_ACTION_REASON_MIN_LENGTH }}
      ready={changed && title.trim().length > 0}
      confirmLabel={t("admin_telring_action_edit_group")}
      onSubmit={(reason) =>
        adminChatSheetFetch(`/api/admin/community-messenger/rooms/${encodeURIComponent(roomId)}/action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "edit_group", reason, title, notice, summary }),
        })
      }
      onClose={onClose}
      onSettled={onSettled}
    >
      <label className="block space-y-1 sam-text-helper font-medium text-sam-fg">
        {t("admin_telring_s7_name")}
        <input
          value={title}
          maxLength={120}
          onChange={(e) => setTitle(e.target.value)}
          className="h-10 w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 text-[16px] text-sam-fg"
        />
      </label>
      <label className="block space-y-1 sam-text-helper font-medium text-sam-fg">
        {t("admin_telring_s7_notice")}
        <textarea
          value={notice}
          maxLength={1000}
          rows={3}
          onChange={(e) => setNotice(e.target.value)}
          className="w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-2 text-[16px] text-sam-fg"
        />
      </label>
      <label className="block space-y-1 sam-text-helper font-medium text-sam-fg">
        {t("admin_telring_s7_summary")}
        <textarea
          value={summary}
          maxLength={500}
          rows={2}
          onChange={(e) => setSummary(e.target.value)}
          className="w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-2 text-[16px] text-sam-fg"
        />
      </label>
    </AdminChatActionSheet>
  );
}

/* ───────────── S8 그룹에서 내보내기 (telRING SSOT) ───────────── */

export function AdminChatKickSheet({
  roomId,
  roomLabel,
  member,
  onClose,
  onSettled,
}: SettleProps & { roomId: string; roomLabel: string; member: { userId: string; label: string } }) {
  const { t } = useI18n();
  return (
    <AdminChatActionSheet
      title={t("admin_telring_s8_title")}
      rows={[
        { label: t("admin_chat_sheet_target"), value: roomLabel },
        { label: t("admin_telring_sheet_target_member"), value: member.label },
      ]}
      notice={t("admin_telring_s8_notice")}
      reason={{ minLength: CHAT_ADMIN_ACTION_REASON_MIN_LENGTH }}
      destructive
      confirmLabel={t("admin_telring_action_kick")}
      onSubmit={(reason) =>
        adminChatSheetFetch(`/api/admin/community-messenger/rooms/${encodeURIComponent(roomId)}/action`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "kick_member", reason, targetUserId: member.userId }),
        })
      }
      onClose={onClose}
      onSettled={onSettled}
    />
  );
}

/* ───────────── S9 채팅 이용 제한 · 해제 (telRING SSOT) ───────────── */

function ChatBanPeriodSelect({ value, onChange }: { value: ChatBanPeriod; onChange: (v: ChatBanPeriod) => void }) {
  const { t } = useI18n();
  return (
    <select
      aria-label={t("admin_telring_s9_period")}
      value={String(value)}
      onChange={(e) => onChange(e.target.value === "forever" ? "forever" : (Number(e.target.value) as ChatBanPeriod))}
      className="h-9 rounded-ui-rect border border-sam-border bg-sam-surface px-2 text-[14px] text-sam-fg"
    >
      {CHAT_BAN_PERIOD_DAYS.map((d) => (
        <option key={d} value={d}>
          {t("admin_telring_s9_period_days", { days: d })}
        </option>
      ))}
      <option value="forever">{t("admin_telring_s9_period_forever")}</option>
    </select>
  );
}

export function AdminChatBanSheet({
  member,
  sourceReport,
  onClose,
  onSettled,
}: SettleProps & {
  member: { userId: string; label: string };
  sourceReport?: { id: string; kind: "messenger" | "trade_chat" | "trade_report" } | null;
}) {
  const { t } = useI18n();
  const [period, setPeriod] = useState<ChatBanPeriod>(7);
  return (
    <AdminChatActionSheet
      title={t("admin_telring_s9_title")}
      rows={[
        { label: t("admin_telring_s9_target"), value: member.label },
        {
          label: t("admin_telring_s9_period"),
          value: period === "forever" ? t("admin_telring_s9_period_forever") : t("admin_telring_s9_period_days", { days: period }),
        },
      ]}
      notice={t("admin_telring_s9_notice")}
      reason={{ minLength: CHAT_ADMIN_ACTION_REASON_MIN_LENGTH }}
      destructive
      confirmLabel={t("admin_telring_action_chat_ban")}
      onSubmit={(reason) =>
        adminChatSheetFetch("/api/admin/chat/restrictions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: member.userId, period, reason, sourceReport: sourceReport ?? null }),
        })
      }
      onClose={onClose}
      onSettled={onSettled}
    >
      <label className="flex items-center gap-2 sam-text-helper font-medium text-sam-fg">
        {t("admin_telring_s9_period")}
        <ChatBanPeriodSelect value={period} onChange={setPeriod} />
      </label>
    </AdminChatActionSheet>
  );
}

export function AdminChatBanLiftSheet({
  sanctionId,
  memberLabel,
  untilLabel,
  onClose,
  onSettled,
}: SettleProps & { sanctionId: string; memberLabel: string; untilLabel: string }) {
  const { t } = useI18n();
  return (
    <AdminChatActionSheet
      title={t("admin_telring_s9_lift_title")}
      rows={[
        { label: t("admin_telring_s9_target"), value: memberLabel },
        { label: t("admin_telring_restrictions_col_until"), value: untilLabel },
      ]}
      notice={t("admin_telring_s9_lift_notice")}
      reason={{ minLength: CHAT_ADMIN_ACTION_REASON_MIN_LENGTH }}
      confirmLabel={t("admin_telring_action_chat_ban_lift")}
      onSubmit={(reason) =>
        adminChatSheetFetch(`/api/admin/chat/restrictions/${encodeURIComponent(sanctionId)}/lift`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason }),
        })
      }
      onClose={onClose}
      onSettled={onSettled}
    />
  );
}

/* ───────────── S6 영구 삭제 (레거시 전용 방 · super_admin) ───────────── */

export function AdminChatHardDeleteSheet({
  items,
  evidenceNote,
  onClose,
  onSettled,
}: SettleProps & {
  items: Array<{ id: string; storage: "chat_rooms" | "product_chats"; label: string }>;
  evidenceNote?: string;
}) {
  const { t } = useI18n();
  return (
    <AdminChatActionSheet
      title={t("admin_chat_s6_title")}
      rows={[
        { label: t("admin_chat_sheet_target"), value: items.map((i) => i.label).join(", ") },
        { label: t("admin_chat_s6_count"), value: String(items.length) },
      ]}
      notice={evidenceNote ?? t("admin_chat_s6_notice")}
      reason={{ minLength: CHAT_ROOM_HARD_DELETE_REASON_MIN_LENGTH }}
      retypeValue={CHAT_ROOM_HARD_DELETE_CONFIRM_TEXT}
      ready={items.length > 0}
      destructive
      confirmLabel={t("admin_chat_s6_confirm")}
      onSubmit={async (reason) => {
        // 200 이면 성공 — 증거 연결로 제외된 방(evidence_preserved)은 서버가 건너뛰고 감사에 남긴다.
        const res = await fetch("/api/admin/chat/rooms/bulk-delete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: items.map(({ id, storage }) => ({ id, storage })),
            reason,
            confirmText: CHAT_ROOM_HARD_DELETE_CONFIRM_TEXT,
          }),
        }).catch(() => null);
        if (!res) return { ok: false, status: 0, code: "network_error" };
        if (res.ok) return { ok: true };
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        return { ok: false, status: res.status, code: json.error || `http_${res.status}` };
      }}
      onClose={onClose}
      onSettled={onSettled}
    />
  );
}
