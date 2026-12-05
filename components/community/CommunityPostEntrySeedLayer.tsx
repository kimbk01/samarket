"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { usePathname } from "next/navigation";
import { CommunityPostCategoryRow } from "@/components/community/post-detail/CommunityPostCategoryRow";
import { CommunityAuthorRow } from "@/components/community/ui/CommunityAuthorRow";
import { CommunityCard } from "@/components/community/ui/CommunityCard";
import { COMMUNITY_RENDERER_ID } from "@/components/community/CommunityUiScope";
import { CM_BODY_CLASS, CM_PAGE_CLASS, CM_TITLE_CLASS } from "@/lib/community/community-ui-classes";
import { COMMUNITY_FONT_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import { computeRouteTransitionEnterKind } from "@/components/route-transition/route-transition-enter-kind";
import { routeTransitionClassForKind } from "@/components/route-transition/route-transition-config";
import {
  noteCommunityAppPathname,
  parseCommunityPostIdFromHref,
  prefersCommunityReducedMotion,
} from "@/lib/community/community-post-entry-nav";
import {
  COMMUNITY_POST_SEED_LAYER_MAX_MS,
  getCommunityPostSeedLayerServerState,
  getCommunityPostSeedLayerState,
  hideCommunityPostSeedLayer,
  isCommunityPostDetailLoadingMounted,
  subscribeCommunityPostSeedLayer,
  type CommunityPostSeedLayerState,
} from "@/lib/community/open-community-post";

const BONE = "rounded-ui-rect bg-sam-border-soft/70 motion-safe:animate-pulse";

function normalizePath(p: string | null | undefined): string {
  return (String(p ?? "").split("?")[0] ?? "").replace(/\/+$/, "") || "/";
}

type Box = { top: number; left: number; width: number; height: number };

/**
 * 본문 자리 = 메인 칸에서 지금 보이는 머리줄 아래. 머리줄은 도착 때 실제 읽기 머리줄로 바뀐다(셸 소유).
 * 문서 전체가 아니라 이 층의 부모(셸 루트) 기준으로 찾는다 — 허브 보관대가 숨겨 둔 화면의 머리줄(높이 0)은 건너뛴다
 * (D1 P3 `hub-retention-dom-query-contract`).
 */
function measureBodyBox(layer: HTMLElement | null): Box | null {
  const shellRoot = layer?.parentElement;
  if (!shellRoot || typeof window === "undefined") return null;
  const main = shellRoot.querySelector(":scope > main");
  if (!(main instanceof HTMLElement)) return null;
  const m = main.getBoundingClientRect();
  let top = m.top;
  for (const header of Array.from(main.querySelectorAll("[data-app-sticky-header]"))) {
    const h = header.getBoundingClientRect();
    if (h.height > 0 && h.bottom > top) {
      top = h.bottom;
      break;
    }
  }
  const bottom = Math.min(m.bottom, window.innerHeight);
  return { top, left: m.left, width: m.width, height: Math.max(0, bottom - top) };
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
 */
export function CommunityPostEntrySeedLayer() {
  const shellPathname = usePathname();
  /** 글 → 수정·로그인 → 그 글 복귀를 알아보도록 주소 변화를 알린다 (‹ 기록 유지 · 재감사) */
  useEffect(() => {
    noteCommunityAppPathname(shellPathname);
  }, [shellPathname]);
  const state = useSyncExternalStore(
    subscribeCommunityPostSeedLayer,
    getCommunityPostSeedLayerState,
    getCommunityPostSeedLayerServerState
  );
  if (!state) return null;
  return <SeedLayerView key={`${state.postId}:${state.shownAt}`} state={state} />;
}

function SeedLayerView({ state }: { state: CommunityPostSeedLayerState }) {
  const pathname = usePathname();
  const [box, setBox] = useState<Box | null>(null);
  const [enterClass] = useState(() => enterClassFor(state.fromPath, state.href));
  const arrivedRef = useRef(false);
  const layerRef = useRef<HTMLDivElement | null>(null);

  /**
   * 주소가 바뀔 때마다 다시 잰다 — 도착하면 머리줄이 읽기 머리줄로 바뀌어 높이가 달라진다.
   * 처음 잰 자리 그대로면 제목이 실제 화면보다 아래(또는 머리줄을 덮음)에 있다가 교체 때 튄다.
   * 같은 커밋(그리기 전)이라 새 머리줄 기준으로 바로 맞춰진다.
   */
  useLayoutEffect(() => {
    setBox(measureBodyBox(layerRef.current));
  }, [pathname]);

  /** 다른 주소로 가면 걷는다 — 누른 화면에 머무는 동안(서버 첫 응답 전)과 대상 글 주소는 유지 */
  useEffect(() => {
    const path = normalizePath(pathname);
    if (path === normalizePath(state.fromPath)) return;
    if (parseCommunityPostIdFromHref(path) !== state.postId) {
      hideCommunityPostSeedLayer(state.postId);
      return;
    }
    if (arrivedRef.current) return;
    arrivedRef.current = true;
    /**
     * 대상 글 주소에 도착 — 로딩 뼈대가 떠 있으면 실제 화면 신호를 기다린다.
     * 뼈대도 실제 화면도 없으면(없는 글·오류 화면이 바로 옴) 다음 프레임에 걷는다.
     */
    const raf = requestAnimationFrame(() => {
      if (!isCommunityPostDetailLoadingMounted()) hideCommunityPostSeedLayer(state.postId);
    });
    return () => cancelAnimationFrame(raf);
  }, [pathname, state.fromPath, state.postId]);

  useEffect(() => {
    const timer = window.setTimeout(
      () => hideCommunityPostSeedLayer(state.postId),
      Math.max(0, state.shownAt + COMMUNITY_POST_SEED_LAYER_MAX_MS - Date.now())
    );
    const onPop = () => hideCommunityPostSeedLayer(state.postId);
    window.addEventListener("popstate", onPop);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("popstate", onPop);
    };
  }, [state.postId, state.shownAt]);

  const seed = state.seed;
  const topicLabel = seed.topicLabel?.trim() ?? "";
  const authorName = seed.authorName?.trim() ?? "";
  const style: CSSProperties = box
    ? { top: box.top, left: box.left, width: box.width, height: box.height }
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
        className="sam-domain-shell flex h-full min-h-0 min-w-0 flex-col"
        data-community-ui=""
        data-community-renderer={COMMUNITY_RENDERER_ID}
      >
        <div
          className={`mx-auto flex h-full min-h-0 w-full min-w-0 flex-col ${CM_PAGE_CLASS} ${COMMUNITY_FONT_CLASS} ${enterClass ?? ""}`}
        >
          <article className="w-full min-w-0 px-4 pb-6">
            <div className="mx-auto max-w-3xl">
              <CommunityCard>
                {/* 목록이 갖지 않은 값은 뼈대로 — 「익명」·기본 주제 같은 대체 글자를 그리면 실제 값과 다른 내용이 잠깐 보인다 */}
                {topicLabel ? (
                  <CommunityPostCategoryRow
                    label={topicLabel}
                    isQuestion={seed.isQuestion}
                    topBadge={seed.topBadge ?? null}
                    isAd={seed.isAd}
                    /** 실제 화면은 늘 오른쪽 칸(번역 보기)을 넘긴다 — 같은 줄 모양을 위해 빈 칸 */
                    trailing={<span aria-hidden className="shrink-0" />}
                  />
                ) : (
                  <span aria-hidden className={`block h-6 w-20 ${BONE}`} />
                )}
                {authorName ? (
                  <CommunityAuthorRow
                    authorName={authorName}
                    locationLabel={seed.regionLabel ?? ""}
                    timeLabel={seed.timeLabel ?? ""}
                    size="detail"
                  />
                ) : (
                  <div aria-hidden className="mt-3 flex items-center gap-2.5">
                    <span className={`block h-9 w-9 rounded-full ${BONE}`} />
                    <span className={`block h-4 w-32 ${BONE}`} />
                  </div>
                )}
                <div className="mt-4">
                  {seed.title ? <h1 className={CM_TITLE_CLASS}>{seed.title}</h1> : <span className={`block h-6 w-[80%] ${BONE}`} />}
                  {seed.summary ? (
                    <p className={`${CM_BODY_CLASS} line-clamp-3`}>{seed.summary}</p>
                  ) : null}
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
