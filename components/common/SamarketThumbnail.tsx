"use client";

import type { ReactNode, Ref } from "react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";
import {
  markBootMetricsThumbnailDecoded,
  markBootMetricsThumbnailLoaded,
  markBootMetricsThumbnailRequested,
} from "@/lib/startup/startup-metrics";
import {
  resolveCanonicalImageUrl,
} from "@/lib/media/canonical-image-resolver";
import type { CanonicalImageSurface } from "@/lib/media/canonical-image-contract";
import { canonicalBucketFromUrl } from "@/lib/media/canonical-image-path";
import { resolveStoreProductObjectPublicUrl } from "@/lib/media/store-product-image-transform";
import {
  isThumbnailUrlLoaded,
  markThumbnailUrlLoaded,
  probeBrowserCachedImageComplete,
} from "@/lib/media/thumbnail-loaded-url-memory";

export const SAMARKET_THUMBNAIL_FALLBACK_SRC =
  "/images/common/store-product-fallback.svg";

export type SamarketThumbnailProps = {
  src?: string | null;
  alt?: string;
  size?: number;
  fill?: boolean;
  className?: string;
  imageClassName?: string;
  roundedClassName?: string;
  loading?: "lazy" | "eager";
  priority?: boolean;
  /** Supabase transform (display px) — post-images · store-product-images. */
  fetchDisplayPx?: number;
  fallbackSrc?: string;
  fallbackNode?: ReactNode;
  imageRef?: Ref<HTMLImageElement>;
  onImageLoad?: () => void;
  onImageError?: () => void;
  /** First feed LCP thumb boot metrics only — not a render gate. */
  bootMetricTrack?: boolean;
  /**
   * P-4 (거래 화면 전용, Owner 승인): 로딩 = 대각선 shimmer. 기본은 기존 `animate-pulse`(매장·커뮤니티 등 그대로).
   */
  loadingStyle?: "pulse" | "shimmer";
  /** P-4 I7 (거래 화면 전용): 변형본 실패 시 원본으로 한 번 더 시도한 뒤 대체 이미지. 기본 false(기존 동작). */
  retryOriginalOnError?: boolean;
  /** cover 자르기 위치 (기본 가운데) — 라운지 배너 넓은 칸 안전 띠 위치(광고 설계 v4 §4) */
  objectPosition?: string;
};

/**
 * dibaY thumbnail contract:
 * fixed frame + no distortion + center crop + cover + skeleton + fallback.
 */
export function SamarketThumbnail({
  src,
  alt = "",
  size = 96,
  fill = false,
  className = "",
  imageClassName = "",
  roundedClassName = "rounded-[12px]",
  loading = "lazy",
  priority = false,
  fetchDisplayPx,
  fallbackSrc = SAMARKET_THUMBNAIL_FALLBACK_SRC,
  fallbackNode,
  imageRef,
  onImageLoad,
  onImageError,
  bootMetricTrack = false,
  loadingStyle = "pulse",
  retryOriginalOnError = false,
  objectPosition = "center center",
}: SamarketThumbnailProps) {
  const resolvedSrc = useMemo(() => {
    const raw = src?.trim() || "";
    if (!raw || !fetchDisplayPx) return raw || fallbackSrc;
    const bucket = canonicalBucketFromUrl(raw);
    let surface: CanonicalImageSurface = "feed";
    if (fetchDisplayPx <= 96) surface = "thumb";
    else if (fetchDisplayPx >= 640) surface = "detail";
    if (bucket === "store-product-images") {
      // IMG-01: 목록 크기 → upload-time `feed` 파생본(표식 있는 원본만), 큰 화면·기존 이미지 → 원본
      const objectUrl = resolveStoreProductObjectPublicUrl(raw) ?? raw;
      return resolveCanonicalImageUrl({ raw: objectUrl, surface }) ?? objectUrl;
    }
    return resolveCanonicalImageUrl({ raw, surface }) ?? raw;
  }, [fetchDisplayPx, fallbackSrc, src]);
  const normalizedSrc = resolvedSrc || fallbackSrc;
  /** P-4 (I7, `retryOriginalOnError` 일 때만): 변형본(.feed/.thumb/.detail) 404 → 원본 재시도 */
  const originalSrc = src?.trim() || "";
  const [currentSrc, setCurrentSrc] = useState(normalizedSrc);
  /**
   * hydration 첫 렌더는 서버와 같게(서버는 브라우저 이미지 캐시를 모름 → 「불러오는 중」) — 서버 본문 화면(홈·라운지 글)에서
   * 캐시된 사진 때문에 구조 불일치가 나지 않게(검색 감사 S2 독립 감사). 캐시된 사진은 아래 useLayoutEffect 가 그리기 전에 바로 표시.
   * hydration 이 아닌 렌더(앱 안 이동)는 예전처럼 처음부터 캐시 판정.
   */
  const shellHydrated = useShellHydrated();
  const [loaded, setLoaded] = useState(
    () =>
      priority ||
      (shellHydrated && (isThumbnailUrlLoaded(normalizedSrc) || probeBrowserCachedImageComplete(normalizedSrc)))
  );
  const [fallbackFailed, setFallbackFailed] = useState(false);

  useEffect(() => {
    setCurrentSrc(normalizedSrc);
    setLoaded(
      priority || isThumbnailUrlLoaded(normalizedSrc) || probeBrowserCachedImageComplete(normalizedSrc)
    );
    setFallbackFailed(false);
  }, [normalizedSrc, priority]);

  /** 사진 칸 상자 — 안의 `<img>` 가 이미 다 불러왔는지 확인용(바깥 `imageRef` 는 그대로 `<img>` 에) */
  const boxRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (loaded) return;
    /**
     * 서버 본문 화면(홈·라운지 글)은 서버 HTML 의 `<img>` 가 hydration 전에 다 불러와져 `onLoad` 를 놓칠 수 있다 —
     * 실제 요소가 이미 다 불러왔으면 바로 표시(검색 감사 S2). 그 밖은 예전처럼 캐시 판정.
     */
    const el = boxRef.current?.querySelector("img") ?? null;
    const elementLoaded = Boolean(el && el.complete && el.naturalWidth > 0 && el.getAttribute("src") === currentSrc);
    if (elementLoaded || probeBrowserCachedImageComplete(currentSrc)) {
      markThumbnailUrlLoaded(currentSrc);
      setLoaded(true);
    }
  }, [currentSrc, loaded]);

  useLayoutEffect(() => {
    if (!bootMetricTrack) return;
    const u = normalizedSrc?.trim();
    if (!u || u === fallbackSrc) return;
    markBootMetricsThumbnailRequested();
  }, [bootMetricTrack, fallbackSrc, normalizedSrc]);

  const handleImageLoad = (el: HTMLImageElement) => {
    markThumbnailUrlLoaded(currentSrc);
    setLoaded(true);
    if (bootMetricTrack) {
      markBootMetricsThumbnailLoaded();
      if (typeof el.decode === "function") {
        void el.decode().then(
          () => markBootMetricsThumbnailDecoded(),
          () => markBootMetricsThumbnailDecoded()
        );
      } else {
        markBootMetricsThumbnailDecoded();
      }
    }
    onImageLoad?.();
  };

  const showFallbackNode = fallbackFailed || (!currentSrc && fallbackNode);

  return (
    <div
      ref={boxRef}
      className={`relative shrink-0 overflow-hidden bg-sam-surface-muted ${roundedClassName} ${className}`}
      style={fill ? { width: "100%", height: "100%" } : { width: size, height: size }}
    >
      {!loaded && !showFallbackNode ? (
        loadingStyle === "shimmer" ? (
          <div className="sam-shimmer" aria-hidden data-sam-thumb-loading="1" />
        ) : (
          <div className="absolute inset-0 animate-pulse bg-sam-surface-muted" aria-hidden />
        )
      ) : null}
      {showFallbackNode ? (
        <div className="absolute inset-0 flex items-center justify-center">{fallbackNode}</div>
      ) : (
        <img
          ref={imageRef}
          src={currentSrc}
          alt={alt}
          loading={priority ? "eager" : loading}
          decoding="async"
          fetchPriority={priority ? "high" : "auto"}
          className={`pointer-events-none absolute inset-0 block !h-full !w-full max-w-none select-none object-cover object-center ${imageClassName}`}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            // 기본은 가운데 고정. 피드 배너 넓은 칸 안전 띠(광고 설계 v4 §4)만 위치를 넘긴다.
            ...(objectPosition !== "center center" ? { objectPosition } : { objectPosition: "center center" }),
          }}
          onLoad={(ev) => handleImageLoad(ev.currentTarget)}
          onError={() => {
            if (retryOriginalOnError && originalSrc && currentSrc !== originalSrc && currentSrc !== fallbackSrc) {
              setLoaded(false);
              setCurrentSrc(originalSrc);
              return;
            }
            onImageError?.();
            if (currentSrc !== fallbackSrc) {
              setLoaded(false);
              setCurrentSrc(fallbackSrc);
            } else if (fallbackNode) {
              setFallbackFailed(true);
              setLoaded(true);
            } else {
              setLoaded(true);
            }
          }}
        />
      )}
    </div>
  );
}
