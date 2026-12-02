"use client";

/**
 * telRING 채팅 이용 제한 시트 S9 (Owner 2026-12-02 · 설계 §6-4) — 방 상세·채팅 이용 제한 화면 전용.
 * 신고 큐(마켓 › 거래 신고 탭에도 들어감)가 이 파일을 import 하지 않도록 `AdminChatSheets` 와 분리 —
 * `/api/admin/chat/restrictions` 는 `chats` 권한 화면에서만 부른다 (메뉴 leaf API 가드 계약).
 */
import { useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminChatActionSheet, adminChatSheetFetch, type AdminChatSheetSettle } from "@/components/admin/chats/AdminChatActionSheet";
import { ChatBanPeriodSelect } from "@/components/admin/chats/AdminChatSheets";
import { CHAT_ADMIN_ACTION_REASON_MIN_LENGTH } from "@/lib/admin/chat-admin/chat-content-access-policy";
import type { ChatBanPeriod } from "@/lib/community-messenger/chat-ban/chat-ban-period";

type SettleProps = { onClose: () => void; onSettled: (kind: AdminChatSheetSettle) => void };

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
          confirmOnly: true,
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

