"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { adminChatLabel } from "@/lib/admin/status-labels/chat-status-labels";
import {
  ROOM_STATUS_OPTIONS,
  type AdminChatFilters,
  type RoomStatus,
} from "@/lib/admin-chats/admin-chat-utils";

interface AdminChatFilterBarProps {
  filters: AdminChatFilters;
  searchQuery: string;
  onFiltersChange: (f: AdminChatFilters) => void;
  onSearchChange: (q: string) => void;
  /**
   * telRING SSOT (2026-12-02 · 시안 「옛 채팅 기록」): 있으면 상태·신고 필터 대신 「종류(전체·거래·일반)」 하나 —
   * 옛 기록은 조치할 수 없어 상태 필터가 의미 없다.
   */
  legacyKind?: { value: "" | "trade" | "general"; onChange: (v: "" | "trade" | "general") => void };
}

/**
 * 거래 채팅 목록 필터 — 상태 · 신고 · 검색 (URL 상태는 상위 화면이 소유).
 * C-10: 거래 화면에 의미 없던 「채팅 타입」 선택(레거시 커뮤니티·모임·비즈 값)은 제거.
 */
export function AdminChatFilterBar({
  filters,
  searchQuery,
  onFiltersChange,
  onSearchChange,
  legacyKind,
}: AdminChatFilterBarProps) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [draft, setDraft] = useState(searchQuery);
  useEffect(() => {
    setDraft(searchQuery);
  }, [searchQuery]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSearchChange(draft);
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2" data-admin-list-filters="trade-chats">
      {legacyKind ? (
        <select
          aria-label={t("admin_telring_legacy_kind")}
          value={legacyKind.value}
          onChange={(e) => legacyKind.onChange(e.target.value as "" | "trade" | "general")}
          className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body text-sam-fg"
        >
          <option value="">{t("admin_telring_restrictions_filter_all")}</option>
          <option value="trade">{t("admin_telring_legacy_kind_trade")}</option>
          <option value="general">{t("admin_telring_legacy_kind_general")}</option>
        </select>
      ) : null}
      {legacyKind ? null : (
      <select
        value={filters.roomStatus}
        onChange={(e) =>
          onFiltersChange({
            ...filters,
            roomStatus: e.target.value as RoomStatus | "",
          })
        }
        className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body text-sam-fg"
      >
        {ROOM_STATUS_OPTIONS.map((o) => (
          <option key={o.value || "all"} value={o.value}>
            {o.value ? adminChatLabel("room_status", o.value, ko).label : t("admin_chat_rooms_filter_status_all")}
          </option>
        ))}
      </select>
      )}
      {legacyKind ? null : (
        <label className="flex cursor-pointer items-center gap-2 sam-text-body text-sam-fg">
          <input
            type="checkbox"
            checked={filters.reportedOnly}
            onChange={(e) => onFiltersChange({ ...filters, reportedOnly: e.target.checked })}
            className="rounded border-sam-border"
          />
          {t("admin_chat_reported_only")}
        </label>
      )}
      <input
        type="text"
        placeholder={t("admin_chat_search_placeholder")}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        className="min-w-[200px] rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body text-sam-fg placeholder:text-sam-meta"
      />
      <AdminActionButton type="submit" variant="primary">
        {t("admin_chat_list_search")}
      </AdminActionButton>
    </form>
  );
}
