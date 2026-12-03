"use client";

/**
 * 라운지 배너 소재 2종 입력 + 기기별 미리보기 — 어드민 등록·수정·신청 상세·이벤트 배포·회원 신청 공용 (2026-11-30 설계).
 * - 그림 2칸: 모바일형 2:1(1200×600, 필수) · 와이드형 3.6:1(2000×556, 최소 1600×444, 선택 — v4 §4)
 * - 올린 그림 위에 안전 영역(점선)·광고 표시 자리(회색)를 겹쳐 보여 준다
 * - 기기별 미리보기: 고객 화면과 같은 칸 크기·그림 선택 함수(`feedAdCommunityPreviewCells`)로 그린다
 */
import { useEffect, useRef, useState, type RefObject } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  FEED_AD_COMMUNITY_CARD_SHELL_CLASS,
  FEED_AD_COMMUNITY_CREATIVE_SPECS,
  FEED_AD_COMMUNITY_RESERVED_LEFT_RATIO,
  FEED_AD_COMMUNITY_RESERVED_RIGHT_RATIO,
  FEED_AD_COMMUNITY_RESERVED_TOP_RATIO,
  feedAdCommunityImageForCell,
  feedAdCommunityPreviewCells,
  type FeedAdCommunityCreativeKind,
} from "@/lib/ads/feed-ad-community-card";
import { FeedAdCommunityCardOverlay } from "@/components/ads/FeedAdCommunityCard";

const KINDS: readonly FeedAdCommunityCreativeKind[] = ["mobile", "wide"];
/** 전역 img 규칙(height:auto)에 덮이지 않게 칸을 꽉 채운다 (고객 화면 `SamarketThumbnail` 과 같은 방식) */
const FILL_IMG_STYLE = { width: "100%", height: "100%", objectFit: "cover" } as const;

/** 그림 위 안전 영역 틀 */
function SafeAreaGuide({ kind }: { kind: FeedAdCommunityCreativeKind }) {
  const spec = FEED_AD_COMMUNITY_CREATIVE_SPECS[kind];
  const sw = spec.safeWidthRatio * 100;
  const sh = spec.safeHeightRatio * 100;
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0" data-feed-ad-safe-guide={kind}>
      <span
        className="absolute border-2 border-dashed border-white/90 shadow-[0_0_0_1px_rgba(0,0,0,0.45)]"
        style={{ left: `${(100 - sw) / 2}%`, top: `${(100 - sh) / 2}%`, width: `${sw}%`, height: `${sh}%` }}
      />
      <span
        className="absolute left-0 top-0 bg-black/35"
        style={{ width: `${FEED_AD_COMMUNITY_RESERVED_LEFT_RATIO * 100}%`, height: `${FEED_AD_COMMUNITY_RESERVED_TOP_RATIO * 100}%` }}
      />
      <span
        className="absolute right-0 top-0 bg-black/35"
        style={{ width: `${FEED_AD_COMMUNITY_RESERVED_RIGHT_RATIO * 100}%`, height: `${FEED_AD_COMMUNITY_RESERVED_TOP_RATIO * 100}%` }}
      />
    </span>
  );
}

/** 그림 2칸 (한 소재 칸) */
export function FeedAdCommunityCreativeFields({
  mobileUrl,
  wideUrl,
  onPick,
  uploadingKind,
  disabled = false,
  idPrefix,
}: {
  mobileUrl: string;
  wideUrl: string;
  onPick: (kind: FeedAdCommunityCreativeKind, file: File) => void;
  uploadingKind: FeedAdCommunityCreativeKind | null;
  disabled?: boolean;
  /** data 속성·접근성 구분용 */
  idPrefix: string;
}) {
  const { t } = useI18n();
  return (
    <div className="grid gap-3 md:grid-cols-2" data-feed-ad-community-fields={idPrefix}>
      {KINDS.map((kind) => {
        const spec = FEED_AD_COMMUNITY_CREATIVE_SPECS[kind];
        const url = kind === "mobile" ? mobileUrl : wideUrl;
        return (
          <div key={kind} className="rounded-ui-rect border border-sam-border-soft p-3" data-feed-ad-creative-kind={kind}>
            <p className="font-semibold text-sam-fg">
              {t(kind === "mobile" ? "ads_lounge_banner_mobile_image" : "ads_lounge_banner_wide_image")}
              {/* 광고 설계 v4 §4: 필수는 2:1 한 장 — 넓은 화면용은 선택 */}
              {kind === "mobile" ? <span className="ml-1 text-sam-danger">*</span> : null}
            </p>
            <p className="mb-2 sam-text-helper text-sam-muted">
              {t("ads_lounge_banner_image_spec", {
                ratio: spec.aspectLabel,
                w: spec.recommendedWidth,
                h: spec.recommendedHeight,
                minW: spec.minWidth,
                minH: spec.minHeight,
              })}
            </p>
            <div
              className="relative mb-2 w-full overflow-hidden rounded-ui-rect bg-sam-app"
              style={{ aspectRatio: `${spec.aspectW} / ${spec.aspectH}` }}
            >
              {url ? (
                // eslint-disable-next-line @next/next/no-img-element -- admin/member upload preview
                <img src={url} alt="" className="absolute inset-0 object-cover" style={FILL_IMG_STYLE} />
              ) : (
                <span className="absolute inset-0 flex items-center justify-center sam-text-helper text-sam-muted">
                  {uploadingKind === kind ? t("common_loading") : t("ads_lounge_banner_no_image")}
                </span>
              )}
              <SafeAreaGuide kind={kind} />
            </div>
            <p className="mb-2 sam-text-helper text-sam-muted">{t("ads_lounge_banner_safe_area_hint")}</p>
            <label
              className={`block w-full cursor-pointer rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-center sam-text-body font-medium text-sam-fg ${
                disabled || uploadingKind != null ? "pointer-events-none opacity-50" : ""
              }`}
              data-feed-ad-community-pick={`${idPrefix}-${kind}`}
            >
              {url ? t("ads_lounge_banner_replace") : t("ads_lounge_banner_pick")}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                disabled={disabled || uploadingKind != null}
                data-feed-ad-community-file={`${idPrefix}-${kind}`}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onPick(kind, f);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
        );
      })}
    </div>
  );
}

/** 보이는 폭에 맞춰 줄이는 배율 */
function useFitScale(contentWidth: number): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const w = el.getBoundingClientRect().width;
      setScale(w > 0 ? Math.min(1, w / contentWidth) : 1);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [contentWidth]);
  return [ref, scale];
}

function DevicePreviewRow({
  cell,
  mobileUrl,
  wideUrl,
  wideAnchor,
  advertiserName,
}: {
  cell: ReturnType<typeof feedAdCommunityPreviewCells>[number];
  mobileUrl: string;
  wideUrl: string;
  wideAnchor?: string | null;
  advertiserName: string;
}) {
  const { t } = useI18n();
  const gap = 8;
  const contentWidth = cell.columns > 1 ? cell.cellWidth * 2 + gap : cell.cellWidth;
  const [ref, scale] = useFitScale(contentWidth);
  const img = feedAdCommunityImageForCell(
    { imageUrl: mobileUrl, imageUrlWide: wideUrl, wideAnchor },
    cell.cellWidth,
    cell.cellHeight
  );
  // 광고 설계 v4 §4: 넓은 칸은 넓은 그림이 없으면 2:1 그림의 안전 띠를 잘라 쓴다 — 빠진 것 = 필수 2:1 만
  const missing = !mobileUrl;
  return (
    <div data-feed-ad-device-preview={cell.id}>
      <p className="mb-1 sam-text-helper font-semibold text-sam-fg">
        {t(cell.labelKey as Parameters<typeof t>[0])}
        <span className="ml-1 font-normal text-sam-muted">
          {t("ads_card_preview_meta", {
            w: Math.round(cell.cellWidth),
            h: cell.cellHeight,
            ratio: cell.ratio.toFixed(2),
            cols: cell.columns,
            kind: t(cell.kind === "wide" ? "ads_lounge_banner_wide_short" : "ads_lounge_banner_mobile_short"),
          })}
        </span>
        {missing ? <span className="ml-1 text-sam-danger">{t("ads_card_preview_missing")}</span> : null}
      </p>
      <div ref={ref} className="w-full overflow-hidden">
        <div style={{ height: cell.cellHeight * scale }}>
          <div
            className="flex items-start"
            style={{ width: contentWidth, gap, transform: `scale(${scale})`, transformOrigin: "0 0" }}
          >
            {cell.columns > 1 ? (
              <div
                className={`${FEED_AD_COMMUNITY_CARD_SHELL_CLASS} shrink-0 p-4`}
                style={{ width: cell.cellWidth, height: cell.cellHeight }}
                aria-hidden
              >
                <span className="block h-3 w-1/3 rounded bg-sam-app" />
                <span className="mt-3 block h-4 w-3/4 rounded bg-sam-app" />
                <span className="mt-2 block h-3 w-2/3 rounded bg-sam-app" />
                <span className="absolute right-4 top-1/2 block h-[72px] w-[72px] -translate-y-1/2 rounded-ui-rect bg-sam-app" />
              </div>
            ) : null}
            <div
              className={`${FEED_AD_COMMUNITY_CARD_SHELL_CLASS} shrink-0`}
              style={{ width: cell.cellWidth, height: cell.cellHeight }}
            >
              {img.url ? (
                // eslint-disable-next-line @next/next/no-img-element -- preview
                <img
                  src={img.url}
                  alt=""
                  className="absolute inset-0 object-cover"
                  style={{ ...FILL_IMG_STYLE, objectPosition: img.objectPosition }}
                />
              ) : null}
              <FeedAdCommunityCardOverlay
                adLabel={t("ui_home_feed_ad_label")}
                advertiserName={advertiserName}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** 기기별 미리보기 — 고객 화면과 같은 칸 크기·그림 선택 */
export function FeedAdCommunityDevicePreview({
  mobileUrl,
  wideUrl,
  wideAnchor,
  advertiserName,
  deviceIds,
}: {
  mobileUrl: string;
  wideUrl: string;
  /** 넓은 칸 안전 띠 위치 (v4 §4) — 없으면 가운데 */
  wideAnchor?: string | null;
  advertiserName: string;
  /** 일부 기기만 (회원 신청 요약 등) — 없으면 전체 */
  deviceIds?: readonly string[];
}) {
  const { t } = useI18n();
  const cells = feedAdCommunityPreviewCells().filter((c) => !deviceIds || deviceIds.includes(c.id));
  return (
    <div className="space-y-3" data-feed-ad-community-device-preview="1">
      <p className="sam-text-helper text-sam-muted">{t("ads_card_preview_intro")}</p>
      {cells.map((cell) => (
        <DevicePreviewRow
          key={cell.id}
          cell={cell}
          mobileUrl={mobileUrl.trim()}
          wideUrl={wideUrl.trim()}
          wideAnchor={wideAnchor}
          advertiserName={advertiserName.trim()}
        />
      ))}
    </div>
  );
}
