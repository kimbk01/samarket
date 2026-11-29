"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { AdminMenuItem } from "../admin-menu";
import { getMenuStatus, getMenuDisplayTitle } from "@/lib/admin-menu-status";
import { useAdminStorePointPendingCount } from "@/components/admin/store-points/AdminStorePointPendingProvider";
import {
  formatAdminBellBadge,
  menuKeyHasUnavailableAdminQueue,
  menuKeysHaveUnavailableAdminQueue,
  sumAdminQueueCountsForMenuKey,
  sumAdminQueueCountsForMenuKeys,
} from "@/lib/admin/admin-action-queue-registry";
import {
  collectMenuPathEntries,
  hasActiveDescendantInMenu,
  isLeafMenuActive,
  menuPathMatchScore,
} from "./admin-sidebar-active-path";
import { shouldPrefetchAdminMenuPath } from "@/lib/admin/admin-menu-prefetch";

/** 묶음 아래 모든 메뉴 키 (자기 자신 제외) — 접힌 묶음 배지 합계용. */
function collectDescendantMenuKeys(items: readonly AdminMenuItem[], out: string[] = []): string[] {
  for (const it of items) {
    out.push(it.key);
    if (it.children?.length) collectDescendantMenuKeys(it.children, out);
  }
  return out;
}

function itemOrChildMatches(item: AdminMenuItem, currentPath: string): boolean {
  if (
    item.path &&
    menuPathMatchScore(currentPath, item.path, { exactPath: item.exactPath === true }) >= 0
  ) {
    return true;
  }
  if (item.matchPaths?.some((p) => menuPathMatchScore(currentPath, p) >= 0)) return true;
  if (
    item.matchPathPrefixes?.some((p) =>
      menuPathMatchScore(currentPath, p, { asPrefix: true }) >= 0
    )
  ) {
    return true;
  }
  if (item.children?.length) return hasActiveDescendantInMenu(item.children, currentPath);
  return false;
}

export function AdminSidebarItem({
  item,
  currentPath,
  depth = 0,
  /** 같은 사이드바 그룹 내 path 집합 — 있으면 leaf 활성은 '가장 긴 prefix 일치'만 true */
  pathsScope,
  /** 모바일 overlay 닫기 — 링크 클릭 시 호출 */
  onClose,
  /** 메뉴 클릭 직후 active 하이라이트 */
  onNavigate,
}: {
  item: AdminMenuItem;
  currentPath: string;
  depth?: number;
  pathsScope?: string[] | ReturnType<typeof collectMenuPathEntries>;
  onClose?: () => void;
  onNavigate?: (path: string) => void;
}) {
  const { tt, t } = useI18n();
  const { queueCategories } = useAdminStorePointPendingCount();
  const hasChildren = item.children && item.children.length > 0;
  /** COUNT SSOT: badge = Σ registry categories mapped to this menu key (admin-action-queue-registry). */
  const menuBadge = sumAdminQueueCountsForMenuKey(item.key, queueCategories);
  const menuBadgeUnavailable = menuKeyHasUnavailableAdminQueue(item.key, queueCategories);
  /** 접힌 묶음 = 자식 메뉴 배지 합계 (같은 업무는 1번만). 펼치면 자식 배지만 보인다. */
  const descendantKeys = hasChildren ? collectDescendantMenuKeys(item.children ?? []) : [];
  const groupBadge = hasChildren ? sumAdminQueueCountsForMenuKeys(descendantKeys, queueCategories) : 0;
  const groupBadgeUnavailable = hasChildren
    ? menuKeysHaveUnavailableAdminQueue(descendantKeys, queueCategories)
    : false;

  const childActive = hasChildren
    ? hasActiveDescendantInMenu(
        item.children ?? [],
        currentPath,
        pathsScope?.length && typeof pathsScope[0] !== "string"
          ? (pathsScope as ReturnType<typeof collectMenuPathEntries>)
          : undefined
      )
    : false;
  const selfMatches = itemOrChildMatches(
    { ...item, children: undefined },
    currentPath
  );
  const [open, setOpen] = useState(childActive || selfMatches);

  useEffect(() => {
    if (childActive || selfMatches) setOpen(true);
  }, [childActive, selfMatches]);

  const pending = item.pendingRoute === true;
  const status = getMenuStatus(item);
  const displayTitle = getMenuDisplayTitle(item.titleKey ? t(item.titleKey) : tt(item.title), status);

  const padding = depth === 0 ? "pl-3" : depth === 1 ? "pl-5" : "pl-7";
  const baseLinkClass = `block rounded-sm py-2 pr-3 text-[13px] leading-5 whitespace-nowrap ${padding}`;
  const activeClass = "admin-sidebar__item-active font-semibold";
  const inactiveClass = pending
    ? "admin-sidebar__item-inactive font-medium opacity-70"
    : "admin-sidebar__item-inactive font-medium";

  const leafIsActive =
    pathsScope && pathsScope.length > 0 && item.path
      ? isLeafMenuActive(item.path, currentPath, pathsScope, item.matchPaths, {
          exactPath: item.exactPath === true,
          matchPathPrefixes: item.matchPathPrefixes,
        })
      : Boolean(
          item.path &&
            menuPathMatchScore(currentPath, item.path, {
              exactPath: item.exactPath === true,
            }) >= 0 &&
            !hasChildren
        );

  const linkClass = `${baseLinkClass} ${leafIsActive ? activeClass : inactiveClass}`;

  /** Section/group: open indicator only — never leaf-active chrome. */
  const groupLabelClass = `flex-1 text-[12px] leading-4 tracking-wide whitespace-nowrap min-w-0 text-left ${
    childActive
      ? "admin-sidebar__group-open font-semibold"
      : pending
        ? "admin-sidebar__group-inactive font-medium opacity-70"
        : "admin-sidebar__group-inactive font-medium"
  }`;

  const groupRowClass = childActive
    ? "admin-sidebar__group-open"
    : "admin-sidebar__group-inactive";

  const toggleOpen = () => setOpen((o) => !o);

  if (hasChildren) {
    return (
      <div className="py-0.5">
        <div className={`flex items-center rounded-sm pl-3 pr-2 py-1.5 ${groupRowClass}`}>
          {item.path ? (
            <Link
              href={item.path}
              prefetch={false}
              className={`${groupLabelClass} cursor-pointer`}
              onClick={(e) => {
                e.preventDefault();
                toggleOpen();
              }}
            >
              {displayTitle}
            </Link>
          ) : (
            <button
              type="button"
              className={`${groupLabelClass} cursor-pointer border-0 bg-transparent p-0 font-inherit`}
              onClick={toggleOpen}
            >
              {displayTitle}
            </button>
          )}
          {!open && groupBadgeUnavailable ? (
            <span
              className="mr-1 shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
              data-admin-menu-group-badge="unavailable"
            >
              !
            </span>
          ) : !open && groupBadge > 0 ? (
            <span
              className="mr-1 shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums"
              data-admin-menu-group-badge={String(groupBadge)}
            >
              {formatAdminBellBadge(groupBadge)}
            </span>
          ) : null}
          <button
            type="button"
            onClick={toggleOpen}
            className="admin-sidebar__toggle shrink-0 rounded p-1 text-[12px] font-semibold"
            aria-expanded={open}
            aria-label={open ? t("common_close_submenu") : t("common_open_submenu")}
          >
            {open ? "▲" : "▼"}
          </button>
        </div>
        {open && (
          <div className="mt-0.5 ml-3 border-l border-white/15 pl-1">
            {item.children!.map((child) => (
              <AdminSidebarItem
                key={child.key}
                item={child}
                currentPath={currentPath}
                depth={depth + 1}
                pathsScope={pathsScope}
                onClose={onClose}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (!item.path) return null;

  const badge = menuBadgeUnavailable ? (
    <span
      className="shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white"
      data-admin-menu-badge="unavailable"
    >
      !
    </span>
  ) : menuBadge > 0 ? (
    <span className="shrink-0 rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white tabular-nums">
      {formatAdminBellBadge(menuBadge)}
    </span>
  ) : null;

  if (pending) {
    return (
      <div className="py-0.5">
        <span
          className={`${linkClass} flex cursor-not-allowed items-center justify-between gap-2`}
          aria-disabled="true"
          title={t("admin_trade_hub_note_page_prep")}
        >
          <span className="truncate">{displayTitle}</span>
          {badge}
        </span>
      </div>
    );
  }

  return (
    <div className="py-0.5">
      <Link
        href={item.path}
        prefetch={shouldPrefetchAdminMenuPath(item.path) ? null : false}
        className={`${linkClass} flex items-center justify-between gap-2`}
        data-admin-sidebar-leaf={leafIsActive ? "active" : "idle"}
        aria-current={leafIsActive ? "page" : undefined}
        onClick={() => {
          onNavigate?.(item.path!);
          onClose?.();
        }}
      >
        <span className="truncate">{displayTitle}</span>
        {badge}
      </Link>
    </div>
  );
}
