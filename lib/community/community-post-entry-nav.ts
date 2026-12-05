/**
 * Community post-entry navigation contract (어느 화면 → 글 읽기 → ‹).
 *
 * Owns: 글마다 들어온 주소(origin) 기록과 ‹ 목적지 판정. 글 열기 자체는 `open-community-post.ts` 한 곳.
 * 라운지 목록 카드 SSOT 설계 §6 11번 (`docs/audit/lounge-list-card-meta-ssot-2026-12-05.md`):
 * 예전 0.14초 카드 흐려짐 대기·흐려짐 효과는 삭제(누르는 순간 읽기 첫 화면이 대신 — N2).
 */

import {
  buildCommunityFeedHref,
  defaultCommunityNavSelection,
} from "@/lib/community/community-nav";
import { isCommunityHubRootPath } from "@/lib/community/community-hub-state";
import { philifeAppPaths } from "@/lib/philife/paths";
import { isHomeSurfacePath } from "@/lib/layout/resolve-main-surface";
import {
  getMainAppScrollTop,
} from "@/lib/layout/main-app-scroll-root";

/**
 * v2: 글마다 출처를 따로 둔다(글 → 글 → ‹ ‹ 가 앞 글 → 처음 화면으로 — N10).
 * v1 은 칸 1개라 다음 글을 열면 앞 글의 출처가 지워졌다.
 */
const ORIGIN_KEY = "community_post_entry_origin_v2";
const ORIGIN_TTL_MS = 10 * 60_000;
/** 보관 글 수 상한 — 넘으면 오래된 것부터 지운다 */
export const COMMUNITY_POST_ENTRY_ORIGIN_MAX = 20;

export type CommunityPostEntryOrigin = {
  postId: string;
  originHref: string;
  scrollY: number;
  savedAt: number;
};

export function resolveCommunityFeedScrollRoot(
  doc: Document | null | undefined = typeof document === "undefined" ? null : document,
): HTMLElement | null {
  if (!doc) return null;
  const hub = doc.querySelector("[data-main-hub-scroll-body]");
  if (hub instanceof HTMLElement) return hub;
  return null;
}

function readCommunityFeedScrollY(): number {
  if (typeof document === "undefined") return 0;
  try {
    const root = resolveCommunityFeedScrollRoot(document);
    if (root) {
      return Math.max(0, Math.round(root.scrollTop || 0));
    }
  } catch {
    /* */
  }
  try {
    return Math.max(0, Math.round(getMainAppScrollTop()));
  } catch {
    return 0;
  }
}

export function prefersCommunityReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/** UUID-ish `/philife/:postId` only — write/my and messenger links are excluded. */
export function parseCommunityPostIdFromHref(href: string): string | null {
  const raw = (href ?? "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw, "https://samarket.local");
    const path = (u.pathname || "").replace(/\/+$/, "") || "/";
    const m = path.match(/^\/philife\/([^/]+)$/i);
    if (!m) return null;
    const id = decodeURIComponent(m[1] ?? "").trim();
    if (!id) return null;
    const reserved = new Set(["write", "my", "search"]);
    if (reserved.has(id.toLowerCase())) return null;
    return id;
  } catch {
    return null;
  }
}

/** ‹ 로 돌아가면 안 되는 화면 — 글쓰기(다시 쓰기 화면이 열림)·로그인·가입 과정·관리자(앱 밖 영역)·API */
const COMMUNITY_RETURN_BLOCKED_PREFIXES = [
  "/admin",
  "/write",
  "/philife/write",
  "/login",
  "/signup",
  "/auth",
  "/onboarding",
  "/api",
] as const;

/**
 * ‹ 목적지로 쓸 수 있는 주소 = **같은 사이트 안 화면 전부**, 위 차단 목록만 뺀다 (설계 §6 11번 — N7~N10).
 * 예전 허용 목록(라운지·홈·내 글·검색)에 없던 관심이웃 글 목록·내 활동·다른 글에서 연 글이 ‹ 로 라운지에 가던 결함.
 * 앱 밖·옛 기록으로 안 가는 규칙(CASE D)은 `resolveCommunityDetailBackHref` 가 지킨다 — 그 글의 기록일 때만 사용.
 */
export function isSafeCommunityReturnHref(href: string): boolean {
  const raw = (href ?? "").trim();
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return false;
  try {
    const u = new URL(raw, "https://samarket.local");
    if (u.origin !== "https://samarket.local") return false;
    const path = (u.pathname || "").replace(/\/+$/, "") || "/";
    if (isCommunityHubRootPath(path) || isHomeSurfacePath(path)) return true;
    for (const prefix of COMMUNITY_RETURN_BLOCKED_PREFIXES) {
      if (path === prefix || path.startsWith(`${prefix}/`)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function currentCommunityOriginHref(): string {
  if (typeof window === "undefined") return philifeAppPaths.home;
  const path = (window.location.pathname || "").replace(/\/+$/, "") || "/";
  const search = window.location.search || "";
  if (isCommunityHubRootPath(path)) {
    return search ? `${path === "/" ? philifeAppPaths.home : path}${search}` : path === "/" ? philifeAppPaths.home : path;
  }
  return `${path}${search}`;
}

type OriginMap = Record<string, CommunityPostEntryOrigin>;

function readOriginMap(): OriginMap {
  try {
    const raw = sessionStorage.getItem(ORIGIN_KEY);
    if (!raw) return {};
    const j = JSON.parse(raw) as unknown;
    if (!j || typeof j !== "object" || Array.isArray(j)) return {};
    const now = Date.now();
    const out: OriginMap = {};
    for (const [key, v] of Object.entries(j as Record<string, Partial<CommunityPostEntryOrigin>>)) {
      const postId = typeof v?.postId === "string" ? v.postId.trim() : "";
      const originHref = typeof v?.originHref === "string" ? v.originHref.trim() : "";
      const savedAt = typeof v?.savedAt === "number" ? v.savedAt : 0;
      if (!postId || postId !== key || !originHref || !savedAt) continue;
      if (savedAt + ORIGIN_TTL_MS < now) continue;
      out[postId] = { postId, originHref, scrollY: Math.max(0, Math.round(Number(v.scrollY) || 0)), savedAt };
    }
    return out;
  } catch {
    return {};
  }
}

function writeOriginMap(map: OriginMap): void {
  const entries = Object.values(map).sort((a, b) => b.savedAt - a.savedAt).slice(0, COMMUNITY_POST_ENTRY_ORIGIN_MAX);
  const next: OriginMap = {};
  for (const e of entries) next[e.postId] = e;
  try {
    sessionStorage.setItem(ORIGIN_KEY, JSON.stringify(next));
  } catch {
    /* quota */
  }
}

export function writeCommunityPostEntryOrigin(input: {
  postId: string;
  originHref?: string;
  scrollY?: number;
}): void {
  if (typeof window === "undefined") return;
  const postId = String(input.postId ?? "").trim();
  if (!postId) return;
  const originHref = (input.originHref ?? currentCommunityOriginHref()).trim();
  /** 같은 글에서 같은 글을 다시 연 경우(새로고침성) — 자기 자신을 ‹ 목적지로 두지 않는다 */
  if (parseCommunityPostIdFromHref(originHref) === postId) return;
  const scrollY =
    typeof input.scrollY === "number" ? Math.max(0, Math.round(input.scrollY)) : readCommunityFeedScrollY();
  const map = readOriginMap();
  /** 피드 위치 복원은 앱 공용 규칙(`lib/navigation/app-scroll-memory.ts`)이 한다 — 여기서는 뒤로 목적지(origin)만 */
  map[postId] = { postId, originHref, scrollY, savedAt: Date.now() };
  writeOriginMap(map);
}

/* ── 도착 정리 — 기록은 「그 글을 앱 안에서 연 그 이동」에만 쓴다 (CASE D) ──────────────── */

/** `openCommunityPost` 가 방금 연 글 — 이 시간 안에 도착하면 기록 유지 */
const OPEN_PENDING_MS = 15_000;
/** 뒤로·앞으로(popstate) 직후 도착 — 앞서 연 기록을 그대로 쓴다(글 → 글 → ‹ ‹) */
const POPSTATE_ARRIVAL_MS = 10_000;
/** 새로고침 직후 첫 도착 — 같은 이동이 이어진 것 */
const RELOAD_ARRIVAL_MS = 10_000;

const openPending = new Map<string, number>();
let lastPopstateAt = 0;
let popstateListening = false;

function ensurePopstateListener(): void {
  if (popstateListening || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  popstateListening = true;
  window.addEventListener("popstate", () => {
    lastPopstateAt = Date.now();
  });
}

/** `openCommunityPost` 전용 — 앱 안에서 이 글을 연다는 표시 */
export function markCommunityPostOpenPending(postId: string, now = Date.now()): void {
  const id = String(postId ?? "").trim();
  if (!id) return;
  ensurePopstateListener();
  for (const [k, at] of openPending) if (at + OPEN_PENDING_MS < now) openPending.delete(k);
  openPending.set(id, now);
}

function isReloadArrival(): boolean {
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    return nav?.type === "reload" && performance.now() < RELOAD_ARRIVAL_MS;
  } catch {
    return false;
  }
}

/**
 * 글 → 수정·로그인 같은 잠깐 다녀오는 화면 → 그 글로 돌아옴(`router.replace`·로그인 뒤 복귀)은 앱 안 복귀다 — 기록 유지.
 * 주소 변화를 앱 셸이 알려 준다(`CommunityPostEntrySeedLayer` 바깥 부품). 새로고침·외부 로그인 왕복에도 남게 sessionStorage.
 */
const RETURN_FLOW_KEY = "community_post_return_flow_v1";

function isReturnFlowPath(path: string): boolean {
  for (const prefix of COMMUNITY_RETURN_BLOCKED_PREFIXES) {
    if (prefix === "/admin" || prefix === "/api") continue;
    if (path === prefix || path.startsWith(`${prefix}/`)) return true;
  }
  return false;
}

let lastObservedPath: string | null = null;

/** 앱 셸이 주소가 바뀔 때마다 부른다 */
export function noteCommunityAppPathname(pathname: string | null | undefined): void {
  if (typeof window === "undefined") return;
  const path = (String(pathname ?? "").split("?")[0] ?? "").replace(/\/+$/, "") || "/";
  const prev = lastObservedPath;
  lastObservedPath = path;
  if (prev === path) return;
  try {
    if (isReturnFlowPath(path)) {
      const fromPost = prev ? parseCommunityPostIdFromHref(prev) : null;
      /** 글에서 바로 들어간 경우만 표시 — 수정 화면 안에서 로그인 등으로 이어져도 표시는 유지 */
      if (fromPost) sessionStorage.setItem(RETURN_FLOW_KEY, fromPost);
      return;
    }
    sessionStorage.removeItem(RETURN_FLOW_KEY);
  } catch {
    /* storage 막힘 */
  }
}

function readReturnFlowPostId(): string | null {
  try {
    return sessionStorage.getItem(RETURN_FLOW_KEY);
  } catch {
    return null;
  }
}

/**
 * 읽기 화면 도착 때 1번(레이아웃 단계). 앱 안 열기·뒤로/앞으로·새로고침이 아닌 도착(알림·공유 링크·다른 화면의 일반 링크)이면
 * 그 글의 옛 기록을 지운다 — 10분 안에 같은 글을 알림으로 다시 열었을 때 옛 출처로 ‹ 가 가지 않게.
 * 여러 번 불러도 결과가 같다(표시는 시간으로만 만료).
 */
export function reconcileCommunityPostEntryOriginOnArrival(postId: string, now = Date.now()): void {
  if (typeof window === "undefined") return;
  const id = String(postId ?? "").trim();
  if (!id) return;
  ensurePopstateListener();
  const pendingAt = openPending.get(id);
  if (pendingAt != null && pendingAt + OPEN_PENDING_MS >= now) return;
  if (lastPopstateAt && lastPopstateAt + POPSTATE_ARRIVAL_MS >= now) return;
  if (isReloadArrival()) return;
  /** 이 글 → 수정·로그인 → 이 글 (셸의 주소 알림은 이 레이아웃 단계 뒤에 와서 표시가 아직 남아 있다) */
  if (readReturnFlowPostId() === id) return;
  const map = readOriginMap();
  if (!map[id]) return;
  delete map[id];
  writeOriginMap(map);
}

/** 시험 전용 */
export function resetCommunityPostEntryArrivalForTest(): void {
  openPending.clear();
  lastPopstateAt = 0;
  lastObservedPath = null;
}

/** 이 글로 들어온 기록 — 없으면 null (주소로 바로 연 글·알림·공유 링크) */
export function peekCommunityPostEntryOrigin(postId: string): CommunityPostEntryOrigin | null {
  if (typeof window === "undefined") return null;
  const id = String(postId ?? "").trim();
  if (!id) return null;
  return readOriginMap()[id] ?? null;
}

/**
 * Detail back authority.
 * CASE A–C: matching origin for this postId → exact feed context href.
 * CASE D: direct/deeplink (no matching origin) → `/philife` (never stale hub / foreign history).
 */
export function resolveCommunityDetailBackHref(input: { postId: string }): string {
  const postId = String(input.postId ?? "").trim();
  const origin = postId ? peekCommunityPostEntryOrigin(postId) : null;
  if (origin && isSafeCommunityReturnHref(origin.originHref)) {
    return origin.originHref;
  }
  return philifeAppPaths.home;
}

/** Contract helper — default hub href used by tests / fallbacks. */
export function communityDefaultHubHref(): string {
  return buildCommunityFeedHref(philifeAppPaths.home, {
    selection: defaultCommunityNavSelection(),
  });
}
