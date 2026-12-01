/**
 * 광고 설계 v4 (Owner 「권장안대로 승인」 2026-12-01) — 작업자 D: 그림 1장 업로드 + 넓은 화면 안전 띠 · 당김 휴대폰 띠 대체.
 * 동작 시험: 넓은 칸 그림 고르기 · 띠 위치 기본값 · 회원 신청 그림 여러 장 거부(결함 7-12) · 당김 휴대폰 띠 없음 → 태블릿 띠 가운데 자르기.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { makeFakeSb, type Row } from "@/lib/ads/__tests__/helpers/fake-supabase-1104f";

const sbRef = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => sbRef.current }));
vi.mock("@/lib/auth/api-session", () => ({
  requireAuthenticatedUserIdStrict: async () => ({ ok: true, userId: "u1" }),
}));
vi.mock("@/lib/points/user-point-ledger", () => ({
  spendUserPoints: vi.fn(async () => ({ ok: true })),
  creditUserPoints: vi.fn(async () => ({ ok: true })),
  appendUserPointLedgerAudit: vi.fn(async () => undefined),
}));

import { spendUserPoints } from "@/lib/points/user-point-ledger";
import {
  feedAdCommunityImageForCell,
  feedAdMemberCreativeCountError,
  feedAdSafeBandBox,
  feedAdWideAnchorObjectPositionY,
  isFeedAdWideAnchorColumnMissingError,
  normalizeFeedAdWideAnchor,
} from "@/lib/ads/feed-ad-community-card";
import { projectFeedAdPublicCampaign } from "@/lib/ads/feed-ad-public-projection";
import type { FeedAdCampaignView } from "@/lib/ads/feed-ad-placement";
import { feedAdMemberErrorKey } from "@/lib/ads/feed-ad-member-error-key";
import {
  checkSingleImageCandidate,
  FEED_AD_SINGLE_IMAGE_SPEC,
  feedAdSingleImagePreviews,
  optionalImageSpec,
  PTR_SINGLE_IMAGE_SPEC,
  ptrSingleImagePreviews,
  resolveSingleImageUploadRequest,
  safeBandKind,
  safeBandOverlayBox,
} from "@/components/ads/creative-upload/single-image-safe-band-model";
import {
  computePtrBandLayout,
  pickPtrBandForDevice,
  ptrBandMissingRequiredVariants,
  ptrBandRepresentativeVariant,
} from "@/lib/platform-popup/ptr-reveal-contract";
import { buildPtrRevealAdPayload, ptrRevealCampaignRevision } from "@/lib/platform-popup/ptr-reveal-payload";
import type { PlatformPopupCandidate } from "@/lib/platform-popup/resolve-popup-ad";
import { POST as mePOST } from "@/app/api/me/feed-ad-requests/route";

describe("넓은 칸 그림 고르기 (v4 §4)", () => {
  // iPad Air 가로 2열 칸 534×181 = 비율 2.95 (넓은 칸) · 휴대폰 343×165 = 2.08
  const WIDE = [534, 181] as const;
  const PHONE = [343, 165] as const;

  it("넓은 그림이 있으면 그것 > 없으면 2:1 그림을 띠 위치로 자름 · 휴대폰 칸은 2:1 전체", () => {
    expect(feedAdCommunityImageForCell({ imageUrl: "m", imageUrlWide: "w", wideAnchor: "top" }, ...WIDE)).toEqual({
      url: "w",
      kind: "wide",
      source: "wide_image",
      objectPosition: "50% 50%",
    });
    const top = feedAdCommunityImageForCell({ imageUrl: "m", imageUrlWide: "", wideAnchor: "top" }, ...WIDE);
    const bottom = feedAdCommunityImageForCell({ imageUrl: "m", imageUrlWide: "", wideAnchor: "bottom" }, ...WIDE);
    expect(top).toMatchObject({ url: "m", source: "main_band", objectPosition: "50% 0%" });
    expect(bottom).toMatchObject({ url: "m", source: "main_band", objectPosition: "50% 100%" });
    expect(feedAdCommunityImageForCell({ imageUrl: "m", wideAnchor: "bottom" }, ...PHONE)).toEqual({
      url: "m",
      kind: "mobile",
      source: "main",
      objectPosition: "50% 50%",
    });
  });

  it("아주 넓은 칸(윈도우 6.8:1)에서도 보이는 창이 안전 띠 안에 머문다", () => {
    // 2:1 그림을 6.8:1 칸에 cover → 보이는 높이 = 2/6.8 = 0.294
    const visible = 2 / 6.8;
    for (const anchor of ["top", "center", "bottom"] as const) {
      const band = feedAdSafeBandBox(2, 3.6, anchor);
      const y = feedAdWideAnchorObjectPositionY(anchor, 6.8) / 100;
      const top = y * (1 - visible);
      expect(top).toBeGreaterThanOrEqual(band.top - 1e-6);
      expect(top + visible).toBeLessThanOrEqual(band.top + band.height + 1e-6);
    }
  });

  it("안전 띠 = 3.6:1 · 2:1 그림의 높이 약 55% (설계 §4)", () => {
    const b = feedAdSafeBandBox(2, 3.6, "center");
    expect(b.height).toBeCloseTo(0.5556, 3);
    expect(b.top).toBeCloseTo(0.2222, 3);
    expect(feedAdSafeBandBox(2, 3.6, "top").top).toBe(0);
    expect(feedAdSafeBandBox(2, 3.6, "bottom").top).toBeCloseTo(1 - b.height, 6);
  });
});

describe("띠 위치 기본값", () => {
  it("빈 값·모르는 값·칸 없음(마이그레이션 전 undefined) = 가운데", () => {
    expect(normalizeFeedAdWideAnchor(undefined)).toBe("center");
    expect(normalizeFeedAdWideAnchor(null)).toBe("center");
    expect(normalizeFeedAdWideAnchor("left")).toBe("center");
    expect(normalizeFeedAdWideAnchor(" TOP ")).toBe("top");
    expect(feedAdWideAnchorObjectPositionY("center", 2.95)).toBe(50);
  });

  it("공개 응답 — 저장값이 없으면 center, 있으면 그대로", () => {
    const base: FeedAdCampaignView = {
      id: "c1",
      name: "",
      domain: "community",
      placement: "COMMUNITY_HOME",
      targetCategoryId: null,
      targetTopicSlug: null,
      status: "active",
      priority: 100,
      startAt: null,
      endAt: null,
      destinationType: "none" as FeedAdCampaignView["destinationType"],
      destinationId: "",
      destinationUrl: "",
      source: "ADMIN_DIRECT",
      requestId: null,
      slides: [
        { id: "s1", sortOrder: 1, imageUrl: "m", imageUrlWide: "", altText: "", headline: "", description: "", ctaLabel: "", destinationType: null, destinationId: "", destinationUrl: "" },
        { id: "s2", sortOrder: 2, imageUrl: "m2", imageUrlWide: "", wideAnchor: "bottom", altText: "", headline: "", description: "", ctaLabel: "", destinationType: null, destinationId: "", destinationUrl: "" },
      ],
    };
    const pub = projectFeedAdPublicCampaign(base);
    expect(pub.slides.map((s) => s.wideAnchor)).toEqual(["center", "bottom"]);
  });

  it("칸 없음 오류 판정 — 위치 칸 이름이 있는 칸 없음 오류만", () => {
    expect(isFeedAdWideAnchorColumnMissingError({ code: "PGRST204", message: "Could not find the 'image_wide_anchor' column" })).toBe(true);
    expect(isFeedAdWideAnchorColumnMissingError({ code: "42703", message: 'column "image_wide_anchor" does not exist' })).toBe(true);
    expect(isFeedAdWideAnchorColumnMissingError({ code: "PGRST204", message: "Could not find the 'headline' column" })).toBe(false);
    expect(isFeedAdWideAnchorColumnMissingError({ code: "23514", message: "violates check constraint" })).toBe(false);
  });
});

describe("업로드 부품 계산", () => {
  it("피드 배너: 띠는 위/가운데/아래 · 넓은 그림 3.6:1 선택 · 미리보기 3개 = 휴대폰 전체 · 태블릿 가로 띠 자르기 · 태블릿 세로 전체", () => {
    expect(safeBandKind(FEED_AD_SINGLE_IMAGE_SPEC)).toBe("vertical");
    expect(safeBandOverlayBox(FEED_AD_SINGLE_IMAGE_SPEC, "top")).toMatchObject({ top: 0 });
    expect(optionalImageSpec(FEED_AD_SINGLE_IMAGE_SPEC, "feed-ad")).toEqual({ ratio: [18, 5], minWidth: 1600, minHeight: 444 });
    const p = feedAdSingleImagePreviews({ mainUrl: "m", wideUrl: null, wideAnchor: "top" });
    expect(p.map((x) => [x.id, x.image.source, x.image.objectPosition])).toEqual([
      ["phone", "main", "50% 50%"],
      ["tablet_landscape", "main_band", "50% 0%"],
      ["tablet_portrait", "main", "50% 50%"],
    ]);
    const withWide = feedAdSingleImagePreviews({ mainUrl: "m", wideUrl: "w" });
    expect(withWide.find((x) => x.id === "tablet_landscape")!.image).toMatchObject({ url: "w", source: "wide_image" });
  });

  it("올리기 전 검사 — 비율 8%·최소 크기·종류", () => {
    const spec = FEED_AD_SINGLE_IMAGE_SPEC;
    expect(checkSingleImageCandidate({ mime: "image/png", width: 1200, height: 600 }, spec, "feed-ad")).toEqual({ ok: true });
    expect(checkSingleImageCandidate({ mime: "image/png", width: 1200, height: 400 }, spec, "feed-ad")).toEqual({ ok: false, error: "ratio" });
    expect(checkSingleImageCandidate({ mime: "image/png", width: 1000, height: 500 }, spec, "feed-ad")).toEqual({ ok: false, error: "too_small" });
    expect(checkSingleImageCandidate({ mime: "image/gif", width: 1200, height: 600 }, spec, "feed-ad")).toEqual({ ok: false, error: "invalid_type" });
  });

  it("올리기 주소 — 오늘 쓰는 업로드 API (어드민·회원)", () => {
    expect(resolveSingleImageUploadRequest({ uploadPath: "feed-ad", slot: "main", uploader: "member" })).toEqual({
      url: "/api/me/feed-ad-requests/upload",
      fields: { creativeKind: "mobile" },
    });
    expect(resolveSingleImageUploadRequest({ uploadPath: "feed-ad", slot: "optional", uploader: "admin" })).toEqual({
      url: "/api/admin/feed-ads/upload",
      fields: { creativeKind: "wide", purpose: "feed_ad" },
    });
    expect(resolveSingleImageUploadRequest({ uploadPath: "ptr", slot: "main", uploader: "admin", ptrCampaignId: "c1" })).toEqual({
      url: "/api/admin/platform-popup-campaigns/c1/creative",
      fields: { creativeMode: "ptr_band", variant: "tablet" },
    });
  });
});

describe("당겨서 새로고침 — 필수 태블릿 띠 + 로고 · 휴대폰 띠 선택 (v4 §3-7)", () => {
  it("필수 변형 = 태블릿 띠 + 로고", () => {
    expect(ptrBandMissingRequiredVariants(["tablet", "logo"])).toEqual([]);
    expect(ptrBandMissingRequiredVariants(["default", "logo"])).toEqual(["tablet"]);
    expect(ptrBandMissingRequiredVariants(["tablet"])).toEqual(["logo"]);
    expect(ptrBandRepresentativeVariant(["tablet", "logo"])).toBe("tablet");
    expect(ptrBandRepresentativeVariant(["default", "tablet"])).toBe("default");
    expect(ptrBandRepresentativeVariant(["logo"])).toBeNull();
  });

  it("휴대폰 띠가 없으면 휴대폰은 태블릿 띠를 태블릿 배치(문구 안전영역 앞에 맞춰 자르기)로 · 태블릿에 휴대폰 띠 확대는 여전히 금지", () => {
    expect(pickPtrBandForDevice({ default: null, tablet: "T" }, "default")).toEqual({
      band: "T",
      layoutVariant: "tablet",
      phoneFallback: true,
    });
    expect(pickPtrBandForDevice({ default: "P", tablet: "T" }, "default")).toEqual({
      band: "P",
      layoutVariant: "default",
      phoneFallback: false,
    });
    expect(pickPtrBandForDevice({ default: "P", tablet: null }, "tablet")).toBeNull();
    // Samsung 384: 태블릿 배치(가운데)는 좌우 232px 씩 잘림 — 휴대폰 대신 그리기(phoneFallback)는 문구 안전영역 앞에 맞춤 (G2)
    const layout = computePtrBandLayout({ variant: "tablet", frameWidthPx: 384, slotHeightPx: 106 });
    expect(layout.imageWidthPx).toBe(848);
    expect(layout.offsetLeftPx).toBe(-232);
    const fallback = computePtrBandLayout({ variant: "tablet", frameWidthPx: 384, slotHeightPx: 106, phoneFallback: true });
    expect(fallback.offsetLeftPx).toBeCloseTo(-127.68, 6);
    const prev = ptrSingleImagePreviews({ mainUrl: "T", wideUrl: null });
    expect(prev.find((x) => x.id === "phone")).toMatchObject({ imageUrl: "T", phoneFallback: true });
    expect(prev.find((x) => x.id === "phone")!.layout.offsetLeftPx).toBeCloseTo(-127.68, 6);
    expect(safeBandKind(PTR_SINGLE_IMAGE_SPEC)).toBe("horizontal");
  });

  it("고객 응답 — 휴대폰 띠 없이 태블릿 띠만 있어도 광고가 나간다 · 둘 다 없으면 없음", () => {
    const asset = (id: string, w: number) => ({ id, assetUrl: `https://cdn.example/${id}.webp`, assetPath: `p/${id}.webp`, altText: "", aspectW: w, aspectH: 1 });
    const candidate = {
      id: "camp-1",
      title: "봄",
      ctaLabel: null,
      frequencyMode: "once_per_session",
      suppressionDurationSeconds: null,
      timezone: "Asia/Manila",
      campaignRevision: null,
      ptrBands: { tablet: asset("t1", 8), logo: { ...asset("l1", 1) } },
    } as unknown as PlatformPopupCandidate;
    const ad = buildPtrRevealAdPayload(candidate, { href: "/market", surface: "TRADE" });
    expect(ad).not.toBeNull();
    expect(ad!.bands.default).toBeNull();
    expect(ad!.bands.tablet?.creativeId).toBe("t1");
    expect(ad!.revision).toBe("-+t1+l1");
    expect(pickPtrBandForDevice(ad!.bands, "default")?.band.creativeId).toBe("t1");
    expect(ptrRevealCampaignRevision({ default: { id: "p1" }, tablet: null, logo: null })).toBe("p1+-+-");
    const none = buildPtrRevealAdPayload(
      { ...candidate, ptrBands: { logo: asset("l1", 1) } } as unknown as PlatformPopupCandidate,
      { href: "/market", surface: "TRADE" }
    );
    expect(none).toBeNull();
  });
});

describe("회원 신청 그림 수 (결함 7-12)", () => {
  const NOW = Date.now();
  const product = { id: "feed_banner_community_7", domain: "community", duration_days: 7, point_cost: 15000, is_active: true, title_ko: "7일", title_en: "7d", sort_order: 1 };
  const trade = { ...product, id: "feed_banner_trade_7", domain: "trade" };
  const body = (over: Row = {}) => ({
    productId: product.id,
    expectedPointCost: 15000,
    expectedDurationDays: 7,
    placement: "COMMUNITY_HOME",
    destinationType: "none",
    ...over,
  });
  const post = (b: Row) =>
    mePOST(new NextRequest("http://x/api/me/feed-ad-requests", { method: "POST", body: JSON.stringify(b) }));

  beforeEach(() => {
    vi.mocked(spendUserPoints).mockClear();
    void NOW;
  });

  it("라운지에 그림 2장 → 400 creatives_max_one (예전: 말없이 1장만 남김) · 신청·보류 0 · 문구 「그림은 1장만…」", async () => {
    const fake = makeFakeSb({ feed_ad_products: [product] });
    sbRef.current = fake.sb;
    const res = await post(
      body({ creatives: [{ imageUrl: "https://cdn.example.com/a.png" }, { imageUrl: "https://cdn.example.com/b.png" }] })
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, error: "creatives_max_one" });
    expect(fake.tables.feed_ad_requests ?? []).toHaveLength(0);
    expect(spendUserPoints).not.toHaveBeenCalled();
    expect(feedAdMemberErrorKey("creatives_max_one")).toBe("ads_v4_d_one_image_only");
  });

  it("라운지 2:1 한 장(넓은 그림 없음) → 접수 · 띠 위치 저장 (가운데는 비움)", async () => {
    const fake = makeFakeSb({ feed_ad_products: [product] });
    sbRef.current = fake.sb;
    const res = await post(body({ creatives: [{ imageUrl: "https://cdn.example.com/a.png", wideAnchor: "top" }] }));
    const j = (await res.json()) as Row;
    expect(res.status, JSON.stringify(j)).toBe(200);
    expect(fake.tables.feed_ad_request_creatives?.[0]).toMatchObject({
      image_url: "https://cdn.example.com/a.png",
      image_url_wide: null,
      image_wide_anchor: "top",
    });
  });

  it("운영 DB 에 위치 칸이 아직 없으면 위치 없이 다시 저장 (신청은 성공)", async () => {
    const fake = makeFakeSb({ feed_ad_products: [product] });
    const origFrom = (fake.sb as unknown as { from: (t: string) => Record<string, unknown> }).from;
    (fake.sb as unknown as { from: (t: string) => Record<string, unknown> }).from = (t: string) => {
      const q = origFrom(t);
      if (t !== "feed_ad_request_creatives") return q;
      const origInsert = q.insert as (p: Row | Row[]) => unknown;
      q.insert = (p: Row | Row[]) => {
        const rows = Array.isArray(p) ? p : [p];
        if (rows.some((r) => "image_wide_anchor" in r)) {
          return Promise.resolve({
            data: null,
            error: { code: "PGRST204", message: "Could not find the 'image_wide_anchor' column of 'feed_ad_request_creatives' in the schema cache" },
          });
        }
        return origInsert(p);
      };
      return q;
    };
    sbRef.current = fake.sb;
    const res = await post(body({ creatives: [{ imageUrl: "https://cdn.example.com/a.png", wideAnchor: "bottom" }] }));
    expect(res.status).toBe(200);
    expect(fake.tables.feed_ad_request_creatives).toHaveLength(1);
    expect(fake.tables.feed_ad_request_creatives?.[0]).not.toHaveProperty("image_wide_anchor");
  });

  it("마켓은 그대로 — 3장 접수 · 4장 거부", async () => {
    expect(feedAdMemberCreativeCountError("trade", 3)).toBeNull();
    expect(feedAdMemberCreativeCountError("trade", 4)).toBe("creatives_max_three");
    expect(feedAdMemberCreativeCountError("community", 1)).toBeNull();
    const fake = makeFakeSb({ feed_ad_products: [trade] });
    sbRef.current = fake.sb;
    const res = await post({
      ...body({ productId: trade.id, placement: "TRADE_HOME", destinationType: "internal_page", destinationUrl: "/market" }),
      creatives: [1, 2, 3].map((n) => ({ imageUrl: `https://cdn.example.com/${n}.png` })),
    });
    expect(res.status).toBe(200);
    expect(fake.tables.feed_ad_request_creatives).toHaveLength(3);
  });
});

describe("비율 자유 규격 — 인트로 · 내정보 배너", () => {
  it("인트로: 비율 검사 없음 · 긴 변 1080 미만만 거부", async () => {
    const m = await import("@/components/ads/creative-upload/single-image-safe-band-model");
    const spec = m.INTRO_IMAGE_SPEC;
    expect(spec.ratio).toBeUndefined();
    expect(m.checkSingleImageCandidate({ mime: "image/png", width: 1080, height: 1920 }, spec, "generic")).toEqual({ ok: true });
    expect(m.checkSingleImageCandidate({ mime: "image/png", width: 1920, height: 300 }, spec, "generic")).toEqual({ ok: true });
    expect(m.checkSingleImageCandidate({ mime: "image/png", width: 720, height: 1000 }, spec, "generic")).toEqual({
      ok: false,
      error: "too_small_long_side",
    });
    expect(m.singleImageSpecText(spec)).toEqual({ key: "ads_v4_d_spec_free_long", vars: { n: 1080 } });
  });

  it("내정보 배너: 비율 자유 · 폭 640 미만 거부", async () => {
    const m = await import("@/components/ads/creative-upload/single-image-safe-band-model");
    const spec = m.MY_BANNER_IMAGE_SPEC;
    expect(m.checkSingleImageCandidate({ mime: "image/webp", width: 640, height: 100 }, spec, "generic")).toEqual({ ok: true });
    expect(m.checkSingleImageCandidate({ mime: "image/webp", width: 1600, height: 1600 }, spec, "generic")).toEqual({ ok: true });
    expect(m.checkSingleImageCandidate({ mime: "image/webp", width: 600, height: 200 }, spec, "generic")).toEqual({ ok: false, error: "too_small" });
    expect(m.singleImageSpecText(spec)).toEqual({ key: "ads_v4_d_spec_free_width", vars: { w: 640 } });
  });

  it("비율이 없으면 안전 띠·선택 그림 없음 · 미리보기 칸은 그림 자기 비율", async () => {
    const m = await import("@/components/ads/creative-upload/single-image-safe-band-model");
    for (const spec of [m.INTRO_IMAGE_SPEC, m.MY_BANNER_IMAGE_SPEC]) {
      expect(m.safeBandKind({ ...spec, safeBand: { ratio: [4, 1] } })).toBe("none");
      expect(m.safeBandOverlayBox(spec, "top")).toBeNull();
      expect(m.optionalImageSpec({ ...spec, safeBand: { ratio: [4, 1] } }, "generic")).toBeNull();
    }
    expect(m.singleImageBoxAspect(m.INTRO_IMAGE_SPEC, { width: 1080, height: 1920 })).toBe("1080 / 1920");
    expect(m.singleImageBoxAspect(m.MY_BANNER_IMAGE_SPEC, null)).toBe("16 / 9");
    expect(m.singleImageBoxAspect(m.FEED_AD_SINGLE_IMAGE_SPEC, { width: 1080, height: 1920 })).toBe("2 / 1");
  });
});
