"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatTimeAgo } from "@/lib/utils/format";
import { useDibayDomainChromeElementProps } from "@/lib/ui/dibay-domain-chrome";
import { CommunityPostCategoryRow } from "@/components/community/post-detail/CommunityPostCategoryRow";
import { CommunityAuthorRow } from "@/components/community/ui/CommunityAuthorRow";
import { CommunityCard } from "@/components/community/ui/CommunityCard";
import { COMMUNITY_RENDERER_ID } from "@/components/community/CommunityUiScope";
import { CM_PAGE_CLASS, CM_TITLE_CLASS } from "@/lib/community/community-ui-classes";
import { COMMUNITY_FONT_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import { computeRouteTransitionEnterKind } from "@/components/route-transition/route-transition-enter-kind";
import { routeTransitionClassForKind } from "@/components/route-transition/route-transition-config";
import {
  parseCommunityPostIdFromHref,
  prefersCommunityReducedMotion,
} from "@/lib/community/community-post-entry-nav";
import {
  COMMUNITY_POST_SEED_LAYER_MAX_MS,
  hasShownElementWithin,
  hideCommunityPostSeedLayer,
  isCommunityPostDetailLoadingMounted,
  type CommunityPostSeedLayerState,
} from "@/lib/community/open-community-post";

const BONE = "rounded-ui-rect bg-sam-border-soft/70 motion-safe:animate-pulse";
/**
 * 자리만 — 같은 부품을 그리되 글자는 보이지 않게(칩·동그라미 테두리는 뼈대처럼 남음).
 * 목록이 갖지 않은 값은 같은 부품에 빈 글자를 넣어 자리만 그린다(높이 = 실제 줄) — 「익명」·기본 주제 같은
 * 대체 글자를 그리면 실제 값과 다른 내용이 잠깐 보이고, 다른 높이의 뼈대면 교체 때 제목이 움직인다.
 */
const PLACEHOLDER_TEXT_CLASS = "[&_*]:!text-transparent";

/** 없는 글·오류 화면(`NotFoundClient`·`app/error.tsx`·`app/(main)/error.tsx`)이 앱 셸 안에 보이게 붙었는지 */
function isAppTerminalScreenShown(shellRoot: ParentNode | null | undefined): boolean {
  return hasShownElementWithin(shellRoot, "[data-app-terminal-screen]");
}

function normalizePath(p: string | null | undefined): string {
  return (String(p ?? "").split("?")[0] ?? "").replace(/\/+$/, "") || "/";
}

type Box = {
  top: number;
  left: number;
  width: number;
  height: number;
  divider: string | null;
  /** 누른 화면에 1단 머리줄이 없음(홈 v1·v2 — `suppressMainTier1`) → 층이 읽기 머리줄 자리를 같은 높이로 비워 그린다 */
  drawHeaderSlot: boolean;
};

function firstVisibleStickyHeader(main: Element): HTMLElement | null {
  for (const header of Array.from(main.querySelectorAll("[data-app-sticky-header]"))) {
    if (header instanceof HTMLElement && header.getBoundingClientRect().height > 0) return header;
  }
  return null;
}

/**
 * 본문 자리 = 머리줄 **1단(제목 줄) 바로 아래**부터 메인 칸 끝까지.
 * 읽기 화면 머리줄은 1단뿐이고, 라운지·홈 머리줄의 1단과 같은 높이(`sector-header-shell--embedded`)다 →
 * 처음부터 실제 읽기 본문 자리에 그려서, 도착 때 머리줄이 바뀌어도 본문이 움직이지 않는다(라운지 2·3단은 이 층이 덮음).
 * 1단 아래 구분선은 지금 머리줄과 같은 색으로 층 맨 위에 그린다(읽기 머리줄 아래 선 자리).
 * 문서 전체가 아니라 이 층의 부모(셸 루트) 기준 — 허브 보관대가 숨겨 둔 화면의 머리줄(높이 0)은 건너뛴다
 * (D1 P3 `hub-retention-dom-query-contract`).
 */
function measureBodyBox(layer: HTMLElement | null): { box: Box | null; observe: Element[] } {
  const shellRoot = layer?.parentElement;
  if (!shellRoot || typeof window === "undefined") return { box: null, observe: [] };
  const main = shellRoot.querySelector(":scope > main");
  if (!(main instanceof HTMLElement)) return { box: null, observe: [] };
  const m = main.getBoundingClientRect();
  const header = firstVisibleStickyHeader(main);
  let top = m.top;
  let divider: string | null = null;
  const drawHeaderSlot = !header;
  if (header) {
    /**
     * 1단 「내용」 아래 — 라운지 1단(`header`)은 자기 아래 선 1px 이 더 있고(53px) 읽기 1단은 52px + 바깥 선이다.
     * 둘 다 같은 안쪽 머리줄(52px)을 가지므로 그 아래를 기준으로 한다(로컬 실측 375px: 라운지 53/52, 읽기 52/52).
     */
    const bar = header.querySelector(":scope > header");
    const barContent = bar?.firstElementChild ?? bar;
    const barBottom =
      barContent instanceof HTMLElement ? barContent.getBoundingClientRect().bottom : header.getBoundingClientRect().bottom;
    const cs = window.getComputedStyle(header);
    const bw = Number.parseFloat(cs.borderBottomWidth) || 0;
    top = barBottom;
    divider = bw > 0 ? `${bw}px solid ${cs.borderBottomColor}` : null;
  }
  const bottom = Math.min(m.bottom, window.innerHeight);
  return {
    box: { top, left: m.left, width: m.width, height: Math.max(0, bottom - top), divider, drawHeaderSlot },
    observe: header ? [main, header] : [main],
  };
}

function enterClassFor(fromPath: string, toHref: string): string | null {
  if (prefersCommunityReducedMotion()) return null;
  /** 지금 그 두 화면 사이의 움직임 그대로(라운지 → 글 = 약한 전환, 홈 → 글 = 오른쪽에서 밀기) — 도착 때는 움직이지 않는다 */
  const kind = computeRouteTransitionEnterKind(fromPath, normalizePath(toHref), {
    popstateBack: false,
    lastForwardAxisRef: { current: null },
  });
  return routeTransitionClassForKind(kind);
}

/**
 * 읽기 첫 화면 층 — 라운지 목록 카드 SSOT 설계 §6 9번 (`docs/audit/lounge-list-card-meta-ssot-2026-12-05.md`).
 *
 * 글을 누른 **같은 프레임**에 목록 값으로 읽기 화면 윗부분(주제 줄·작성자 줄·제목·요약)을 그린다.
 * 실제 읽기 화면과 같은 부품·간격(`CommunityPostCategoryRow`·`CommunityAuthorRow size=detail`·`CM_TITLE_CLASS`) → 교체 때 자리가 움직이지 않는다.
 * 숫자·사진은 그리지 않는다. 걷는 때: 실제 화면이 그 글로 그려짐(같은 프레임) · 로딩 뼈대가 내려감(없는 글·오류) ·
 * 다른 주소로 감 · 뒤로가기 · 10초. 주소로 바로 연 글·뒤로가기로 온 글에는 켜지 않는다(`openCommunityPost` 만 켬).
 * 셸은 가벼운 `CommunityPostEntrySeedLayerHost` 만 시작 때 싣고, 이 그림 부품은 한가할 때 미리 받는다.
 * 움직임(`enterClass`)은 바탕(회색)을 가진 `sam-domain-shell` 에 건다 — 실기 2026-12-06 Samsung 홈→글: 안쪽 내용에만 걸어
 * 바탕이 누르자마자 홈을 덮고 내용만 밀려 들어와 약 0.17초 빈 화면이 보였다. 바깥 층은 투명이라 밀려 오는 동안 누른 화면이 보인다.
 */
export function CommunityPostEntrySeedLayerView({ state }: { state: CommunityPostSeedLayerState }) {
  const { language } = useI18n();
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const [openedSearch] = useState(search);
  const [box, setBox] = useState<Box | null>(null);
  const [enterClass] = useState(() => enterClassFor(state.fromPath, state.href));
  const layerRef = useRef<HTMLDivElement | null>(null);

  /**
   * 주소가 바뀔 때마다 다시 잰다 — 도착하면 머리줄이 읽기 머리줄로 바뀌어 높이가 달라진다.
   * 처음 잰 자리 그대로면 제목이 실제 화면보다 아래(또는 머리줄을 덮음)에 있다가 교체 때 튄다.
   * 같은 커밋(그리기 전)이라 새 머리줄 기준으로 바로 맞춰진다.
   */
  useLayoutEffect(() => {
    const measure = () => {
      const r = measureBodyBox(layerRef.current);
      setBox((prev) =>
        prev && r.box && prev.top === r.box.top && prev.left === r.box.left && prev.width === r.box.width &&
        prev.height === r.box.height && prev.divider === r.box.divider &&
        prev.drawHeaderSlot === r.box.drawHeaderSlot
          ? prev
          : r.box
      );
      return r.observe;
    };
    const targets = measure();
    /** 머리줄·메인 칸 크기가 바뀌면(화면 회전·키보드·머리줄 줄 수) 다시 잰다 — 층이 떠 있는 동안만 */
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => void measure()) : null;
    for (const el of targets) ro?.observe(el);
    const onResize = () => void measure();
    window.addEventListener("resize", onResize);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [pathname]);

  /** 다른 주소로 가면 걷는다 — 누른 화면에 머무는 동안(서버 첫 응답 전)과 대상 글 주소는 유지 */
  useEffect(() => {
    const path = normalizePath(pathname);
    if (path === normalizePath(state.fromPath)) return;
    if (parseCommunityPostIdFromHref(path) !== state.postId) {
      hideCommunityPostSeedLayer(state.postId);
      return;
    }
    /**
     * 대상 글 주소에 도착 — 화면에서 직접 보고 **확실한 때만** 걷는다:
     * ① 실제 읽기 화면이 그려짐(그쪽 레이아웃 단계가 같은 커밋에 걷음 — 여기 오기 전)
     * ② 로딩 뼈대가 붙었다가 실제 화면 없이 내려감(없는 글·오류) ③ 없는 글·오류 화면이 바로 붙음.
     * 주소가 먼저 바뀌고 뼈대가 아직 안 붙은 틈(뼈대 코드 조각을 받는 중)은 「뼈대 없음」이 아니다 — 예전에는 다음 프레임에
     * 뼈대가 없다고 걷어서, 그 틈 동안 빈 화면이 보였다(재감사 실측). 끝까지 아무것도 안 오면 10초 안전 장치.
     */
    const postId = state.postId;
    /** 조회 범위 = 앱 셸(이 층의 부모) — 숨긴 허브 화면은 `hasShownElementWithin` 이 뺀다 */
    const shellRoot = layerRef.current?.parentElement ?? null;
    let sawLoading = false;
    const check = () => {
      if (isCommunityPostDetailLoadingMounted(shellRoot)) {
        sawLoading = true;
        return;
      }
      if (sawLoading || isAppTerminalScreenShown(shellRoot)) hideCommunityPostSeedLayer(postId);
    };
    check();
    const mo = typeof MutationObserver === "function" ? new MutationObserver(check) : null;
    mo?.observe(document.body, { childList: true, subtree: true });
    return () => mo?.disconnect();
  }, [pathname, state.fromPath, state.postId]);

  /**
   * 누른 화면에 머무는 동안 검색어·탭(주소 뒷부분)이 바뀌면 걷는다 — 사용자가 다른 일을 시작했고,
   * 글 이동은 그 뒤 화면 교체로 끊긴다(남겨 두면 바뀐 목록 위에 글 자리가 10초까지 남음).
   */
  useEffect(() => {
    if (search === openedSearch) return;
    if (normalizePath(pathname) !== normalizePath(state.fromPath)) return;
    hideCommunityPostSeedLayer(state.postId);
  }, [search, openedSearch, pathname, state.fromPath, state.postId]);

  useEffect(() => {
    /**
     * 안전 장치 10초 — 이동 자체가 끝나지 않을 때(주소가 안 바뀜·아무 화면도 안 옴)만 걷는다.
     * 대상 글 주소에 도착해 로딩 뼈대가 떠 있으면 걷지 않는다: 뼈대가 내려가는 순간(실제 화면·없는 글·오류)을 위 감시가
     * 확실히 잡으므로, 여기서 걷으면 느린 서버(10초 넘음)에서 층 → 뼈대 → 실제 화면으로 두 번 바뀌어 보였다(재감사 실측).
     */
    const timer = window.setTimeout(
      () => {
        const shellRoot = layerRef.current?.parentElement ?? null;
        const atTarget = parseCommunityPostIdFromHref(normalizePath(window.location.pathname)) === state.postId;
        if (atTarget && isCommunityPostDetailLoadingMounted(shellRoot)) return;
        hideCommunityPostSeedLayer(state.postId);
      },
      Math.max(0, state.shownAt + COMMUNITY_POST_SEED_LAYER_MAX_MS - Date.now())
    );
    const onPop = () => hideCommunityPostSeedLayer(state.postId);
    window.addEventListener("popstate", onPop);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("popstate", onPop);
    };
  }, [state.postId, state.shownAt]);

  const headerSlotChrome = useDibayDomainChromeElementProps(state.href);
  const seed = state.seed;
  const topicLabel = seed.topicLabel?.trim() ?? "";
  const authorName = seed.authorName?.trim() ?? "";
  /** 읽기 화면 작성자 줄과 같은 형식(`CommunityPostDetailAuthorRow` → `formatTimeAgo`) */
  const timeLabel =
    seed.clockIso && !Number.isNaN(Date.parse(seed.clockIso)) ? formatTimeAgo(seed.clockIso, language) : "";
  const style: CSSProperties = box
    ? {
        top: box.top,
        left: box.left,
        width: box.width,
        height: box.height,
        ...(box.divider ? { borderTop: box.divider, boxSizing: "border-box" } : {}),
      }
    : { inset: 0 };

  return (
    <div
      ref={layerRef}
      className="fixed z-[25] overflow-hidden"
      style={style}
      data-community-post-seed-layer={state.postId}
      aria-busy="true"
    >
      <div
        className={`sam-domain-shell flex h-full min-h-0 min-w-0 flex-col ${enterClass ?? ""}`}
        data-community-ui=""
        data-community-renderer={COMMUNITY_RENDERER_ID}
      >
        <div
          className={`mx-auto flex h-full min-h-0 w-full min-w-0 flex-col ${CM_PAGE_CLASS} ${COMMUNITY_FONT_CLASS}`}
        >
          {box?.drawHeaderSlot ? (
            /**
             * 홈처럼 1단 머리줄이 없는 화면에서 연 글 — 읽기 머리줄(안전 영역 + 한 줄 + 아래 선)과 같은 높이·색의 빈 자리.
             * 도착하면 그 자리에 실제 머리줄(‹·공유·알림)이 그려지고 본문은 움직이지 않는다.
             */
            <div
              aria-hidden
              data-community-seed-header-slot=""
              {...headerSlotChrome}
              className="w-full shrink-0 border-b border-[color:var(--dibay-domain-divider,var(--sector-header-border))] bg-[color:var(--dibay-domain-surface,var(--sector-header-bg))] pt-[var(--safe-top)]"
            >
              <div className="h-[var(--sector-header-h,52px)]" />
            </div>
          ) : null}
          <article className="w-full min-w-0 px-4 pb-6">
            <div className="mx-auto max-w-3xl">
              <CommunityCard>
                <div className={topicLabel ? undefined : PLACEHOLDER_TEXT_CLASS} aria-hidden={topicLabel ? undefined : true}>
                  <CommunityPostCategoryRow
                    label={topicLabel || "\u00a0"}
                    isQuestion={seed.isQuestion}
                    topBadge={seed.topBadge ?? null}
                    isAd={seed.isAd}
                    /** 실제 화면은 늘 오른쪽 칸(번역 보기)을 넘긴다 — 같은 줄 모양을 위해 빈 칸 */
                    trailing={<span aria-hidden className="shrink-0" />}
                  />
                </div>
                <div className={authorName ? undefined : PLACEHOLDER_TEXT_CLASS} aria-hidden={authorName ? undefined : true}>
                  <CommunityAuthorRow
                    authorName={authorName || "\u200b"}
                    locationLabel={seed.regionLabel ?? ""}
                    /**
                     * 이름이 없을 때 자리 글자는 보이지 않는 폭 0 글자(`\u200b`) — 공백(nbsp)은 이름 다듬기(`trim`)에 지워져
                     * 이름 줄이 0 높이가 되어 제목이 3.6px 위에 그려졌다(실기 2026-12-06 Samsung 글→인기글·로컬 실측 40 / 43.6).
                     * 둘째 줄(지역·시간)은 실제 화면에 늘 있다(시간은 늘 나옴) — 값이 없어도 보이지 않는 글자로 줄을 세워
                     * 작성자 줄 높이를 맞춘다(없으면 줄이 빠져 교체 때 제목이 약 4px 내려감 · 재감사).
                     */
                    timeLabel={timeLabel || (seed.regionLabel?.trim() ? "" : "\u200b")}
                    size="detail"
                  />
                </div>
                <div className="mt-4">
                  {seed.title !== undefined ? (
                    <h1 className={CM_TITLE_CLASS}>{seed.title}</h1>
                  ) : (
                    <h1 aria-hidden className={CM_TITLE_CLASS}>
                      <span className={`inline-block w-[80%] text-transparent ${BONE}`}>{"\u00a0"}</span>
                    </h1>
                  )}
                  <div className="mt-3 flex flex-col gap-2" aria-hidden>
                    <span className={`block h-4 w-full ${BONE}`} />
                    <span className={`block h-4 w-[70%] ${BONE}`} />
                  </div>
                </div>
              </CommunityCard>
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}
