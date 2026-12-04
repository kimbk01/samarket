import { resolveCommunityBottomNavEntryHref } from "@/lib/community/community-hub-state";
import { isCommunityHomeSurfacePath } from "@/lib/layout/resolve-main-surface";
import { peekTradeListReturnHref } from "@/lib/trade/location/trade-list-return-href";
import {
  buildTradeMarketplaceEntryHref,
  noteTradeMarketplaceEntryNavigation,
} from "@/lib/trade/location/trade-marketplace-entry-scope";
import { setMainShellPushAxisIntent } from "@/lib/navigation/main-shell-push-axis-intent-ref";
import type { MainShellRoutePushAxis } from "@/components/route-transition/route-transition-config";
import { beginLoungeServiceShowing } from "@/lib/lounge/lounge-service-showing";

/**
 * LOUNGE 2차 메뉴(정보 공유 · 마켓 · 모임) 진입 단일 규칙 — 라운지 머리글 5판 (Owner 「5판대로 구현」 2026-11-28,
 * `docs/audit/lounge-header-tier2-3-2026-11-28/audit.md` §3-00·§5).
 * 들어오는 길 4가지(하단 LOUNGE · 2차 메뉴 · 홈 서비스 칸 · 옆으로 밀기)가 모두 이 모듈만 쓴다.
 * - 각 메뉴 = 그 메뉴의 마지막 3단 탭으로 (정보 공유 = 주제·정렬, 마켓 = 목록 주소, 모임 = 카테고리(화면이 기억))
 * - 하단 LOUNGE = 마지막으로 보던 라운지 메뉴 (이번 실행에 본 메뉴가 없으면 마켓 · 2026-12-01)
 * - 화면 들어오는 방향 = 메뉴 순서 (오른쪽 메뉴로 = 우→좌 · 왼쪽 메뉴로 = 좌→우)
 * - 메뉴를 바꿔도 방문 기록을 쌓지 않는다(replace)
 */
export type LoungeServiceId = "community" | "trade" | "moim";

export const LOUNGE_SERVICE_ORDER: readonly LoungeServiceId[] = ["community", "trade", "moim"];

export const LOUNGE_LAST_SERVICE_KEY = "lounge_last_service_v1";

function pathOnly(href: string | null | undefined): string {
  const raw = (href ?? "").trim();
  const q = raw.indexOf("?");
  const p = (q >= 0 ? raw.slice(0, q) : raw).replace(/\/+$/, "");
  return p || "/";
}

/** 라운지 메뉴 화면(허브 목록) 경로 → 메뉴. 상세·글쓰기 등은 null */
export function resolveLoungeServiceForPath(pathname: string | null | undefined): LoungeServiceId | null {
  const p = pathOnly(pathname);
  if (isCommunityHomeSurfacePath(p)) return "community";
  if (p === "/market") return "trade";
  if (p === "/moim") return "moim";
  return null;
}

export function rememberLoungeService(id: LoungeServiceId): void {
  try {
    globalThis.sessionStorage?.setItem(LOUNGE_LAST_SERVICE_KEY, id);
  } catch {
    /* ignore */
  }
}

export function peekLastLoungeService(): LoungeServiceId | null {
  try {
    const v = globalThis.sessionStorage?.getItem(LOUNGE_LAST_SERVICE_KEY);
    return v === "community" || v === "trade" || v === "moim" ? v : null;
  } catch {
    return null;
  }
}

/**
 * 그 메뉴의 마지막 3단 탭 주소.
 * 마켓: 이번 실행에 본 목록 주소, 없으면 지금 아는 동네가 붙은 기본 주소(하드락 CUT ENTRY-SCOPE — 두 번 이동 없앰),
 * 그것도 모르면 `/market`(동네 확인이 정함).
 */
export function loungeServiceEntryHref(id: LoungeServiceId): string {
  if (id === "community") return resolveCommunityBottomNavEntryHref("/philife", { fromPathname: "/market" });
  if (id === "trade") return peekTradeListReturnHref() ?? buildTradeMarketplaceEntryHref();
  return "/moim";
}

/** 메뉴 순서 방향 — 오른쪽 메뉴로 = rtl(우→좌), 왼쪽 메뉴로 = ltr(좌→우), 같은 메뉴·모름 = null */
export function loungeServiceAxis(
  from: LoungeServiceId | null,
  to: LoungeServiceId
): MainShellRoutePushAxis | null {
  if (!from || from === to) return null;
  return LOUNGE_SERVICE_ORDER.indexOf(to) > LOUNGE_SERVICE_ORDER.indexOf(from) ? "rtl" : "ltr";
}

export function adjacentLoungeService(id: LoungeServiceId, direction: "next" | "prev"): LoungeServiceId | null {
  const i = LOUNGE_SERVICE_ORDER.indexOf(id);
  const j = direction === "next" ? i + 1 : i - 1;
  return LOUNGE_SERVICE_ORDER[j] ?? null;
}

/**
 * 라운지 안 메뉴 이동 (2차 메뉴 누름 · 옆으로 밀기) — 방향 표시 + 기록 안 쌓음.
 * 누른 프레임부터 목표 메뉴 자리 부품(보관 안 된 메뉴일 때)을 보이도록 목표를 알린다 — 방향 연출은 그대로
 * (전체 감사 L9 · Owner 2026-12-05 「메뉴 부분은 상단 기준으로 하는 구현」 · `lounge-service-showing.ts`).
 */
export function goLoungeService(
  router: { replace: (href: string, options?: { scroll?: boolean }) => void },
  from: LoungeServiceId | null,
  to: LoungeServiceId,
  href: string = loungeServiceEntryHref(to)
): string {
  setMainShellPushAxisIntent(loungeServiceAxis(from, to), pathOnly(href));
  noteTradeMarketplaceEntryNavigation(href);
  beginLoungeServiceShowing({
    href,
    fromPath: typeof window !== "undefined" ? window.location.pathname : null,
  });
  /** 스크롤은 `AppScrollMemory` 가 정한다 — Next 기본 스크롤·포커스 맞추기(강제 배치) 끔 (감사 2026-12-03 §6 P4) */
  router.replace(href, { scroll: false });
  return href;
}

/**
 * 하단 LOUNGE 탭 주소 — 마지막으로 보던 라운지 메뉴.
 * - LOUNGE 탭(`/philife`)이 아닌 주소·이미 조건이 붙은 주소는 기존 정보 공유 복원 규칙 그대로.
 * - 라운지 메뉴 화면에서 누르면 그 화면 경로(같은 경로 = 맨 위로 스크롤만).
 */
export function resolveLoungeBottomNavEntryHref(
  href: string,
  options?: { fromPathname?: string | null }
): string {
  const target = pathOnly(href);
  if (target !== "/philife" || href.includes("?")) {
    return resolveCommunityBottomNavEntryHref(href, options);
  }
  const current = resolveLoungeServiceForPath(options?.fromPathname);
  if (current === "trade") return "/market";
  if (current === "moim") return "/moim";
  if (current === "community") return resolveCommunityBottomNavEntryHref(href, options);
  const last = peekLastLoungeService();
  if (last === "trade" || last === "moim") return loungeServiceEntryHref(last);
  if (last === "community") return resolveCommunityBottomNavEntryHref(href, options);
  // 이번 실행에 본 라운지 메뉴가 없으면 마켓 먼저 (메뉴 순서는 그대로 · Owner 지시 2026-12-01 · 설계 v3 §1)
  return loungeServiceEntryHref("trade");
}
