"use client";

import { promptLoginAfterUnauthorized } from "@/lib/auth/require-auth-action";
import {
  ownerOrderRowInDateRange,
  type OwnerOrdersDateBasis,
  type OwnerOrdersDateRange,
} from "@/lib/delivery/owner/owner-orders-date-filter";
import { resolveStoreCommissionPeriod } from "@/lib/stores/commission/store-commission-ledger-query";
import { peekOwnerStoreOpsSnapshotFromHubCache } from "@/lib/stores/owner-hub-order-counts-cache";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOwnerAdminUrlSearchParams } from "@/lib/business/use-owner-admin-url-search-params";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { fetchOwnerStoreOrderDetailDeduped } from "@/lib/business/fetch-owner-store-order-detail";
import { playDeliveryOrderAlertDebounced } from "@/lib/business/delivery-order-alert-debounce";
import { primeStoreOrderAlertAudio } from "@/lib/business/store-order-alert-sound";
import { useOwnerStoreOrdersRealtime } from "@/hooks/stores/useOwnerStoreOrdersRealtime";
import {
  useSupabaseStoreOrderDeliveriesRealtime,
  type StoreOrderDeliveryRealtimeEvent,
} from "@/hooks/useSupabaseStoreOrderDeliveriesRealtime";
import {
  deliveryStatusOf,
  mapRealtimeRecordToOrderDelivery,
  mergeRealtimeRecordIntoOrderDelivery,
} from "@/lib/business/owner-store-order-delivery-row-rt";
import {
  appendOwnerOrderHistoryRows,
  mergeOwnerStoreOrderListRows,
  ownerOrdersHistoryStartCursor,
  retainOwnerOrderHistoryRows,
} from "@/lib/business/merge-owner-store-order-list-rows";
import {
  listRowToOwnerOrder,
  normalizeOwnerStoreOrderListRow,
  normalizeOwnerStoreOrderListRows,
  ownerOrdersToListRows,
  parseOwnerStoreOrderListRowFromApi,
  parseOwnerStoreOrdersListFromApiJson,
  sortOwnerStoreOrderListRowsDesc,
  type OwnerStoreOrderListRow,
} from "@/lib/business/owner-store-order-list-row-bridge";
import { useRefetchOnPageShowRestore } from "@/lib/ui/use-refetch-on-page-show";
import { orderStagePosition } from "@/lib/stores/store-order-process-model";
import {
  buildStoreOrdersHref,
  parseStoreOrderTab,
  type StoreOrderTabId,
} from "@/lib/business/store-orders-tab";
import {
  countOrdersMatchingTab,
} from "@/lib/business/owner-order-main-tab";
import {
  effectiveOwnerMobileOrdersTab,
  isOwnerMobileOrderTabId,
  orderMatchesOwnerMobileOrdersTab,
  ownerMobileOrdersTabForStatus,
  pickOwnerMobileOrdersTabForOpsAttention,
} from "@/lib/business/owner-mobile-orders-tab";
import { replaceOwnerOrdersUrlQuery } from "@/lib/business/owner-orders-url";
import { buildOwnerOrdersViewInitialState } from "@/lib/business/build-owner-orders-view-initial-state";
import { resolveOwnerApiErrorText } from "@/lib/business/owner-api-error-text";
import {
  ownerOrdersEntrySearchParamsFromUrlSearchParams,
  OWNER_ORDERS_FRESH_LIST_PARAM,
  OWNER_ORDERS_OPS_ATTENTION_PARAM,
  parseOwnerOrdersFreshList,
  parseOwnerOrdersOpsAttention,
  shouldOwnerOrdersForceNetwork,
} from "@/lib/business/owner-orders-entry-policy";
import { pickOwnerStoreFromMeList } from "@/lib/business/pick-owner-store-from-me-list";
import { OwnerStoreOrdersMobileBody } from "@/components/business/owner/OwnerStoreOrdersMobileBody";
import { OWNER_STORE_STACK_Y_CLASS } from "@/lib/business/owner-store-stack";
import { KASAMA_OWNER_HUB_BADGE_REFRESH } from "@/lib/chats/chat-channel-events";
import { KASAMA_NOTIFICATIONS_UPDATED } from "@/lib/notifications/notification-events";
import { postNotificationThreadRead } from "@/lib/notifications/client/notification-event-read-client";
import { fetchMeStoresListDeduped } from "@/lib/me/fetch-me-stores-deduped";
import {
  r2d1OwnerOrdersTrace,
  r2d1OwnerOrdersTraceInstallCollector,
} from "@/lib/dibay/r2-d1-owner-orders-trace";
import {
  r2d1KpiMetaTrace,
  r2d1KpiMetaTraceInstallCollector,
} from "@/lib/dibay/r2-d1-kpi-meta-trace";
import { deriveOwnerStoreOrderMetaCounts } from "@/lib/delivery/owner/derive-owner-store-order-meta-counts";
import { setOwnerOrdersAttentionBridge } from "@/lib/business/owner-orders-attention-bridge";
import { Sam } from "@/lib/ui/sam-component-classes";
import {
  fetchOwnerStoreOrdersDatePage,
  fetchOwnerStoreOrdersHistoryPage,
  fetchStoreOrdersListDeduped,
} from "@/lib/stores/fetch-store-orders-list-deduped";
import { invalidateOwnerStoreOrdersListCache } from "@/lib/delivery/owner/owner-store-orders-list-cache";
import { OwnerStoreOrderDeepLinkMissBanner } from "@/components/business/owner/OwnerStoreOrderDeepLinkMissBanner";
import { OwnerStoreOrderDeepLinkWrongTabBanner } from "@/components/business/owner/OwnerStoreOrderDeepLinkWrongTabBanner";
import {
  parseStoreRowsFromMeStoresJson,
  peekMeStoresListClientCache,
} from "@/lib/me/fetch-me-stores-deduped";
type OrderRow = OwnerStoreOrderListRow;

/** 오늘 0시 = 필리핀 시간 (홈·매출과 같은 하루 경계 · 이전: 기기 시간대 자정) */
/** 주소 날짜 `YYYY-MM-DD` 만 받음 */
function ownerOrdersUrlDay(v: string | null): string | null {
  const t = String(v ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : null;
}

function startOfTodayMs(): number {
  return Date.parse(resolveStoreCommissionPeriod("today", null, null).fromIso ?? "") || 0;
}

function completedAtMs(o: OrderRow): number {
  const u = typeof o.updated_at === "string" ? o.updated_at.trim() : "";
  if (u) {
    const t = new Date(u).getTime();
    if (Number.isFinite(t)) return t;
  }
  return new Date(o.created_at).getTime();
}


export function OwnerStoreOrdersView() {
  const { t } = useI18n();
  const router = useRouter();
  const searchParams = useOwnerAdminUrlSearchParams();
  const tab = useMemo(() => parseStoreOrderTab(searchParams.get("tab")), [searchParams]);
  const urlStoreId = useMemo(() => searchParams.get("storeId")?.trim() ?? "", [searchParams]);
  const highlightOrderId = useMemo(() => searchParams.get("order_id")?.trim() ?? "", [searchParams]);
  const highlightChatOrderId = useMemo(
    () => searchParams.get("chat_order_id")?.trim() ?? "",
    [searchParams]
  );
  const entryParams = useMemo(
    () => ownerOrdersEntrySearchParamsFromUrlSearchParams(searchParams),
    [searchParams]
  );
  /**
   * 날짜 필터 (Owner 2026-11-03 · docs/audit/owner-orders-date-filter-design-2026-11-03.md §3-3)
   * 주소 `from`·`to`(PHT) — 완료 탭은 완료 시각, 그 밖 탭은 들어온 시각 기준. 없으면 「최근」(기존 목록 그대로).
   */
  const dateFrom = useMemo(() => ownerOrdersUrlDay(searchParams.get("from")), [searchParams]);
  const dateTo = useMemo(() => ownerOrdersUrlDay(searchParams.get("to")), [searchParams]);
  const dateBasis: OwnerOrdersDateBasis = effectiveOwnerMobileOrdersTab(tab) === "done" ? "completed" : "created";
  const dateFilter = useMemo(
    () => (dateFrom && dateTo ? { from: dateFrom, to: dateTo, basis: dateBasis } : null),
    [dateBasis, dateFrom, dateTo]
  );
  const dateRange = useMemo<OwnerOrdersDateRange | null>(() => {
    if (!dateFilter) return null;
    const r = resolveStoreCommissionPeriod("custom", dateFilter.from, dateFilter.to);
    return r.fromIso && r.toIso ? { fromIso: r.fromIso, toIso: r.toIso, basis: dateFilter.basis } : null;
  }, [dateFilter]);
  const dateFilterRef = useRef(dateFilter);
  useLayoutEffect(() => {
    dateFilterRef.current = dateFilter;
  }, [dateFilter]);
  /** 날짜 조건 첫 페이지의 다음 커서 — 「이전 주문 더 보기」 시작점 */
  const dateCursorRef = useRef<string | null>(null);
  const entryForceNetwork = useMemo(
    () => shouldOwnerOrdersForceNetwork(entryParams),
    [entryParams]
  );
  const ownerNotifAckRef = useRef(false);
  const deepLinkEnrichAttemptsRef = useRef(0);
  const deepLinkChatEnrichAttemptedRef = useRef(false);
  const tabSyncForOrderRef = useRef<string | null>(null);
  const paymentSnapshotEnrichRef = useRef<string | null>(null);
  /** mount URL 의 highlight — 별도 effect 중복 fetch 방지 */
  const prevHighlightOrderIdRef = useRef(highlightOrderId);
  const freshListStrippedRef = useRef(false);
  const loadInFlightRef = useRef(false);
  /** non-silent load 겹침 시 drop 하면 state=loading 고착 — 마지막 요청만 이어 실행 */
  const loadPendingRef = useRef<{
    silent?: boolean;
    reason?: string;
    forceNetwork?: boolean;
  } | null>(null);
  const [deepLinkEnrichSettled, setDeepLinkEnrichSettled] = useState(false);

  /** 펼치기 UI — URL만 쓰면 Suspense 리마운트로 취소 탭·버튼이 먹통이 될 수 있음 */
  const [expandedOrderId, setExpandedOrderId] = useState(highlightOrderId);
  const [chatOrderId, setChatOrderId] = useState(highlightChatOrderId);

  const [state, setState] = useState(() =>
    buildOwnerOrdersViewInitialState(
      searchParams.get("storeId")?.trim() ?? "",
      ownerOrdersEntrySearchParamsFromUrlSearchParams(searchParams)
    )
  );
  const stateKindRef = useRef(state.kind);
  stateKindRef.current = state.kind;
  /** ORD-05 「이전 주문 더 보기」 — 첫 페이지 이후 종료 이력 페이지 상태 (전체 새로고침 시 초기화) */
  const [olderHistory, setOlderHistory] = useState<{
    storeId: string;
    nextCursor: string | null;
    exhausted: boolean;
    busy: boolean;
    failed: boolean;
  } | null>(null);

  const prevPendingDeliveryRef = useRef<number | null>(null);
  const alertStoreIdRef = useRef<string | null>(null);
  const storeListCtxRef = useRef({ storeSlug: "", storeName: "" });
  const lastLoadReasonRef = useRef<string>("mount");
  const kpiTracePrevRef = useRef({
    pendingSummary: -1,
    pendingMeta: -1,
    tabNew: -1,
    tabProgress: -1,
    chipAccept: false,
    chipDelivery: false,
  });
  const ownerOrderNotificationReadOnceRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    alertStoreIdRef.current = state.kind === "ok" ? state.storeId : null;
  }, [state]);

  useLayoutEffect(() => {
    if (state.kind !== "ok") {
      setOwnerOrdersAttentionBridge(null, null);
      return;
    }
    const meta = deriveOwnerStoreOrderMetaCounts(state.orders);
    setOwnerOrdersAttentionBridge(
      state.storeId,
      meta.pendingAcceptCount + meta.refundRequestedCount
    );
    return () => setOwnerOrdersAttentionBridge(null, null);
  }, [state]);

  useEffect(() => {
    const fn = () => primeStoreOrderAlertAudio();
    document.addEventListener("pointerdown", fn, { once: true });
    return () => document.removeEventListener("pointerdown", fn);
  }, []);

  const load = useCallback(async (opts?: { silent?: boolean; reason?: string; forceNetwork?: boolean }) => {
    const silent = opts?.silent === true;
    const reason = opts?.reason?.trim() || (silent ? "silent_load" : "initial_load");
    lastLoadReasonRef.current = reason;
    const traceKind =
      reason === "realtime_deliveries"
        ? "delivery_reload"
        : reason === "page_show_restore"
          ? "pageshow_fetch"
          : reason === "poll_45s" || reason === "visibility_visible"
            ? "poll_fetch"
            : "full_reload";
    r2d1OwnerOrdersTrace({
      kind: traceKind,
      source: "OwnerStoreOrdersView.load",
      owner: "OwnerStoreOrdersView",
      fetchReason: reason,
      storeId: alertStoreIdRef.current ?? undefined,
      silent,
    });
    if (!silent) {
      if (loadInFlightRef.current) {
        loadPendingRef.current = {
          silent: false,
          reason: opts?.reason,
          forceNetwork: opts?.forceNetwork,
        };
        return;
      }
      loadInFlightRef.current = true;
      setState({ kind: "loading" });
    }
    try {
      const storesPeek = peekMeStoresListClientCache();
      let prefetchStore: { id: string; store_name?: string; slug?: string } | null = null;
      if (storesPeek?.status === 200) {
        const cachedStores = parseStoreRowsFromMeStoresJson(storesPeek.json);
        if (cachedStores?.length) {
          prefetchStore = pickOwnerStoreFromMeList(
            cachedStores as { id: string; store_name?: string; slug?: string }[],
            urlStoreId
          );
        }
      }

      const storesTask = fetchMeStoresListDeduped();
      const dateFilterNow = dateFilterRef.current;
      const ordersTask =
        prefetchStore && !dateFilterNow
          ? fetchStoreOrdersListDeduped(prefetchStore.id, { forceNetwork: opts?.forceNetwork === true })
          : null;

      const [{ status: srStatus, json: rawSj }, prefetchedOrders] = await Promise.all([
        storesTask,
        ordersTask ?? Promise.resolve(null),
      ]);

      const sj = rawSj as { ok?: boolean; stores?: { id: string; store_name?: string }[] };
      if (srStatus === 401) {
        if (!silent) setState({ kind: "unauth" });
        return;
      }
      if (srStatus === 503) {
        if (!silent) setState({ kind: "config" });
        return;
      }
      if (!sj?.ok || !Array.isArray(sj.stores) || sj.stores.length === 0) {
        if (!silent) setState({ kind: "no_store" });
        return;
      }
      const store = pickOwnerStoreFromMeList(
        sj.stores as { id: string; store_name?: string; slug?: string }[],
        urlStoreId
      );
      if (!store) {
        if (!silent) setState({ kind: "no_store" });
        return;
      }
      storeListCtxRef.current = {
        storeSlug: String(store.slug ?? "").trim(),
        storeName: String(store.store_name ?? t("nav_store_name_fallback")),
      };

      let rawOj: unknown;
      if (dateFilterNow) {
        // 날짜 조건 — 서버 캐시 없는 별도 경로, 진행 중 주문 덧붙이기 없음
        const dateRes = await fetchOwnerStoreOrdersDatePage(store.id, dateFilterNow, "");
        rawOj = dateRes.json;
        const nc = (dateRes.json as { next_cursor?: unknown })?.next_cursor;
        dateCursorRef.current = typeof nc === "string" && nc.trim() ? nc.trim() : null;
      } else if (
        prefetchStore?.id === store.id &&
        prefetchedOrders &&
        prefetchedOrders.status === 200
      ) {
        rawOj = prefetchedOrders.json;
      } else {
        const ordersRes = await fetchStoreOrdersListDeduped(store.id, {
          forceNetwork: opts?.forceNetwork === true,
          fresh: opts?.forceNetwork === true,
        });
        rawOj = ordersRes.json;
      }
      const oj = rawOj as {
        ok?: boolean;
        error?: string;
        meta?: { refund_requested_count?: unknown; pending_accept_count?: unknown; pending_delivery_count?: unknown };
        orders?: unknown;
      };
      if (!oj?.ok) {
        if (!silent) {
          setState({
            kind: "error",
            message: typeof oj?.error === "string" ? oj.error : "load_failed",
          });
        }
        return;
      }
      const incoming = parseOwnerStoreOrdersListFromApiJson(oj);
      if (!silent) setOlderHistory(null);
      setState((prev) => {
        const base =
          prev.kind === "ok" && prev.storeId === store.id
            ? {
                kind: "ok" as const,
                storeId: prev.storeId,
                storeName: prev.storeName,
                orders: silent
                  ? retainOwnerOrderHistoryRows(
                      prev.orders,
                      mergeOwnerStoreOrderListRows(prev.orders, incoming)
                    )
                  : incoming,
              }
            : {
                kind: "ok" as const,
                storeId: store.id,
                storeName: String(store.store_name ?? t("nav_store_name_fallback")),
                orders: incoming,
              };
        return base;
      });
    } catch {
      if (!silent) setState({ kind: "error", message: "network_error" });
    } finally {
      if (!silent) {
        loadInFlightRef.current = false;
        const pending = loadPendingRef.current;
        loadPendingRef.current = null;
        if (pending) {
          void load(pending);
        }
      }
    }
  }, [urlStoreId, t]);

  useEffect(() => {
    r2d1OwnerOrdersTraceInstallCollector();
    r2d1KpiMetaTraceInstallCollector();
    const oid = highlightOrderId.trim();
    const sid = urlStoreId.trim();
    const force = entryForceNetwork;
    if ((force || oid.length > 0) && sid) {
      invalidateOwnerStoreOrdersListCache(sid);
    }
    void load({
      reason: force ? (oid ? "notification_deeplink" : "orders_entry_fresh") : "mount",
      silent: !force && stateKindRef.current === "ok",
      forceNetwork: force,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/load-identity: ok면 silent 정합, loading이면 반드시 비silent
  }, [load]);

  useEffect(() => {
    const oid = highlightOrderId.trim();
    if (oid === prevHighlightOrderIdRef.current) return;
    prevHighlightOrderIdRef.current = oid;
    if (!oid) return;
    const sid = urlStoreId.trim();
    if (sid) invalidateOwnerStoreOrdersListCache(sid);
    setDeepLinkEnrichSettled(false);
    deepLinkEnrichAttemptsRef.current = 0;
    void load({
      forceNetwork: true,
      reason: "notification_deeplink",
      silent: state.kind === "ok",
    });
  }, [highlightOrderId, urlStoreId, load, state.kind]);

  const ordersStoreId = state.kind === "ok" ? state.storeId : null;

  useEffect(() => {
    if (!ordersStoreId) return;
    if (!parseOwnerOrdersFreshList(searchParams.get(OWNER_ORDERS_FRESH_LIST_PARAM))) {
      freshListStrippedRef.current = false;
      return;
    }
    if (freshListStrippedRef.current) return;
    freshListStrippedRef.current = true;
    const oid = highlightOrderId.trim();
    router.replace(
      buildStoreOrdersHref({
        storeId: ordersStoreId,
        tab,
        orderId: oid || undefined,
        chatOrderId: highlightChatOrderId || undefined,
        opsAttention: parseOwnerOrdersOpsAttention(
          searchParams.get(OWNER_ORDERS_OPS_ATTENTION_PARAM)
        ),
      }),
      { scroll: false }
    );
  }, [
    ordersStoreId,
    searchParams,
    tab,
    highlightOrderId,
    highlightChatOrderId,
    router,
  ]);

  const opsAttentionAppliedRef = useRef(false);
  useEffect(() => {
    if (state.kind !== "ok") return;
    if (!parseOwnerOrdersOpsAttention(searchParams.get(OWNER_ORDERS_OPS_ATTENTION_PARAM))) {
      opsAttentionAppliedRef.current = false;
      return;
    }
    if (opsAttentionAppliedRef.current) return;
    opsAttentionAppliedRef.current = true;
    const want = pickOwnerMobileOrdersTabForOpsAttention(state.orders);
    const current = effectiveOwnerMobileOrdersTab(tab);
    const needRetarget = current !== want || !isOwnerMobileOrderTabId(tab);
    router.replace(
      buildStoreOrdersHref({
        storeId: state.storeId,
        tab: needRetarget ? want : current,
        orderId: highlightOrderId.trim() || undefined,
        chatOrderId: highlightChatOrderId || undefined,
        freshList: parseOwnerOrdersFreshList(searchParams.get(OWNER_ORDERS_FRESH_LIST_PARAM)),
      }),
      { scroll: false }
    );
  }, [state, searchParams, tab, highlightOrderId, highlightChatOrderId, router]);

  useEffect(() => {
    setExpandedOrderId(highlightOrderId);
  }, [highlightOrderId]);

  useEffect(() => {
    setChatOrderId(highlightChatOrderId);
  }, [highlightChatOrderId]);

  useEffect(() => {
    deepLinkEnrichAttemptsRef.current = 0;
    setDeepLinkEnrichSettled(false);
    tabSyncForOrderRef.current = null;
  }, [highlightOrderId, urlStoreId]);

  useEffect(() => {
    if (!highlightOrderId || state.kind !== "ok") return;
    if (state.orders.some((o) => o.id === highlightOrderId)) {
      setDeepLinkEnrichSettled(true);
    }
  }, [highlightOrderId, state]);

  useEffect(() => {
    if (state.kind !== "ok") return;
    const oid = (expandedOrderId || highlightOrderId).trim();
    if (!oid || chatOrderId) return;
    if (!state.orders.some((o) => o.id === oid)) return;
    if (ownerOrderNotificationReadOnceRef.current === oid) return;
    ownerOrderNotificationReadOnceRef.current = oid;
    void postNotificationThreadRead(oid, {
      threadType: "order",
      readReason: "order_detail_opened",
    });
  }, [chatOrderId, expandedOrderId, highlightOrderId, state]);

  useEffect(() => {
    deepLinkChatEnrichAttemptedRef.current = false;
  }, [highlightChatOrderId, urlStoreId]);

  /** 날짜 조건이 있으면 범위 안 행만 (실시간·조용한 갱신으로 들어온 범위 밖 주문도 여기서 걸러짐) */
  const ordersForView = useMemo(() => {
    if (state.kind !== "ok") return [] as OrderRow[];
    if (!dateRange) return state.orders;
    return state.orders.filter((o) => ownerOrderRowInDateRange(o, dateRange));
  }, [dateRange, state]);

  const summaryCounts = useMemo(() => {
    if (state.kind !== "ok") {
      return { pending: 0, accepted: 0, preparing: 0, delivering: 0, doneToday: 0 };
    }
    /** 칸 묶음 = 4단계 정본 위치 (접수 대기 0 · 주문접수 1 · 조리중 2 · 배달중·픽업대기 3 · 완료 4) */
    const count = (rows: readonly OwnerStoreOrderListRow[], doneFilter: (o: OwnerStoreOrderListRow) => boolean) => {
      let pending = 0;
      let accepted = 0;
      let preparing = 0;
      let delivering = 0;
      let done = 0;
      for (const o of rows) {
        const pos = orderStagePosition(o.order_status, o.fulfillment_type);
        if (pos === 0) pending += 1;
        else if (pos === 1) accepted += 1;
        else if (pos === 2) preparing += 1;
        else if (pos === 3) delivering += 1;
        else if (pos === 4 && doneFilter(o)) done += 1;
      }
      return { pending, accepted, preparing, delivering, doneToday: done };
    };
    if (dateRange) {
      // 날짜 조건 — 그 기간 안 숫자 (「이 기간 완료」)
      return count(ordersForView, () => true);
    }
    const t0 = startOfTodayMs();
    const out = count(state.orders, (o) => completedAtMs(o) >= t0);
    // 「오늘 완료」 = 서버 숫자(홈과 같은 완료 시각·PHT 기준) 우선 — 목록은 최근 일부만 불러와 직접 세면 모자람
    const server = peekOwnerStoreOpsSnapshotFromHubCache(state.storeId);
    if (server) out.doneToday = server.flow_completed_today_count;
    return out;
  }, [dateRange, ordersForView, state]);

  const tabBadges = useMemo(() => {
    if (state.kind !== "ok") return { new: 0, progress: 0 };
    return {
      new: countOrdersMatchingTab(state.orders, "new"),
      progress: countOrdersMatchingTab(state.orders, "progress"),
    };
  }, [state]);

  const metaCounts = useMemo(() => {
    if (state.kind !== "ok") {
      return { pendingAcceptCount: 0, pendingDeliveryCount: 0, refundRequestedCount: 0 };
    }
    return deriveOwnerStoreOrderMetaCounts(state.orders);
  }, [state]);

  useEffect(() => {
    if (state.kind !== "ok") return;
      const pending = metaCounts.pendingAcceptCount;
      const prev = prevPendingDeliveryRef.current;
      if (prev !== null && pending > prev) {
      playDeliveryOrderAlertDebounced(state.storeId);
    }
      prevPendingDeliveryRef.current = pending;
  }, [state, metaCounts.pendingAcceptCount]);

  useLayoutEffect(() => {
    if (state.kind !== "ok") return;
    const pendingSummary = summaryCounts.pending;
    const pendingMetaDerived = metaCounts.pendingAcceptCount;
    const prev = kpiTracePrevRef.current;
    const highlightOid = highlightOrderId || undefined;

    if (pendingSummary !== prev.pendingSummary) {
      r2d1KpiMetaTrace({
        kind: "summary_render",
        pendingSummary,
        pendingMetaDerived,
        source: "OwnerStoreOrdersView.summaryCounts",
        orderId: highlightOid,
      });
    }

    if (pendingMetaDerived !== prev.pendingMeta) {
      r2d1KpiMetaTrace({
        kind: "kpi_derive_update",
        pendingSummary,
        pendingMetaDerived,
        pendingDeliveryMeta: metaCounts.pendingDeliveryCount,
        refundMeta: metaCounts.refundRequestedCount,
        source: "OwnerStoreOrdersView.metaCounts",
        orderId: highlightOid,
      });
    }

    if (
      prev.pendingSummary >= 0 &&
      prev.pendingMeta >= 0 &&
      prev.pendingSummary !== prev.pendingMeta &&
      pendingSummary === pendingMetaDerived
    ) {
      r2d1KpiMetaTrace({
        kind: "stale_window_closed",
        pendingSummary,
        pendingMetaDerived,
        source: "OwnerStoreOrdersView.kpi_unified",
        orderId: highlightOid,
        detail: "summary_equals_derived_meta",
      });
    }

    if (tabBadges.new !== prev.tabNew || tabBadges.progress !== prev.tabProgress) {
      r2d1KpiMetaTrace({
        kind: "tab_badge_render",
        pendingSummary,
        pendingMetaDerived,
        source: "OwnerStoreOrdersView.tabBadges",
        detail: `new=${tabBadges.new},progress=${tabBadges.progress}`,
      });
    }

    const chipAccept = metaCounts.pendingAcceptCount > 0;
    const chipDelivery = metaCounts.pendingDeliveryCount > 0;
    if (chipAccept !== prev.chipAccept || chipDelivery !== prev.chipDelivery) {
      r2d1KpiMetaTrace({
        kind: "chip_render",
        pendingSummary,
        pendingMetaDerived,
        pendingDeliveryMeta: metaCounts.pendingDeliveryCount,
        source: "OwnerStoreOrdersView.chips",
        detail: `accept=${chipAccept},delivery=${chipDelivery}`,
      });
    }

    kpiTracePrevRef.current = {
      pendingSummary,
      pendingMeta: pendingMetaDerived,
      tabNew: tabBadges.new,
      tabProgress: tabBadges.progress,
      chipAccept,
      chipDelivery,
    };
  }, [state, summaryCounts, metaCounts, tabBadges, highlightOrderId]);

  /**
   * Bell deep-link ack — THAT order only (Notification Event SSOT).
   * DO NOT clear every owner-commerce event for the viewer from a single-order deep link.
   * Order-scoped read via postNotificationThreadRead; then strip the ack query flag.
   */
  useEffect(() => {
    if (state.kind !== "ok") return;
    if (searchParams.get("ack_owner_notifications") !== "1") return;
    if (ownerNotifAckRef.current) return;
    ownerNotifAckRef.current = true;
    const oid = searchParams.get("order_id")?.trim();
    if (oid) {
      void postNotificationThreadRead(oid, {
        threadType: "order",
        readReason: "order_detail_opened",
      });
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(KASAMA_NOTIFICATIONS_UPDATED));
    }
    const ackTab = effectiveOwnerMobileOrdersTab(parseStoreOrderTab(searchParams.get("tab")));
    router.replace(
      buildStoreOrdersHref({
        storeId: state.storeId,
        tab: ackTab,
        orderId: oid || undefined,
      }),
      { scroll: false }
    );
  }, [state, searchParams, router]);

  /** bfcache `pageshow` only — visibility catch-up는 아래 poll effect가 단일 권한 */
  useRefetchOnPageShowRestore(() => void load({ silent: true, reason: "page_show_restore" }), {
    enableVisibilityRefetch: false,
  });

  const pollStoreId = state.kind === "ok" ? state.storeId : null;
  const pollStoreName = state.kind === "ok" ? state.storeName : "";

  const setOrdersForRealtime: Dispatch<
    SetStateAction<import("@/lib/store-owner/types").OwnerOrder[]>
  > =
    useCallback((action) => {
      setState((prev) => {
        if (prev.kind !== "ok") return prev;
        const ctx = {
          storeId: prev.storeId,
          storeSlug: storeListCtxRef.current.storeSlug,
          storeName: prev.storeName,
        };
        const prevOwner = prev.orders.map((r) => listRowToOwnerOrder(r, ctx));
        const nextOwner =
          typeof action === "function" ? action(prevOwner) : action;
        const orders = sortOwnerStoreOrderListRowsDesc(
          normalizeOwnerStoreOrderListRows(ownerOrdersToListRows(prev.orders, nextOwner))
        );
        return { ...prev, orders };
      });
    }, []);

  const patchOrderInList = useCallback((orderId: string, patch: Partial<OwnerStoreOrderListRow>) => {
    const oid = orderId.trim();
    if (!oid) return;
    setState((prev) => {
      if (prev.kind !== "ok") return prev;
      const idx = prev.orders.findIndex((o) => o.id === oid);
      if (idx < 0) return prev;
      const next = [...prev.orders];
      next[idx] = normalizeOwnerStoreOrderListRow({ ...next[idx]!, ...patch });
      return { ...prev, orders: sortOwnerStoreOrderListRowsDesc(next) };
    });
  }, []);

  const enrichOrder = useCallback((orderId: string) => {
    const oid = orderId.trim();
    const storeId = alertStoreIdRef.current;
    if (!oid || !storeId) return;
    void fetchOwnerStoreOrderDetailDeduped(storeId, oid)
      .then((result) => {
        if (!result.ok || !result.order) return;
        const orderRow = result.order;
        const parsed = parseOwnerStoreOrderListRowFromApi({
          ...orderRow,
          delivery: result.delivery ?? undefined,
          buyer_public_label: orderRow.buyer_public_label,
        });
        if (!parsed) return;
        setState((cur) => {
          if (cur.kind !== "ok") return cur;
          const idx = cur.orders.findIndex((o) => o.id === oid);
          const merged: OrderRow = {
            ...parsed,
            delivery: (result.delivery as OrderRow["delivery"]) ?? cur.orders[idx]?.delivery ?? null,
            buyer_public_label:
              cur.orders[idx]?.buyer_public_label ?? parsed.buyer_public_label,
            items:
              parsed.items.length > 0 ? parsed.items : (cur.orders[idx]?.items ?? []),
          };
          if (idx < 0) {
            return {
              ...cur,
              orders: sortOwnerStoreOrderListRowsDesc([merged, ...cur.orders]),
            };
          }
          const next = [...cur.orders];
          next[idx] = normalizeOwnerStoreOrderListRow({
            ...next[idx]!,
            ...merged,
          });
          return { ...cur, orders: sortOwnerStoreOrderListRowsDesc(next) };
        });
        r2d1OwnerOrdersTrace({
          kind: "row_patch_update",
          source: "OwnerStoreOrdersView.enrichOrder",
          owner: "OwnerStoreOrdersView",
          storeId,
          orderId: oid,
          fetchReason: "order_enrich_get",
        });
      })
      .finally(() => {
        setDeepLinkEnrichSettled(true);
      });
  }, []);

  const activeExpandOrderId = expandedOrderId || highlightOrderId;

  useEffect(() => {
    if (state.kind !== "ok" || !activeExpandOrderId) return;
    const order = state.orders.find((o) => o.id === activeExpandOrderId);
    if (!order) {
      if (deepLinkEnrichAttemptsRef.current < 2) {
        deepLinkEnrichAttemptsRef.current += 1;
        enrichOrder(activeExpandOrderId);
      } else {
        setDeepLinkEnrichSettled(true);
      }
      return;
    }
    if (order.discount_amount == null && paymentSnapshotEnrichRef.current !== activeExpandOrderId) {
      paymentSnapshotEnrichRef.current = activeExpandOrderId;
      enrichOrder(activeExpandOrderId);
    }
    const effectiveTab = effectiveOwnerMobileOrdersTab(tab);
    if (!orderMatchesOwnerMobileOrdersTab(order, tab)) {
      const wantTab = ownerMobileOrdersTabForStatus(order.order_status, order.fulfillment_type);
      if (effectiveTab !== wantTab && tabSyncForOrderRef.current !== activeExpandOrderId) {
        tabSyncForOrderRef.current = activeExpandOrderId;
        setExpandedOrderId(activeExpandOrderId);
        router.replace(
          buildStoreOrdersHref({
            storeId: state.storeId,
            tab: wantTab,
            orderId: activeExpandOrderId,
            freshList: parseOwnerOrdersFreshList(
              searchParams.get(OWNER_ORDERS_FRESH_LIST_PARAM)
            ),
          }),
          { scroll: false }
        );
      }
    }
  }, [state, activeExpandOrderId, tab, router, enrichOrder, searchParams]);

  const activeChatOrderId = chatOrderId || highlightChatOrderId;

  useEffect(() => {
    if (state.kind !== "ok" || !activeChatOrderId) return;
    const exists = state.orders.some((o) => o.id === activeChatOrderId);
    if (!exists && !deepLinkChatEnrichAttemptedRef.current) {
      deepLinkChatEnrichAttemptedRef.current = true;
      enrichOrder(activeChatOrderId);
    }
  }, [state, activeChatOrderId, enrichOrder]);

  useOwnerStoreOrdersRealtime({
    storeId: pollStoreId,
    storeSlug: storeListCtxRef.current.storeSlug,
    storeName: pollStoreName,
    enabled: state.kind === "ok" && !!pollStoreId,
    debounceUpdateMs: 140,
    setOrders: setOrdersForRealtime,
    requestOrderEnrich: enrichOrder,
    onRealtimeInsert: (_orderId, row) => {
      if (String(row.fulfillment_type ?? "") !== "local_delivery") return;
      playDeliveryOrderAlertDebounced(alertStoreIdRef.current);
    },
  });

  const patchDeliveryFromRealtime = useCallback((ev: StoreOrderDeliveryRealtimeEvent) => {
    const oid = ev.orderId.trim();
    if (!oid) return;
    setState((prev) => {
      if (prev.kind !== "ok") return prev;
      const idx = prev.orders.findIndex((o) => o.id === oid);
      if (idx < 0) {
        r2d1OwnerOrdersTrace({
          kind: "delivery_row_patch_miss",
          source: "OwnerStoreOrdersView.patchDeliveryFromRealtime",
          owner: "OwnerStoreOrdersView",
          storeId: prev.storeId,
          orderId: oid,
          deliveryId: oid,
          eventType: ev.eventType,
          fetchReason: "order_not_in_list",
        });
        return prev;
      }
      const row = prev.orders[idx]!;
      const beforeDeliveryStatus = deliveryStatusOf(row.delivery);
      let nextDelivery = row.delivery;
      if (ev.eventType === "DELETE") {
        nextDelivery = null;
      } else if (ev.eventType === "INSERT" && ev.newRow) {
        nextDelivery = mapRealtimeRecordToOrderDelivery(ev.newRow);
      } else if (ev.eventType === "UPDATE" && ev.newRow) {
        nextDelivery = mergeRealtimeRecordIntoOrderDelivery(row.delivery, ev.newRow);
      }
      const afterDeliveryStatus = deliveryStatusOf(nextDelivery);
      const deliveryUnchanged =
        (row.delivery == null && nextDelivery == null) ||
        (row.delivery != null &&
          nextDelivery != null &&
          row.delivery.order_id === nextDelivery.order_id &&
          row.delivery.delivery_status === nextDelivery.delivery_status &&
          row.delivery.rider_id === nextDelivery.rider_id &&
          row.delivery.assigned_at === nextDelivery.assigned_at &&
          row.delivery.picked_up_at === nextDelivery.picked_up_at &&
          row.delivery.delivered_at === nextDelivery.delivered_at &&
          row.delivery.updated_at === nextDelivery.updated_at);
      if (deliveryUnchanged) return prev;

      const patchKind =
        ev.eventType === "INSERT"
          ? "delivery_row_patch_insert"
          : ev.eventType === "UPDATE"
            ? "delivery_row_patch_update"
            : "delivery_row_patch_delete";

      r2d1OwnerOrdersTrace({
        kind: patchKind,
        source: "OwnerStoreOrdersView.patchDeliveryFromRealtime",
        owner: "OwnerStoreOrdersView",
        storeId: prev.storeId,
        orderId: oid,
        deliveryId: oid,
        eventType: ev.eventType,
        fetchReason: "delivery_realtime_row_patch",
        beforeDeliveryStatus,
        afterDeliveryStatus,
        beforeCount: prev.orders.length,
        afterCount: prev.orders.length,
      });
      r2d1OwnerOrdersTrace({
        kind: "delivery_full_reload_blocked",
        source: "OwnerStoreOrdersView.patchDeliveryFromRealtime",
        owner: "OwnerStoreOrdersView",
        storeId: prev.storeId,
        orderId: oid,
        deliveryId: oid,
        fetchReason: "skipped_load_realtime_deliveries",
      });

      const orders = [...prev.orders];
      orders[idx] = normalizeOwnerStoreOrderListRow({ ...row, delivery: nextDelivery });
      return { ...prev, orders };
    });
  }, []);

  useSupabaseStoreOrderDeliveriesRealtime(
    pollStoreId ? { kind: "store", storeId: pollStoreId } : null,
    { onDeliveryEvent: patchDeliveryFromRealtime }
  );

  useEffect(() => {
    if (!pollStoreId) return;
    let inFlight = false;
    const safeSilentLoad = (reason: "poll_45s" | "visibility_visible") => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (inFlight) return;
      inFlight = true;
      void load({ silent: true, reason }).finally(() => {
        inFlight = false;
      });
    };
    let intervalId: number | null = null;
    const stopPoll = () => {
      if (intervalId == null) return;
      window.clearInterval(intervalId);
      intervalId = null;
    };
    const startPoll = () => {
      stopPoll();
      intervalId = window.setInterval(() => safeSilentLoad("poll_45s"), 45_000);
    };
    const onVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.visibilityState === "visible") {
        safeSilentLoad("visibility_visible");
        startPoll();
      } else {
        stopPoll();
      }
    };
    if (typeof document === "undefined" || document.visibilityState === "visible") {
      startPoll();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopPoll();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pollStoreId, load]);

  const onTabHref = useCallback(
    (tabId: StoreOrderTabId) => {
      if (state.kind !== "ok") return "#";
      return buildStoreOrdersHref({
        storeId: state.storeId,
        tab: tabId,
        dateFrom,
        dateTo,
      });
    },
    [dateFrom, dateTo, state]
  );

  /** Tab chips must write destination `tab` through replaceOwnerOrdersUrlQuery.
   * Next `<Link>` pushState does not notify `useOwnerAdminUrlSearchParams`,
   * and onCollapseTransient would rewrite the *current* tab and keep 신규. */
  const onSelectTab = useCallback(
    (tabId: StoreOrderTabId) => {
      if (state.kind !== "ok") return;
      setExpandedOrderId("");
      setChatOrderId("");
      replaceOwnerOrdersUrlQuery({ storeId: state.storeId, tab: tabId });
    },
    [state]
  );

  const onOpenDetail = useCallback(
    (orderId: string) => {
      if (state.kind !== "ok") return;
      const oid = orderId.trim();
      setExpandedOrderId(oid);
      replaceOwnerOrdersUrlQuery({ storeId: state.storeId, tab, orderId: oid });
    },
    [state, tab]
  );

  const onCloseDetail = useCallback(() => {
    if (state.kind !== "ok") return;
    setExpandedOrderId("");
    replaceOwnerOrdersUrlQuery({ storeId: state.storeId, tab });
  }, [state, tab]);

  const onOpenChat = useCallback(
    (orderId: string) => {
      if (state.kind !== "ok") return;
      const oid = orderId.trim();
      setChatOrderId(oid);
      replaceOwnerOrdersUrlQuery({
        storeId: state.storeId,
        tab,
        chatOrderId: oid,
        orderId: expandedOrderId || undefined,
      });
    },
    [expandedOrderId, state, tab]
  );

  const onCloseChat = useCallback(() => {
    if (state.kind !== "ok") return;
    setChatOrderId("");
    replaceOwnerOrdersUrlQuery({
      storeId: state.storeId,
      tab,
      orderId: expandedOrderId || undefined,
    });
  }, [expandedOrderId, state, tab]);

  const onCollapseTransient = useCallback(() => {
    if (state.kind !== "ok") return;
    setExpandedOrderId("");
    setChatOrderId("");
    replaceOwnerOrdersUrlQuery({ storeId: state.storeId, tab });
  }, [state, tab]);

  const dateKey = dateFilter ? `${dateFilter.from}|${dateFilter.to}|${dateFilter.basis}` : "";
  const prevDateKeyRef = useRef(dateKey);
  useEffect(() => {
    if (prevDateKeyRef.current === dateKey) return;
    prevDateKeyRef.current = dateKey;
    dateCursorRef.current = null;
    setOlderHistory(null);
    void load({ reason: "date_filter" });
  }, [dateKey, load]);

  const onDateFilterChange = useCallback(
    (next: { from: string; to: string } | null) => {
      if (state.kind !== "ok") return;
      replaceOwnerOrdersUrlQuery({
        storeId: state.storeId,
        tab,
        dateFrom: next?.from ?? null,
        dateTo: next?.to ?? null,
      });
    },
    [state, tab]
  );

  const loadOlderOrders = useCallback(async () => {
    if (state.kind !== "ok") return;
    const sid = state.storeId;
    const current = olderHistory?.storeId === sid ? olderHistory : null;
    if (current?.busy || current?.exhausted) return;
    const dateFilterNow = dateFilterRef.current;
    const cursor = current
      ? current.nextCursor
      : dateFilterNow
        ? dateCursorRef.current
        : ownerOrdersHistoryStartCursor(state.orders);
    if (!cursor) {
      setOlderHistory({ storeId: sid, nextCursor: null, exhausted: true, busy: false, failed: false });
      return;
    }
    setOlderHistory({ storeId: sid, nextCursor: cursor, exhausted: false, busy: true, failed: false });
    try {
      const res = dateFilterNow
        ? await fetchOwnerStoreOrdersDatePage(sid, dateFilterNow, cursor)
        : await fetchOwnerStoreOrdersHistoryPage(sid, cursor);
      const j = res.json as { ok?: boolean; next_cursor?: unknown };
      if (res.status !== 200 || !j?.ok) {
        setOlderHistory({ storeId: sid, nextCursor: cursor, exhausted: false, busy: false, failed: true });
        return;
      }
      const older = parseOwnerStoreOrdersListFromApiJson(j);
      const next = typeof j.next_cursor === "string" && j.next_cursor.trim() ? j.next_cursor.trim() : null;
      setState((prev) =>
        prev.kind === "ok" && prev.storeId === sid
          ? { ...prev, orders: appendOwnerOrderHistoryRows(prev.orders, older) }
          : prev
      );
      setOlderHistory({ storeId: sid, nextCursor: next, exhausted: next == null, busy: false, failed: false });
    } catch {
      setOlderHistory({ storeId: sid, nextCursor: cursor, exhausted: false, busy: false, failed: true });
    }
  }, [olderHistory, state]);

  const olderHistoryForStore =
    state.kind === "ok" && olderHistory?.storeId === state.storeId ? olderHistory : null;
  const effectiveListTab = effectiveOwnerMobileOrdersTab(tab);
  const olderOrdersFooter =
    state.kind === "ok" && (dateFilter != null || effectiveListTab === "done" || effectiveListTab === "cancelled") ? (
      <div className="pt-3 pb-1 text-center" data-owner-orders-load-older="1">
        {olderHistoryForStore?.exhausted ? (
          <p className="text-[12px] text-sam-muted">{t("store_owner_orders_load_older_done")}</p>
        ) : (
          <>
            {olderHistoryForStore?.failed ? (
              <p className="mb-2 text-[12px] text-sam-danger">{t("store_owner_orders_load_older_failed")}</p>
            ) : null}
            <button
              type="button"
              onClick={() => void loadOlderOrders()}
              disabled={olderHistoryForStore?.busy === true}
              className={`${Sam.btn.secondary} w-full disabled:opacity-60`}
            >
              {olderHistoryForStore?.busy
                ? t("store_owner_orders_load_older_loading")
                : t("store_owner_orders_load_older")}
            </button>
          </>
        )}
      </div>
    ) : null;

  let body: ReactNode;
  if (state.kind === "loading") {
    body = (
      <p className="py-8 text-center text-sm text-sam-meta">{t("store_owner_chats_loading")}</p>
    );
  } else if (state.kind === "unauth") {
    body = (
      <div className="mt-4 rounded-ui-rect border border-sam-border bg-sam-surface p-6">
        <p className="text-sm text-sam-muted">{t("store_owner_orders_login_hint")}</p>
        <button
          type="button"
          className="mt-3 inline-flex rounded-ui-rect bg-[var(--biz-primary)] px-4 py-2 font-semibold text-sam-on-primary"
        
          onClick={() => promptLoginAfterUnauthorized("owner_dashboard", undefined, { reloadAfterLogin: true })}
        >
          {t("store_owner_chats_login_cta")}
        </button>
      </div>
    );
  } else if (state.kind === "config") {
    body = (
      <p className="py-8 text-center text-sm text-sam-meta">{t("store_owner_err_server_config")}</p>
    );
  } else if (state.kind === "no_store") {
    body = (
      <div className="mt-4 rounded-ui-rect border border-sam-border bg-sam-surface p-6">
        <p className="text-sm text-sam-muted">{t("business_phase7_057")}</p>
        <Link href="/stores/owner/apply" className="mt-2 inline-block text-[var(--biz-primary)] font-medium">
          {t("business_phase7_465")}
        </Link>
      </div>
    );
  } else if (state.kind === "error") {
    body = (
      <div className="py-8 text-center">
        <p className="text-sm text-sam-danger">
          {resolveOwnerApiErrorText(state.message, t, "store_owner_err_load_list")}
        </p>
        <button
          type="button"
          onClick={() => void load()}
          className="mt-2 text-sm font-medium text-[var(--biz-primary)] underline"
        >
          {t("store_biz_retry")}
        </button>
      </div>
    );
  } else {
    body = null;
  }

  const showDeepLinkMiss =
    state.kind === "ok" &&
    highlightOrderId.length > 0 &&
    deepLinkEnrichSettled &&
    !state.orders.some((o) => o.id === highlightOrderId);

  const deeplinkWrongTabBanner =
    state.kind === "ok" && highlightOrderId.length > 0 && deepLinkEnrichSettled
      ? (() => {
          const order = state.orders.find((o) => o.id === highlightOrderId);
          if (!order || orderMatchesOwnerMobileOrdersTab(order, tab)) return null;
          return (
            <OwnerStoreOrderDeepLinkWrongTabBanner
              storeId={state.storeId}
              orderId={highlightOrderId}
              wantTab={ownerMobileOrdersTabForStatus(order.order_status, order.fulfillment_type)}
            />
          );
        })()
      : null;

  const scrollToHighlightOrderId =
    state.kind === "ok" && highlightOrderId.length > 0 ? highlightOrderId : "";

  if (state.kind === "ok") {
    return (
      <OwnerStoreOrdersMobileBody
        storeId={state.storeId}
        storeName={state.storeName}
        orders={ordersForView}
        tab={tab}
        dateFilter={dateFilter}
        onDateFilterChange={onDateFilterChange}
        expandedOrderId={expandedOrderId}
        chatOrderId={activeChatOrderId}
        summaryCounts={summaryCounts}
        deepLinkMissBanner={
          showDeepLinkMiss ? (
            <OwnerStoreOrderDeepLinkMissBanner
              storeId={state.storeId}
              orderId={highlightOrderId}
              onRefresh={() => {
                invalidateOwnerStoreOrdersListCache(state.storeId);
                deepLinkEnrichAttemptsRef.current = 0;
                setDeepLinkEnrichSettled(false);
                void load({ forceNetwork: true, reason: "notification_deeplink_refresh", silent: true });
              }}
            />
          ) : deeplinkWrongTabBanner
        }
        scrollToHighlightOrderId={scrollToHighlightOrderId}
        onTabHref={onTabHref}
        onSelectTab={onSelectTab}
        onUpdated={() => load({ silent: true, reason: "order_status_patch", forceNetwork: true })}
        onPatchOrderRow={patchOrderInList}
        onReconcileOrder={enrichOrder}
        onOrderStatusPatched={(orderId) => enrichOrder(orderId)}
        onOpenDetail={onOpenDetail}
        onCloseDetail={onCloseDetail}
        onOpenChat={onOpenChat}
        onCloseChat={onCloseChat}
        onCollapseTransient={onCollapseTransient}
        listFooter={olderOrdersFooter}
      />
    );
  }

  return <div className="min-h-[40vh] bg-[var(--biz-app-bg)]">{body}</div>;
}
