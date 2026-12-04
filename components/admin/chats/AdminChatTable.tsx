"use client";

import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminDateTime } from "@/components/admin/i18n/admin-date-locale";
import type { AdminChatRoom } from "@/lib/types/admin-chat";
import { useAdminLocationReturnTo } from "./use-admin-location-return-to";
import { withAdminReturnTo } from "@/lib/admin/admin-operation-return-context";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";

interface AdminChatTableProps {
  rooms: AdminChatRoom[];
  selectedIds: ReadonlySet<string>;
  focusedRoomId?: string | null;
  onToggleRow: (roomId: string, checked: boolean) => void;
  onToggleAllVisible: (checked: boolean) => void;
  /** 목록 URL (검색·필터·페이지 포함) — 상세 링크 `returnTo`. 없으면 현재 위치. */
  returnTo?: string | null;
}

export function AdminChatTable({
  rooms,
  selectedIds,
  focusedRoomId = null,
  onToggleRow,
  onToggleAllVisible,
  returnTo = null,
}: AdminChatTableProps) {
  const { t, language } = useI18n();
  const visibleIds = rooms.map((r) => r.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const someVisibleSelected = visibleIds.some((id) => selectedIds.has(id));
  const selectAllRef = useRef<HTMLInputElement>(null);
  const { here: locationHere } = useAdminLocationReturnTo();
  const here = returnTo ?? locationHere;

  useEffect(() => {
    const el = selectAllRef.current;
    if (el) {
      el.indeterminate = someVisibleSelected && !allVisibleSelected;
    }
  }, [someVisibleSelected, allVisibleSelected]);

  // telRING SSOT (Owner 2026-12-02 · 시안 「옛 채팅 기록」): 종류·상품·판매자·구매자·최근 메시지 시각·신고·상세만.
  // 영어 머리글·회원 ID 앞자리·상태·「차단」 열·본문 미리보기 제거 (옛 기록은 조치할 수 없고 본문은 상세에서만).
  return (
    <AdminManagementTableViewport>
      <table className="w-full min-w-[760px] border-collapse sam-text-body" data-admin-legacy-chat-table>
        <thead>
          <tr className="border-b border-sam-border bg-sam-app text-xs text-sam-muted">
            <th className="w-10 px-2 py-2.5 text-center font-medium">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allVisibleSelected}
                onChange={(e) => onToggleAllVisible(e.target.checked)}
                className="rounded border-sam-border"
                title={t("admin_chat_select_all_visible")}
                aria-label={t("admin_chat_select_all_visible")}
              />
            </th>
            <th className="px-3 py-2.5 text-left font-medium">{t("admin_telring_legacy_kind")}</th>
            <th className="px-3 py-2.5 text-left font-medium">{t("admin_chat_product_title")}</th>
            <th className="px-3 py-2.5 text-left font-medium">{t("admin_chat_seller")}</th>
            <th className="px-3 py-2.5 text-left font-medium">{t("admin_chat_buyer")}</th>
            <th className="px-3 py-2.5 text-left font-medium">{t("admin_chat_last_time")}</th>
            <th className="px-3 py-2.5 text-center font-medium">{t("admin_chat_report")}</th>
            <th className="px-3 py-2.5 text-right font-medium">{t("admin_chat_detail_link")}</th>
          </tr>
        </thead>
        <tbody>
          {rooms.map((r) => {
            const trade = !r.roomType || r.roomType === "item_trade";
            return (
              <tr
                key={r.id}
                data-focused-room={focusedRoomId === r.id ? "1" : undefined}
                className={`border-b border-sam-border-soft hover:bg-sam-app ${
                  focusedRoomId === r.id ? "bg-signature/10 ring-1 ring-inset ring-signature/40" : ""
                }`}
              >
                <td className="px-2 py-2.5 text-center">
                  <input
                    type="checkbox"
                    checked={selectedIds.has(r.id)}
                    onChange={(e) => onToggleRow(r.id, e.target.checked)}
                    className="rounded border-sam-border"
                    aria-label={t("admin_chat_select_row", { id: formatAdminShortId(r.id) })}
                  />
                </td>
                <td className="whitespace-nowrap px-3 py-2.5 text-sam-fg">
                  {trade ? t("admin_telring_legacy_kind_trade") : t("admin_telring_legacy_kind_general")}
                </td>
                <td className="max-w-[180px] truncate px-3 py-2.5 text-sam-fg">
                  {r.productId ? (
                    <Link href={`/admin/products/${encodeURIComponent(r.productId)}`} className="text-signature hover:underline">
                      {r.productTitle || r.productId}
                    </Link>
                  ) : trade ? (
                    r.productTitle || "—"
                  ) : (
                    "—"
                  )}
                </td>
                <td className="max-w-[120px] truncate px-3 py-2.5 text-sam-fg">{r.sellerNickname || "—"}</td>
                <td className="max-w-[120px] truncate px-3 py-2.5 text-sam-fg">{r.buyerNickname || "—"}</td>
                <td className="whitespace-nowrap px-3 py-2.5 sam-text-body-secondary text-sam-muted">
                  {formatAdminDateTime(r.lastMessageAt, language)}
                </td>
                <td className="px-3 py-2.5 text-center sam-text-body-secondary">
                  {r.reportCount > 0 ? (
                    <span className="rounded bg-sam-warning-soft px-1.5 py-0.5 text-sam-warning">
                      {t("admin_chat_table_report_count", { count: r.reportCount })}
                    </span>
                  ) : (
                    <span className="text-sam-meta">—</span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-right">
                  <Link
                    href={withAdminReturnTo(`/admin/chats/${encodeURIComponent(r.id)}`, here)}
                    className="sam-text-body-secondary font-medium text-signature hover:underline"
                  >
                    {t("admin_chat_detail_link")}
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </AdminManagementTableViewport>
  );
}
