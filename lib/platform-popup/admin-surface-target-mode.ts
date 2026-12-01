/**
 * Admin/Owner placement selection ↔ campaign_surfaces rows.
 *
 * UI:
 * - GLOBAL (전체) = exclusive — expands at resolve to all six consumer surfaces
 * - COMMUNITY | TRADE | DELIVERY | DELIVERY_OWNER | ADMIN | MYPAGE = multi-select
 *
 * DB: one GLOBAL row OR one+ domain rows (never GLOBAL mixed with domains).
 */

import {
  PLATFORM_POPUP_CONSUMER_SURFACES,
  PLATFORM_POPUP_TARGET_SURFACES,
  type PlatformPopupConsumerSurface,
  type PlatformPopupTargetSurface,
} from "@/lib/platform-popup/types";

function isPlatformPopupTargetSurface(value: string): value is PlatformPopupTargetSurface {
  const v = value === "OWNER_OPS" ? "DELIVERY_OWNER" : value;
  return (PLATFORM_POPUP_TARGET_SURFACES as readonly string[]).includes(v);
}

function isConsumerSurface(value: string): value is PlatformPopupConsumerSurface {
  return (PLATFORM_POPUP_CONSUMER_SURFACES as readonly string[]).includes(value);
}

/**
 * Canonical path examples — must match resolveDibaySurface (+ `popup-critical-path-gates` 제외 경로).
 * P-4 (2026-11-04) · 홈 분리(2026-11-09): `/`·`/home` = 홈, 글쓰기(/write)·결제·주문·채팅 등 실제로 빠지는 경로를 함께 적는다.
 */
export const PLATFORM_POPUP_ADMIN_SURFACE_MODE_OPTIONS = [
  {
    mode: "GLOBAL",
    labelKo: "전체 — 홈·정보 공유·모임·마켓·DIPICK·내정보",
    labelEn: "All — Home, Info, Meetups, Market, DIPICK, My Page",
    helpKo:
      "위 여섯 영역에 동일 팝업 1개가 노출됩니다. telRING·매장 어드민·어드민 화면에는 나오지 않습니다(직접 선택한 경우만). 결제·통화·위험 작업 화면은 시스템이 잠시 가립니다.",
    helpEn:
      "One popup on those six areas. Not shown on telRING, store owner, or Admin screens unless selected directly. Payment, call, and high-risk screens are gated automatically.",
    pagesKo: "여섯 영역 전체",
    pagesEn: "All six areas",
  },
  {
    mode: "HOME",
    labelKo: "홈",
    labelEn: "Home",
    helpKo: "앱 홈에 노출됩니다. 다른 영역과 함께 선택할 수 있습니다.",
    helpEn: "App home. Can be combined with other areas.",
    pagesKo: "/ · /home",
    pagesEn: "/ · /home",
  },
  {
    mode: "COMMUNITY",
    labelKo: "정보 공유",
    labelEn: "Info",
    helpKo: "라운지 정보 공유에 노출됩니다. 다른 영역과 함께 선택할 수 있습니다.",
    helpEn: "Lounge Info. Can be combined with other areas.",
    pagesKo: "/philife · /community",
    pagesEn: "/philife · /community",
  },
  {
    mode: "MOIM",
    labelKo: "모임",
    labelEn: "Meetups",
    helpKo: "라운지 모임에 노출됩니다. 다른 영역과 함께 선택할 수 있습니다.",
    helpEn: "Lounge Meetups. Can be combined with other areas.",
    pagesKo: "/moim",
    pagesEn: "/moim",
  },
  {
    mode: "TRADE",
    labelKo: "마켓",
    labelEn: "Market",
    helpKo: "라운지 마켓에 노출됩니다. 다른 영역과 함께 선택할 수 있습니다.",
    helpEn: "Lounge Market. Can be combined with other areas.",
    pagesKo: "/market · /dibamarket · /post (글쓰기 /write 제외)",
    pagesEn: "/market · /dibamarket · /post (except writing /write)",
  },
  {
    mode: "DELIVERY",
    labelKo: "DIPICK",
    labelEn: "DIPICK",
    helpKo: "DIPICK(배달·매장 이용)에 노출됩니다. 다른 영역과 함께 선택할 수 있습니다.",
    helpEn: "DIPICK (delivery, stores). Can be combined with other areas.",
    pagesKo: "/stores · /delivery · /shop (장바구니·결제·주문 완료 제외)",
    pagesEn: "/stores · /delivery · /shop (except cart, checkout, order complete)",
  },
  {
    mode: "TELRING",
    labelKo: "telRING",
    labelEn: "telRING",
    helpKo: "telRING 목록 화면에만 노출됩니다. 대화방·통화 화면에는 나오지 않습니다.",
    helpEn: "telRING list screen only. Never on chat rooms or call screens.",
    pagesKo: "/community-messenger (대화방·통화 제외)",
    pagesEn: "/community-messenger (except chat rooms and calls)",
  },
  {
    mode: "DELIVERY_OWNER",
    labelKo: "매장 어드민",
    labelEn: "Store admin",
    helpKo: "매장 어드민(사장님) 화면에 노출됩니다. 결제·정산·위험 작업 화면은 시스템이 잠시 가립니다.",
    helpEn: "Delivery Owner screens. Payment, settlement, and high-risk flows are gated automatically.",
    pagesKo: "/stores/owner · /my/business (정산·광고 캐시·주문 상세 제외)",
    pagesEn: "/stores/owner · /my/business (except settlement, ad cash, order detail)",
  },
  {
    mode: "ADMIN",
    labelKo: "어드민",
    labelEn: "Admin",
    helpKo: "어드민 화면에 노출됩니다. 결제·승인·위험 확인 화면은 시스템이 잠시 가립니다.",
    helpEn: "Admin screens. Payment, approval, and danger confirms are gated automatically.",
    pagesKo: "/admin (결제·정산 경로 제외)",
    pagesEn: "/admin (except finance/settlement paths)",
  },
  {
    mode: "MYPAGE",
    labelKo: "내정보",
    labelEn: "My Page",
    helpKo: "내정보 영역에 노출됩니다. 다른 영역과 함께 선택할 수 있습니다.",
    helpEn: "My Page area. Can be combined with other areas.",
    pagesKo: "/mypage · /my (거래 채팅·매장 주문·사업자 화면 제외)",
    pagesEn: "/mypage · /my (except trade chat, store orders, business screens)",
  },
] as const satisfies ReadonlyArray<{
  mode: PlatformPopupTargetSurface;
  labelKo: string;
  labelEn: string;
  helpKo: string;
  helpEn: string;
  pagesKo: string;
  pagesEn: string;
}>;

export type PlatformPopupAdminSurfaceMode = PlatformPopupTargetSurface;

const DOMAIN_ORDER = PLATFORM_POPUP_CONSUMER_SURFACES;

/**
 * Normalize selection for Save / hydrate.
 * GLOBAL exclusive; empty → GLOBAL; OWNER_OPS → DELIVERY_OWNER; stable domain order.
 */
export function normalizeAdminSurfaceSelection(
  raw: readonly string[] | null | undefined
): PlatformPopupTargetSurface[] {
  const list = (raw ?? [])
    .map((s) => {
      const u = String(s).trim().toUpperCase();
      return u === "OWNER_OPS" ? "DELIVERY_OWNER" : u;
    })
    .filter((s): s is PlatformPopupTargetSurface => isPlatformPopupTargetSurface(s));

  if (list.length === 0) return ["GLOBAL"];
  if (list.includes("GLOBAL")) return ["GLOBAL"];

  const domains = DOMAIN_ORDER.filter((d) => list.includes(d));
  return domains.length > 0 ? [...domains] : ["GLOBAL"];
}

/** Toggle GLOBAL (exclusive) or a domain checkbox. Always returns a non-empty selection. */
export function toggleAdminSurfaceSelection(
  current: readonly PlatformPopupTargetSurface[],
  mode: PlatformPopupTargetSurface,
  nextChecked: boolean
): PlatformPopupTargetSurface[] {
  const cur = normalizeAdminSurfaceSelection(current);

  if (mode === "GLOBAL") {
    return ["GLOBAL"];
  }

  if (!isConsumerSurface(mode)) return cur;

  const domains = cur.includes("GLOBAL") ? ([] as PlatformPopupConsumerSurface[]) : cur.filter(isConsumerSurface);

  let next: PlatformPopupConsumerSurface[];
  if (nextChecked) {
    next = domains.includes(mode) ? domains : [...domains, mode];
  } else {
    next = domains.filter((d) => d !== mode);
  }

  return normalizeAdminSurfaceSelection(next);
}

export function isAdminSurfaceSelected(
  selected: readonly PlatformPopupTargetSurface[],
  mode: PlatformPopupTargetSurface
): boolean {
  const cur = normalizeAdminSurfaceSelection(selected);
  if (mode === "GLOBAL") return cur.includes("GLOBAL");
  return !cur.includes("GLOBAL") && cur.includes(mode);
}

/** Save payload from multi-select (or legacy single mode). */
export function surfacesFromAdminSelection(
  selected: readonly PlatformPopupTargetSurface[]
): PlatformPopupTargetSurface[] {
  return normalizeAdminSurfaceSelection(selected);
}

/** @deprecated Prefer surfacesFromAdminSelection — kept for single-mode callers/tests. */
export function surfacesFromAdminTargetMode(
  mode: PlatformPopupAdminSurfaceMode
): PlatformPopupTargetSurface[] {
  return normalizeAdminSurfaceSelection([mode]);
}

/**
 * Hydrate selection from DB rows.
 * GLOBAL wins if present. Else all valid domain rows. Empty → GLOBAL.
 */
export function adminSurfacesFromDb(
  surfaces: readonly string[] | null | undefined
): PlatformPopupTargetSurface[] {
  return normalizeAdminSurfaceSelection(surfaces);
}

/**
 * Legacy single-mode hydrate (first domain when multi). Prefer adminSurfacesFromDb.
 */
export function adminTargetModeFromSurfaces(
  surfaces: readonly string[] | null | undefined
): PlatformPopupAdminSurfaceMode {
  const list = normalizeAdminSurfaceSelection(surfaces);
  return list[0] ?? "GLOBAL";
}

/** Preview frame surface: GLOBAL → TRADE tone; else first selected domain. */
export function previewSurfaceFromAdminSelection(
  selected: readonly PlatformPopupTargetSurface[]
): PlatformPopupTargetSurface {
  const list = normalizeAdminSurfaceSelection(selected);
  if (list.includes("GLOBAL")) return "TRADE";
  return list[0] ?? "TRADE";
}

export function adminSurfaceModeLabel(
  mode: PlatformPopupAdminSurfaceMode,
  lang: "ko" | "en"
): string {
  const normalized = (mode as string) === "OWNER_OPS" ? "DELIVERY_OWNER" : mode;
  const opt = PLATFORM_POPUP_ADMIN_SURFACE_MODE_OPTIONS.find((o) => o.mode === normalized);
  if (!opt) return normalized;
  return lang === "en" ? opt.labelEn : opt.labelKo;
}

/** List/hub label for one or many surfaces. */
export function adminSurfacesSelectionLabel(
  surfaces: readonly string[] | null | undefined,
  lang: "ko" | "en"
): string {
  const list = normalizeAdminSurfaceSelection(surfaces);
  if (list.includes("GLOBAL")) return adminSurfaceModeLabel("GLOBAL", lang);
  return list.map((m) => adminSurfaceModeLabel(m, lang)).join(lang === "en" ? " · " : " · ");
}

/**
 * 빌드 전 감사 P3 / RA-5 (2026-11-17): 말풍선 자리는 홈 머리줄에만 있다 — 말풍선의 노출 위치는 홈으로 고정한다
 * (다른 값을 보내도 홈으로 저장 · 어드민 상세에 「홈 고정」 안내). 말풍선이 아니면 받은 값 그대로. 서버 저장·어드민 화면 공용(순수).
 */
export const PLATFORM_POPUP_TOOLTIP_FIXED_SURFACES: readonly PlatformPopupTargetSurface[] = ["HOME"];

export function platformPopupSurfacesForPresentation<T extends string>(
  presentationType: string | null | undefined,
  surfaces: T[] | undefined
): Array<T | PlatformPopupTargetSurface> | undefined {
  if (String(presentationType ?? "").trim().toLowerCase() === "tooltip") return [...PLATFORM_POPUP_TOOLTIP_FIXED_SURFACES];
  return surfaces;
}
