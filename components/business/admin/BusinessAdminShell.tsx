"use client";

import Link from "next/link";
import { Tier1NotificationAnchor } from "@/components/notifications/Tier1NotificationAnchor";
import { usePathname, useRouter } from "next/navigation";
import { useOwnerAdminUrlSearchParams } from "@/lib/business/use-owner-admin-url-search-params";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { OwnerMobileOpsMenuDrawer } from "@/components/business/owner/OwnerMobileOpsMenuDrawer";
import { buildBusinessAdminSidebar, resolveBusinessAdminSidebar } from "@/lib/business/business-admin-nav";
import { getBusinessAdminPageTitle } from "@/lib/business/business-admin-page-title";
import { storeRowCanSell } from "@/lib/business/store-can-sell";
import { fetchStoreOrderCountsDeduped } from "@/lib/business/fetch-store-order-counts-deduped";
import {
  fetchMeStoresListDeduped,
  peekMeStoresListClientCache,
  parseStoreRowsFromMeStoresJson,
} from "@/lib/me/fetch-me-stores-deduped";
import type { StoreRow } from "@/lib/stores/db-store-mapper";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import { readCachedMeAddressList } from "@/lib/addresses/address-list-client-cache";
import { SAMARKET_ADDRESSES_UPDATED_EVENT } from "@/components/addresses/MandatoryAddressGate";
import { formatUserAddressListPlainLine } from "@/lib/addresses/format-user-address-list-line";
import {
  readOwnerActiveStoreIdFromSession,
  resolveOwnerActiveStoreRow,
  writeOwnerActiveStoreIdToSession,
} from "@/lib/delivery/owner/resolve-owner-active-store";
import {
  BusinessAdminSidebar,
  BusinessAdminSidebarMyLink,
} from "@/components/business/admin/BusinessAdminSidebar";
import { BusinessStatusBadge } from "@/components/business/admin/BusinessStatusBadge";
import { useOwnerHubRuntime } from "@/components/business/owner/OwnerHubRuntimeProvider";
import { BusinessAdminStoreProvider } from "@/components/business/admin/business-admin-store-context";
import { OwnerMobileAdminHeaderTrailingProvider } from "@/components/business/owner/OwnerMobileAdminHeaderTrailingContext";
import { OwnerStackPageSlideShell } from "@/components/business/owner/OwnerStackPageSlideShell";
import { resolveOwnerTabSkeletonKind } from "@/components/business/owner/OwnerTabSkeleton";
import { useBottomNavShowingTarget } from "@/lib/main-menu/use-bottom-nav-controller";
import { OwnerToastHost } from "@/components/business/owner/OwnerToastHost";
import { OwnerMobileBottomNav } from "@/components/stores/owner/OwnerMobileBottomNav";
import { OwnerChromeHeader } from "@/components/business/owner/OwnerChromeHeader";
import { OwnerStorePreviewModal } from "@/components/business/owner/OwnerStorePreviewModal";
import { InAppLinkHost } from "@/components/admin/shell/InAppLinkHost";
import { TruncatedTitleRevealHost } from "@/components/admin/shell/TruncatedTitleRevealHost";
import { OwnerRoutes } from "@/lib/business/owner-routes";
import { buildOwnerStoreIdNormalizedHref } from "@/lib/business/owner-store-id-normalize";
import { resolveOwnerStoreCommerceStateLabel } from "@/lib/stores/store-commerce-state-label";
import { isStoresOwnerStackPath } from "@/lib/business/owner-stack-path";
import {
  useOwnerFabOrderChatBadgeCount,
  useOwnerFabStoreBadgeCount,
} from "@/lib/chats/use-owner-hub-badge-total";
import {
  isOwnerStoreProductComposerPath,
  resolveOwnerStackScrollHostPath,
} from "@/lib/business/owner-stack-scroll-host-path";
import { useOwnerMobileStackViewportLock } from "@/lib/business/use-owner-mobile-stack-viewport-lock";
import { buildStoreOpsMetaFromRow } from "@/lib/stores/owner-store-ops-snapshot";
import { OwnerHubStoreAvatar } from "@/components/business/owner/OwnerHubStoreAvatar";
import { resolveConditionalAppShellFlags } from "@/lib/layout/conditional-app-shell-flags";
import {
  emitOwnerBasicInfoLeave,
  getOwnerBasicInfoDirty,
  isOwnerStoreAdminDirtyGuardPath,
} from "@/lib/business/owner-basic-info-guard";
import { isOwnerBottomNavHiddenPath } from "@/lib/business/owner-bottom-nav-eligibility";
import {
  applyOwnerNavParentLastQuery,
  rememberOwnerNavLastQuery,
  resolveOwnerStackBackHref,
} from "@/lib/business/owner-stack-back-href";
import { acquireOwnerOverlayBodyLock } from "@/lib/business/owner-overlay-body-lock";
import {
  openOwnerStorePreview,
  registerOwnerStorePreviewOpen,
} from "@/lib/business/owner-store-preview-bridge";
import {
  peekOwnerOrdersAttentionBridge,
  subscribeOwnerOrdersAttentionBridge,
} from "@/lib/business/owner-orders-attention-bridge";
import {
  getStoreOwnerMainBottomNavSuppressed,
  pushStoreOwnerMainBottomNavSuppressed,
  subscribeStoreOwnerMainBottomNavSuppressed,
} from "@/lib/business/store-owner-main-bottom-nav-suppress";
import { useOwnerCompactShellViewport } from "@/hooks/use-owner-compact-shell-viewport";
import { subscribeOwnerCompactShellBodyFlag } from "@/lib/business/sync-owner-compact-shell-body-flag";
import { AddressKindHeadPin } from "@/components/addresses/AddressKindHeadPin";
import {
  OWNER_MOBILE_BOTTOM_NAV_PAD_CLASS,
} from "@/lib/stores/owner-mobile-ui-tokens";
import {
  OWNER_COMPACT_SHELL_COLUMN_CLASS,
  OWNER_COMPACT_SHELL_MAIN_CLASS,
  OWNER_STACK_SHELL_ROOT_ATTR,
  OWNER_STACK_SHELL_ROOT_CLASS,
} from "@/lib/business/owner-compact-shell-layout";
import { OWNER_COMPACT_SHELL_MAX_TW } from "@/lib/business/owner-compact-shell-viewport";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  registerOwnerMobileOpsMenuOpen,
} from "@/lib/business/owner-mobile-ops-menu-bridge";
import { setOwnerOpsDrawerOpen } from "@/lib/business/owner-ops-drawer-open";
import {
  dispatchTier1HeaderOverlayClose,
  TIER1_HEADER_OVERLAY_OPEN,
} from "@/lib/layout/tier1-header-overlay-events";
import { resolveStoreListingBlocker } from "@/lib/stores/store-expose-location-guard";
import { ownerStoreProfileWriteBlock } from "@/lib/stores/owner-product-gate";

const subscribeNoop = () => () => {};

function readInitialStoresFromMeListCache(): StoreRow[] | null {
  const peek = peekMeStoresListClientCache();
  if (!peek || peek.status !== 200) return null;
  return parseStoreRowsFromMeStoresJson(peek.json);
}

export function BusinessAdminShell({
  children,
  entry = "guarded",
  initialStores = null,
}: {
  children: React.ReactNode;
  /** `hub`: `/stores/owner` — 심사 전·매장 없음도 본문을 막지 않음. `guarded`: 기존 매장 관리 서브 라우트. */
  entry?: "hub" | "guarded";
  /** RSC `layout` 선로딩 매장 목록 — 허브 첫 페인트 전 `GET /api/me/stores` 제거 */
  initialStores?: StoreRow[] | null;
}) {
  const { t } = useI18n();
  const isHub = entry === "hub";
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const searchParams = useOwnerAdminUrlSearchParams();
  const storeIdParam = searchParams.get("storeId")?.trim() ?? "";

  const hubRuntime = useOwnerHubRuntime();
  const ownerOrderChatUnread = useOwnerFabOrderChatBadgeCount();
  const ownerInquiryAttention = useOwnerFabStoreBadgeCount();
  const [stores, setStores] = useState<StoreRow[] | null>(() => {
    if (initialStores != null && initialStores.length > 0) return initialStores;
    return readInitialStoresFromMeListCache();
  });
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [storePreviewSlug, setStorePreviewSlug] = useState<string | null>(null);
  const [linkedStoreAddressRow, setLinkedStoreAddressRow] = useState<UserAddressDTO | null>(null);
  /** 운영 사이드 내비 스크롤 — 열 때 내부 목록은 항상 맨 위 */
  const sidebarNavScrollRef = useRef<HTMLDivElement | null>(null);
  const [orderAlertsBadge, setOrderAlertsBadge] = useState(0);
  /** ≤1024px — 모바일 헤더·하단 탭·드로어 메뉴 (태블릿·아이패드 세로 포함) */
  const isOwnerCompactShell = useOwnerCompactShellViewport();
  /** 서브 화면(예: 메뉴 카테고리 편집)이 운영 헤더 뒤로가기를 가로챌 때 */
  const ownerHeaderBackInterceptRef = useRef<(() => boolean) | null>(null);

  const ownerPathNorm = useMemo(
    () => pathname.split("?")[0]?.replace(/\/+$/, "") ?? "",
    [pathname]
  );
  /**
   * 사장님 하단 탭 즉시 교체 (하단 탭 계약 v2 · Owner 2026-11-15): 손 뗀 프레임부터 경로 확정 전까지 머리글(제목·허브/페이지 모양)은
   * 목적 화면 기준 — 본문 뼈대(`OwnerStackPageSlideShell`)와 같은 프레임에 바뀐다.
   */
  const bottomNavShowing = useBottomNavShowingTarget();
  const ownerShowingTarget =
    bottomNavShowing &&
    bottomNavShowing.path !== ownerPathNorm &&
    resolveOwnerTabSkeletonKind(bottomNavShowing.path) != null
      ? bottomNavShowing
      : null;
  const isOwnerHubRoute = ownerPathNorm === "/stores/owner" && ownerShowingTarget == null;
  const isOwnerOrdersRoute = ownerPathNorm === "/stores/owner/orders";
  const ownerOrderChatSlideOpen = useMemo(
    () => isOwnerOrdersRoute && Boolean(searchParams.get("chat_order_id")?.trim()),
    [isOwnerOrdersRoute, searchParams]
  );
  /** `order_id` 는 카드 인라인 펼치기 — 채팅 슬라이드만 오버레이로 취급 */
  const ownerOrderOverlayOpen = ownerOrderChatSlideOpen;
  const isOwnerMobileAdminShell =
    isOwnerCompactShell && isStoresOwnerStackPath(ownerPathNorm);

  const isOwnerFormBottomNavHiddenRoute = useMemo(
    () => isOwnerBottomNavHiddenPath(ownerPathNorm),
    [ownerPathNorm]
  );

  const ownerMainBottomPad = useMemo(() => {
    const f = resolveConditionalAppShellFlags(pathname, false);
    const isStoreOwnerAdminSubroute = ownerPathNorm.startsWith("/stores/owner/");
    /** 하단 5탭이 마운트되는 화면 — 모바일·데스크톱 동일 여백(구: desktop only 소폭 pb) */
    if (isStoresOwnerStackPath(ownerPathNorm) && !isOwnerFormBottomNavHiddenRoute) {
      return OWNER_MOBILE_BOTTOM_NAV_PAD_CLASS;
    }
    if (isOwnerFormBottomNavHiddenRoute) {
      return "pb-[max(0.5rem,var(--safe-bottom))] sm:pb-3";
    }
    if (f.showBottomNav) return "pb-4 sm:pb-5 lg:pb-6";
    if (isStoreOwnerAdminSubroute) {
      return "pb-[max(0.5rem,var(--safe-bottom))] sm:pb-3 md:pb-4 lg:pb-6";
    }
    return "pb-[calc(5rem+var(--safe-bottom))] lg:pb-8";
  }, [pathname, ownerPathNorm, isOwnerFormBottomNavHiddenRoute]);

  /** 상품 목록 허브 — 하단 탭 없음, 과한 main pb·클라 pb-8 중복 제거 대상 */
  const isOwnerStoreProductsHubRoute = useMemo(() => {
    const p = pathname.split("?")[0]?.replace(/\/+$/, "") ?? "";
    return p === "/stores/owner/products" || p === "/my/business/products";
  }, [pathname]);

  const isOwnerMenuCategoriesRoute = useMemo(() => {
    const p = pathname.split("?")[0]?.replace(/\/+$/, "") ?? "";
    return p === "/stores/owner/menu-categories" || p === "/my/business/menu-categories";
  }, [pathname]);

  const storeOwnerFlyoutSuppressesOwnerMobileBottomNav = useSyncExternalStore(
    subscribeStoreOwnerMainBottomNavSuppressed,
    getStoreOwnerMainBottomNavSuppressed,
    () => false
  );

  /** 상품 등록·편집: 헤더 타이틀 분기 — 높이/스크롤 소유권은 일반 Owner stack 과 동일 */
  const isOwnerStoreProductComposerRoute = useMemo(
    () => isOwnerStoreProductComposerPath(ownerPathNorm),
    [ownerPathNorm]
  );

  /** compact 스택 scroll host — product composer 포함 (nested 100dvh 금지) */
  const ownerStackScrollHostPath = resolveOwnerStackScrollHostPath(ownerPathNorm);

  /**
   * SELECTIVE_SHELL_RESTORE viewport root.
   * Height owned by `.owner-stack-shell` CSS — never dynamic Tailwind 100dvh concatenation (JIT drops it).
   * Inner wrappers: flex-1 min-h-0 only — never a second height root.
   */
  const ownerStackShellRootClassName = `${OWNER_STACK_SHELL_ROOT_CLASS} flex min-w-0 w-full flex-col overflow-hidden bg-[var(--biz-app-bg)]`;
  const ownerStackShellRootProps = { [OWNER_STACK_SHELL_ROOT_ATTR]: "1" as const };

  /** 헤더·본문 column — literal max-[1024px] (no `${TW}:…` JIT drop) */
  const ownerUnifiedMainLayoutClass = `${OWNER_COMPACT_SHELL_MAIN_CLASS} ${OWNER_COMPACT_SHELL_COLUMN_CLASS} flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden max-[1024px]:overflow-hidden min-[1025px]:overflow-y-auto min-[1025px]:overscroll-y-contain`;

  /** 데스크톱(≥1025) — 앱 셸 overflow-y-hidden 안에서 본문 열 스크롤 */
  const isOwnerDesktopStackViewport =
    !isOwnerCompactShell && isStoresOwnerStackPath(ownerPathNorm);

  useOwnerMobileStackViewportLock(ownerStackScrollHostPath);

  /** 상품 작성·목록 허브·기본 정보·카테고리 편집: 하단 고정 UI 없음 — main 과패딩으로 짜투리 공간이 생기지 않게 */
  const ownerMainBottomPadForChildren = useMemo(() => {
    if (
      isOwnerStoreProductComposerRoute ||
      isOwnerStoreProductsHubRoute ||
      isOwnerFormBottomNavHiddenRoute
    ) {
      return "pb-0";
    }
    if (isOwnerMenuCategoriesRoute && storeOwnerFlyoutSuppressesOwnerMobileBottomNav) return "pb-0";
    return ownerMainBottomPad;
  }, [
    isOwnerStoreProductComposerRoute,
    isOwnerStoreProductsHubRoute,
    isOwnerFormBottomNavHiddenRoute,
    isOwnerMenuCategoriesRoute,
    storeOwnerFlyoutSuppressesOwnerMobileBottomNav,
    ownerMainBottomPad,
  ]);

  const reloadStores = useCallback(async () => {
    try {
      const peek = peekMeStoresListClientCache();
      if (peek?.status === 200) {
        const fromPeek = parseStoreRowsFromMeStoresJson(peek.json);
        if (fromPeek && fromPeek.length > 0) {
          setStores(fromPeek);
          setLoadErr(null);
          return;
        }
      }
      const { status, json: raw } = await fetchMeStoresListDeduped();
      const json = raw as { ok?: boolean; stores?: StoreRow[]; error?: string };
      if (status === 401 || !json?.ok) {
        setStores([]);
        setLoadErr(typeof json?.error === "string" ? json.error : "load_failed");
        return;
      }
      setStores((json.stores ?? []) as StoreRow[]);
      setLoadErr(null);
    } catch {
      setStores([]);
      setLoadErr("network_error");
    }
  }, []);

  const shellStoresHydrateRef = useRef(
    (initialStores != null && initialStores.length > 0) ||
      (readInitialStoresFromMeListCache()?.length ?? 0) > 0
  );

  useEffect(() => {
    if (stores != null && stores.length > 0) return;
    if (initialStores != null && initialStores.length > 0) {
      setStores(initialStores);
      shellStoresHydrateRef.current = true;
      return;
    }
    const peek = readInitialStoresFromMeListCache();
    if (peek?.length) {
      setStores(peek);
      shellStoresHydrateRef.current = true;
      return;
    }
    if (isHub) {
      if (hubRuntime?.stores?.length) {
        setStores(hubRuntime.stores);
        shellStoresHydrateRef.current = true;
        return;
      }
      // 허브: Runtime 시드 전에 Shell이 먼저 마운트되면 매장 목록이 비어 하단 탭·모바일 셸이 안 뜸
      if (shellStoresHydrateRef.current) return;
      shellStoresHydrateRef.current = true;
      void reloadStores();
      return;
    }
    if (shellStoresHydrateRef.current) return;
    shellStoresHydrateRef.current = true;
    void reloadStores();
  }, [reloadStores, stores, initialStores, isHub, hubRuntime?.stores?.length, hubRuntime?.stores]);

  /** BodyPortal 헤더·하단 탭이 조상 밖에 있어도 동일 기기 변수(safe-area·content-max) 적용 */
  useLayoutEffect(() => {
    return subscribeOwnerCompactShellBodyFlag(isStoresOwnerStackPath(ownerPathNorm));
  }, [ownerPathNorm]);

  const selectedRow = useMemo(() => {
    if (!stores || stores.length === 0) return null;
    return resolveOwnerActiveStoreRow(stores, {
      routeStoreId: storeIdParam,
      preferredStoreId: readOwnerActiveStoreIdFromSession(),
    });
  }, [stores, storeIdParam]);

  useEffect(() => {
    const sid = selectedRow?.id?.trim();
    if (sid) writeOwnerActiveStoreIdToSession(sid);
  }, [selectedRow?.id]);

  /** IA-08 — URL 에 storeId 가 없으면 셸 한 곳에서 선택 매장으로 1회 정규화(화면별 stores[0] 금지). */
  useEffect(() => {
    if (storeIdParam || typeof window === "undefined") return;
    const href = buildOwnerStoreIdNormalizedHref({
      pathname,
      search: window.location.search,
      hash: window.location.hash,
      selectedStoreId: selectedRow?.id,
    });
    if (href) router.replace(href, { scroll: false });
  }, [storeIdParam, selectedRow?.id, pathname, router]);

  const selectedStoreId = selectedRow?.id?.trim() ?? "";

  useEffect(() => {
    const sid = selectedStoreId.trim();
    if (!sid) {
      setLinkedStoreAddressRow(null);
      return;
    }
    /** 네트워크 호출 금지 — 운영 셸에서 목록 API는 체감 지연을 키움. 세션 캐시·주소 업데이트 이벤트만 사용 */
    function syncLinkedRowFromSessionCache(): void {
      const cached = readCachedMeAddressList();
      const row =
        cached?.find(
          (address) =>
            address.labelType === "shop" && (address.linkedStoreId?.trim() ?? "") === sid,
        ) ?? null;
      setLinkedStoreAddressRow(row);
    }
    syncLinkedRowFromSessionCache();
    const onAddressesUpdated = () => syncLinkedRowFromSessionCache();
    window.addEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
    return () => window.removeEventListener(SAMARKET_ADDRESSES_UPDATED_EVENT, onAddressesUpdated);
  }, [selectedStoreId]);

  const orderCountsStoreId =
    selectedRow &&
    String(selectedRow.approval_status) === "approved" &&
    storeRowCanSell(selectedRow)
      ? selectedRow.id
      : null;

  const bridgedOrdersAttentionBadge = useSyncExternalStore(
    subscribeOwnerOrdersAttentionBridge,
    () =>
      orderCountsStoreId ? peekOwnerOrdersAttentionBridge(orderCountsStoreId) : null,
    () => null
  );

  /**
   * Badge authority:
   * - Orders route: list bridge (visible attention) when present
   * - Else with hub Runtime: Runtime RT + 45s counts only (no Shell duplicate poll)
   * - Else (Runtime absent): Shell fallback poll
   */
  useEffect(() => {
    if (hubRuntime) return;
    if (isOwnerOrdersRoute) return;
    if (!orderCountsStoreId) {
      setOrderAlertsBadge(0);
      return;
    }
    let cancelled = false;
    const tick = async () => {
      try {
        const { json: raw } = await fetchStoreOrderCountsDeduped(orderCountsStoreId);
        const j = raw as {
          ok?: boolean;
          refund_requested_count?: unknown;
          cancel_requested_count?: unknown;
          pending_accept_count?: unknown;
        };
        if (cancelled || !j?.ok) {
          if (!cancelled) setOrderAlertsBadge(0);
          return;
        }
        const refund = Math.max(0, Math.floor(Number(j.refund_requested_count) || 0));
        const pending = Math.max(0, Math.floor(Number(j.pending_accept_count) || 0));
        // D-Q1: 취소 요청 포함(FAB 와 같은 기준)
        const cancelRequested = Math.max(0, Math.floor(Number(j.cancel_requested_count) || 0));
        setOrderAlertsBadge(refund + pending + cancelRequested);
      } catch {
        if (!cancelled) setOrderAlertsBadge(0);
      }
    };
    void tick();
    const id = window.setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") void tick();
    }, 45_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [orderCountsStoreId, hubRuntime, isOwnerOrdersRoute]);

  /**
   * Admin surface only — hub WhenEnabled was always EMPTY on `/stores/owner*`.
   * Display authority = orders bridge / hubRuntime / Shell fallback (not Owner Header 3-axis sum).
   */
  const ownerOrderAttentionCount =
    isOwnerOrdersRoute && bridgedOrdersAttentionBadge != null
      ? bridgedOrdersAttentionBadge
      : (hubRuntime?.orderAlertsBadge ?? orderAlertsBadge);
  const ownerHeaderBellCount = ownerOrderAttentionCount;

  /**
   * Bottom-nav badge split (screenshot FAIL root cause):
   * - orders tab → orderAttention
   * - customers tab → chat unread + inquiry (never order queue)
   * Bell (Tier1 owner_commerce_inbox) is separate unread inbox — not the same as action-required.
   */
  const ownerMobileBottomNavOrderBadge = Math.min(Math.max(0, ownerOrderAttentionCount), 99);
  const ownerMobileBottomNavCustomersBadge = Math.min(
    Math.max(0, ownerOrderChatUnread) + Math.max(0, ownerInquiryAttention),
    99
  );

  const ownerStoreIdForBell = (selectedRow?.id ?? storeIdParam).trim();

  const ownerNotificationBell =
    ownerStoreIdForBell ?
      <Tier1NotificationAnchor surface="owner_commerce_inbox" storeId={ownerStoreIdForBell} />
    : null;

  const navCtx = useMemo(() => {
    if (!selectedRow) {
      return {
        storeId: "",
        slug: "",
        approvalStatus: "",
        isVisible: false,
        canSell: false,
        orderAlertsBadge: 0,
      };
    }
    return {
      storeId: selectedRow.id,
      slug: selectedRow.slug ?? "",
      approvalStatus: String(selectedRow.approval_status),
      isVisible: selectedRow.is_visible === true,
      canSell: storeRowCanSell(selectedRow),
      orderAlertsBadge: ownerOrderAttentionCount,
    };
  }, [selectedRow, ownerOrderAttentionCount]);

  const sectionDefs = useMemo(() => buildBusinessAdminSidebar(navCtx), [navCtx]);
  const sections = useMemo(() => resolveBusinessAdminSidebar(sectionDefs, t), [sectionDefs, t]);
  const pageTitle = ownerShowingTarget
    ? getBusinessAdminPageTitle(ownerShowingTarget.path, ownerShowingTarget.search)
    : getBusinessAdminPageTitle(pathname, searchParams.toString());
  const shopName = selectedRow?.store_name?.trim() || t("business_phase7_579");
  /**
   * 미리보기 — 승인 매장이면 노출이 꺼져 있어도 (사장님 본인에게는 매장 화면이 열림 · 2026-11-03).
   * 심사 중(대기·심사·보완)도 본인 매장 진입 (Owner 「신청한 오너는 본인 매장 진입」 2026-11-10).
   */
  const publicStoreSlug =
    selectedRow &&
    ownerStoreProfileWriteBlock(String(selectedRow.approval_status)) === null &&
    selectedRow.slug
      ? selectedRow.slug.trim()
      : null;

  useEffect(() => {
    const releases: Array<() => void> = [];
    if (mobileMenuOpen) {
      releases.push(pushStoreOwnerMainBottomNavSuppressed());
    }
    if (ownerOrderOverlayOpen) {
      releases.push(pushStoreOwnerMainBottomNavSuppressed());
    }
    return () => {
      for (const release of releases) release();
    };
  }, [mobileMenuOpen, ownerOrderOverlayOpen]);

  useEffect(() => {
    setOwnerOpsDrawerOpen(mobileMenuOpen);
    return () => setOwnerOpsDrawerOpen(false);
  }, [mobileMenuOpen]);

  /**
   * 모바일 전용: 드로어 열릴 때 배경 스크롤 잠금 — Owner overlay body-lock SSOT.
   */
  useLayoutEffect(() => {
    if (!mobileMenuOpen) return;
    return acquireOwnerOverlayBodyLock("ops_drawer");
  }, [mobileMenuOpen]);

  useEffect(() => {
    registerOwnerStorePreviewOpen((slug) => {
      setMobileMenuOpen(false);
      setStorePreviewSlug(slug);
      try {
        window.history.pushState({ ownerStorePreview: 1 }, "");
      } catch {
        /* ignore */
      }
    });
    return () => registerOwnerStorePreviewOpen(null);
  }, []);

  const closeStorePreview = useCallback(() => {
    try {
      if (window.history.state && (window.history.state as { ownerStorePreview?: number }).ownerStorePreview) {
        window.history.back();
        return;
      }
    } catch {
      /* ignore */
    }
    setStorePreviewSlug(null);
  }, []);

  useEffect(() => {
    if (!storePreviewSlug) return;
    const onPop = () => setStorePreviewSlug(null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [storePreviewSlug]);

  useLayoutEffect(() => {
    if (!mobileMenuOpen) return;
    const el = sidebarNavScrollRef.current;
    if (!el) return;
    el.scrollTop = 0;
    el.scrollLeft = 0;
  }, [mobileMenuOpen]);

  const hubPartialHeaderRight = ownerNotificationBell;

  const ownerSearchKey = searchParams.toString();

  /** IA-11 — 부모 화면 마지막 쿼리 기억 (sessionStorage, try/catch 는 helper 내부) */
  useEffect(() => {
    rememberOwnerNavLastQuery(ownerPathNorm, ownerSearchKey);
  }, [ownerPathNorm, ownerSearchKey]);

  /** sessionStorage 는 클라이언트에서만 — SSR·hydration 은 storeId 만 보존한 href */
  const isClientSnapshot = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );

  const adminHeaderBackHref = useMemo(() => {
    if (isHub || !selectedRow) return undefined;
    const base = resolveOwnerStackBackHref(ownerPathNorm, selectedRow.id, ownerSearchKey);
    if (!base || !isClientSnapshot) return base;
    return applyOwnerNavParentLastQuery(base);
  }, [isHub, selectedRow, ownerPathNorm, ownerSearchKey, isClientSnapshot]);

  const storeOpsForMobileHeader = useMemo(() => {
    if (!selectedRow) {
      return buildStoreOpsMetaFromRow({ is_open: false, business_hours_json: null });
    }
    return buildStoreOpsMetaFromRow({
      is_open: selectedRow.is_open,
      business_hours_json: selectedRow.business_hours_json,
    });
  }, [selectedRow]);

  const mobileAdminHeaderBackHref =
    isOwnerHubRoute ? undefined : (
      adminHeaderBackHref ?? (selectedRow ? OwnerRoutes.hub(selectedRow.id) : OwnerRoutes.hub())
    );

  const basicInfoBackIntercept = useCallback(() => {
    if (!isOwnerStoreAdminDirtyGuardPath(pathname)) return false;
    if (!getOwnerBasicInfoDirty()) return false;
    const sid = selectedRow?.id ?? storeIdParam;
    const href =
      adminHeaderBackHref ??
      (sid ? `/stores/owner?storeId=${encodeURIComponent(sid)}` : "/stores/owner");
    emitOwnerBasicInfoLeave({ href, kind: "back" });
    return true;
  }, [pathname, adminHeaderBackHref, selectedRow?.id, storeIdParam]);

  const registerOwnerAdminHeaderBackIntercept = useCallback((fn: (() => boolean) | null) => {
    ownerHeaderBackInterceptRef.current = fn;
  }, []);

  const combinedAdminHeaderBackIntercept = useCallback(() => {
    if (basicInfoBackIntercept()) return true;
    const fn = ownerHeaderBackInterceptRef.current;
    return fn ? fn() : false;
  }, [basicInfoBackIntercept]);

  const openMobileOwnerMenu = useCallback(() => {
    // Existing overlay contract: drawer must not stack under an open Tier1 notification panel.
    dispatchTier1HeaderOverlayClose();
    setMobileMenuOpen(true);
  }, []);

  useEffect(() => {
    const onNotificationOpen = () => setMobileMenuOpen(false);
    window.addEventListener(TIER1_HEADER_OVERLAY_OPEN, onNotificationOpen);
    return () => window.removeEventListener(TIER1_HEADER_OVERLAY_OPEN, onNotificationOpen);
  }, []);

  useLayoutEffect(() => {
    registerOwnerMobileOpsMenuOpen(openMobileOwnerMenu);
    return () => registerOwnerMobileOpsMenuOpen(null);
  }, [openMobileOwnerMenu]);

  const ctxValue = useMemo(
    () => ({
      storeRow: selectedRow,
      reloadStores,
      registerOwnerAdminHeaderBackIntercept,
      openMobileOwnerMenu,
    }),
    [selectedRow, reloadStores, registerOwnerAdminHeaderBackIntercept, openMobileOwnerMenu]
  );

  if (!isHub) {
    if (loadErr && (!stores || stores.length === 0)) {
      return (
        <div
          data-biz="1"
          {...ownerStackShellRootProps}
          className={`${ownerStackShellRootClassName} px-4 py-8`}
        >
          {/* 언어 재감사 2026-11-27: 영문 코드를 괄호로 붙이지 않는다 */}
          <p className="text-sm text-sam-danger">
            {loadErr === "unauthorized" ? t("common_login_required") : t("store_owner_store_load_failed")}
          </p>
          <button
            type="button"
            className="mt-2 text-sm font-medium text-signature underline"
            onClick={() => void reloadStores()}
          >
            {t("business_phase7_466")}
          </button>
        </div>
      );
    }

    if (!selectedRow) {
      return (
        <div
          data-biz="1"
          {...ownerStackShellRootProps}
          className={`${ownerStackShellRootClassName} px-4 py-8`}
        >
          <p className="text-sm text-sam-muted">{t("business_phase7_088")}</p>
        </div>
      );
    }
  }

  /**
   * Empty hub (no selected store) — header exception: `StoresOwnerStackHeader`
   * (no storeId for `OwnerMobileAdminHeader`). Layout stays compact shell height
   * (no `min-h-screen` escape from owner stack).
   */
  if (isHub && !selectedRow) {
    return (
      <div
        data-biz="1"
        data-owner-empty-hub-shell="1"
        {...ownerStackShellRootProps}
        className={ownerStackShellRootClassName}
      >
        <OwnerChromeHeader
          mode="empty_hub"
          hideTitle
          backHref="/mypage"
          storeName={shopName}
          hubSubtitle={t("business_phase7_079")}
          rightSlot={<div className="flex shrink-0 items-center gap-1">{hubPartialHeaderRight}</div>}
        />
        <main
          className={`mx-auto w-full min-w-0 bg-[var(--biz-app-bg)] ${ownerUnifiedMainLayoutClass} ${ownerMainBottomPad}`}
        >
          <OwnerStackPageSlideShell>{children}</OwnerStackPageSlideShell>
        </main>
        <OwnerToastHost />
      </div>
    );
  }

  if (!selectedRow) {
    return (
      <div
        data-biz="1"
        {...ownerStackShellRootProps}
        className={`${ownerStackShellRootClassName} px-4 py-8`}
      >
        <p className="text-sm text-sam-muted">{t("business_phase7_088")}</p>
      </div>
    );
  }

  const composerHeaderRightSlot = (
    <>
      {ownerNotificationBell}
      {publicStoreSlug ?
        <button
          type="button"
          className="flex h-10 w-10 items-center justify-center rounded-full text-sam-fg hover:bg-sam-surface-muted"
          aria-label={t("biz_nav_public_store")}
          onClick={() => openOwnerStorePreview(publicStoreSlug)}
        >
          <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
            />
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"
            />
          </svg>
        </button>
      : null}
    </>
  );

  const sidebarAddressLabel = formatOwnerSidebarAddress(selectedRow, linkedStoreAddressRow);
  /** IA-12 헤더 상태 칩 — OPS-04 실효 영업 상태(토글 원값 아님). */
  const sidebarCommerce = resolveOwnerStoreCommerceStateLabel(selectedRow);

  /** 「내 정보」 — 미저장 이탈 가드 후 메뉴 닫기 (드로어·PC 사이드바 공통) */
  const onMyInfoLinkClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isOwnerStoreAdminDirtyGuardPath(pathname) && getOwnerBasicInfoDirty()) {
      e.preventDefault();
      emitOwnerBasicInfoLeave({ href: "/my", kind: "sidebar" });
    }
    setMobileMenuOpen(false);
  };

  const sidebarBody = (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col bg-[var(--biz-card-bg)]">
      <div className="border-b border-sam-border-soft bg-[var(--biz-card-bg)] px-3 py-4">
        <div className="flex items-center gap-3">
          <OwnerHubStoreAvatar profileImageUrl={selectedRow.profile_image_url} shopName={shopName} />
          <div className="min-w-0">
            <p className="truncate sam-text-body font-semibold text-sam-fg">{shopName}</p>
          </div>
        </div>
        <div className="mt-3 flex flex-nowrap items-center gap-3">
          {String(selectedRow.approval_status) === "approved" ? (
            <>
              {/* IA-12 — 노출·영업 변경 SSOT 는 /settings. 헤더는 상태 칩 + 링크만. */}
              {selectedRow.is_visible === true ? (
                <BusinessStatusBadge tone="success">{t("business_phase7_029")}</BusinessStatusBadge>
              ) : (
                <BusinessStatusBadge tone="muted">{t("business_phase7_132")}</BusinessStatusBadge>
              )}
              <BusinessStatusBadge tone={sidebarCommerce.isOpenForCommerce ? "success" : "muted"}>
                {t(sidebarCommerce.labelKey)}
              </BusinessStatusBadge>
              <Link
                href={OwnerRoutes.settings(selectedRow.id)}
                className="ml-auto shrink-0 sam-text-xxs font-semibold text-sam-primary underline"
                data-owner-drawer-status-settings-link="1"
                onClick={(e) => {
                  const href = OwnerRoutes.settings(selectedRow.id);
                  if (isOwnerStoreAdminDirtyGuardPath(pathname) && getOwnerBasicInfoDirty()) {
                    e.preventDefault();
                    emitOwnerBasicInfoLeave({ href, kind: "sidebar" });
                  }
                  setMobileMenuOpen(false);
                }}
              >
                {t("owner_stage4_change_in_store_manage")}
              </Link>
            </>
          ) : (
            <>
              {selectedRow.is_visible === true ? (
                <BusinessStatusBadge tone="success">{t("business_phase7_029")}</BusinessStatusBadge>
              ) : (
                <BusinessStatusBadge tone="muted">{t("business_phase7_132")}</BusinessStatusBadge>
              )}
              <BusinessStatusBadge tone="warning">{t("business_phase7_183")}</BusinessStatusBadge>
            </>
          )}
        </div>
      </div>
      <div
        ref={sidebarNavScrollRef}
        className={`flex-1 overflow-y-auto bg-[var(--biz-card-bg)] px-1 py-3 ${OWNER_COMPACT_SHELL_MAX_TW}:min-h-0 ${OWNER_COMPACT_SHELL_MAX_TW}:overscroll-y-contain ${OWNER_COMPACT_SHELL_MAX_TW}:[-webkit-overflow-scrolling:touch]`}
      >
        <BusinessAdminSidebar
          sections={sections}
          pathname={pathname}
          onNavigate={() => setMobileMenuOpen(false)}
          onDirtyNavBlocked={() => setMobileMenuOpen(false)}
        />
      </div>
      <div className="border-t border-sam-border-soft bg-[var(--biz-card-bg)] px-2.5 py-2">
        <BusinessAdminSidebarMyLink onClick={onMyInfoLinkClick} />
      </div>
    </div>
  );

  const mobileDrawerTopBar = (
    <div className="owner-ops-drawer-topbar flex h-14 min-h-14 max-h-14 shrink-0 items-center justify-between gap-2 overflow-hidden border-b border-[var(--biz-card-border)] bg-[var(--biz-card-bg)] px-3 py-0">
      {sidebarAddressLabel ? (
        <div
          className="flex h-full min-h-0 min-w-0 flex-1 items-center gap-1.5 overflow-hidden pr-1 sam-text-xxs font-medium leading-tight text-sam-muted"
          title={sidebarAddressLabel}
        >
          <AddressKindHeadPin kind="master" className="h-4 w-4 shrink-0 [&_svg]:h-4 [&_svg]:w-[0.85rem]" />
          <span className="min-w-0 flex-1 break-words line-clamp-2">{sidebarAddressLabel}</span>
        </div>
      ) : (
        <span className="min-w-0 flex-1" aria-hidden />
      )}
      <button
        type="button"
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sam-fg hover:bg-sam-surface-muted"
        aria-label={t("business_phase7_090")}
        onClick={() => setMobileMenuOpen(false)}
      >
        <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );

  /** IA-20 · D-11 — ≥1280px 고정 사이드바 (표시는 `.owner-ops-desktop-sidebar` CSS 단일 권한, 1280 미만 숨김) */
  const desktopSidebar = (
    <aside
      className="owner-ops-desktop-sidebar"
      aria-label={t("owner_s4_sidebar_label")}
      data-owner-ops-desktop-sidebar="1"
    >
      <div className="flex shrink-0 items-center gap-3 border-b border-sam-border-soft px-3 py-4">
        <OwnerHubStoreAvatar profileImageUrl={selectedRow.profile_image_url} shopName={shopName} />
        <div className="min-w-0">
          <p className="truncate sam-text-body font-semibold text-sam-fg">{shopName}</p>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-1 py-3">
        <BusinessAdminSidebar sections={sections} pathname={pathname} collapsible />
      </div>
      <div className="shrink-0 border-t border-sam-border-soft px-2.5 py-2">
        <BusinessAdminSidebarMyLink onClick={onMyInfoLinkClick} />
      </div>
    </aside>
  );

  return (
    <BusinessAdminStoreProvider value={ctxValue}>
      {isStoresOwnerStackPath(ownerPathNorm) && selectedRow ? desktopSidebar : null}
      {isStoresOwnerStackPath(ownerPathNorm) && selectedRow ?
        <OwnerMobileOpsMenuDrawer
          open={mobileMenuOpen}
          onClose={() => setMobileMenuOpen(false)}
          scrimLabel={t("business_phase7_090")}
          panelLabel={t("business_phase7_076")}
          topBar={mobileDrawerTopBar}
        >
          {sidebarBody}
        </OwnerMobileOpsMenuDrawer>
      : null}
      <OwnerStorePreviewModal
        open={Boolean(storePreviewSlug)}
        slug={storePreviewSlug}
        onClose={closeStorePreview}
      />
      {/* 앱 안 「새 창」 링크(가게 미리보기 → 손님 화면) — 사파리로 튕기지 않고 같은 화면 이동 (설계 2026-11-28 W1) */}
      <InAppLinkHost scope='[data-owner-store-preview="1"]' />
      {/* 터치 기기에서 잘린 글자 전체 보기 (W4) */}
      <TruncatedTitleRevealHost scope='[data-biz="1"]' />
      <div
        data-biz="1"
        {...ownerStackShellRootProps}
        className={ownerStackShellRootClassName}
      >
        <OwnerMobileAdminHeaderTrailingProvider>
          <div className="flex min-w-0 flex-1 min-h-0 flex-col overflow-x-hidden bg-[var(--biz-app-bg)]">
            <OwnerChromeHeader
              mode={
                isOwnerStoreProductComposerRoute ? "composer"
                : isOwnerHubRoute ? "hub"
                : "page"
              }
              storeName={shopName}
              storeId={selectedRow.id}
              storeSlug={selectedRow.slug}
              storeApprovalStatus={selectedRow.approval_status}
              storeIsVisible={selectedRow.is_visible ?? null}
              storeListingBlocker={resolveStoreListingBlocker(selectedRow as unknown as Record<string, unknown>)}
              storeOps={storeOpsForMobileHeader}
              urgentAlertCount={ownerHeaderBellCount}
              stores={hubRuntime?.stores ?? initialStores ?? null}
              pageTitle={pageTitle}
              backHref={
                isOwnerStoreProductComposerRoute ? adminHeaderBackHref : mobileAdminHeaderBackHref
              }
              backIntercept={combinedAdminHeaderBackIntercept}
              backPreferHistory
              backAriaLabel={t("business_phase7_351")}
              opsMenuOpen={mobileMenuOpen}
              rightSlot={isOwnerStoreProductComposerRoute ? composerHeaderRightSlot : undefined}
            />

            <main
              className={`mx-auto w-full min-w-0 bg-[var(--biz-app-bg)] ${ownerUnifiedMainLayoutClass} ${
                // ONE top clearance: `.owner-compact-shell__main` → `--owner-shell-main-pt`.
                // Do not add route-local `pt-[calc(safe-top+…)]` (double gap under fixed header).
                isOwnerDesktopStackViewport || isOwnerStoreProductComposerRoute
                  ? ownerMainBottomPadForChildren
                  : isOwnerFormBottomNavHiddenRoute
                    ? ownerMainBottomPad
                    : ""
              }`}
            >
              <OwnerStackPageSlideShell>{children}</OwnerStackPageSlideShell>
            </main>
            {ownerStackScrollHostPath &&
            selectedRow &&
            !ownerOrderOverlayOpen &&
            !storeOwnerFlyoutSuppressesOwnerMobileBottomNav &&
            !isOwnerFormBottomNavHiddenRoute &&
            !storePreviewSlug ?
              <OwnerMobileBottomNav
                storeId={selectedRow.id}
                storeSlug={selectedRow.slug}
                storeApprovalStatus={selectedRow.approval_status}
                orderBadge={ownerMobileBottomNavOrderBadge}
                customersBadge={ownerMobileBottomNavCustomersBadge}
                scrollHideEnabled
              />
            : null}
          </div>
        </OwnerMobileAdminHeaderTrailingProvider>
      </div>
      <OwnerToastHost />
    </BusinessAdminStoreProvider>
  );
}

function cleanStoreAddressPart(v: string | null | undefined): string {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  if (!s || s === "null" || s === "undefined") return "";
  return s;
}

function storeAddressPartKey(v: string): string {
  return v
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function appendUniqueAddressPart(parts: string[], value: string | null | undefined) {
  const next = cleanStoreAddressPart(value);
  if (!next) return;
  const nextKey = storeAddressPartKey(next);
  if (!nextKey) return;

  const includedByExisting = parts.some((part) => {
    const key = storeAddressPartKey(part);
    return key && key.includes(nextKey);
  });
  if (includedByExisting) return;

  for (let i = parts.length - 1; i >= 0; i -= 1) {
    const key = storeAddressPartKey(parts[i] ?? "");
    if (key && nextKey.includes(key)) parts.splice(i, 1);
  }
  parts.push(next);
}

function formatOwnerSidebarFullAddress(row: StoreRow): string {
  const parts: string[] = [];
  appendUniqueAddressPart(parts, row.detail_address);
  appendUniqueAddressPart(parts, row.address_line2);
  appendUniqueAddressPart(parts, row.formatted_address);
  appendUniqueAddressPart(parts, row.address_line1);
  appendUniqueAddressPart(parts, row.district);
  appendUniqueAddressPart(parts, row.city);
  appendUniqueAddressPart(parts, row.region);
  return parts.join(", ");
}

function formatOwnerSidebarAddressBookRow(row: UserAddressDTO): string {
  return formatUserAddressListPlainLine(row);
}

function formatOwnerSidebarAddress(store: StoreRow, linkedAddress: UserAddressDTO | null): string {
  const fromAddressBook = linkedAddress ? formatOwnerSidebarAddressBookRow(linkedAddress).trim() : "";
  return fromAddressBook || formatOwnerSidebarFullAddress(store);
}
