"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminShellToolbar } from "@/components/admin/AdminShellToolbar";
import { AdminTestSwitcher } from "@/components/admin/AdminTestSwitcher";
import { AdminNotificationBell } from "@/components/admin/order-notifications/AdminNotificationBell";
import { AdminInboxLink } from "@/components/admin/inbox/AdminInboxLink";
import { AdminStorePointPendingProvider } from "@/components/admin/store-points/AdminStorePointPendingProvider";
import { AdminOpsSoundBanner } from "@/components/admin/shell/AdminOpsSoundBanner";
import { AdminShellProvider, useAdminShell } from "@/components/admin/AdminShellContext";
import { AdminWorkspaceNav } from "@/components/admin/shell/AdminWorkspaceNav";
import { AdminWorkspaceSidebar } from "@/components/admin/shell/AdminWorkspaceSidebar";
import { AdminShellBreadcrumb } from "@/components/admin/shell/AdminShellBreadcrumb";
import { AdminDeliveryCmsRightMenu } from "@/components/admin/shell/AdminDeliveryCmsRightMenu";
import { AdminHeaderClock } from "@/components/admin/shell/AdminHeaderClock";
import { AdminHeaderAccountMenu } from "@/components/admin/shell/AdminHeaderAccountMenu";
import { AdminHeaderQuickSearch } from "@/components/admin/shell/AdminHeaderQuickSearch";
import { AdminConfirmHost } from "@/components/admin/ui/AdminConfirmHost";
import { AdminToastHost } from "@/components/admin/ui/AdminToastHost";
import { AdminTableCardModeHost } from "@/components/admin/shell/AdminTableCardModeHost";
import { InAppLinkHost } from "@/components/admin/shell/InAppLinkHost";
import { TruncatedTitleRevealHost } from "@/components/admin/shell/TruncatedTitleRevealHost";
import {
  listAdminWorkspaces,
  resolveActiveWorkspace,
  resolveAdminBreadcrumb,
} from "@/lib/admin/admin-workspace-routing";
import { isDeliveryCmsSurface } from "@/lib/admin/delivery-cms-nav";
import { adminMenu, filterMenuByRole } from "@/components/admin/admin-menu";
import { filterAdminMenuByAccess } from "@/lib/admin/access/admin-access-ui";
import { canAccessAdminRoute } from "@/lib/admin/access/admin-route-access";
import { AdminRoutePageGate } from "@/components/admin/access/AdminRoutePageGate";
import { useAdminAccessActor } from "@/components/admin/access/use-admin-route-access";
import {
  readAdminEntryWorkspace,
  readSidebarExpanded,
  writeAdminEntryWorkspace,
} from "@/lib/admin-ui-prefs";
import { getAdminRole } from "@/lib/admin-permission";
import type { AdminRole } from "@/lib/admin-menu-config";
import type { AdminMenuRole } from "@/components/admin/admin-menu";
import { OverlayScopeProvider } from "@/components/ui/dibay-overlay/overlay-scope";
import { deliveryScopeAttrs } from "@/lib/ui/delivery-scope";
import { useHtmlShellFlagsSync } from "@/lib/layout/use-html-shell-flags-sync";
import { useAdminWindowClass } from "@/lib/admin/layout/admin-window-class";
import { useOverlayHardwareBack } from "@/lib/ui/overlay-back-stack";

/** 관리자 「배달」 워크스페이스(메뉴 SSOT `resolveActiveWorkspace`) 본문·포털 — 배달 상태색·글자 AA 스코프 */
const ADMIN_DELIVERY_SCOPE = deliveryScopeAttrs("admin");

const AdminLanguageToggleLazy = dynamic(
  () => import("@/components/admin/AdminLanguageToggle").then((m) => m.AdminLanguageToggle),
  { ssr: false }
);

/** Same host + DibayPopupAd as (main) ConditionalAppShell — no Admin-only popup renderer. */
const GlobalPopupHostLazy = dynamic(
  () => import("@/components/platform-popup/GlobalPopupHost").then((m) => m.GlobalPopupHost),
  { ssr: false }
);

const useIsomorphicLayoutEffect =
  typeof window === "undefined" ? useEffect : useLayoutEffect;

function toMenuRole(role: AdminRole): AdminMenuRole {
  if (role === "manager") return "admin";
  if (role === "operator") return "operator";
  return "master";
}

function resolveMenuRole(
  uiRole: AdminRole | undefined,
  _adminMeLoading: boolean
): AdminMenuRole | null {
  if (uiRole) return toMenuRole(uiRole);
  const snapshotRole = getAdminRole();
  return snapshotRole ? toMenuRole(snapshotRole) : null;
}

function IconHamburger() {
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

function IconSearch() {
  return (
    <svg
      className="h-5 w-5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <circle cx="11" cy="11" r="7" />
      <line x1="16.5" y1="16.5" x2="21" y2="21" />
    </svg>
  );
}

const SHELL_ICON_BTN_CLASS =
  "inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-sm border border-[var(--admin-console-border)] bg-[var(--admin-console-surface)] text-[var(--admin-console-fg)] hover:bg-[var(--admin-console-hover)] min-[600px]:h-9 min-[600px]:w-9";

function AdminPlatformShellInner({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  /** 폭 3단 (설계 2026-11-28 §4-1) — C < 600 · M 600~1023 · E ≥ 1024. 방향은 보지 않는다. */
  const windowClass = useAdminWindowClass();
  const [searchRowOpen, setSearchRowOpen] = useState(false);
  const { adminMe, adminMeLoading, effectiveNavPath, setPendingNavPath } = useAdminShell();
  const [sidebarExpanded, setSidebarExpanded] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);

  useIsomorphicLayoutEffect(() => {
    setSidebarExpanded(readSidebarExpanded());
  }, []);

  const menuRole = useMemo(
    () => resolveMenuRole(adminMe?.uiRole, adminMeLoading),
    [adminMe?.uiRole, adminMeLoading]
  );
  const resolvedMenuRole = menuRole ?? "operator";
  const hasMenuRole = Boolean(menuRole);

  /**
   * 머리글 실제 높이 → `--admin-shell-header-height` (셸 루트·문서). 덮개 메뉴·드로어 시작 위치 기준.
   * 첫 그림은 `menuRole` 이 없어 머리글 없는 대기 화면이라 그때 한 번만 돌면 값이 영영 비어 있었다
   * (2026-11-28 Xiaomi 실기: 변수 "" → 메뉴가 기본값 56px 에서 시작해 머리글을 덮음). 머리글이 생긴 뒤 다시 잰다.
   */
  useIsomorphicLayoutEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const sync = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 0) {
        el.style.setProperty("--admin-shell-header-height", `${h}px`);
        // 셸 루트가 기본값(3.5rem)을 정하므로 루트에도 실제 높이를 넣어야 덮개 메뉴가 머리글(탭 줄 포함) 아래에서 시작한다
        el.parentElement?.style.setProperty("--admin-shell-header-height", `${h}px`);
        document.documentElement.style.setProperty("--admin-shell-header-height", `${h}px`);
      }
    };
    sync();
    const ro = new ResizeObserver(sync);
    // border-box: 상단 안전 영역은 머리글 padding 이라 content-box 만 보면 통화 바 표시·늦은 안전 영역 주입·회전 때 다시 재지 않는다
    ro.observe(el, { box: "border-box" });
    return () => ro.disconnect();
  }, [hasMenuRole]);
  const { actor: accessActor } = useAdminAccessActor();

  /**
   * 메뉴 노출 = 서버 권한 (설계 v4 §4-3): 역할 필터 + 접근표 필터.
   * `/me` 로딩 중(actor 없음)에는 기존처럼 역할 필터만 적용한다.
   */
  const accessMenu = useMemo(
    () =>
      accessActor
        ? filterAdminMenuByAccess(filterMenuByRole(adminMenu, resolvedMenuRole), accessActor)
        : adminMenu,
    [accessActor, resolvedMenuRole]
  );

  const workspaces = useMemo(
    () => listAdminWorkspaces(resolvedMenuRole, accessMenu),
    [resolvedMenuRole, accessMenu]
  );
  /** 들어온 워크스페이스 (재감사 E-8) — 별칭 진입점 뒤 상세·편집에서도 유지 */
  const [entryWorkspaceId, setEntryWorkspaceId] = useState<string | null>(null);
  /**
   * 저장된 기억을 읽기 전에는 판정 결과로 덮어쓰지 않는다. 운영 실측(2026-10-30): 새로고침·새 탭에서 첫 렌더의
   * 판정(원래 메뉴)이 저장값을 먼저 덮어써 별칭으로 들어온 워크스페이스가 사라졌다.
   */
  const [entryWorkspaceLoaded, setEntryWorkspaceLoaded] = useState(false);
  useIsomorphicLayoutEffect(() => {
    setEntryWorkspaceId(readAdminEntryWorkspace());
    setEntryWorkspaceLoaded(true);
  }, []);
  const activeWorkspace = useMemo(
    () => resolveActiveWorkspace(effectiveNavPath, resolvedMenuRole, accessMenu, entryWorkspaceId),
    [effectiveNavPath, resolvedMenuRole, accessMenu, entryWorkspaceId]
  );
  const rememberWorkspace = useCallback((workspaceId: string) => {
    setEntryWorkspaceId(workspaceId);
    writeAdminEntryWorkspace(workspaceId);
  }, []);
  useEffect(() => {
    // 기억과 다른 워크스페이스로 판정되면(그 워크스페이스 메뉴 밖으로 이동) 판정 결과를 새 기억으로
    if (!entryWorkspaceLoaded) return;
    if (activeWorkspace.id !== entryWorkspaceId) rememberWorkspace(activeWorkspace.id);
  }, [activeWorkspace.id, entryWorkspaceId, entryWorkspaceLoaded, rememberWorkspace]);
  const navigateInActiveWorkspace = useCallback(
    (path: string) => {
      rememberWorkspace(activeWorkspace.id);
      setPendingNavPath(path);
    },
    [activeWorkspace.id, rememberWorkspace, setPendingNavPath]
  );
  const navigateToWorkspace = useCallback(
    (path: string, workspaceId?: string) => {
      if (workspaceId) rememberWorkspace(workspaceId);
      setPendingNavPath(path);
    },
    [rememberWorkspace, setPendingNavPath]
  );
  const crumbs = useMemo(
    () => resolveAdminBreadcrumb(effectiveNavPath, activeWorkspace),
    [effectiveNavPath, activeWorkspace]
  );
  const isDeliveryWorkspace = activeWorkspace.id === "delivery";
  const showDeliveryCmsRightMenu = useMemo(() => {
    const pathOnly = effectiveNavPath.split("?")[0] ?? "";
    return isDeliveryCmsSurface(pathOnly);
  }, [effectiveNavPath]);

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  /** E 로 넓어지면 덮개 메뉴·🔍 줄을 닫는다 (E 는 사이드 메뉴·머리글 검색이 항상 보임). */
  useEffect(() => {
    if (windowClass === "E") setDrawerOpen(false);
    if (windowClass !== "C") setSearchRowOpen(false);
  }, [windowClass]);
  useEffect(() => {
    setDrawerOpen(false);
    setSearchRowOpen(false);
  }, [effectiveNavPath]);
  /**
   * 사이드 메뉴 모양 — E: 사용자가 정한 펼침/숨김 · C·M: ☰ 덮개 메뉴(항상 펼친 글자).
   */
  /** Android ◁ = 덮개 메뉴·🔍 줄 닫기 (열려 있을 때만 — 닫혀 있으면 기본 뒤로) */
  useOverlayHardwareBack(drawerOpen && windowClass !== "E", closeDrawer);
  useOverlayHardwareBack(searchRowOpen && windowClass === "C", () => setSearchRowOpen(false));
  /** E 에서 접음 = 메뉴 숨김. C·M 은 ☰ 덮개 메뉴(글자 전체) — 접힌 막대 없음 (Owner 「권장안 진행」 2026-12-03). */
  const sidebarHidden = windowClass === "E" && !sidebarExpanded;
  const handleSidebarExpandedChange = useCallback((expanded: boolean) => {
    setSidebarExpanded(expanded);
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    /** Esc = 덮개 메뉴 닫기 — 1024 미만 PC 창(600~1023)도 덮개 메뉴를 쓰므로 키보드로 닫을 수 있어야 한다 (2026-12-03) */
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [drawerOpen]);

  const roleLabel = adminMe?.uiRole
    ? t(
        adminMe.uiRole === "master"
          ? "admin_role_master"
          : adminMe.uiRole === "manager"
            ? "admin_role_manager"
            : "admin_role_operator"
      )
    : undefined;

  /** 상단 공통 조회·계정 메뉴 — 접근표로 열 수 있는 화면만 (actor 로딩 중이면 숨김). */
  const canSearchMembers = accessActor ? canAccessAdminRoute("/admin/users", accessActor) : false;
  const canSearchOrders = accessActor ? canAccessAdminRoute("/admin/stores/orders", accessActor) : false;
  const canManageStaff = accessActor ? canAccessAdminRoute("/admin/staff", accessActor) : false;

  /** D1 F1 — `<html>` 셸 속성(`[data-admin-console="v2"]` 유무) 갱신 */
  useHtmlShellFlagsSync(!!menuRole);

  if (!menuRole) {
    return <div className="min-h-screen bg-sam-app" aria-busy="true" />;
  }

  return (
    <AdminStorePointPendingProvider>
      {/* AdminOpsRealtimeBridge — single Admin-shell RT/sound/awareness owner (P0-A) */}
      <div
        data-admin
        data-admin-console="v2"
        className="admin-platform-shell flex h-[100dvh] max-h-[100dvh] w-full min-w-0 max-w-full flex-col overflow-hidden bg-[var(--admin-console-bg)]"
        style={
          {
            /** 본문 왼쪽 메뉴 실제 폭 — 아래 고정 가로 스크롤 막대(AdminTableBottomHorizontalScroll) 위치 기준. C·M 은 덮개 메뉴·E 숨김은 0 */
            ["--admin-sidebar-width" as string]:
              windowClass !== "E" || !sidebarExpanded ? "0rem" : "16rem",
          } as React.CSSProperties
        }
      >
        <header
          ref={headerRef}
          className="admin-platform-shell__header sticky top-0 z-40 flex min-w-0 shrink-0 flex-col border-b border-[var(--admin-console-border)] bg-[var(--admin-console-surface)] pt-[var(--safe-top)]"
        >
          {/*
           * 2단 헤더 (감사 UX-01~03): 1단 = 브랜드·조회·도구·계정, 2단 = 워크스페이스 탭 전용 한 줄.
           * 한 줄에 함께 두면 도구 묶음이 탭 폭을 빼앗아 1280px 에서 탭 8개가 가려졌다.
           * 언어 전환·홈페이지 이동은 계정 메뉴 안으로 옮겨 1024px 에서도 1단이 넘치지 않는다.
           */}
          <div className="flex min-h-12 min-w-0 items-center gap-2 px-3 py-1.5 sm:gap-3 sm:px-4">
            <button
              type="button"
              className={`${SHELL_ICON_BTN_CLASS} min-[1024px]:hidden`}
              onClick={() => setDrawerOpen((v) => !v)}
              aria-expanded={drawerOpen}
              aria-label={drawerOpen ? t("admin_shell_sidebar_collapse") : t("admin_shell_sidebar_expand")}
              data-admin-shell-menu-button="1"
            >
              <IconHamburger />
            </button>

            <Link
              href="/admin"
              prefetch={false}
              className="shrink-0 text-[15px] font-bold leading-5 tracking-wide text-[var(--admin-console-fg)] max-[600px]:hidden"
              onClick={() => setPendingNavPath("/admin")}
            >
              {t("admin_brand")}
            </Link>

            <div className="min-w-0 flex-1 max-[600px]:hidden">
              {windowClass !== "C" ? (
                <AdminHeaderQuickSearch canSearchMembers={canSearchMembers} canSearchOrders={canSearchOrders} />
              ) : null}
            </div>
            <div className="min-w-0 flex-1 min-[600px]:hidden" aria-hidden />

            <div className="ml-auto flex shrink-0 items-center justify-end gap-1 min-[600px]:gap-1.5 sm:gap-2">
              {canSearchMembers || canSearchOrders ? (
                <button
                  type="button"
                  className={`${SHELL_ICON_BTN_CLASS} min-[600px]:hidden`}
                  onClick={() => setSearchRowOpen((v) => !v)}
                  aria-expanded={searchRowOpen}
                  aria-label={t("admin_shell_search_label")}
                  data-admin-shell-search-button="1"
                >
                  <IconSearch />
                </button>
              ) : null}
              <AdminHeaderClock />
              <AdminShellToolbar
                sidebarExpanded={sidebarExpanded}
                onSidebarExpandedChange={handleSidebarExpandedChange}
              />
              <AdminTestSwitcher />
              <AdminInboxLink />
              <AdminNotificationBell />
              {/* 관리자 계정 — 1024 폭에서도 보인다 (이름 · 역할 · 계정 메뉴 · 언어 · 홈페이지) */}
              <AdminHeaderAccountMenu
                displayName={adminMe?.displayName ?? null}
                loginId={adminMe?.loginId ?? null}
                roleLabel={roleLabel ?? null}
                canManageStaff={canManageStaff}
                languageToggle={<AdminLanguageToggleLazy />}
              />
            </div>
          </div>

          {windowClass === "C" && searchRowOpen ? (
            <div className="border-t border-[var(--admin-console-border)] px-3 py-2" data-admin-shell-search-row="1">
              <AdminHeaderQuickSearch
                canSearchMembers={canSearchMembers}
                canSearchOrders={canSearchOrders}
                layout="row"
              />
            </div>
          ) : null}

          <div className="flex min-w-0 items-center border-t border-[var(--admin-console-border)] px-3 sm:px-4">
            <AdminWorkspaceNav
              workspaces={workspaces}
              activeId={activeWorkspace.id}
              onNavigate={navigateToWorkspace}
            />
          </div>
          {/* 관리자 운영 알림음 잠금 해제·「알림음 켜기」 띠 (감사 SD4·SD9) */}
          <AdminOpsSoundBanner />
        </header>

        <div className="admin-platform-shell__body relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
          {drawerOpen ? (
            <div
              className="fixed inset-0 z-[45] bg-black/50 min-[1024px]:hidden"
              onClick={closeDrawer}
              aria-hidden
              data-admin-shell-menu-backdrop="1"
            />
          ) : null}

          {/* Single sidebar instance — CSS handles desktop flow vs mobile drawer (avoids double active DOM). */}
          <div
            className="admin-platform-shell__sidebar-slot flex h-full min-h-0 shrink-0"
            data-admin-window-class={windowClass}
          >
            <AdminWorkspaceSidebar
              workspace={activeWorkspace}
              currentPath={effectiveNavPath}
              hidden={sidebarHidden}
              isDrawerOpen={drawerOpen}
              onClose={closeDrawer}
              onNavigate={navigateInActiveWorkspace}
              roleLabel={roleLabel}
            />
          </div>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <div
              className="admin-platform-shell__page-chrome shrink-0 border-b border-[var(--admin-console-border)] bg-[var(--admin-console-surface)] px-3 py-2 min-[600px]:px-4"
              data-admin-page-chrome="1"
            >
              <AdminShellBreadcrumb crumbs={crumbs} />
            </div>
            <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
              <main
                className="admin-platform-shell__content min-h-0 w-full min-w-0 flex-1 overflow-x-auto overflow-y-auto px-3 pt-3 pb-[max(0.75rem,var(--safe-bottom))] min-[600px]:px-4 min-[600px]:pt-4 min-[600px]:pb-[max(1rem,var(--safe-bottom))] min-[1024px]:overflow-x-hidden"
                data-admin-main-content="1"
                data-delivery-scope={isDeliveryWorkspace ? "admin" : undefined}
              >
                <OverlayScopeProvider attrs={isDeliveryWorkspace ? ADMIN_DELIVERY_SCOPE : null}>
                  <AdminRoutePageGate>{children}</AdminRoutePageGate>
                </OverlayScopeProvider>
              </main>
              {showDeliveryCmsRightMenu ? (
                <Suspense fallback={null}>
                  <AdminDeliveryCmsRightMenu />
                </Suspense>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      <GlobalPopupHostLazy />
      <AdminConfirmHost />
      <AdminToastHost />
      <AdminTableCardModeHost />
      <InAppLinkHost scope="[data-admin]" />
      <TruncatedTitleRevealHost scope="[data-admin]" />
    </AdminStorePointPendingProvider>
  );
}

/** Platform Admin console shell v2 — layout.tsx entry via AdminShell. */
export function AdminPlatformShell({ children }: { children: React.ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex h-[100dvh] items-center justify-center bg-[var(--admin-console-bg)] text-sm text-[var(--admin-console-muted)]">
          …
        </div>
      }
    >
      <AdminShellProvider>
        <AdminPlatformShellInner>{children}</AdminPlatformShellInner>
      </AdminShellProvider>
    </Suspense>
  );
}
