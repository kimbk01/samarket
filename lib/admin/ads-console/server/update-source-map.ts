/**
 * 기존 읽기 응답 → 광고 폼 값 (수정·복사 처음 값 · 설계 plan-v4 §5-1 · §6-3) — 순수 함수 (시험 공용).
 * 원천 응답 모양은 각 기존 어드민 읽기 API 그대로 받는다 (새 읽기 규칙 없음).
 */
import {
  initialAdsFormValues,
  type AdsFormKind,
  type AdsFormLink,
  type AdsFormLinkType,
  type AdsFormSpotPreset,
  type AdsFormValues,
  type AdsFormWideAnchor,
} from "@/lib/admin/ads-console/new-kinds";
import { isoToPhtLocal } from "@/lib/admin/ads-console/server/update-payloads";
import { LAUNCH_INTRO_DEFAULT_TEXT_COLOR } from "@/lib/admin/platform/platform-launch-default-colors";

const s = (v: unknown) => (v == null ? "" : String(v));

function anchorOf(v: unknown): AdsFormWideAnchor {
  const a = s(v).trim().toLowerCase();
  return a === "top" || a === "bottom" ? a : "center";
}

/** 피드 배너 목적지 → 폼 연결 */
export function feedLinkOf(d: { destinationType?: unknown; destinationId?: unknown; destinationUrl?: unknown }): AdsFormLink {
  const type = s(d.destinationType).trim();
  const id = s(d.destinationId).trim();
  const url = s(d.destinationUrl).trim();
  if (type === "none" || (!type && !id && !url)) return { type: "none", value: "" };
  if (type === "external_url") return { type: "external_url", value: url };
  if (type === "internal_page") return { type: "internal_page", value: url || id };
  if (type === "community_post" || type === "trade_listing" || type === "store") return { type, value: id };
  return { type: "internal_page", value: url || id };
}

/** 앱 경로 한 줄 → 폼 연결 (`/stores/<slug>` = 매장) */
export function hrefLinkOf(href: unknown, allowNone = true): AdsFormLink {
  const h = s(href).trim();
  if (!h) return allowNone ? { type: "none", value: "" } : { type: "internal_page", value: "" };
  if (/^https?:\/\//i.test(h)) return { type: "external_url", value: h };
  const m = /^\/stores\/([^/?#]+)$/.exec(h);
  if (m && m[1] !== "category" && m[1] !== "search") return { type: "store", value: decodeURIComponent(m[1]) };
  return { type: "internal_page", value: h };
}

/** 피드 배너 위치 → 자리 고정 값 */
export function feedPresetOf(placement: unknown): AdsFormSpotPreset {
  const p = s(placement).trim().toUpperCase();
  if (p === "COMMUNITY_TOPIC") return { formKind: "feed_community", feedPlacement: "COMMUNITY_TOPIC" };
  if (p === "TRADE_CATEGORY") return { formKind: "feed_trade", feedPlacement: "TRADE_CATEGORY" };
  if (p === "TRADE_HOME") return { formKind: "feed_trade", feedPlacement: "TRADE_HOME" };
  return { formKind: "feed_community", feedPlacement: "COMMUNITY_HOME" };
}

type FeedCampaignLike = {
  name?: unknown;
  domain?: unknown;
  placement?: unknown;
  targetCategoryId?: unknown;
  targetTopicSlug?: unknown;
  startAt?: unknown;
  endAt?: unknown;
  destinationType?: unknown;
  destinationId?: unknown;
  destinationUrl?: unknown;
  slides?: Array<{ sortOrder?: unknown; imageUrl?: unknown; imageUrlWide?: unknown; wideAnchor?: unknown }>;
};

function firstSlide<T extends { sortOrder?: unknown; imageUrl?: unknown }>(slides: readonly T[] | null | undefined): T | null {
  return [...(slides ?? [])].filter((x) => s(x.imageUrl).trim()).sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0))[0] ?? null;
}

/** 운영 피드 배너 (`GET /api/admin/feed-ads/[id]` 의 campaign) */
export function feedValuesOf(c: FeedCampaignLike): { formKind: AdsFormKind; preset: AdsFormSpotPreset; values: AdsFormValues } {
  const preset = feedPresetOf(c.placement);
  const formKind = s(c.domain) === "trade" ? "feed_trade" : "feed_community";
  const v = initialAdsFormValues(formKind);
  const slide = firstSlide(c.slides);
  v.name = s(c.name);
  v.targetCategoryId = preset.feedPlacement === "TRADE_CATEGORY" ? s(c.targetCategoryId) : "";
  v.targetTopicSlug = preset.feedPlacement === "COMMUNITY_TOPIC" ? s(c.targetTopicSlug) : "";
  v.startAt = isoToPhtLocal(s(c.startAt));
  v.endAt = isoToPhtLocal(s(c.endAt));
  v.link = feedLinkOf(c);
  v.image = {
    mainUrl: slide ? s(slide.imageUrl) || null : null,
    wideUrl: formKind === "feed_community" && slide ? s(slide.imageUrlWide) || null : null,
    wideAnchor: anchorOf(slide?.wideAnchor),
  };
  return { formKind, preset: { ...preset, formKind }, values: v };
}

/** 회원 신청 피드 배너 (`GET /api/admin/feed-ad-requests/[id]`) */
export function feedMemberValuesOf(j: {
  request?: { placement?: unknown; destinationType?: unknown; destinationId?: unknown; destinationUrl?: unknown } | null;
  creatives?: Array<{ sortOrder?: unknown; imageUrl?: unknown; imageUrlWide?: unknown; wideAnchor?: unknown }> | null;
  campaign?: { startAt?: unknown; endAt?: unknown } | null;
}): AdsFormValues {
  const v = initialAdsFormValues("feed_member");
  const slide = firstSlide(j.creatives);
  v.image = {
    mainUrl: slide ? s(slide.imageUrl) || null : null,
    wideUrl: slide ? s(slide.imageUrlWide) || null : null,
    wideAnchor: anchorOf(slide?.wideAnchor),
  };
  v.link = feedLinkOf(j.request ?? {});
  v.startAt = isoToPhtLocal(s(j.campaign?.startAt));
  v.endAt = isoToPhtLocal(s(j.campaign?.endAt));
  return v;
}

/** 상위노출 — 기간만 (원장 행) */
export function periodOnlyValuesOf(kind: AdsFormKind, row: { startAt?: unknown; endAt?: unknown; title?: unknown }): AdsFormValues {
  const v = initialAdsFormValues(kind);
  v.name = s(row.title);
  v.startAt = isoToPhtLocal(s(row.startAt));
  v.endAt = isoToPhtLocal(s(row.endAt));
  return v;
}

/** DIPICK 배너·매장 홍보 (`GET /api/admin/delivery-ads/[id]` 의 campaign + creative) */
export function deliveryValuesOf(
  item: {
    title?: unknown;
    headline?: unknown;
    imageUrl?: unknown;
    ctaHref?: unknown;
    storeId?: unknown;
    storeName?: unknown;
    storeSlug?: unknown;
    startAt?: unknown;
    endAt?: unknown;
    inventoryKeys?: unknown;
    storePrimarySlug?: unknown;
    productKind?: unknown;
  },
  creative?: { assetPath?: unknown; headline?: unknown; ctaType?: unknown } | null
): { formKind: AdsFormKind; preset: AdsFormSpotPreset | null; values: AdsFormValues } {
  const sponsored = s(item.productKind) === "store_sponsored";
  const formKind: AdsFormKind = sponsored ? "delivery_sponsored" : "delivery_banner";
  const v = initialAdsFormValues(formKind);
  const inv = (Array.isArray(item.inventoryKeys) ? item.inventoryKeys.map(s) : []).find((k) =>
    ["STORES_HOME_HERO", "STORES_HOME_INLINE_1", "STORES_CATEGORY_TOP", "STORES_SEARCH_TOP"].includes(k)
  ) as AdsFormSpotPreset["inventoryKey"] | undefined;
  v.name = s(item.title) || s(item.headline);
  v.headline = s(creative?.headline ?? item.headline);
  v.image = { mainUrl: s(creative?.assetPath) || s(item.imageUrl) || null };
  const link = hrefLinkOf(item.ctaHref, false);
  if (link.type === "store" && s(item.storeSlug) === link.value && s(item.storeId)) {
    link.storeId = s(item.storeId);
    link.storeName = s(item.storeName) || null;
  }
  v.link = link;
  v.browsePrimarySlug = inv === "STORES_CATEGORY_TOP" ? s(item.storePrimarySlug) : "";
  v.startAt = isoToPhtLocal(s(item.startAt));
  v.endAt = isoToPhtLocal(s(item.endAt));
  return {
    formKind,
    preset: sponsored || !inv ? null : { formKind: "delivery_banner", inventoryKey: inv },
    values: v,
  };
}

/** 팝업·당겨서 새로고침 (`GET /api/admin/platform-popup-campaigns/[id]`) */
export function popupValuesOf(c: {
  name?: unknown;
  presentationType?: unknown;
  surfaces?: unknown;
  startAt?: unknown;
  endAt?: unknown;
  ctaType?: unknown;
  ctaTarget?: unknown;
  externalUrl?: unknown;
  title?: unknown;
  body?: unknown;
  ctaLabel?: unknown;
  ctaBgColor?: unknown;
  ctaTextColor?: unknown;
  frequencyMode?: unknown;
  queueClass?: unknown;
  audienceMode?: unknown;
  audienceUserIds?: unknown;
  creative?: { imageUrl?: unknown; assetUrl?: unknown } | null;
  ptrBands?: Array<{ variant?: unknown; imageUrl?: unknown }> | null;
}): { formKind: "popup" | "ptr"; values: AdsFormValues } {
  const formKind = s(c.presentationType) === "ptr_reveal" ? "ptr" : "popup";
  const v = initialAdsFormValues(formKind);
  v.name = s(c.name);
  v.surfaces = Array.isArray(c.surfaces) && c.surfaces.length ? c.surfaces.map(s) : ["GLOBAL"];
  v.startAt = isoToPhtLocal(s(c.startAt));
  v.endAt = isoToPhtLocal(s(c.endAt));
  const ctaType = s(c.ctaType).trim();
  const known: AdsFormLinkType[] = ["internal_page", "store", "community_post", "trade_listing", "external_url"];
  v.link =
    ctaType === "external_url"
      ? { type: "external_url", value: s(c.externalUrl) || s(c.ctaTarget) }
      : { type: (known.includes(ctaType as AdsFormLinkType) ? ctaType : "internal_page") as AdsFormLinkType, value: s(c.ctaTarget) };
  if (formKind === "popup") {
    v.image = { mainUrl: s(c.creative?.imageUrl) || s(c.creative?.assetUrl) || null };
    v.title = s(c.title);
    v.body = s(c.body);
    v.ctaLabel = s(c.ctaLabel);
    v.ctaBgColor = s(c.ctaBgColor);
    v.ctaTextColor = s(c.ctaTextColor);
    v.frequencyMode = s(c.frequencyMode) || "once_per_day";
    v.required = s(c.queueClass) === "mandatory";
  } else {
    const band = (variant: string) => (c.ptrBands ?? []).find((b) => s(b.variant) === variant);
    // 띠 1장(8:1 태블릿 띠) + 로고 (설계 §4) — 옛 소재는 휴대폰 띠라도 보인다
    const tablet = s(band("tablet")?.imageUrl);
    const phone = s(band("default")?.imageUrl);
    v.image = { mainUrl: tablet || phone || null, wideUrl: tablet && phone ? phone : null };
    v.logo = { mainUrl: s(band("logo")?.imageUrl) || null };
    v.audienceMode = s(c.audienceMode) === "allowlist" ? "allowlist" : "all";
    v.audienceUserIds = Array.isArray(c.audienceUserIds) ? c.audienceUserIds.map(s).join("\n") : "";
    v.frequencyMode = s(c.frequencyMode) || "once_per_session";
  }
  return { formKind, values: v };
}

/** 인트로 소재 (`GET /api/admin/launch-intro/pool` 의 item 하나) */
export function introValuesOf(r: {
  name?: unknown;
  kind?: unknown;
  image_url?: unknown;
  image_width?: unknown;
  image_height?: unknown;
  background_color?: unknown;
  duration_ms?: unknown;
  cta_href?: unknown;
  start_at?: unknown;
  end_at?: unknown;
  locale?: unknown;
  show_ad_label?: unknown;
}): AdsFormValues {
  const v = initialAdsFormValues("intro");
  v.name = s(r.name);
  const k = s(r.kind);
  v.introKind = k === "event" || k === "notice" ? k : "ad";
  const loc = s(r.locale);
  v.locale = loc === "ko" || loc === "en" ? loc : "all";
  v.showAdLabel = v.introKind === "ad" ? true : r.show_ad_label !== false;
  v.image = { mainUrl: s(r.image_url) || null, width: Number(r.image_width ?? 0) || null, height: Number(r.image_height ?? 0) || null };
  v.backgroundColor = s(r.background_color) || LAUNCH_INTRO_DEFAULT_TEXT_COLOR;
  v.durationSec = Math.max(1, Math.min(5, Math.round(Number(r.duration_ms ?? 2000) / 1000)));
  v.link = hrefLinkOf(r.cta_href);
  if (v.link.type === "store") v.link = { type: "internal_page", value: s(r.cta_href) };
  v.startAt = isoToPhtLocal(s(r.start_at));
  v.endAt = isoToPhtLocal(s(r.end_at));
  return v;
}

/** 홈 배너 (홈 구성 `banners[]` 하나) — 문구는 지금 언어 칸 */
export function homeBannerValuesOf(
  b: {
    imageUrl?: unknown;
    ratio?: unknown;
    title?: { ko?: unknown; en?: unknown } | null;
    body?: { ko?: unknown; en?: unknown } | null;
    href?: unknown;
    startsAt?: unknown;
    endsAt?: unknown;
  },
  lang: "ko" | "en"
): AdsFormValues {
  const v = initialAdsFormValues("home_banner");
  const title = s(b.title?.[lang]) || s(b.title?.ko) || s(b.title?.en);
  v.name = title;
  v.title = title;
  v.body = s(b.body?.[lang]) || s(b.body?.ko) || s(b.body?.en);
  v.image = { mainUrl: s(b.imageUrl) || null };
  const r = s(b.ratio);
  v.ratio = r === "1:1" || r === "4:3" || r === "3:4" ? r : "16:9";
  v.link = hrefLinkOf(b.href);
  if (v.link.type === "store" || v.link.type === "external_url") v.link = { type: "internal_page", value: s(b.href) };
  v.startAt = isoToPhtLocal(s(b.startsAt));
  v.endAt = isoToPhtLocal(s(b.endsAt));
  return v;
}

/** 내정보 배너 (`GET /api/admin/banners/[id]` 의 banner) */
export function myBannerValuesOf(b: {
  title?: unknown;
  description?: unknown;
  imageUrl?: unknown;
  mobileImageUrl?: unknown;
  targetUrl?: unknown;
  startAt?: unknown;
  endAt?: unknown;
  adminMemo?: unknown;
}): AdsFormValues {
  const v = initialAdsFormValues("my_banner");
  v.name = s(b.adminMemo) || s(b.title);
  v.title = s(b.title);
  v.body = s(b.description);
  v.image = { mainUrl: s(b.mobileImageUrl) || s(b.imageUrl) || null };
  v.link = { type: "internal_page", value: s(b.targetUrl) };
  v.startAt = isoToPhtLocal(s(b.startAt));
  v.endAt = isoToPhtLocal(s(b.endAt));
  return v;
}

/** 이벤트 배너 (배포 행 `platform_promotion_distributions` · 배너 채널 config) */
export function eventHeroValuesOf(row: {
  content_id?: unknown;
  config?: { imageUrl?: unknown; headline?: unknown; name?: unknown; placement?: unknown } | null;
}): AdsFormValues {
  const v = initialAdsFormValues("event_hero");
  const c = row.config ?? {};
  v.eventId = s(row.content_id);
  v.name = s(c.name) || s(c.headline);
  v.title = s(c.headline);
  v.image = { mainUrl: s(c.imageUrl) || null };
  // 위치 = 저장값 그대로 (비면 앱과 같은 기본 마켓 홈 — `loadActiveEventHeroBanners`)
  v.eventPlacement = s(c.placement).trim().toUpperCase() === "COMMUNITY_HOME" ? "COMMUNITY_HOME" : "TRADE_HOME";
  // 기간은 폼 칸이 아니다 — 이벤트 배너는 이벤트 기간을 따른다
  return v;
}
