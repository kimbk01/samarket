/**
 * Marketplace list ↔ detail — presentation coordinator SSOT.
 *
 * VISUAL OWNER = real PostDetailView root (not reconstructed media/price/title/meta).
 * Navigation remains `<Link>` + App Router.
 *
 * FORWARD: session arms source identity only. Covering real detail is FORBIDDEN.
 * REVERSE: retain real detail root until list paint-ready (f462 / a5c29a).
 * Live list bind is optional revalidation — never a cover-only wait.
 */

import { peekTradeListPresentationSession } from "@/lib/trade/marketplace/trade-list-presentation-session";
import { addBounded, setBounded } from "@/lib/collections/bounded-collections";

export type TradeMarketCompositionRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type TradeMarketCompositionDirection = "forward" | "back";

export type TradeMarketCompositionSlot = {
  text: string;
  source: TradeMarketCompositionRect;
  target: TradeMarketCompositionRect;
};

export type TradeMarketCompositionMedia = {
  url: string;
  source: TradeMarketCompositionRect;
  target: TradeMarketCompositionRect;
};

/** Distinguishes legitimate no-image products from media lost mid-transition. */
export type TradeMarketMediaContract = "present" | "absent_by_product";

export type TradeMarketProductCompositionSession = {
  listingId: string;
  generation: number;
  direction: TradeMarketCompositionDirection;
  /** present ⇒ media node required; absent_by_product ⇒ media node must not exist. */
  mediaContract: TradeMarketMediaContract;
  /** Absent product media ⇒ null. Never a placeholder media object. */
  media: TradeMarketCompositionMedia | null;
  price: TradeMarketCompositionSlot | null;
  title: TradeMarketCompositionSlot | null;
  meta: TradeMarketCompositionSlot | null;
  listRouteKey: string | null;
  viewport: { width: number; height: number };
  capturedAt: number;
  /**
   * Flight may start only when true.
   * forward ⇒ real detail photos/text measured (publishTradeMarketProductCompositionTargets).
   * back ⇒ live list photos/text bound once (bindTradeMarketReverseLiveDestinationTargets).
   * Forbidden: viewport estimate or detail-sized reverse fallback as committed destination.
   */
  destinationCommitted: boolean;
};

export type TradeDetailSurfacePhase = "idle" | "entering" | "settled" | "exiting";

export const TRADE_MARKET_COMPOSITION_DURATION_MS = 360;

const STORAGE_KEY = "samarket:trade-market-product-composition:v2";
const TTL_MS = 8_000;

let memory: TradeMarketProductCompositionSession | null = null;
let generationSeq = 0;
const listeners = new Set<() => void>();
/** 목록→상세로 들어간 상품의 목록 슬롯 기억 상한 — 돌아오기 연출용. 넘으면 오래된 상품부터 잊는다(잊으면 연출 없이 일반 표시). */
const LAST_LIST_BY_ID_MAX = 100;
const lastListById = new Map<
  string,
  {
    media: TradeMarketCompositionMedia | null;
    price: TradeMarketCompositionSlot | null;
    title: TradeMarketCompositionSlot | null;
    meta: TradeMarketCompositionSlot | null;
    listRouteKey: string | null;
  }
>();
let detailStanding: TradeMarketProductCompositionSession | null = null;
/** Reverse: live destination bind is allowed once per generation (optional refine). */
let reverseLiveBindGeneration: number | null = null;
let reverseLiveBindCount = 0;
let surfacePhase: TradeDetailSurfacePhase = "idle";
let surfaceListingId: string | null = null;
let retainedSurface: { listingId: string; node: HTMLElement } | null = null;

function notify(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      /* ignore */
    }
  }
}

export function subscribeTradeMarketProductComposition(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function prefersReducedMotion(): boolean {
  if (typeof globalThis === "undefined") return true;
  const mm = (globalThis as { matchMedia?: (q: string) => { matches: boolean } }).matchMedia;
  if (typeof mm !== "function") return false;
  try {
    return mm.call(globalThis, "(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export function readTradeMarketCompositionRect(el: Element | null | undefined): TradeMarketCompositionRect | null {
  if (!el || typeof (el as HTMLElement).getBoundingClientRect !== "function") return null;
  const r = (el as HTMLElement).getBoundingClientRect();
  if (!(r.width > 4 && r.height > 4)) return null;
  return {
    x: Math.round(r.left),
    y: Math.round(r.top),
    width: Math.round(r.width),
    height: Math.round(r.height),
  };
}

function viewportSize(): { width: number; height: number } {
  const win = typeof window !== "undefined" ? window : null;
  return {
    width: Math.max(1, Math.round(win?.innerWidth || 1)),
    height: Math.max(1, Math.round(win?.innerHeight || 1)),
  };
}

/** Reject text targets that sit inside media — prevents image/text split & text-on-image. */
function belowMedia(
  field: TradeMarketCompositionRect | null,
  media: TradeMarketCompositionRect | null
): TradeMarketCompositionRect | null {
  if (!field) return null;
  if (!media) return field;
  if (field.y + 2 < media.y + media.height) return null;
  return field;
}

export function isTradeMarketCompositionDestinationCommitted(
  session: TradeMarketProductCompositionSession | null
): boolean {
  return Boolean(session?.destinationCommitted);
}

function isFresh(session: TradeMarketProductCompositionSession | null): session is TradeMarketProductCompositionSession {
  if (!session) return false;
  if (Date.now() - session.capturedAt > TTL_MS) return false;
  return Boolean(session.listingId && session.generation > 0);
}

/** Image product with lost media must never look like legitimate no-image. */
export function isTradeMarketCompositionMediaOwnershipValid(
  session: Pick<TradeMarketProductCompositionSession, "mediaContract" | "media">
): boolean {
  if (session.mediaContract === "present") return Boolean(session.media?.url);
  return session.media == null;
}

/**
 * Perceptual ownership may begin only when the product composition is fully paintable.
 * IMAGE present ⇒ media paint-ready required. absent_by_product ⇒ no media node; ready immediately.
 * Never allow TEXT-READY + MEDIA-NOT-PAINTED as sole owner.
 */
export function canAcquireTradeMarketCompositionPerceptualOwnership(input: {
  mediaContract: TradeMarketMediaContract;
  media: TradeMarketCompositionMedia | null;
  mediaPaintReady: boolean;
}): boolean {
  if (!isTradeMarketCompositionMediaOwnershipValid(input)) return false;
  if (input.mediaContract === "absent_by_product") return true;
  return input.mediaPaintReady;
}

/** 데운 이미지 URL 상한 — 넘으면 오래된 것부터 잊는다(잊은 URL 은 다음에 브라우저 캐시로 한 번 더 데울 뿐). */
const WARMED_MEDIA_URLS_MAX = 300;
const warmedMediaUrls = new Set<string>();

/** Warm browser image cache while detail/list still owns the screen (pre-handoff). */
export function warmTradeMarketCompositionMedia(url: string | null | undefined): void {
  const src = typeof url === "string" ? url.trim() : "";
  if (!src) return;
  if (typeof Image === "undefined") return;
  if (warmedMediaUrls.has(src)) return;
  addBounded(warmedMediaUrls, src, WARMED_MEDIA_URLS_MAX);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = src;
    if (typeof img.decode === "function") {
      img.decode().catch(() => {
        /* cache warm is best-effort */
      });
    }
  } catch {
    /* ignore */
  }
}

function normalizeSession(raw: TradeMarketProductCompositionSession): TradeMarketProductCompositionSession | null {
  const mediaContract: TradeMarketMediaContract =
    raw.mediaContract === "present" || raw.mediaContract === "absent_by_product"
      ? raw.mediaContract
      : raw.media
        ? "present"
        : "absent_by_product";
  const session: TradeMarketProductCompositionSession = {
    ...raw,
    mediaContract,
    destinationCommitted: Boolean(raw.destinationCommitted),
  };
  if (!isTradeMarketCompositionMediaOwnershipValid(session)) return null;
  return session;
}

function readStorage(): TradeMarketProductCompositionSession | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TradeMarketProductCompositionSession;
    if (!isFresh(parsed)) return null;
    return normalizeSession(parsed);
  } catch {
    return null;
  }
}

function writeStorage(session: TradeMarketProductCompositionSession | null): void {
  if (typeof sessionStorage === "undefined") return;
  try {
    if (!session) sessionStorage.removeItem(STORAGE_KEY);
    else sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    /* ignore */
  }
}

function setSession(session: TradeMarketProductCompositionSession | null): void {
  if (!session) {
    if (memory === null && !readStorage()) return;
    memory = null;
    writeStorage(null);
    queueMicrotask(notify);
    return;
  }
  memory = session;
  writeStorage(session);
  queueMicrotask(notify);
}

export function clearTradeMarketProductComposition(): void {
  reverseLiveBindGeneration = null;
  reverseLiveBindCount = 0;
  surfacePhase = "idle";
  surfaceListingId = null;
  releaseTradeDetailSurfaceRetain();
  setSession(null);
}

export function clearTradeMarketProductCompositionIfGeneration(listingId: string, generation: number): void {
  const session = peekTradeMarketProductComposition();
  if (!session || session.listingId !== listingId || session.generation !== generation) return;
  clearTradeMarketProductComposition();
}

export function peekTradeMarketProductComposition(): TradeMarketProductCompositionSession | null {
  if (memory && isFresh(memory)) return memory;
  if (memory && !isFresh(memory)) {
    memory = null;
    writeStorage(null);
  }
  const fromStore = readStorage();
  if (fromStore) {
    memory = fromStore;
    return fromStore;
  }
  if (!fromStore && typeof sessionStorage !== "undefined") {
    try {
      if (sessionStorage.getItem(STORAGE_KEY)) sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  }
  return null;
}

export function isTradeMarketProductCompositionActive(): boolean {
  return Boolean(peekTradeMarketProductComposition());
}

/**
 * FORWARD COVER = FORBIDDEN. Real PostDetailView must remain visible on enter.
 * Reverse white-gap uses retainTradeDetailSurfaceNode, not this cover.
 */
export function isTradeMarketProductCompositionCoveringDetail(_postId: string): boolean {
  return false;
}

export function peekTradeDetailSurfacePhase(): {
  listingId: string | null;
  phase: TradeDetailSurfacePhase;
} {
  return { listingId: surfaceListingId, phase: surfacePhase };
}

export function setTradeDetailSurfacePhase(listingId: string, phase: TradeDetailSurfacePhase): void {
  surfaceListingId = listingId.trim() || null;
  surfacePhase = phase;
  queueMicrotask(notify);
}

export function peekTradeDetailSurfaceRetain(): { listingId: string } | null {
  return retainedSurface ? { listingId: retainedSurface.listingId } : null;
}

export function peekTradeDetailSurfaceRetainNode(): HTMLElement | null {
  if (!retainedSurface) return null;
  if (typeof document === "undefined") return retainedSurface.node;
  return document.contains(retainedSurface.node) ? retainedSurface.node : null;
}

/**
 * Reverse only: mark the live PostDetailView root as source owner.
 * Must NOT steal the node from React (moving live nodes crashes on unmount).
 */
export function retainTradeDetailSurfaceNode(input: {
  listingId: string;
  rootEl?: HTMLElement | null;
}): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const listingId = input.listingId.trim();
  if (!listingId) return null;
  const held = peekTradeDetailSurfaceRetainNode();
  if (held && retainedSurface?.listingId === listingId) return held;
  if (retainedSurface && retainedSurface.listingId !== listingId) {
    retainedSurface = null;
  }

  const root =
    input.rootEl && input.rootEl.nodeType === 1
      ? input.rootEl
      : (document.querySelector(
          '[data-trade-product-composition-detail-root="1"]'
        ) as HTMLElement | null);
  if (!root) return null;
  root.setAttribute("data-trade-detail-surface-retained", "1");
  root.setAttribute("data-trade-detail-surface-owner", "post-detail-root");
  root.setAttribute("data-trade-detail-surface-phase", "settled");
  root.style.opacity = "1";
  retainedSurface = { listingId, node: root };
  setTradeDetailSurfacePhase(listingId, "settled");
  return root;
}

export function releaseTradeDetailSurfaceRetain(): void {
  const held = retainedSurface;
  retainedSurface = null;
  if (!held?.node) return;
  held.node.removeAttribute("data-trade-detail-surface-retained");
}

export function tradePostIdFromPath(path: string | null | undefined): string | null {
  const p = String(path ?? "").split("?")[0]?.trim() ?? "";
  if (!p.startsWith("/post/")) return null;
  const id = p.slice("/post/".length).split("/")[0]?.trim() ?? "";
  return id || null;
}

export function measureListComposition(cardEl: HTMLElement | null): {
  mediaRect: TradeMarketCompositionRect | null;
  priceRect: TradeMarketCompositionRect | null;
  titleRect: TradeMarketCompositionRect | null;
  metaRect: TradeMarketCompositionRect | null;
} {
  if (!cardEl || typeof cardEl.querySelector !== "function") {
    return { mediaRect: null, priceRect: null, titleRect: null, metaRect: null };
  }
  return {
    mediaRect: readTradeMarketCompositionRect(cardEl.querySelector('[data-ui4-slot="photos"]')),
    priceRect: readTradeMarketCompositionRect(cardEl.querySelector('[data-ui4-slot="price"]')),
    titleRect: readTradeMarketCompositionRect(cardEl.querySelector('[data-ui4-slot="title"]')),
    metaRect: readTradeMarketCompositionRect(cardEl.querySelector('[data-ui4-slot="location"]')),
  };
}

/** Live list card for reverse destination docking (same listing). */
export function findTradeMarketListDestinationCard(listingId: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const id = listingId.trim();
  if (!id) return null;
  const href = `/post/${id}`;
  const exact = document.querySelectorAll(`a[href="${href}"]`);
  const loose =
    exact.length > 0 ? exact : document.querySelectorAll(`a[href^="${href}"]`);
  for (const a of loose) {
    const card =
      (a.closest("[data-market-listing-card='1']") as HTMLElement | null) || null;
    if (card) return card;
  }
  return null;
}

/**
 * Reverse destination is docked when composition rect ≈ live list media/text geometry.
 * Used to gate cover release + sole-owner handoff (D4).
 */
export function isTradeMarketReverseDestinationDocked(input: {
  compositionMedia: TradeMarketCompositionRect | null;
  compositionPrice: TradeMarketCompositionRect | null;
  compositionTitle: TradeMarketCompositionRect | null;
  liveMedia: TradeMarketCompositionRect | null;
  livePrice: TradeMarketCompositionRect | null;
  liveTitle: TradeMarketCompositionRect | null;
}): boolean {
  const near = (a: TradeMarketCompositionRect | null, b: TradeMarketCompositionRect | null) => {
    if (!a || !b) return !a && !b;
    return (
      Math.abs(a.x - b.x) <= 3 &&
      Math.abs(a.y - b.y) <= 3 &&
      Math.abs(a.width - b.width) <= 4 &&
      Math.abs(a.height - b.height) <= 4
    );
  };
  // Prefer media when present; otherwise text slots.
  if (input.liveMedia || input.compositionMedia) {
    return near(input.compositionMedia, input.liveMedia);
  }
  return (
    near(input.compositionPrice, input.livePrice) && near(input.compositionTitle, input.liveTitle)
  );
}

export function measureDetailComposition(root: HTMLElement | null): {
  mediaRect: TradeMarketCompositionRect | null;
  priceRect: TradeMarketCompositionRect | null;
  titleRect: TradeMarketCompositionRect | null;
  metaRect: TradeMarketCompositionRect | null;
} {
  if (!root) {
    return { mediaRect: null, priceRect: null, titleRect: null, metaRect: null };
  }
  return {
    /** 사진 틀(태블릿·맥 4:3 가운데) — 칸 전체가 아니라 실제 사진 틀 (2026-12-05). 틀이 없으면 칸 */
    mediaRect: readTradeMarketCompositionRect(
      root.querySelector('[data-ui5-slot="photos"] [data-trade-detail-gallery]') ??
        root.querySelector('[data-ui5-slot="photos"]')
    ),
    priceRect: readTradeMarketCompositionRect(root.querySelector('[data-ui5-slot="price"]')),
    titleRect: readTradeMarketCompositionRect(root.querySelector('[data-ui5-slot="title"]')),
    metaRect: readTradeMarketCompositionRect(root.querySelector('[data-ui5-slot="location"]')),
  };
}

/**
 * Reverse-only: bind destination targets from the live list card ONCE.
 * Forbidden while scroll restore is still deferred (un-restored GBR must not be authority).
 * Does not restart the clock / generation / notify remount.
 * Returns true when this call performed the bind; false if skipped (pending restore, already bound, or invalid).
 */
export function bindTradeMarketReverseLiveDestinationTargets(input: {
  listingId: string;
  mediaRect: TradeMarketCompositionRect | null;
  priceRect: TradeMarketCompositionRect | null;
  titleRect: TradeMarketCompositionRect | null;
  metaRect: TradeMarketCompositionRect | null;
}): boolean {
  const session = peekTradeMarketProductComposition();
  if (!session || session.listingId !== input.listingId.trim()) return false;
  if (session.direction !== "back") return false;
  // Bind once per generation (optional live refine after retained destination).
  if (reverseLiveBindGeneration === session.generation) return false;

  const hasAny = Boolean(input.mediaRect || input.priceRect || input.titleRect || input.metaRect);
  if (!hasAny) return false;

  memory = {
    ...session,
    media:
      session.media && input.mediaRect
        ? { ...session.media, target: input.mediaRect }
        : session.media,
    price:
      session.price && input.priceRect
        ? { ...session.price, target: input.priceRect }
        : session.price,
    title:
      session.title && input.titleRect
        ? { ...session.title, target: input.titleRect }
        : session.title,
    meta:
      session.meta && input.metaRect
        ? { ...session.meta, target: input.metaRect }
        : session.meta,
    destinationCommitted: true,
  };
  reverseLiveBindGeneration = session.generation;
  reverseLiveBindCount += 1;
  writeStorage(memory);
  queueMicrotask(notify);
  return true;
}

export function peekTradeMarketReverseLiveBindCount(): number {
  return reverseLiveBindCount;
}

export function isTradeMarketReverseLiveDestinationBound(listingId: string, generation: number): boolean {
  const session = peekTradeMarketProductComposition();
  if (!session || session.listingId !== listingId || session.generation !== generation) return false;
  return reverseLiveBindGeneration === generation;
}

/**
 * Forward readiness: commit that real detail composition is measured.
 * Host forward path uses destinationCommitted as handoff gate only —
 * it must NOT drive independent thumbnail→hero media geometric flight (F7 closed).
 * Target rects remain stored for session continuity; reverse dock uses live bind / retained geom.
 */
export function publishTradeMarketProductCompositionTargets(input: {
  listingId: string;
  mediaRect: TradeMarketCompositionRect | null;
  priceRect: TradeMarketCompositionRect | null;
  titleRect: TradeMarketCompositionRect | null;
  metaRect: TradeMarketCompositionRect | null;
}): void {
  const session = peekTradeMarketProductComposition();
  if (!session || session.listingId !== input.listingId.trim()) return;
  if (session.direction !== "forward") return;

  // IMAGE: detail photos measured ⇒ forward handoff may begin (not a morph endpoint).
  if (session.mediaContract === "present") {
    if (!input.mediaRect || !(input.mediaRect.width > 8 && input.mediaRect.height > 8)) return;
  } else if (!input.priceRect && !input.titleRect && !input.metaRect) {
    return;
  }

  const mediaTarget = session.media ? input.mediaRect : null;
  if (session.media && !mediaTarget) return;

  memory = {
    ...session,
    media: session.media && mediaTarget ? { ...session.media, target: mediaTarget } : session.media,
    price: session.price
      ? {
          ...session.price,
          target:
            belowMedia(input.priceRect, mediaTarget) ??
            (mediaTarget
              ? {
                  x: mediaTarget.x,
                  y: mediaTarget.y + mediaTarget.height + 12,
                  width: mediaTarget.width,
                  height: session.price.source.height || 28,
                }
              : input.priceRect) ??
            session.price.target,
        }
      : null,
    title: session.title
      ? {
          ...session.title,
          target:
            belowMedia(input.titleRect, mediaTarget) ??
            (mediaTarget
              ? {
                  x: mediaTarget.x,
                  y: mediaTarget.y + mediaTarget.height + 44,
                  width: mediaTarget.width,
                  height: session.title.source.height || 24,
                }
              : input.titleRect) ??
            session.title.target,
        }
      : null,
    meta: session.meta
      ? {
          ...session.meta,
          target:
            belowMedia(input.metaRect, mediaTarget) ??
            (mediaTarget
              ? {
                  x: mediaTarget.x,
                  y: mediaTarget.y + mediaTarget.height + 72,
                  width: mediaTarget.width,
                  height: session.meta.source.height || 18,
                }
              : input.metaRect) ??
            session.meta.target,
        }
      : null,
    destinationCommitted: true,
  };
  writeStorage(memory);
  queueMicrotask(notify);
}

export function publishTradeMarketProductCompositionStanding(input: {
  listingId: string;
  rootEl: HTMLElement | null;
  imageUrl?: string | null;
  priceText?: string | null;
  titleText?: string | null;
  locationText?: string | null;
  listRouteKey?: string | null;
}): void {
  if (prefersReducedMotion()) {
    detailStanding = null;
    return;
  }
  const root = input.rootEl;
  if (!root) return;
  const measured = measureDetailComposition(root);
  const imageUrl = typeof input.imageUrl === "string" && input.imageUrl.trim() ? input.imageUrl.trim() : null;
  // No imageUrl ⇒ no media node — empty photos footprint is NOT product media.
  const media =
    imageUrl && measured.mediaRect
      ? { url: imageUrl, source: measured.mediaRect, target: measured.mediaRect }
      : null;
  const priceText = (input.priceText ?? "").trim();
  const titleText = (input.titleText ?? "").trim();
  const metaText = (input.locationText ?? "").trim();
  const mediaContract: TradeMarketMediaContract = media ? "present" : "absent_by_product";
  // Image URL without measurable media ⇒ LOST, not absent-by-product — do not stand partial.
  if (imageUrl && !media) {
    detailStanding = null;
    return;
  }
  if (media?.url) warmTradeMarketCompositionMedia(media.url);

  detailStanding = {
    listingId: input.listingId.trim(),
    generation: 0,
    direction: "back",
    mediaContract,
    media,
    price:
      priceText && measured.priceRect
        ? { text: priceText, source: measured.priceRect, target: measured.priceRect }
        : null,
    title:
      titleText && measured.titleRect
        ? { text: titleText, source: measured.titleRect, target: measured.titleRect }
        : null,
    meta:
      metaText && measured.metaRect
        ? { text: metaText, source: measured.metaRect, target: measured.metaRect }
        : null,
    listRouteKey: input.listRouteKey?.trim() || null,
    viewport: viewportSize(),
    capturedAt: Date.now(),
    destinationCommitted: false,
  };
}

export function clearTradeMarketProductCompositionStanding(): void {
  detailStanding = null;
}

export function peekTradeMarketProductCompositionStanding(): TradeMarketProductCompositionSession | null {
  return detailStanding && Date.now() - detailStanding.capturedAt < TTL_MS ? detailStanding : null;
}

export function armTradeMarketProductCompositionForward(input: {
  listingId: string;
  cardEl: HTMLElement | null;
  imageUrl?: string | null;
  priceText?: string | null;
  titleText?: string | null;
  locationText?: string | null;
  listRouteKey?: string | null;
}): TradeMarketProductCompositionSession | null {
  if (prefersReducedMotion()) {
    clearTradeMarketProductComposition();
    return null;
  }
  const listingId = input.listingId.trim();
  const el = input.cardEl;
  if (!listingId || !el) {
    clearTradeMarketProductComposition();
    return null;
  }
  const existing = peekTradeMarketProductComposition();
  if (
    existing &&
    existing.direction === "forward" &&
    existing.listingId === listingId &&
    Date.now() - existing.capturedAt < 500
  ) {
    return existing;
  }

  const measured = measureListComposition(el);
  const imageUrl = typeof input.imageUrl === "string" && input.imageUrl.trim() ? input.imageUrl.trim() : null;
  // CRITICAL: empty list thumbnail footprint ≠ product media.
  const hasMedia = Boolean(imageUrl && measured.mediaRect);
  // Image product missing media geometry ⇒ fail closed (not content-only / LOST).
  if (imageUrl && !hasMedia) {
    clearTradeMarketProductComposition();
    return null;
  }
  const mediaContract: TradeMarketMediaContract = hasMedia ? "present" : "absent_by_product";
  const vp = viewportSize();

  const priceText = (input.priceText ?? "").trim();
  const titleText = (input.titleText ?? "").trim();
  const metaText = (input.locationText ?? "").trim();

  const priceSrc =
    measured.priceRect ??
    (measured.mediaRect
      ? {
          x: measured.mediaRect.x,
          y: measured.mediaRect.y + measured.mediaRect.height + 8,
          width: measured.mediaRect.width,
          height: 20,
        }
      : null);
  const titleSrc =
    measured.titleRect ??
    (priceSrc ? { ...priceSrc, y: priceSrc.y + 22, height: 18 } : null);
  const metaSrc =
    measured.metaRect ??
    (titleSrc ? { ...titleSrc, y: titleSrc.y + 20, height: 16 } : null);

  generationSeq += 1;
  // Forward: source = list photos. target stays list until detail publish commits real photos GBR.
  // Forbidden legacy: estimateDetailMedia / viewport-sized fake end.
  const session: TradeMarketProductCompositionSession = {
    listingId,
    generation: generationSeq,
    direction: "forward",
    mediaContract,
    media:
      hasMedia && measured.mediaRect
        ? { url: imageUrl!, source: measured.mediaRect, target: measured.mediaRect }
        : null,
    price: priceText && priceSrc ? { text: priceText, source: priceSrc, target: priceSrc } : null,
    title: titleText && titleSrc ? { text: titleText, source: titleSrc, target: titleSrc } : null,
    meta: metaText && metaSrc ? { text: metaText, source: metaSrc, target: metaSrc } : null,
    listRouteKey: input.listRouteKey?.trim() || null,
    viewport: vp,
    capturedAt: Date.now(),
    destinationCommitted: false,
  };

  if (session.media?.url) warmTradeMarketCompositionMedia(session.media.url);

  setBounded(
    lastListById,
    listingId,
    {
      media: session.media,
      price: session.price,
      title: session.title,
      meta: session.meta,
      listRouteKey: session.listRouteKey,
    },
    LAST_LIST_BY_ID_MAX
  );
  setSession(session);
  return session;
}

export function armTradeMarketProductCompositionBack(input: {
  listingId: string;
  rootEl: HTMLElement | null;
  imageUrl?: string | null;
  priceText?: string | null;
  titleText?: string | null;
  locationText?: string | null;
  listRouteKey?: string | null;
}): TradeMarketProductCompositionSession | null {
  if (prefersReducedMotion()) {
    clearTradeMarketProductComposition();
    return null;
  }
  const listingId = input.listingId.trim();
  if (!listingId || !input.rootEl) {
    clearTradeMarketProductComposition();
    return null;
  }
  const measured = measureDetailComposition(input.rootEl);
  const remembered = lastListById.get(listingId);
  const retained = peekTradeListPresentationSession();
  const retainedGeom =
    retained && retained.selectedProductId === listingId ? retained.selectedGeometry : null;
  const imageUrl = typeof input.imageUrl === "string" && input.imageUrl.trim() ? input.imageUrl.trim() : null;
  const hasMedia = Boolean(imageUrl && measured.mediaRect);
  // Image product missing reverse media capture ⇒ fail closed (forbidden LOST_DURING_TRANSITION).
  if (imageUrl && !hasMedia) {
    clearTradeMarketProductComposition();
    return null;
  }
  const mediaContract: TradeMarketMediaContract = hasMedia ? "present" : "absent_by_product";
  const vp = viewportSize();

  const listMedia = retainedGeom?.mediaRect ?? remembered?.media?.source ?? null;
  const listPrice = retainedGeom?.priceRect ?? remembered?.price?.source ?? null;
  const listTitle = retainedGeom?.titleRect ?? remembered?.title?.source ?? null;
  const listMeta = retainedGeom?.metaRect ?? remembered?.meta?.source ?? null;
  const hasRetainedDestination = Boolean(
    (hasMedia && listMedia && listMedia.width > 8 && listMedia.height > 8) ||
      (!hasMedia && (listPrice || listTitle || listMeta))
  );

  const priceText = (input.priceText ?? "").trim();
  const titleText = (input.titleText ?? "").trim();
  const metaText = (input.locationText ?? "").trim();

  generationSeq += 1;
  const session: TradeMarketProductCompositionSession = {
    listingId,
    generation: generationSeq,
    direction: "back",
    mediaContract,
    media:
      hasMedia && measured.mediaRect
        ? {
            url: imageUrl!,
            source: measured.mediaRect,
            // Retained list geometry is reverse end. Never detail-sized provisional as sole owner.
            target: listMedia ?? measured.mediaRect,
          }
        : null,
    price:
      priceText && measured.priceRect
        ? {
            text: priceText,
            source: measured.priceRect,
            target: listPrice ?? measured.priceRect,
          }
        : null,
    title:
      titleText && measured.titleRect
        ? {
            text: titleText,
            source: measured.titleRect,
            target: listTitle ?? measured.titleRect,
          }
        : null,
    meta:
      metaText && measured.metaRect
        ? {
            text: metaText,
            source: measured.metaRect,
            target: listMeta ?? measured.metaRect,
          }
        : null,
    listRouteKey: input.listRouteKey?.trim() || remembered?.listRouteKey || null,
    viewport: vp,
    capturedAt: Date.now(),
    // Retained list session already owns destination — no reconstruction wait.
    destinationCommitted: hasRetainedDestination,
  };

  if (session.media?.url) warmTradeMarketCompositionMedia(session.media.url);

  reverseLiveBindGeneration = hasRetainedDestination ? session.generation : null;
  reverseLiveBindCount = hasRetainedDestination ? 1 : 0;
  setSession(session);
  return session;
}

export function armTradeMarketProductCompositionBackFromStandingIfNeeded(input: {
  fromPostId: string;
  listRouteKey: string;
}): TradeMarketProductCompositionSession | null {
  if (peekTradeMarketProductComposition()?.direction === "back") return peekTradeMarketProductComposition();
  return armTradeMarketProductCompositionBackFromStanding(input);
}

/** Standing-backed back when rootEl unavailable: rebuild from standing snapshot geometry. */
export function armTradeMarketProductCompositionBackFromStanding(input: {
  fromPostId: string;
  listRouteKey: string;
}): TradeMarketProductCompositionSession | null {
  const standing = peekTradeMarketProductCompositionStanding();
  if (!standing || standing.listingId !== input.fromPostId.trim()) return null;
  if (peekTradeMarketProductComposition()?.direction === "back") return peekTradeMarketProductComposition();
  const remembered = lastListById.get(standing.listingId);
  const retained = peekTradeListPresentationSession();
  const retainedGeom =
    retained && retained.selectedProductId === standing.listingId ? retained.selectedGeometry : null;
  if (!isTradeMarketCompositionMediaOwnershipValid(standing)) {
    clearTradeMarketProductComposition();
    return null;
  }
  const listMedia = retainedGeom?.mediaRect ?? remembered?.media?.source ?? null;
  const listPrice = retainedGeom?.priceRect ?? remembered?.price?.source ?? null;
  const listTitle = retainedGeom?.titleRect ?? remembered?.title?.source ?? null;
  const listMeta = retainedGeom?.metaRect ?? remembered?.meta?.source ?? null;
  const hasRetainedDestination = Boolean(
    (standing.media && listMedia && listMedia.width > 8 && listMedia.height > 8) ||
      (!standing.media && (listPrice || listTitle || listMeta))
  );
  generationSeq += 1;
  const session: TradeMarketProductCompositionSession = {
    ...standing,
    generation: generationSeq,
    direction: "back",
    mediaContract: standing.mediaContract,
    media: standing.media
      ? {
          ...standing.media,
          source: standing.media.source,
          target: listMedia ?? standing.media.source,
        }
      : null,
    price: standing.price
      ? {
          ...standing.price,
          source: standing.price.source,
          target: listPrice ?? standing.price.source,
        }
      : null,
    title: standing.title
      ? {
          ...standing.title,
          source: standing.title.source,
          target: listTitle ?? standing.title.source,
        }
      : null,
    meta: standing.meta
      ? {
          ...standing.meta,
          source: standing.meta.source,
          target: listMeta ?? standing.meta.source,
        }
      : null,
    listRouteKey: input.listRouteKey || standing.listRouteKey,
    capturedAt: Date.now(),
    destinationCommitted: hasRetainedDestination,
  };
  if (session.media?.url) warmTradeMarketCompositionMedia(session.media.url);

  reverseLiveBindGeneration = hasRetainedDestination ? session.generation : null;
  reverseLiveBindCount = hasRetainedDestination ? 1 : 0;
  setSession(session);
  return session;
}
