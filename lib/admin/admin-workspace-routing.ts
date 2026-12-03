/**
 * Platform Admin workspace routing — derived from `adminMenu` SSOT only.
 * LOCK: docs/admin/platform-admin-ia-lock.md · Phase 2 shell
 */

import {
  adminMenu,
  filterMenuByRole,
  type AdminMenuItem,
  type AdminMenuRole,
} from "@/components/admin/admin-menu";
import type { MessageKey } from "@/lib/i18n/messages";

export type AdminWorkspaceId =
  | "dashboard"
  | "members"
  | "finance"
  | "ads"
  | "support"
  | "notifications"
  | "system"
  | "delivery"
  | "trade"
  | "community"
  | "messenger";

/** 상단 탭 묶음 (어드민 감사 4단계 §1-1·§1-2): DIBAY 전체를 보는 공통 탭 | 그 서비스만으로 운영이 끝나는 서비스 탭 */
export type AdminWorkspaceGroup = "common" | "service";

export const ADMIN_WORKSPACE_GROUP_BY_ID: Readonly<Record<AdminWorkspaceId, AdminWorkspaceGroup>> = {
  dashboard: "common",
  members: "common",
  finance: "common",
  ads: "common",
  support: "common",
  notifications: "common",
  system: "common",
  delivery: "service",
  trade: "service",
  community: "service",
  messenger: "service",
};

export type AdminWorkspaceDescriptor = {
  id: AdminWorkspaceId;
  key: string;
  titleKey: MessageKey;
  rootPath: string;
  item: AdminMenuItem;
  /** 탭 막대 묶음 — 묶음이 바뀌는 자리에 구분선·묶음 이름 */
  group: AdminWorkspaceGroup;
};

function workspaceGroupOf(id: string): AdminWorkspaceGroup {
  return ADMIN_WORKSPACE_GROUP_BY_ID[id as AdminWorkspaceId] ?? "common";
}

type AdminPathParts = {
  pathname: string;
  search: string;
  hash: string;
};

function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith("/")) return pathname.slice(0, -1);
  return pathname || "/admin";
}

function splitAdminPath(path: string): AdminPathParts {
  const hashIdx = path.indexOf("#");
  const hash = hashIdx >= 0 ? path.slice(hashIdx) : "";
  const beforeHash = hashIdx >= 0 ? path.slice(0, hashIdx) : path;
  const queryIdx = beforeHash.indexOf("?");
  if (queryIdx < 0) {
    return { pathname: normalizePathname(beforeHash), search: "", hash };
  }
  return {
    pathname: normalizePathname(beforeHash.slice(0, queryIdx)),
    search: beforeHash.slice(queryIdx),
    hash,
  };
}

function normalizePath(path: string): string {
  return splitAdminPath(path).pathname;
}

function normalizeMenuPath(path: string): string {
  const parts = splitAdminPath(path);
  return `${parts.pathname}${parts.search}${parts.hash}`;
}

/** Collect navigable menu paths including matchPaths (pending included for matching). */
export function collectWorkspaceMatchPaths(item: AdminMenuItem): string[] {
  const out: string[] = [];
  function walk(nodes: AdminMenuItem[]) {
    for (const node of nodes) {
      if (node.path) out.push(node.path);
      if (node.matchPaths?.length) out.push(...node.matchPaths);
      if (node.children?.length) walk(node.children);
    }
  }
  if (item.path) out.push(item.path);
  if (item.matchPaths?.length) out.push(...item.matchPaths);
  if (item.children?.length) walk(item.children);
  return out;
}

/**
 * Does `currentPath` match a menu path entry?
 * `/admin` matches only exact home (not every /admin/*).
 */
export function adminPathMatches(currentPath: string, menuPath: string): boolean {
  const current = splitAdminPath(currentPath);
  const target = splitAdminPath(menuPath);
  if (target.pathname === "/admin") {
    if (current.pathname !== "/admin") return false;
  } else if (
    current.pathname !== target.pathname &&
    !current.pathname.startsWith(`${target.pathname}/`)
  ) {
    return false;
  }

  if (target.search) {
    const required = new URLSearchParams(target.search);
    const actual = new URLSearchParams(current.search);
    for (const [key, value] of required.entries()) {
      if (actual.get(key) !== value) return false;
    }
  }

  if (target.hash && current.hash !== target.hash) return false;
  return true;
}

function bestMatchLength(currentPath: string, menuPath: string): number {
  if (!adminPathMatches(currentPath, menuPath)) return -1;
  const current = splitAdminPath(currentPath);
  const target = splitAdminPath(menuPath);
  let score = target.pathname.length * 1000;
  if (target.search) score += target.search.length;
  if (target.hash) score += 100 + target.hash.length;
  if (!target.hash && !current.hash) score += 50;
  if (current.pathname === target.pathname) score += 1;
  return score;
}

/** First leaf path under a workspace (fallback: workspace.path). */
export function resolveWorkspaceRootPath(item: AdminMenuItem): string {
  function firstLeaf(nodes: AdminMenuItem[]): string | null {
    for (const node of nodes) {
      if (node.path) {
        const base = normalizePath(node.path);
        // Prefer non-hash overview roots when available
        if (!node.path.includes("#")) return base;
      }
      if (node.children?.length) {
        const nested = firstLeaf(node.children);
        if (nested) return nested;
      }
    }
    // hash-only fallback
    for (const node of nodes) {
      if (node.path) return normalizePath(node.path);
      if (node.children?.length) {
        const nested = firstLeaf(node.children);
        if (nested) return nested;
      }
    }
    return null;
  }

  if (item.children?.length) {
    const leaf = firstLeaf(item.children);
    if (leaf) return leaf;
  }
  if (item.path) return normalizePath(item.path);
  return "/admin";
}

export function listAdminWorkspaces(
  role: AdminMenuRole,
  menu: AdminMenuItem[] = adminMenu
): AdminWorkspaceDescriptor[] {
  const filtered = filterMenuByRole(menu, role);
  return filtered.map((item) => ({
    id: item.key as AdminWorkspaceId,
    key: item.key,
    titleKey: (item.titleKey ?? `admin_menu_${item.key.replace(/-/g, "_")}`) as MessageKey,
    rootPath: resolveWorkspaceRootPath(item),
    item,
    group: workspaceGroupOf(item.key),
  }));
}

/** 워크스페이스 안에서 현재 경로와 가장 잘 맞는 점수 + 그 메뉴가 별칭(entryAlias)인지 */
function bestWorkspaceMatch(
  item: AdminMenuItem,
  current: string,
  opts?: { ignoreQuery?: boolean }
): { score: number; alias: boolean } {
  let best = { score: -1, alias: false };
  const consider = (path: string, alias: boolean) => {
    const len = opts?.ignoreQuery
      ? bestMatchLength(current, splitAdminPath(path).pathname + splitAdminPath(path).hash)
      : bestMatchLength(current, path);
    if (len > best.score || (len === best.score && len >= 0 && best.alias && !alias)) {
      best = { score: len, alias };
    }
  };
  const walk = (nodes: AdminMenuItem[], aliasParent: boolean) => {
    for (const n of nodes) {
      const alias = aliasParent || n.entryAlias === true;
      if (n.path) consider(n.path, alias);
      for (const m of n.matchPaths ?? []) consider(m, alias);
      if (n.children?.length) walk(n.children, alias);
    }
  };
  if (item.path) consider(item.path, false);
  for (const m of item.matchPaths ?? []) consider(m, false);
  if (item.children?.length) walk(item.children, false);
  return best;
}

/**
 * 현재 경로의 워크스페이스.
 * - `preferredId`(들어온 워크스페이스 기억, 재감사 E-8): 그 워크스페이스 메뉴에 현재 경로가 걸리고(쿼리 무시 포함)
 *   다른 워크스페이스 메뉴가 더 정확히 맞지 않으면 그대로 유지 — 상세·편집·페이지 이동에도 워크스페이스가 바뀌지 않는다
 *   (어드민 감사 4단계 재감사: 더 정확한 원래 메뉴가 있으면 그쪽).
 * - 그 외: 가장 긴 일치. 같은 점수면 원래 메뉴(별칭 아님)가 이긴다 → 주소를 직접 열면 원래 워크스페이스.
 */
export function resolveActiveWorkspace(
  pathname: string,
  role: AdminMenuRole,
  menu: AdminMenuItem[] = adminMenu,
  preferredId?: string | null
): AdminWorkspaceDescriptor {
  const workspaces = listAdminWorkspaces(role, menu);
  const current = normalizeMenuPath(pathname);

  let best: AdminWorkspaceDescriptor | null = null;
  let bestScore = -1;
  let bestAlias = false;

  for (const ws of workspaces) {
    const m = bestWorkspaceMatch(ws.item, current);
    if (m.score > bestScore || (m.score === bestScore && m.score >= 0 && bestAlias && !m.alias)) {
      bestScore = m.score;
      bestAlias = m.alias;
      best = ws;
    }
  }

  if (preferredId && preferredId !== "dashboard") {
    const preferred = workspaces.find((w) => w.id === preferredId);
    if (preferred) {
      const strict = bestWorkspaceMatch(preferred.item, current);
      const loose = strict.score >= 0 ? strict : bestWorkspaceMatch(preferred.item, current, { ignoreQuery: true });
      // 어드민 감사 4단계 재감사 (2026-12-03): 기억한 워크스페이스는 다른 워크스페이스 메뉴가 더 정확히 맞지 않을 때만 유지한다.
      // 예: telRING 대시보드 「배달 주문」 칸 → `/admin/chats?type=store_order` = 배달·매장 › 주문 채팅(쿼리까지 일치)이
      // telRING 「전체」(`/admin/chats`)보다 정확하므로 배달·매장. 방 상세처럼 점수가 같으면 들어온 워크스페이스 유지.
      if (loose.score >= 0 && loose.score >= bestScore) return preferred;
    }
  }

  if (best) return best;
  return (
    workspaces.find((w) => w.id === "dashboard") ??
    workspaces[0] ?? {
      id: "dashboard",
      key: "dashboard",
      titleKey: "admin_menu_home" as MessageKey,
      rootPath: "/admin",
      item: menu[0]!,
      group: "common",
    }
  );
}

export type AdminBreadcrumbCrumb = {
  key: string;
  titleKey?: MessageKey;
  path?: string;
};

/** Ancestors from workspace root to best matching leaf (inclusive). */
export function resolveAdminBreadcrumb(
  pathname: string,
  workspace: AdminWorkspaceDescriptor
): AdminBreadcrumbCrumb[] {
  const crumbs: AdminBreadcrumbCrumb[] = [
    {
      key: workspace.key,
      titleKey: workspace.titleKey,
      path: workspace.rootPath,
    },
  ];

  const current = normalizeMenuPath(pathname);
  const children = workspace.item.children ?? [];
  if (children.length === 0) return crumbs;

  type StackEntry = { node: AdminMenuItem; chain: AdminMenuItem[] };
  const stack: StackEntry[] = children.map((node) => ({ node, chain: [node] }));
  let bestChain: AdminMenuItem[] | null = null;
  let bestScore = -1;

  while (stack.length > 0) {
    const { node, chain } = stack.pop()!;
    const candidates = [
      ...(node.path ? [node.path] : []),
      ...(node.matchPaths ?? []),
    ];
    for (const p of candidates) {
      const score = bestMatchLength(current, p);
      if (score > bestScore) {
        bestScore = score;
        bestChain = chain;
      }
    }
    if (node.children?.length) {
      for (const child of node.children) {
        stack.push({ node: child, chain: [...chain, child] });
      }
    }
  }

  if (!bestChain) return crumbs;

  for (const node of bestChain) {
    if (node.key === workspace.key) continue;
    crumbs.push({
      key: node.key,
      titleKey: node.titleKey,
      path: node.path ? normalizeMenuPath(node.path) : undefined,
    });
  }
  return crumbs;
}

/** True when pathname is under /admin and not owner routes (isolation guard). */
export function isPlatformAdminPathname(pathname: string): boolean {
  const p = normalizePath(pathname);
  if (p.startsWith("/stores/owner")) return false;
  return p === "/admin" || p.startsWith("/admin/");
}
