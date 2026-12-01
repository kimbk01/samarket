"use client";

/**
 * 그림 1장 업로드 + 넓은 화면 안전 띠 — 광고 설계 v4 §4 (Owner 「권장안대로 승인」 2026-12-01).
 * 어드민 등록 폼(B)·회원 신청 화면이 같은 부품을 쓴다. 관리자 전용·서버 전용 모듈을 import 하지 않는다.
 *
 * - 그림은 1장만 필수. 그림 위에 안전 띠(점선)와 이름표를 겹쳐 보여 준다.
 * - 정보공유 피드 배너: 띠 위치 위/가운데/아래(기본 가운데) · 넓은 칸은 이 띠를 잘라 쓴다(object-position).
 * - 당겨서 새로고침: 필수 = 태블릿 띠 8:1. 휴대폰 띠가 없으면 휴대폰은 8:1 띠를 글씨 자리 앞에 맞춰 잘라 쓴다
 *   — 그림 위에 「휴대폰에 보이는 곳」(360px 화면)과 「글씨 자리」를 겹쳐 보여 준다(`ptrStripUploadGuide`).
 * - 미리보기 3개(휴대폰 · 태블릿 가로 · 태블릿 세로)는 고객 화면과 같은 계산 함수로 그린다.
 * - 잘린 모양이 마음에 안 들 때만 「따로 올리기」(선택).
 * 계산: `single-image-safe-band-model.ts`
 */
import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { FeedAdCommunityCardOverlay } from "@/components/ads/FeedAdCommunityCard";
import {
  FEED_AD_COMMUNITY_CARD_SHELL_CLASS,
  FEED_AD_WIDE_ANCHORS,
  normalizeFeedAdWideAnchor,
  type FeedAdWideAnchor,
} from "@/lib/ads/feed-ad-community-card";
import {
  checkSingleImageCandidate,
  feedAdSingleImagePreviews,
  optionalImageSpec,
  ptrSingleImagePreviews,
  ptrStripUploadGuide,
  PTR_PHONE_GUIDE_FRAME_PX,
  ratioLabel,
  ratioOf,
  resolveSingleImageUploadRequest,
  safeBandKind,
  singleImageBoxAspect,
  singleImageSpecText,
  safeBandOverlayBox,
  type SingleImagePreviewId,
  type SingleImageSpec,
  type SingleImageUploadPath,
  type SingleImageValue,
} from "@/components/ads/creative-upload/single-image-safe-band-model";

export type { SingleImageSpec, SingleImageValue, SingleImageUploadPath };

type Slot = "main" | "optional";

/** 전역 img 규칙(height:auto)에 덮이지 않게 칸을 꽉 채운다 */
const FILL_IMG_STYLE = { width: "100%", height: "100%", objectFit: "cover" } as const;

const ANCHOR_KEY = {
  top: "ads_v4_d_anchor_top",
  center: "ads_v4_d_anchor_center",
  bottom: "ads_v4_d_anchor_bottom",
} as const;

const PREVIEW_KEY: Record<SingleImagePreviewId, "ads_v4_d_preview_phone" | "ads_v4_d_preview_tablet_landscape" | "ads_v4_d_preview_tablet_portrait"> = {
  phone: "ads_v4_d_preview_phone",
  tablet_landscape: "ads_v4_d_preview_tablet_landscape",
  tablet_portrait: "ads_v4_d_preview_tablet_portrait",
};

/** 8:1 띠 위 안내 — 휴대폰에 보이는 곳(흰 점선) · 글씨 자리(초록 점선). 앱과 같은 배치 함수 */
function PtrStripGuide({ phoneLabel, textLabel }: { phoneLabel: string; textLabel: string }) {
  const g = ptrStripUploadGuide();
  const box = (b: { left: number; top: number; width: number; height: number }) => ({
    left: `${b.left * 100}%`,
    top: `${b.top * 100}%`,
    width: `${b.width * 100}%`,
    height: `${b.height * 100}%`,
  });
  return (
    <>
      <span
        aria-hidden
        className="pointer-events-none absolute border-2 border-dashed border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
        style={box(g.phoneWindow)}
        data-single-image-ptr-phone-window=""
      >
        <span className="absolute left-1 top-1 max-w-[95%] truncate rounded-ui-rect bg-black/60 px-1.5 py-0.5 text-[12px] font-medium leading-4 text-white">
          {phoneLabel}
        </span>
      </span>
      <span
        aria-hidden
        className="pointer-events-none absolute border-2 border-dashed border-sam-success"
        style={box(g.textZone)}
        data-single-image-ptr-text-zone=""
      >
        <span className="absolute bottom-1 left-1 max-w-[95%] truncate rounded-ui-rect bg-black/60 px-1.5 py-0.5 text-[12px] font-medium leading-4 text-white">
          {textLabel}
        </span>
      </span>
    </>
  );
}

function readImageSize(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    if (typeof window === "undefined" || typeof URL === "undefined") {
      resolve(null);
      return;
    }
    const src = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(src);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(src);
      resolve(null);
    };
    img.src = src;
  });
}

export function SingleImageWithSafeBand({
  spec,
  value,
  onChange,
  uploadPath,
  uploader = "admin",
  ptrCampaignId = null,
  disabled = false,
  advertiserName = "",
}: {
  spec: SingleImageSpec;
  value: SingleImageValue;
  onChange: (v: SingleImageValue) => void;
  uploadPath: SingleImageUploadPath;
  /** 선택 — 회원 신청 화면은 "member" (회원 업로드 API). 기본 어드민 */
  uploader?: "admin" | "member";
  /** 선택 — 당김 광고 수정 화면: 이 광고의 띠로 바로 올린다(서버가 표준 크기로 저장) */
  ptrCampaignId?: string | null;
  disabled?: boolean;
  /** 선택 — 피드 배너 미리보기 「광고 · 이름」 */
  advertiserName?: string;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState<Slot | null>(null);
  const [err, setErr] = useState("");
  /** 비율 자유 규격 — 미리보기는 올린 그림 자기 비율 */
  const [natural, setNatural] = useState<{ url: string; width: number; height: number } | null>(null);
  /** 올리는 동안 다른 칸(위치 등)이 바뀌어도 마지막 값 위에 그림 주소를 얹는다 */
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  });

  const bandKind = safeBandKind(spec);
  const anchor: FeedAdWideAnchor = normalizeFeedAdWideAnchor(value.wideAnchor);
  const band = safeBandOverlayBox(spec, anchor);
  const optional = optionalImageSpec(spec, uploadPath);
  const isPtr = uploadPath === "ptr";
  const mainUrl = String(value.mainUrl ?? "").trim();
  const wideUrl = String(value.wideUrl ?? "").trim();
  const locked = disabled || busy != null;

  const upload = async (slot: Slot, file: File) => {
    const target = slot === "main" ? spec : optional;
    if (!target) return;
    setErr("");
    const size = await readImageSize(file);
    if (!size) {
      setErr(t("ads_v4_d_err_read"));
      return;
    }
    const check = checkSingleImageCandidate({ mime: file.type, ...size }, target, uploadPath);
    if (!check.ok) {
      setErr(
        check.error === "invalid_type"
          ? t("ads_v4_d_err_type")
          : check.error === "ratio"
            ? t("ads_v4_d_err_ratio", { ratio: ratioLabel(target.ratio) })
            : check.error === "too_small_long_side"
              ? t("ads_v4_d_err_small_long", { n: spec.minLongSide ?? 0 })
              : target.minHeight > 0
                ? t("ads_v4_d_err_small", { w: target.minWidth, h: target.minHeight })
                : t("ads_v4_d_err_small_width", { w: target.minWidth })
      );
      return;
    }
    const req = resolveSingleImageUploadRequest({ uploadPath, slot, uploader, ptrCampaignId });
    const fd = new FormData();
    fd.set("file", file);
    for (const [k, v] of Object.entries(req.fields)) fd.set(k, v);
    setBusy(slot);
    try {
      const res = await fetch(req.url, { method: "POST", body: fd, credentials: "include" });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; message?: string };
      if (!res.ok || !j.ok || !j.url) {
        // 서버 거부 문구(비율·크기)는 그대로, 그 밖은 쉬운 한 줄
        setErr(typeof j.message === "string" && j.message.trim() ? j.message : t("ads_v4_d_err_upload"));
        return;
      }
      const cur = valueRef.current;
      onChange(slot === "main" ? { ...cur, mainUrl: j.url } : { ...cur, wideUrl: j.url });
    } catch {
      setErr(t("ads_v4_d_err_upload"));
    } finally {
      setBusy(null);
    }
  };

  const filePicker = (slot: Slot, hasImage: boolean) => (
    <label
      className={`sam-btn sam-btn--outline sam-btn--sm cursor-pointer ${locked ? "pointer-events-none opacity-50" : ""}`}
      data-single-image-pick={slot}
    >
      {busy === slot ? t("ads_v4_d_uploading") : hasImage ? t("ads_v4_d_replace") : t("ads_v4_d_pick")}
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        disabled={locked}
        data-single-image-file={slot}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void upload(slot, f);
        }}
      />
    </label>
  );

  return (
    <div className="space-y-3" data-single-image-safe-band={uploadPath}>
      {/* 필수 그림 */}
      <div className="space-y-2">
        <p className="sam-text-body font-semibold text-sam-fg">
          {t(isPtr ? "ads_v4_d_ptr_main_required" : "ads_v4_d_main_required")}
          <span className="ml-1 text-sam-danger">*</span>
          <span className="ml-2 sam-text-helper font-normal text-sam-muted">
            {(() => {
              const s = singleImageSpecText(spec);
              return t(s.key, s.vars);
            })()}
          </span>
        </p>
        <div
          className="relative w-full overflow-hidden rounded-ui-rect border border-sam-border bg-sam-app"
          style={{ aspectRatio: singleImageBoxAspect(spec, natural && natural.url === mainUrl ? natural : null) }}
          data-single-image-main=""
        >
          {mainUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- upload preview
            <img
              src={mainUrl}
              alt=""
              className="absolute inset-0 object-cover"
              style={FILL_IMG_STYLE}
              onLoad={(e) => {
                const el = e.currentTarget;
                if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                  setNatural({ url: mainUrl, width: el.naturalWidth, height: el.naturalHeight });
                }
              }}
            />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center sam-text-helper text-sam-muted">
              {busy === "main" ? t("ads_v4_d_uploading") : t("ads_v4_d_preview_empty")}
            </span>
          )}
          {isPtr ? (
            <PtrStripGuide
              phoneLabel={t("ads_v4_d_ptr_band_label", { px: PTR_PHONE_GUIDE_FRAME_PX })}
              textLabel={t("ads_v4_d_ptr_text_zone_label")}
            />
          ) : band && spec.safeBand ? (
            <span
              aria-hidden
              className="pointer-events-none absolute border-2 border-dashed border-white shadow-[0_0_0_1px_rgba(0,0,0,0.5)]"
              style={{
                left: `${band.left * 100}%`,
                top: `${band.top * 100}%`,
                width: `${band.width * 100}%`,
                height: `${band.height * 100}%`,
              }}
              data-single-image-band={bandKind === "vertical" ? anchor : "center"}
            >
              <span className="absolute left-1 top-1 max-w-[95%] truncate rounded-ui-rect bg-black/60 px-1.5 py-0.5 text-[12px] font-medium leading-4 text-white">
                {t("ads_v4_d_band_label", { ratio: ratioLabel(spec.safeBand.ratio) })}
              </span>
            </span>
          ) : null}
        </div>
        {bandKind === "vertical" ? (
          <p className="sam-text-helper text-sam-muted">{t("ads_v4_d_phone_full", { ratio: ratioLabel(spec.ratio) })}</p>
        ) : bandKind === "horizontal" ? (
          <p className="sam-text-helper text-sam-muted">{t("ads_v4_d_ptr_phone_auto")}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">{filePicker("main", Boolean(mainUrl))}</div>
      </div>

      {/* 띠 위치 — 피드 배너처럼 띠가 그림보다 납작할 때만 */}
      {bandKind === "vertical" ? (
        <div className="space-y-1">
          <p className="sam-text-helper font-medium text-sam-fg">{t("ads_v4_d_anchor_label")}</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("ads_v4_d_anchor_label")}>
            {FEED_AD_WIDE_ANCHORS.map((a) => (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={anchor === a}
                disabled={disabled}
                className={anchor === a ? "sam-chip sam-chip--active" : "sam-chip sam-chip--inactive"}
                data-single-image-anchor={a}
                onClick={() => onChange({ ...value, wideAnchor: a })}
              >
                {t(ANCHOR_KEY[a])}
              </button>
            ))}
          </div>
          {wideUrl ? <p className="sam-text-helper text-sam-muted">{t("ads_v4_d_wide_in_use")}</p> : null}
        </div>
      ) : null}

      {/* 미리보기 3개 — 고객 화면과 같은 계산 */}
      {uploadPath === "feed-ad" || uploadPath === "ptr" ? (
        <div className="space-y-2" data-single-image-previews="">
          <p className="sam-text-helper font-semibold text-sam-fg">{t("ads_v4_d_preview")}</p>
          <div className="grid gap-3 md:grid-cols-3">
            {uploadPath === "feed-ad"
              ? feedAdSingleImagePreviews(value).map((p) => (
                  <div key={p.id} data-single-image-preview={p.id} data-single-image-preview-source={p.image.source}>
                    <p className="mb-1 sam-text-helper text-sam-muted">{t(PREVIEW_KEY[p.id])}</p>
                    <div
                      className={`${FEED_AD_COMMUNITY_CARD_SHELL_CLASS}`}
                      style={{ aspectRatio: `${p.cellWidth} / ${p.cellHeight}`, maxWidth: p.cellWidth }}
                    >
                      {p.image.url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- preview
                        <img
                          src={p.image.url}
                          alt=""
                          className="absolute inset-0 object-cover"
                          style={{ ...FILL_IMG_STYLE, objectPosition: p.image.objectPosition }}
                        />
                      ) : (
                        <span className="absolute inset-0 flex items-center justify-center sam-text-helper text-sam-muted">
                          {t("ads_v4_d_preview_empty")}
                        </span>
                      )}
                      <FeedAdCommunityCardOverlay adLabel={t("ui_home_feed_ad_label")} advertiserName={advertiserName.trim()} />
                    </div>
                  </div>
                ))
              : ptrSingleImagePreviews(value).map((p) => (
                  <div key={p.id} data-single-image-preview={p.id} data-single-image-preview-fallback={p.phoneFallback ? "1" : undefined}>
                    <p className="mb-1 sam-text-helper text-sam-muted">{t(PREVIEW_KEY[p.id])}</p>
                    <div
                      className="relative w-full overflow-hidden rounded-ui-rect border border-sam-border bg-sam-app"
                      style={{ aspectRatio: `${p.frameWidth} / ${p.frameHeight}` }}
                    >
                      {p.imageUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- preview
                        <img
                          src={p.imageUrl}
                          alt=""
                          className="pointer-events-none absolute select-none"
                          style={{
                            left: `${(p.layout.offsetLeftPx / p.frameWidth) * 100}%`,
                            top: `${(p.layout.offsetTopPx / p.frameHeight) * 100}%`,
                            width: `${(p.layout.imageWidthPx / p.frameWidth) * 100}%`,
                            height: `${(p.layout.imageHeightPx / p.frameHeight) * 100}%`,
                            maxWidth: "none",
                          }}
                        />
                      ) : (
                        <span className="absolute inset-0 flex items-center justify-center sam-text-helper text-sam-muted">
                          {t("ads_v4_d_preview_empty")}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
          </div>
        </div>
      ) : null}

      {/* 선택 — 따로 올리기 */}
      {optional ? (
        <div className="space-y-2 rounded-ui-rect border border-dashed border-sam-border p-3" data-single-image-optional="">
          <p className="sam-text-helper font-medium text-sam-fg">
            {t(isPtr ? "ads_v4_d_ptr_phone_optional" : "ads_v4_d_wide_optional")}
          </p>
          <p className="sam-text-helper text-sam-muted">
            {t(isPtr ? "ads_v4_d_ptr_phone_hint" : "ads_v4_d_wide_hint", {
              ratio: ratioLabel(optional.ratio),
              w: optional.minWidth,
              h: optional.minHeight,
            })}
          </p>
          {wideUrl ? (
            <div
              className="relative w-full max-w-[480px] overflow-hidden rounded-ui-rect border border-sam-border bg-sam-app"
              style={{ aspectRatio: `${ratioOf(optional.ratio)} / 1` }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- upload preview */}
              <img src={wideUrl} alt="" className="absolute inset-0 object-cover" style={FILL_IMG_STYLE} />
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            {filePicker("optional", Boolean(wideUrl))}
            {wideUrl ? (
              <button
                type="button"
                className="sam-btn sam-btn--ghost sam-btn--sm text-sam-danger"
                disabled={locked}
                data-single-image-remove-optional=""
                onClick={() => onChange({ ...value, wideUrl: null })}
              >
                {t("ads_v4_d_remove")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {err ? (
        <p className="sam-text-helper text-sam-danger" role="alert" data-single-image-error="">
          {err}
        </p>
      ) : null}
    </div>
  );
}
