/**
 * 광고 「복사」 — 원본 광고 값 → 광고 등록 화면 처음 값 (설계 plan.html v3 §5-1·§5-2 「복사」 · 순수 함수, 화면·시험 공용).
 * 규칙: 이름 = 원본 이름 + 「 복사본」(`ads_console_copy_name_suffix`) · 그림·연결·나오는 곳 = 원본 그대로 ·
 * 기간 = 비움 · 상태 = 초안(꺼진 채). 돈·노출 수·순서 번호는 옮기지 않는다.
 * 원본은 기존 어드민 읽기 API 로만 읽는다 (화면이 부른다).
 */
import type { FeedAdCampaignView, FeedAdDomain } from "@/lib/ads/feed-ad-placement";
import { HOME_BANNER_TITLE_MAX, type HomeBannerConfig } from "@/lib/home/home-layout-contract";
import {
  ADMIN_FIRST_PARTY_BANNER_INVENTORY_KEYS,
  type AdminFirstPartyBannerInventoryKey,
} from "@/lib/stores/advertising/admin-first-party-banner-inventory";

/** `?copyFrom=` 값 검사 (광고 id · 홈 배너 id) — 조치 API 와 같은 글자 규칙 */
const COPY_FROM_RE = /^[0-9A-Za-z_-]{1,80}$/;

export function parseAdsCopyFrom(search: string | URLSearchParams | null | undefined): string | null {
  const sp = typeof search === "string" ? new URLSearchParams(search) : search;
  const v = (sp?.get("copyFrom") ?? "").trim();
  return COPY_FROM_RE.test(v) ? v : null;
}

/** 이름 + 「 복사본」 — 최대 길이 안에서 (원본 이름을 잘라 접미사를 지킨다) */
export function adsCopyName(name: string, suffixed: (name: string) => string, maxLength?: number): string {
  const base = String(name ?? "").trim();
  const full = suffixed(base);
  if (!maxLength || full.length <= maxLength) return full;
  const extra = full.length - base.length;
  return suffixed(base.slice(0, Math.max(0, maxLength - extra)).trim());
}

/* ───────── 피드 배너 (운영) ───────── */

export type FeedAdCopyPrefill = {
  name: string;
  domain: FeedAdDomain;
  surfaceMode: "home" | "targeted";
  targetCategoryId: string;
  targetTopicSlug: string;
  destinationType: string;
  destinationId: string;
  destinationUrl: string;
  slides: Array<{ imageUrl: string; imageUrlWide: string; altText: string; headline: string }>;
};

export function feedAdCopyPrefill(c: FeedAdCampaignView, suffixed: (name: string) => string): FeedAdCopyPrefill {
  const targeted = c.placement === "TRADE_CATEGORY" || c.placement === "COMMUNITY_TOPIC";
  const slides = [...c.slides]
    .filter((s) => s.imageUrl.trim())
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .slice(0, 3)
    .map((s) => ({
      imageUrl: s.imageUrl,
      imageUrlWide: c.domain === "community" ? s.imageUrlWide ?? "" : "",
      altText: s.altText,
      headline: s.headline,
    }));
  return {
    name: adsCopyName(c.name, suffixed),
    domain: c.domain,
    surfaceMode: targeted ? "targeted" : "home",
    targetCategoryId: c.placement === "TRADE_CATEGORY" ? c.targetCategoryId ?? "" : "",
    targetTopicSlug: c.placement === "COMMUNITY_TOPIC" ? c.targetTopicSlug ?? "" : "",
    destinationType: c.destinationType || "internal_page",
    destinationId: c.destinationId ?? "",
    destinationUrl: c.destinationUrl ?? "",
    slides,
  };
}

/* ───────── DIPICK 배너 (운영) ───────── */

export type DeliveryBannerCopySource = {
  campaign: {
    inventoryKeys?: readonly string[] | null;
    headline?: string | null;
    imageUrl?: string | null;
    ctaHref?: string | null;
    storeId?: string | null;
    storeName?: string | null;
    storeSlug?: string | null;
  };
  creative?: {
    assetPath?: string | null;
    headline?: string | null;
    subcopy?: string | null;
    ctaType?: string | null;
    sourceWidth?: number | null;
    sourceHeight?: number | null;
  } | null;
};

export type DeliveryBannerCopyPrefill = {
  inventoryKey: AdminFirstPartyBannerInventoryKey | null;
  assetPath: string;
  sourceWidth: number;
  sourceHeight: number;
  /** 고객 화면 글자(대체 텍스트) — 이름 칸이 없어 「복사본」을 붙이지 않는다 */
  headline: string;
  subcopy: string;
  ctaHref: string;
  destinationStore: { id: string; name: string; slug: string } | null;
};

export function deliveryBannerCopyPrefill(src: DeliveryBannerCopySource): DeliveryBannerCopyPrefill {
  const c = src.campaign;
  const cr = src.creative ?? null;
  const inv = (c.inventoryKeys ?? []).find((k): k is AdminFirstPartyBannerInventoryKey =>
    (ADMIN_FIRST_PARTY_BANNER_INVENTORY_KEYS as readonly string[]).includes(k)
  );
  const storeLinked = String(cr?.ctaType ?? "") === "store_detail" && Boolean(c.storeId && c.storeSlug);
  return {
    inventoryKey: inv ?? null,
    assetPath: String(cr?.assetPath || c.imageUrl || ""),
    sourceWidth: Number(cr?.sourceWidth ?? 0) || 0,
    sourceHeight: Number(cr?.sourceHeight ?? 0) || 0,
    headline: String(cr?.headline ?? c.headline ?? ""),
    subcopy: String(cr?.subcopy ?? ""),
    ctaHref: String(c.ctaHref || "/stores"),
    destinationStore: storeLinked
      ? { id: String(c.storeId), name: String(c.storeName ?? c.storeSlug ?? ""), slug: String(c.storeSlug) }
      : null,
  };
}

/* ───────── 내정보 배너 ───────── */

export function myBannerCopyPrefill(
  b: {
    title: string;
    description: string;
    imageUrl: string;
    mobileImageUrl: string;
    targetUrl: string;
    placement: string;
    priority: number;
    adminMemo?: string | null;
  },
  suffixed: (name: string) => string
) {
  return {
    title: adsCopyName(b.title, suffixed),
    description: b.description,
    imageUrl: b.imageUrl,
    mobileImageUrl: b.mobileImageUrl,
    targetUrl: b.targetUrl,
    placement: b.placement,
    priority: b.priority,
    startAt: "",
    endAt: "",
    adminMemo: b.adminMemo ?? "",
  };
}

/* ───────── 홈 배너 ───────── */

/** 홈 배너 복사본 — 새 id · 숨김(초안) · 기간 비움 · 제목(ko·en 각 언어 접미사) + 「 복사본」(제목 최대 길이 안) */
export function homeBannerCopy(
  b: HomeBannerConfig,
  newId: string,
  suffixed: { ko: (name: string) => string; en: (name: string) => string }
): HomeBannerConfig {
  const sfx = (v: string, lang: "ko" | "en") => (v.trim() ? adsCopyName(v, suffixed[lang], HOME_BANNER_TITLE_MAX) : v);
  return {
    ...b,
    id: newId,
    visible: false,
    startsAt: "",
    endsAt: "",
    title: { ko: sfx(b.title.ko, "ko"), en: sfx(b.title.en, "en") },
    titleMarked: { ko: sfx(b.titleMarked.ko, "ko"), en: sfx(b.titleMarked.en, "en") },
  };
}
