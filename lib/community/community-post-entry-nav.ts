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
      out[postId] = { postId, originHref, savedAt };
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

export function writeCommunityPostEntryOrigin(input: { postId: string; originHref?: string }): void {
  if (typeof window === "undefined") return;
  const postId = String(input.postId ?? "").trim();
  if (!postId) return;
  const originHref = (input.originHref ?? currentCommunityOriginHref()).trim();
  /** 같은 글에서 같은 글을 다시 연 경우(새로고침성) — 자기 자신을 ‹ 목적지로 두지 않는다 */
  if (parseCommunityPostIdFromHref(originHref) === postId) return;
  const map = readOriginMap();
  /**
   * 피드 위치 복원은 앱 공용 규칙(`lib/navigation/app-scroll-memory.ts`)이 한다 — 여기서는 뒤로 목적지(origin)만.
   * (예전 scrollY 칸은 읽는 곳이 없었고 누를 때마다 스크롤 위치를 읽어 화면 배치를 강제했다 — 삭제)
   */
  map[postId] = { postId, originHref, savedAt: Date.now() };
  writeOriginMap(map);
}

/* ── 도착 정리 — 기록은 「그 글을 앱 안에서 연 그 이동」에만 쓴다 (CASE D) ──────────────── */

/**
 * 「이 글 도착은 앱 안 이동이다」 표시 1개 — 시간이 아니라 **주소 변화**로만 켜고 끈다(느린 응답·늦은 알림에도 판정이 같다).
 * 켜는 때: `openCommunityPost`(연 글) · 뒤로/앞으로(popstate 로 온 글) · 새로고침/브라우저 뒤로로 다시 연 문서의 글 ·
 *          글 → 수정·로그인 같은 잠깐 다녀오는 화면(그 글).
 * 끄는 때: 그 글도, 잠깐 다녀오는 화면도 아닌 주소로 바뀜. 외부 로그인 왕복(새 문서)에도 남게 sessionStorage.
 */
const ARRIVAL_KEEP_KEY = "community_post_arrival_keep_v1";

let arrivalInit = false;
let lastObservedPath: string | null = null;

function normalizeObservedPath(pathname: string | null | undefined): string {
  return (String(pathname ?? "").split("?")[0] ?? "").replace(/\/+$/, "") || "/";
}

function readArrivalKeep(): string | null {
  try {
    return sessionStorage.getItem(ARRIVAL_KEEP_KEY);
  } catch {
    return null;
  }
}

function writeArrivalKeep(postId: string | null): void {
  try {
    if (postId) sessionStorage.setItem(ARRIVAL_KEEP_KEY, postId);
    else sessionStorage.removeItem(ARRIVAL_KEEP_KEY);
  } catch {
    /* storage 막힘 */
  }
}

function isReturnFlowPath(path: string): boolean {
  for (const prefix of COMMUNITY_RETURN_BLOCKED_PREFIXES) {
    if (prefix === "/admin" || prefix === "/api") continue;
    if (path === prefix || path.startsWith(`${prefix}/`)) return true;
  }
  return false;
}

/**
 * 글 P 에서 「P 로 들어온 주소」로 돌아가는 이동인가 — ‹ 가 `router.replace` 로 앞 글로 갈 때(글 → 글 → ‹).
 * 그 앞 글도 앱 안에서 연 글이라 기록을 지우면 안 된다(지우면 앞 글의 ‹ 가 처음 화면 대신 라운지로 감).
 */
function returnTargetPostFrom(prevPath: string | null, path: string): string | null {
  if (!prevPath) return null;
  const postHere = parseCommunityPostIdFromHref(path);
  const fromPost = parseCommunityPostIdFromHref(prevPath);
  if (!postHere || !fromPost || postHere === fromPost) return null;
  const origin = readOriginMap()[fromPost];
  if (!origin) return null;
  return normalizeObservedPath(origin.originHref) === path ? postHere : null;
}

/** 예전 칸(v1 · 글 1개만 보관) — 남은 값 정리 1번 */
const LEGACY_ORIGIN_KEY = "community_post_entry_origin_v1";

/** 첫 사용 때 1번 — 뒤로/앞으로 듣기 + 새로고침·브라우저 뒤로로 연 문서의 글 */
function ensureArrivalInit(): void {
  if (arrivalInit || typeof window === "undefined") return;
  arrivalInit = true;
  try {
    sessionStorage.removeItem(LEGACY_ORIGIN_KEY);
  } catch {
    /* storage 막힘 */
  }
  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav && (nav.type === "reload" || nav.type === "back_forward")) {
      const docPost = parseCommunityPostIdFromHref(new URL(nav.name).pathname);
      if (docPost && lastObservedPath == null) writeArrivalKeep(docPost);
    }
  } catch {
    /* 측정 막힘 */
  }
  if (typeof window.addEventListener === "function") {
    window.addEventListener("popstate", () => {
      writeArrivalKeep(parseCommunityPostIdFromHref(window.location.pathname));
    });
  }
}

/** `openCommunityPost` 전용 — 앱 안에서 이 글을 연다는 표시 */
export function markCommunityPostOpenPending(postId: string): void {
  const id = String(postId ?? "").trim();
  if (!id) return;
  ensureArrivalInit();
  writeArrivalKeep(id);
}

/** 앱 셸이 주소가 바뀔 때마다 부른다 (`CommunityPostEntrySeedLayer` 바깥 부품) */
export function noteCommunityAppPathname(pathname: string | null | undefined): void {
  if (typeof window === "undefined") return;
  ensureArrivalInit();
  const path = normalizeObservedPath(pathname);
  const prev = lastObservedPath;
  lastObservedPath = path;
  if (prev === path) return;
  const keep = readArrivalKeep();
  const postHere = parseCommunityPostIdFromHref(path);
  /** 표시된 그 글에 도착(로딩 뼈대 단계 포함) — 유지, 떠날 때 끈다 */
  if (postHere && postHere === keep) return;
  const returnTarget = returnTargetPostFrom(prev, path);
  if (returnTarget) {
    writeArrivalKeep(returnTarget);
    return;
  }
  if (isReturnFlowPath(path)) {
    /** 글에서 바로 들어간 수정·로그인 — 그 글로 돌아올 때 유지. 그 안에서 이어지는 화면(수정 → 로그인)도 유지 */
    const fromPost = prev ? parseCommunityPostIdFromHref(prev) : null;
    if (fromPost) writeArrivalKeep(fromPost);
    return;
  }
  writeArrivalKeep(null);
}

/**
 * 읽기 화면 도착 때(레이아웃 단계). 앱 안 이동 표시가 이 글이 아니면(알림·공유 링크·다른 화면의 일반 링크로 온 글)
 * 그 글의 옛 기록을 지운다 — 같은 글을 나중에 알림으로 다시 열었을 때 옛 출처로 ‹ 가 가지 않게. 여러 번 불러도 결과가 같다.
 */
export function reconcileCommunityPostEntryOriginOnArrival(postId: string): void {
  if (typeof window === "undefined") return;
  const id = String(postId ?? "").trim();
  if (!id) return;
  ensureArrivalInit();
  if (readArrivalKeep() === id) return;
  /**
   * 로딩 뼈대 없이 바로 그려지면 이 레이아웃 단계가 셸의 주소 알림(`noteCommunityAppPathname`, 그리기 뒤)보다 먼저 돈다 —
   * 직전 주소(아직 갱신 전)로 「앞 글로 돌아옴」을 같은 규칙으로 본다.
   */
  const here = typeof window.location?.pathname === "string" ? normalizeObservedPath(window.location.pathname) : "";
  if (here && parseCommunityPostIdFromHref(here) === id && returnTargetPostFrom(lastObservedPath, here) === id) {
    writeArrivalKeep(id);
    return;
  }
  const map = readOriginMap();
  if (!map[id]) return;
  delete map[id];
  writeOriginMap(map);
}

/** 시험 전용 */
export function resetCommunityPostEntryArrivalForTest(): void {
  lastObservedPath = null;
  writeArrivalKeep(null);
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
