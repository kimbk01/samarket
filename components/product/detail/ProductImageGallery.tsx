"use client";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { imageResolveTradePostDetailDisplayUrl } from "@/lib/image";

import { useState, useRef, useCallback, useMemo, useEffect } from "react";
import { DibayImageViewer } from "@/components/common/media/DibayImageViewer";
import { dibayImageViewerItemsFromUrls } from "@/lib/ui/dibay-image-viewer-items";
import { TradeNoPhotoPlaceholder } from "@/components/trade/media/TradeNoPhotoPlaceholder";

/**
 * 사진 틀 — 기기마다 같은 비율 (Owner 2026-12-05 「테블릿 맥 윈도우의 크기 부분이 비율로 명확히 보여야」).
 * 이전(높이 = 화면 폭·70vh·520px 중 작은 값, 폭 100%)은 휴대폰 1:1 · 태블릿 세로 1.45:1 · 가로 1.94:1 · 맥 1440 2.74:1 로 띠처럼 납작해졌다.
 * 휴대폰(<768) 1:1·화면 끝까지. 태블릿·맥·윈도우(≥768) 4:3, 폭은 화면 폭·720px·화면 높이 70% 중 작은 값 → 틀이 첫 화면을 다 덮지 않고 가운데 정렬.
 * 틀 바탕 = 불러오는 중 반짝임과 같은 색. 페이지가 뜬 직후 사진 넘김 칸이 그려지기 전 잠깐 틀 바탕이 드러나는데,
 * 검정이면 사진 칸이 까맣게 비어 보인다(운영 2026-12-05 카메라 글 실측 1.5초 이상).
 * 흐린 바탕은 150% 로 키운다 — blur(40px) 는 가장자리 약 80px 이 옅어져 틀 바탕색이 비친다(110% 는 위아래 끝이 밝게 바랬다). 150% 면 옅은 띠가 칸 밖.
 */
const GALLERY_FRAME_CLASS =
  "relative mx-auto flex aspect-square w-full items-center justify-center overflow-hidden bg-sam-surface-muted md:aspect-[4/3] md:w-[min(100%,720px,calc(70vh*4/3))]";

/** 화살표 — 손가락 화면(휴대폰)은 넘김으로 충분, 마우스 화면에서만 보임 (결함 4) */
const GALLERY_ARROW_CLASS =
  "absolute top-1/2 z-10 hidden h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white shadow transition hover:bg-black/55 disabled:invisible [@media(hover:hover)_and_(pointer:fine)]:flex";

interface ProductImageGalleryProps {
  images: string[];
  title: string;
}

/**
 * 거래 상세 히어로 — crop 금지, 전체 이미지 표시(contain).
 * P-4 (I1·I7·I13): 높이 고정(사진 비율마다 출렁이지 않음) · 로딩 대각선 shimmer · 변형본 실패 시 원본 재시도 →
 * 그래도 실패하면 「사진을 불러오지 못했어요」 · 사진을 누르면 전체화면 보기(스와이프·핀치 확대·n/N·닫기).
 * 읽기 감사 2026-12-05 (`docs/audit/market-detail-read-audit-2026-12-05.md`):
 * - 결함 1: 전역 `img{height:auto}`(app/globals.css, 계층 없음)가 `h-full` 을 이겨 세로 사진 아래가 잘렸다 → 사진 칸 안 img 는 `!h-full`.
 * - 결함 2: 빈 곳 크림색 띠 → 같은 사진을 흐리고 어둡게 깔아 채움.
 * - 결함 4: 넘기기 표시 → 아래 가운데 점 + 오른쪽 위 「n / N」, 화살표는 마우스 화면에서만.
 * - 틀 비율: 아래 `GALLERY_FRAME_CLASS`.
 */
export function ProductImageGallery({ images, title }: ProductImageGalleryProps) {
  const { t } = useI18n();
  const [current, setCurrent] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const list = images.length > 0 ? images : [""];
  const viewerItems = useMemo(() => dibayImageViewerItemsFromUrls(images), [images]);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  /** 슬라이드별 상태: 0 변형본 · 1 원본 재시도 · 2 실패 */
  const [attempt, setAttempt] = useState<Record<number, 0 | 1 | 2>>({});
  const [loadedIdx, setLoadedIdx] = useState<Record<number, true>>({});
  /** 받아진 사진도 해독 전에는 안 그려진다(decoding="async") — 해독 뒤 「불러옴」(반짝임 → 검정 받침·사진) */
  const markLoadedWhenDecoded = useCallback((i: number, el: HTMLImageElement) => {
    const mark = () => setLoadedIdx((prev) => (prev[i] ? prev : { ...prev, [i]: true }));
    if (typeof el.decode !== "function") {
      mark();
      return;
    }
    el.decode().then(mark, mark);
  }, []);

  /** 마지막으로 맞춘 틀 폭 — 폭이 막 바뀐 순간의 스크롤은 옛 위치라 번호 계산에 쓰지 않는다(아래 다시 맞추기가 처리) */
  const frameWidthRef = useRef(0);
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || list.length <= 1) return;
    if (frameWidthRef.current !== 0 && el.clientWidth !== frameWidthRef.current) return;
    const index = Math.round(el.scrollLeft / el.clientWidth);
    setCurrent(Math.min(index, list.length - 1));
  }, [list.length]);

  /** 틀 폭이 바뀌면(회전·창 크기·768 경계) 지금 장 위치로 다시 맞춘다 — 옛 폭의 스크롤 값이 남아 반 장 걸치지 않게 */
  const currentRef = useRef(0);
  currentRef.current = current;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    frameWidthRef.current = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === frameWidthRef.current) return;
      frameWidthRef.current = el.clientWidth;
      // scroll-smooth 를 잠시 끄고 바로 대입 — 오래된 웹뷰가 모르는 scrollTo 옵션을 쓰지 않는다
      const prev = el.style.scrollBehavior;
      el.style.scrollBehavior = "auto";
      el.scrollLeft = el.clientWidth * currentRef.current;
      el.style.scrollBehavior = prev;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const goTo = useCallback((index: number) => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTo({ left: el.clientWidth * index, behavior: "smooth" });
    }
    setCurrent(index);
  }, []);

  const goPrev = useCallback(() => {
    if (current > 0) goTo(current - 1);
  }, [current, goTo]);

  const goNext = useCallback(() => {
    if (current < list.length - 1) goTo(current + 1);
  }, [current, list.length, goTo]);

  return (
    <div data-trade-detail-gallery="" className={GALLERY_FRAME_CLASS}>
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex h-full w-full touch-pan-x overflow-x-auto overflow-y-hidden snap-x snap-mandatory scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={{ WebkitOverflowScrolling: "touch" }}
      >
        {list.map((src, i) => {
          const stage = attempt[i] ?? 0;
          const displaySrc = stage === 0 ? imageResolveTradePostDetailDisplayUrl(src) : src;
          return (
            <div
              key={i}
              className="relative flex h-full min-w-full w-full shrink-0 snap-start snap-always items-center justify-center overflow-hidden"
            >
              {!src ? (
                <TradeNoPhotoPlaceholder />
              ) : stage === 2 ? (
                <div className="absolute inset-0 flex items-center justify-center bg-sam-surface-muted text-sm text-sam-meta">
                  {t("trade_photo_load_failed")}
                </div>
              ) : (
                <>
                  {/* 빈 곳 = 같은 사진 흐린 바탕 (같은 주소라 추가 내려받기 없음) */}
                  <img
                    src={displaySrc}
                    alt=""
                    aria-hidden
                    data-trade-detail-gallery-backdrop=""
                    className="pointer-events-none absolute inset-0 !h-full !w-full max-w-none scale-150 object-cover blur-2xl brightness-50"
                    draggable={false}
                    loading={i === 0 ? "eager" : "lazy"}
                    fetchPriority={i === 0 ? "high" : "auto"}
                    decoding="async"
                  />
                  {loadedIdx[i] ? null : <div className="sam-shimmer" aria-hidden />}
                  <button
                    type="button"
                    className="relative block h-full w-full"
                    onClick={() => setViewerIndex(i)}
                    aria-label={title ? `${title} - ${i + 1}` : `${i + 1}`}
                  >
                    <img
                      src={displaySrc}
                      alt={title ? `${title} - ${i + 1}` : ""}
                      className="relative block !h-full !w-full object-contain object-center"
                      draggable={false}
                      loading={i === 0 ? "eager" : "lazy"}
                      fetchPriority={i === 0 ? "high" : "auto"}
                      decoding="async"
                      ref={(el) => {
                        /** 서버 HTML 사진이 hydration 전에 다 불러와져 onLoad 를 놓친 경우(검색 감사 S3) — 그려질 준비가 되면 「불러옴」 */
                        if (el && el.complete && el.naturalWidth > 0) markLoadedWhenDecoded(i, el);
                      }}
                      onLoad={(e) => markLoadedWhenDecoded(i, e.currentTarget)}
                      onError={() =>
                        setAttempt((prev) => ({
                          ...prev,
                          [i]: stage === 0 && displaySrc !== src ? 1 : 2,
                        }))
                      }
                    />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>

      {list.length > 1 && (
        <>
          <button
            type="button"
            onClick={goPrev}
            disabled={current === 0}
            className={`left-2 ${GALLERY_ARROW_CLASS}`}
            aria-label={t("ui_product_gallery_prev_aria")}
          >
            <ChevronLeft className="h-6 w-6" />
          </button>
          <button
            type="button"
            onClick={goNext}
            disabled={current === list.length - 1}
            className={`right-2 ${GALLERY_ARROW_CLASS}`}
            aria-label={t("ui_product_gallery_next_aria")}
          >
            <ChevronRight className="h-6 w-6" />
          </button>
          <div
            data-trade-detail-gallery-counter=""
            className="absolute right-2.5 top-2.5 z-10 rounded-full bg-black/55 px-2.5 py-0.5 sam-text-helper font-semibold tabular-nums text-white"
          >
            {current + 1} / {list.length}
          </div>
          <div
            data-trade-detail-gallery-dots=""
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex items-center justify-center gap-1.5"
          >
            {list.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full shadow-[0_0_2px_rgba(0,0,0,0.5)] transition-all duration-200 ${
                  i === current ? "w-[18px] bg-white" : "w-1.5 bg-white/55"
                }`}
              />
            ))}
          </div>
        </>
      )}
      <DibayImageViewer
        open={viewerIndex !== null && images.length > 0}
        items={viewerItems}
        index={viewerIndex ?? 0}
        onClose={() => setViewerIndex(null)}
      />
    </div>
  );
}

function ChevronLeft({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
    </svg>
  );
}

function ChevronRight({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
    </svg>
  );
}
