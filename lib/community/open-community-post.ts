/**
 * 라운지 글 열기 — **단일 함수** (라운지 목록 카드 SSOT 설계 §6 8번 · `docs/audit/lounge-list-card-meta-ssot-2026-12-05.md`).
 *
 * 어느 화면에서 글을 열든(라운지 피드·관심이웃·전체 검색·홈 v1/v2·읽기 안 유사글·광고 글·내 글·내 활동) 이 함수 하나로 연다.
 * ① 들어온 주소 기록(‹ 목적지) ② 목록이 가진 값 보관(최대 20개·5분) ③ 읽기 첫 화면 켜기 ④ 대기 없이 `router.push`.
 *
 * 예전에는 카드만 0.14초 흐려짐을 기다린 뒤 이동했고(N2), 홈·내 글·유사글은 기록 없이 이동해 ‹ 가 라운지로 갔다(N7~N10).
 * 누른 뒤 서버 첫 응답(0.3~0.45초)까지 화면이 멈췄다가 뼈대가 보였다(N1) — 첫 화면 층(`CommunityPostEntrySeedLayer`)이
 * 누른 그 프레임에 목록 값으로 읽기 화면 윗부분을 그린다. 숫자·사진은 그리지 않는다(옛 값일 수 있고 사진 비율을 몰라 자리가 튐).
 */
import { philifeAppPaths } from "@/lib/philife/paths";
import { isUuidString } from "@/lib/shared/uuid-string";
import { beginRouteEntryPerf } from "@/lib/runtime/samarket-runtime-debug";
import {
  markCommunityPostOpenPending,
  parseCommunityPostIdFromHref,
  writeCommunityPostEntryOrigin,
} from "@/lib/community/community-post-entry-nav";
import {
  armCommunityPostArrivalNoMotion,
  clearCommunityPostArrivalNoMotion,
} from "@/lib/community/community-post-arrival-motion";

/** 목록이 이미 가진 값 — 줄형 목록은 가진 것만 넣는다 */
export type CommunityPostEntrySeed = {
  topicLabel?: string;
  isQuestion?: boolean;
  topBadge?: "notice" | "pinned" | null;
  isAd?: boolean;
  authorName?: string;
  regionLabel?: string;
  /** 공개 시각 ISO — 첫 화면이 읽기 화면과 같은 형식(`formatTimeAgo`)으로 그린다 */
  clockIso?: string;
  /** 없으면(undefined) 자리만, "" 이면 읽기 화면처럼 빈 제목 */
  title?: string;
  /**
   * 본문 요약은 넣지 않는다 — 목록 요약은 제목과 겹친 앞부분을 뺀 미리보기라 실제 본문(원문·사진 먼저인 글·가져온 서식 글)과
   * 글자·자리가 달라 교체 때 바뀌어 보인다(재감사). 본문 자리는 뼈대 두 줄.
   */
};

export const COMMUNITY_POST_SEED_MAX = 20;
export const COMMUNITY_POST_SEED_TTL_MS = 5 * 60_000;
/** 첫 화면 층이 실제 화면을 못 만나면 걷는 시간 */
export const COMMUNITY_POST_SEED_LAYER_MAX_MS = 10_000;
/** 두 번 누름 막기 — 예전 카드 진입과 같은 0.8초 */
export const COMMUNITY_POST_OPEN_GUARD_MS = 800;

type SeedEntry = { seed: CommunityPostEntrySeed; savedAt: number };
const seeds = new Map<string, SeedEntry>();

function pruneSeeds(now: number): void {
  for (const [id, e] of seeds) {
    if (e.savedAt + COMMUNITY_POST_SEED_TTL_MS < now) seeds.delete(id);
  }
  while (seeds.size > COMMUNITY_POST_SEED_MAX) {
    const oldest = seeds.keys().next().value;
    if (oldest === undefined) break;
    seeds.delete(oldest);
  }
}

export function rememberCommunityPostSeed(postId: string, seed: CommunityPostEntrySeed, now = Date.now()): void {
  const id = String(postId ?? "").trim();
  if (!id) return;
  seeds.delete(id);
  seeds.set(id, { seed, savedAt: now });
  pruneSeeds(now);
}

export function peekCommunityPostSeed(postId: string, now = Date.now()): CommunityPostEntrySeed | null {
  const id = String(postId ?? "").trim();
  const e = id ? seeds.get(id) : undefined;
  if (!e) return null;
  if (e.savedAt + COMMUNITY_POST_SEED_TTL_MS < now) {
    seeds.delete(id);
    return null;
  }
  return e.seed;
}

/** 시험 전용 */
export function resetCommunityPostSeedsForTest(): void {
  seeds.clear();
  layerState = null;
  seedLayerViewReady = false;
  openGuardHref = null;
  detailLoadingMounted = 0;
  if (openGuardTimer != null) clearTimeout(openGuardTimer);
  openGuardTimer = null;
  emit();
}

/* ── 첫 화면 층 상태 (외부 저장소 — `useSyncExternalStore`) ───────────────────────── */

export type CommunityPostSeedLayerState = {
  postId: string;
  href: string;
  /** 누른 화면 주소 — 이 주소에서 다른 곳(대상 글이 아닌)으로 가면 걷는다 */
  fromPath: string;
  seed: CommunityPostEntrySeed;
  shownAt: number;
};

let layerState: CommunityPostSeedLayerState | null = null;
/** 그림 부품이 받아졌는지 — 받기 전에는 층을 켜지 않는다(켜 놓고 못 그리면 도착 움직임만 사라짐) */
let seedLayerViewReady = false;

export function markCommunityPostSeedLayerViewReady(): void {
  seedLayerViewReady = true;
}
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

export function subscribeCommunityPostSeedLayer(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCommunityPostSeedLayerState(): CommunityPostSeedLayerState | null {
  return layerState;
}

export function getCommunityPostSeedLayerServerState(): CommunityPostSeedLayerState | null {
  return null;
}

/** 실제 화면을 못 만나고 걷음(뒤로가기·10초·다른 이동·없는 글) — 도착 움직임 생략 표시도 지운다 */
export function hideCommunityPostSeedLayer(postId?: string): void {
  if (!layerState) return;
  if (postId && layerState.postId !== postId) return;
  layerState = null;
  clearCommunityPostArrivalNoMotion();
  emit();
}

/**
 * 실제 읽기 화면이 그 글로 그려졌다는 신호 — `CommunityDetail` 첫 레이아웃 단계(그리기 전)에서 부른다.
 * 같은 프레임에 첫 화면 층을 걷는다 → 사용자는 첫 화면 → 실제 화면 교체를 한 번에 본다.
 */
export function markCommunityPostDetailPainted(postId: string): void {
  const id = String(postId ?? "").trim();
  if (!id || !layerState || layerState.postId !== id) return;
  /** 정상 도착 — 도착 움직임 생략 표시는 남긴다(화면 전환 훅이 같은 커밋에서 꺼내 씀 · `community-post-arrival-motion`) */
  layerState = null;
  emit();
}

/**
 * 실제 읽기 화면 첫 렌더에서 1번 읽는다 — 첫 화면 층이 이 글을 보여 주는 중이면 true.
 * 그때는 실제 화면의 나타남 효과(0.22초 흐려짐)를 건너뛴다 — 층을 걷는 프레임에 실제 화면이 투명하면 바탕이 비친다.
 */
export function isCommunityPostSeedArrival(postId: string): boolean {
  const id = String(postId ?? "").trim();
  return Boolean(id) && layerState?.postId === id;
}

/**
 * 글 읽기 로딩 뼈대(`/philife/[postId]/loading.tsx`)가 떠 있는 수.
 * 뼈대가 내려갔는데 실제 화면 신호가 없으면(없는 글·오류 화면) 첫 화면 층을 걷는다 — 「없는 글」 화면을 10초 덮지 않게.
 */
let detailLoadingMounted = 0;

export function noteCommunityPostDetailLoadingMounted(): () => void {
  detailLoadingMounted += 1;
  return () => {
    detailLoadingMounted = Math.max(0, detailLoadingMounted - 1);
    if (detailLoadingMounted !== 0 || !layerState) return;
    const id = layerState.postId;
    /**
     * 실제 화면이 같은 커밋에 그려졌으면 그쪽 신호가 이미 걷었다 — 아니면(없는 글·오류) 여기서 걷는다.
     * 한 박자 뒤에 다시 본다: 개발 모드 StrictMode 는 뼈대를 내렸다 바로 다시 올린다(그때 걷으면 뼈대가 보임).
     */
    const check = () => {
      if (detailLoadingMounted === 0) hideCommunityPostSeedLayer(id);
    };
    if (typeof queueMicrotask === "function") queueMicrotask(check);
    else check();
  };
}

/** 로딩 뼈대(`app/(main)/philife/[postId]/loading.tsx`)가 서버에서 함께 그리는 표시 */
export const COMMUNITY_POST_DETAIL_LOADING_SELECTOR = "[data-community-post-detail-loading]";

/**
 * `root` 안에 **보이는** `selector` 요소가 있는지. 하단 탭 허브 보관대(`HubRetentionStack`)는 숨긴 허브 화면을
 * `Activity hidden`(`display:none`)으로 남겨 두므로, 숨겨진 조상이 있는 요소는 세지 않는다(문서 전체 조회 금지 계약 D1 P3).
 */
export function hasShownElementWithin(root: ParentNode | null | undefined, selector: string): boolean {
  if (!root) return false;
  for (const el of Array.from(root.querySelectorAll(selector))) {
    let node: Element | null = el.parentElement;
    let shown = true;
    while (node && node !== root) {
      if (node instanceof HTMLElement && node.style.display === "none") {
        shown = false;
        break;
      }
      node = node.parentElement;
    }
    if (shown) return true;
  }
  return false;
}

/** 로딩 뼈대가 떠 있는지 — 알림 부품 신호, 또는 `root`(앱 셸) 안 보이는 서버 표시 */
export function isCommunityPostDetailLoadingMounted(root?: ParentNode | null): boolean {
  if (detailLoadingMounted > 0) return true;
  return hasShownElementWithin(root, COMMUNITY_POST_DETAIL_LOADING_SELECTOR);
}

/* ── 글 열기 ─────────────────────────────────────────────────────────────── */

let openGuardHref: string | null = null;
let openGuardTimer: ReturnType<typeof setTimeout> | null = null;

type PushRouter = { push: (href: string, options?: { scroll?: boolean }) => void };

export type OpenCommunityPostClickEvent = {
  defaultPrevented?: boolean;
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  preventDefault?: () => void;
};

function isSameAsCurrentLocation(href: string): boolean {
  if (typeof window === "undefined" || !window.location) return false;
  try {
    const u = new URL(href, window.location.href);
    const norm = (p: string) => p.replace(/\/+$/, "") || "/";
    return norm(u.pathname) === norm(window.location.pathname) && u.search === window.location.search;
  } catch {
    return false;
  }
}

function currentPathname(): string {
  if (typeof window === "undefined") return "";
  return (window.location.pathname || "").replace(/\/+$/, "") || "/";
}

/**
 * 글 열기. 링크 누름에서 부르면 `event` 를 넘긴다 — 새 탭(⌘·Ctrl·가운데 버튼)은 브라우저 기본 동작 그대로 둔다.
 * 반환: 이 함수가 이동을 맡았으면 true.
 */
export function openCommunityPost(input: {
  postId?: string;
  href?: string;
  router: PushRouter;
  seed?: CommunityPostEntrySeed | null;
  event?: OpenCommunityPostClickEvent;
}): boolean {
  const href = (input.href ?? (input.postId ? philifeAppPaths.post(input.postId) : "")).trim();
  const postId = parseCommunityPostIdFromHref(href);
  if (!postId) return false;

  const e = input.event;
  if (e) {
    if (e.defaultPrevented) return false;
    if ((e.button ?? 0) !== 0) return false;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
    e.preventDefault?.();
  }

  /** 두 번 누름 — 같은 글을 0.8초 안에 다시 누르면 무시(다른 글을 누르면 그 글로 — 사용자가 마음을 바꿈) */
  if (openGuardHref === href) return true;

  const fromPath = currentPathname();
  /**
   * 지금 보고 있는 그 글을 다시 연 경우 — 같은 주소면 아무것도 하지 않는다(예전: 같은 주소로 이동 → 서버 요청 1번 낭비).
   * 주소 뒷부분(댓글 위치 등)만 다르면 기록·첫 화면 없이 이동만.
   */
  const samePost = parseCommunityPostIdFromHref(fromPath) === postId;
  if (samePost && isSameAsCurrentLocation(href)) return true;

  if (!samePost) {
    writeCommunityPostEntryOrigin({ postId });
    markCommunityPostOpenPending(postId);
    if (input.seed) rememberCommunityPostSeed(postId, input.seed);
    const seed = peekCommunityPostSeed(postId);
    /**
     * 첫 화면은 실제 글 주소(UUID)에만 — 서버가 UUID 가 아닌 주소를 라운지로 되돌리면(`redirect("/philife")`) 주소가
     * 누른 화면 그대로라 층이 10초 남는다. 그런 주소는 층 없이 이동만.
     */
    if (seed && isUuidString(postId) && seedLayerViewReady) {
      layerState = { postId, href, fromPath, seed, shownAt: Date.now() };
      armCommunityPostArrivalNoMotion(href);
      emit();
    } else {
      /** 앞서 누른 다른 글의 첫 화면이 떠 있으면 걷는다(그 글 자리를 이 글 이동 동안 보이지 않게) */
      hideCommunityPostSeedLayer();
    }
  }

  openGuardHref = href;
  if (openGuardTimer != null) clearTimeout(openGuardTimer);
  openGuardTimer = setTimeout(() => {
    openGuardHref = null;
    openGuardTimer = null;
  }, COMMUNITY_POST_OPEN_GUARD_MS);

  beginRouteEntryPerf("community_detail", href);
  input.router.push(href, { scroll: false });
  return true;
}
