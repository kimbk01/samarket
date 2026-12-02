"use client";

import { useMemo, useState, useEffect, useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  fetchAdminChatRoomsApi,
  fetchAdminChatRoomsListApi,
} from "@/lib/admin-chats/fetchAdminChatRoomsApi";
import {
  filterAndSortChatRooms,
  type AdminChatFilters,
} from "@/lib/admin-chats/admin-chat-utils";
import type { AdminChatRoom } from "@/lib/types/admin-chat";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { currentAdminListHref } from "@/lib/admin/chat-admin/admin-chat-list-url-state";
import { AdminChatFilterBar } from "./AdminChatFilterBar";
import { AdminChatTable } from "./AdminChatTable";
import { AdminChatHardDeleteSheet } from "./AdminChatSheets";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";

/** C-11 — 목록 페이지 크기 (URL `page`). 서버 원장 상한 안에서 화면 페이지를 나눈다. */
const TRADE_LIST_PAGE_SIZE = 50;

type AdminMergeSource = "chat_rooms" | "product_chats";
type TaggedAdminRoom = AdminChatRoom & { _mergeSource: AdminMergeSource };

/** 거래채팅: 동일 글·동일 판매자·동일 구매자면 한 건으로 본다 (레거시 product_chats vs 통합 chat_rooms 이중 기록 방지) */
function itemTradeTripleKey(r: AdminChatRoom): string | null {
  const pid = (r.productId ?? "").trim();
  const sid = (r.sellerId ?? "").trim();
  const bid = (r.buyerId ?? "").trim();
  if (!pid || !sid || !bid) return null;
  return `${pid}\u0001${sid}\u0001${bid}`;
}

function isItemTradeAdminRoom(r: AdminChatRoom): boolean {
  return r.roomType === "item_trade" || Boolean(itemTradeTripleKey(r));
}

/**
 * Cut A / S5 — Trade OPS_CHAT authority = product_chats.
 * When the same listing×seller×buyer exists in both stores, prefer product_chats;
 * chat_rooms is fallback only (CM trade room chrome / messenger).
 */
function pickPreferredAdminRoom(a: TaggedAdminRoom, b: TaggedAdminRoom): TaggedAdminRoom {
  const rank = (s: AdminMergeSource) => (s === "product_chats" ? 2 : 1);
  if (rank(a._mergeSource) !== rank(b._mergeSource)) {
    return rank(a._mergeSource) > rank(b._mergeSource) ? a : b;
  }
  const ta = new Date(a.lastMessageAt).getTime();
  const tb = new Date(b.lastMessageAt).getTime();
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) {
    return ta >= tb ? a : b;
  }
  return (a.messageCount ?? 0) >= (b.messageCount ?? 0) ? a : b;
}

function mergeChatRoomsForAdmin(
  fromProductChats: AdminChatRoom[],
  fromChatRooms: AdminChatRoom[]
): AdminChatRoom[] {
  const tagged: TaggedAdminRoom[] = [
    ...fromChatRooms.map((r) => ({
      ...r,
      adminChatStorage: "chat_rooms" as const,
      _mergeSource: "chat_rooms" as const,
    })),
    ...fromProductChats.map((r) => ({
      ...r,
      adminChatStorage: "product_chats" as const,
      _mergeSource: "product_chats" as const,
    })),
  ];

  const byTradeKey = new Map<string, TaggedAdminRoom>();
  const byOtherId = new Map<string, TaggedAdminRoom>();

  for (const row of tagged) {
    if (isItemTradeAdminRoom(row)) {
      const k = itemTradeTripleKey(row);
      if (k) {
        const prev = byTradeKey.get(k);
        byTradeKey.set(k, prev ? pickPreferredAdminRoom(prev, row) : row);
        continue;
      }
    }
    const prev = byOtherId.get(row.id);
    byOtherId.set(row.id, prev ? pickPreferredAdminRoom(prev, row) : row);
  }

  const untag = ({ _mergeSource, ...r }: TaggedAdminRoom): AdminChatRoom => r;

  return [...byTradeKey.values(), ...byOtherId.values()].map(untag);
}

function storageForBulkDelete(r: AdminChatRoom): "chat_rooms" | "product_chats" {
  if (r.adminChatStorage === "product_chats") return "product_chats";
  return "chat_rooms";
}

/**
 * `trade_legacy` = 앱 채팅방(CM)이 없는 과거 거래·일반 채팅 — 읽기 전용 기록 (설계 §3-6).
 * 최종 감사 C7 (2026-12-02): 이 화면은 옛 채팅 기록(`/admin/chats/trade-legacy`)에서만 쓰여 다른 모드(전체·거래·신고·업체·커뮤니티·모임)
 * 분기·일괄 운영 종료·상품 딥링크를 지웠다 (해당 메뉴는 telRING 채팅방 목록으로 옮겨짐).
 */
export type ChatListMode = "trade_legacy";

const DEFAULT_FILTERS: AdminChatFilters = {
  roomStatus: "",
  roomType: "",
  reportedOnly: false,
  sortKey: "lastMessage",
};


interface AdminChatListPageProps {
  mode?: ChatListMode;
}

export function AdminChatListPage(_props: AdminChatListPageProps) {
  const { t, safeT, language } = useI18n();
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? "/admin/chats/trade";
  const spKey = searchParams?.toString() ?? "";
  const returnTo = currentAdminListHref(pathname, spKey ? `?${spKey}` : "");
  /** C-11 — 검색·필터·페이지는 URL 이 원본 (상세 → 뒤로/returnTo 복귀 시 유지). */
  const urlStatus = (searchParams.get("status") ?? "").trim();
  const urlReported = searchParams.get("reported") === "1";
  const searchQuery = (searchParams.get("q") ?? "").trim();
  const legacyKindRaw = (searchParams.get("kind") ?? "").trim();
  const legacyKind: "" | "trade" | "general" = legacyKindRaw === "trade" || legacyKindRaw === "general" ? legacyKindRaw : "";
  const page = Math.max(1, Math.floor(Number(searchParams.get("page")) || 1));
  const filters = useMemo<AdminChatFilters>(() => {
    const roomStatus = (["active", "blocked", "reported", "archived"] as const).find((v) => v === urlStatus) ?? "";
    return { ...DEFAULT_FILTERS, roomStatus, reportedOnly: urlReported };
  }, [urlStatus, urlReported]);
  const updateUrl = useCallback(
    (patch: Record<string, string | null>) => {
      const sp = new URLSearchParams(spKey);
      for (const [k, v] of Object.entries(patch)) {
        if (v) sp.set(k, v);
        else sp.delete(k);
      }
      if (!("page" in patch)) sp.delete("page");
      const qs = sp.toString();
      router.replace(`${pathname}${qs ? `?${qs}` : ""}`, { scroll: false });
    },
    [pathname, router, spKey]
  );
  const setFilters = useCallback(
    (f: AdminChatFilters) =>
      updateUrl({ status: f.roomStatus || null, reported: f.reportedOnly ? "1" : null }),
    [updateUrl]
  );
  const setSearchQuery = useCallback((q: string) => updateUrl({ q: q.trim() || null }), [updateUrl]);
  const [rooms, setRooms] = useState<AdminChatRoom[]>([]);
  const [loading, setLoading] = useState(true);
  /** ADMIN-07 — fetch failure must not render as “no chats”. */
  const [loadFailed, setLoadFailed] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);


  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadFailed(false);

    const settleRooms = async (
      p: Promise<AdminChatRoom[]>
    ): Promise<{ ok: boolean; rows: AdminChatRoom[] }> => {
      try {
        return { ok: true, rows: await p };
      } catch {
        return { ok: false, rows: [] };
      }
    };

    const load = async () => {
      // 설계 §3-6: 서버 단일 판정(`/api/admin/chats/trade-legacy`)의 방만 — 안내 줄 건수와 같은 기준.
      const [a, b, legacy, gen1, gen2] = await Promise.all([
        settleRooms(fetchAdminChatRoomsApi({ legacyOnly: true })),
        settleRooms(fetchAdminChatRoomsListApi({ roomType: "item_trade", legacyOnly: true })),
        fetch("/api/admin/chats/trade-legacy", { cache: "no-store" })
          .then((r) => r.json())
          .catch(() => null) as Promise<{ ok?: boolean; productChatIds?: string[]; chatRoomIds?: string[] } | null>,
        // telRING SSOT (2026-12-02): 앱 채팅방이 없는 옛 일반·커뮤니티 채팅도 같은 목록에 (예전: 어디서도 안 보임 — 운영 12건)
        settleRooms(fetchAdminChatRoomsListApi({ roomType: "general_chat", legacyOnly: true })),
        settleRooms(fetchAdminChatRoomsListApi({ roomType: "community", legacyOnly: true })),
      ]);
      const keep = new Set([...(legacy?.productChatIds ?? []), ...(legacy?.chatRoomIds ?? [])]);
      const fromProductChats = a.rows.filter((r) => keep.has(r.id));
      const fromChatRooms = [...b.rows.filter((r) => keep.has(r.id)), ...gen1.rows, ...gen2.rows];
      const anySourceOk = (a.ok || b.ok) && legacy?.ok === true;

      // 레거시 기록은 서버 판정(메시지 있음 포함)을 그대로 — 안내 줄 건수와 행 수가 같아야 한다.
      const merged = [...mergeChatRoomsForAdmin(fromProductChats, fromChatRooms)].sort((a, b) => {
        const ta = new Date(a.lastMessageAt).getTime();
        const tb = new Date(b.lastMessageAt).getTime();
        return tb - ta;
      });
      if (cancelled) return;
      if (merged.length > 0) {
        setRooms(merged);
        setLoadFailed(false);
        return;
      }
      setRooms([]);
      setLoadFailed(!anySourceOk);
    };

    load().catch(() => {
      if (!cancelled) {
        setRooms([]);
        setLoadFailed(true);
      }
    })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [reloadToken]);

  const filtered = useMemo(() => {
    const list = filterAndSortChatRooms(rooms, filters, searchQuery);
    if (!legacyKind) return list;
    return list.filter((r) => (legacyKind === "trade" ? r.roomType === "item_trade" : r.roomType !== "item_trade"));
  }, [rooms, filters, searchQuery, legacyKind]);

  const allVisibleFiltered = filtered;
  const pageCount = Math.max(1, Math.ceil(allVisibleFiltered.length / TRADE_LIST_PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleFiltered = useMemo(
    () =>
      allVisibleFiltered.slice(
        (currentPage - 1) * TRADE_LIST_PAGE_SIZE,
        currentPage * TRADE_LIST_PAGE_SIZE
      ),
    [allVisibleFiltered, currentPage]
  );


  const handleToggleRow = useCallback((roomId: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(roomId);
      else next.delete(roomId);
      return next;
    });
  }, []);

  const handleToggleAllVisible = useCallback(
    (checked: boolean) => {
      const ids = visibleFiltered.map((r) => r.id);
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (checked) {
          ids.forEach((id) => next.add(id));
        } else {
          ids.forEach((id) => next.delete(id));
        }
        return next;
      });
    },
    [visibleFiltered]
  );

  /** 레거시 기록 — 영구 삭제는 시트 S6 (super_admin · 사유 10자 · DELETE 재입력, 서버가 증거 연결 방 제외). */
  const [hardDeleteItems, setHardDeleteItems] = useState<
    Array<{ id: string; storage: "chat_rooms" | "product_chats"; label: string }> | null
  >(null);
  const openHardDeleteSheet = useCallback(() => {
    const byId = new Map(rooms.map((r) => [r.id, r]));
    const items = [...selectedIds]
      .map((id) => byId.get(id))
      .filter((r): r is AdminChatRoom => Boolean(r))
      .map((r) => ({ id: r.id, storage: storageForBulkDelete(r), label: r.productTitle || formatAdminShortId(r.id) }));
    if (items.length) setHardDeleteItems(items);
  }, [rooms, selectedIds]);


  const emptyCopy =
    loadFailed && rooms.length === 0
      ? safeT("admin_chat_domain_list_error")
      : rooms.length === 0
        ? t("admin_chat_empty_all")
        : t("admin_chat_empty_filtered");

  return (
    <div className="space-y-4">
      <AdminPageHeader titleKey="admin_chat_list_title_trade_legacy" />
      {!loading && !loadFailed ? (
        <p className="sam-text-body-secondary text-sam-muted" data-admin-trade-legacy-count={rooms.length}>
          {t("admin_telring_legacy_desc", {
            trade: rooms.filter((r) => r.roomType === "item_trade").length,
            general: rooms.filter((r) => r.roomType !== "item_trade").length,
          })}
        </p>
      ) : null}
      <AdminChatFilterBar
        filters={filters}
        searchQuery={searchQuery}
        onFiltersChange={setFilters}
        onSearchChange={setSearchQuery}
        legacyKind={{ value: legacyKind, onChange: (v) => updateUrl({ kind: v || null }) }}
      />
      {!loading ? (
        <div className="flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 sam-text-body-secondary">
          <span className="text-sam-muted">
            {t("admin_chat_selected_summary", {
              selected: selectedIds.size,
              visible: allVisibleFiltered.length,
            })}
          </span>
          <span className="hidden sm:inline text-sam-meta">|</span>
          <AdminActionButton
            disabled={visibleFiltered.length === 0}
            onClick={() => handleToggleAllVisible(true)}
          >
            {t("admin_chat_select_all_visible")}
          </AdminActionButton>
          <AdminActionButton disabled={selectedIds.size === 0} onClick={() => setSelectedIds(new Set())}>
            {t("admin_chat_clear_selection")}
          </AdminActionButton>
          <span className="mx-0.5 hidden h-6 w-px bg-sam-border sm:inline" aria-hidden />
          <AdminActionButton
            variant="danger"
            disabled={selectedIds.size === 0}
            onClick={openHardDeleteSheet}
            data-admin-mgmt-hard-delete="1"
          >
            {t("admin_chat_delete_from_db")}
          </AdminActionButton>
        </div>
      ) : null}
      {actionMessage ? (
        <p className="rounded border border-sam-border bg-sam-app px-3 py-2 sam-text-body-secondary text-sam-fg">
          {actionMessage}
        </p>
      ) : null}
      {loading ? (
        <AdminLoadingState ko={language !== "en"} label={t("admin_chat_loading_room")} />
      ) : loadFailed && rooms.length === 0 ? (
        <AdminErrorState ko={language !== "en"} code="load_failed" onRetry={() => setReloadToken((n) => n + 1)} />
      ) : visibleFiltered.length === 0 ? (
        <AdminEmptyState ko={language !== "en"} message={emptyCopy} />
      ) : (
        <AdminChatTable
          rooms={visibleFiltered}
          selectedIds={selectedIds}
          focusedRoomId={null}
          onToggleRow={handleToggleRow}
          onToggleAllVisible={handleToggleAllVisible}
          returnTo={returnTo}
        />
      )}
      {hardDeleteItems ? (
        <AdminChatHardDeleteSheet
          items={hardDeleteItems}
          onClose={() => setHardDeleteItems(null)}
          onSettled={() => {
            setHardDeleteItems(null);
            setSelectedIds(new Set());
            setActionMessage(t("admin_chat_s6_done"));
            setReloadToken((n) => n + 1);
          }}
        />
      ) : null}
      {!loading && pageCount > 1 ? (
        <nav className="flex flex-wrap items-center gap-2 sam-text-body-secondary" data-admin-list-pager="page">
          <AdminActionButton
            disabled={currentPage <= 1}
            onClick={() => updateUrl({ page: currentPage - 1 > 1 ? String(currentPage - 1) : null })}
          >
            {t("admin_chat_list_prev")}
          </AdminActionButton>
          <span className="text-sam-muted">
            {currentPage} / {pageCount}
          </span>
          <AdminActionButton disabled={currentPage >= pageCount} onClick={() => updateUrl({ page: String(currentPage + 1) })}>
            {t("admin_chat_list_next")}
          </AdminActionButton>
        </nav>
      ) : null}
    </div>
  );
}
