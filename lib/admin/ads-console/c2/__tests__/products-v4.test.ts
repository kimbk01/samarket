/**
 * 설계 v4 · 6-6 상품·가격 카드 · 7-7 연장 최대 일수 · 7-13 DIPICK 2:1 규격 · 7-20 업종 매장 홍보 기본 5 — 동작 시험.
 * 값은 운영 DB 12-01 조회값(작업 지시서) 모양 그대로.
 */
import { describe, expect, it, vi } from "vitest";
import {
  buildProductCards,
  DELIVERY_POLICY_EXTEND_KEY,
  initialProductsDraft,
  orderProductChanges,
  productCardPreviewPeriods,
  productCardSellingNow,
  productChangeRequest,
  productDraftChanges,
  productPerDayAmount,
  setProductCardSelling,
  type DeliveryPackageApi,
  type FeedAdProductApi,
  type MemberPromotionProductApi,
  type PopupPackageRow,
  type ProductsDraft,
} from "@/lib/admin/ads-console/c2/products-model";
import {
  FEED_AD_EXTEND_MAX_DAYS_DEFAULT,
  readFeedAdProductExtendMaxDays,
  readFeedAdRequestExtendMaxDays,
} from "@/lib/admin/ads-console/extend-limits";
import { feedAdProductSortOrderFor, feedAdProductIdFor } from "@/lib/ads/feed-ad-products";
import {
  STAGE2_BROWSE_TOP_GEOMETRY,
  STAGE2_HOME_BEFORE_REST_GEOMETRY,
  STAGE2_TWO_BY_ONE_CAROUSEL_MAX,
} from "@/lib/stores/advertising/delivery-ad-stage2-surface-contract";
import { DELIVERY_AD_BANNER_PIXEL_GUIDE } from "@/lib/stores/advertising/delivery-ad-open-event-commercial";
import { BANNER_PLACEMENT_CAPACITY_SSOT } from "@/lib/ads/banner-placement-capacity-ssot";

vi.mock("@/lib/stores/product/stores-browse-scope-policy-db", () => ({
  listBrowseScopePolicyRows: vi.fn(async () => []),
  mapBrowseScopeDbRow: (r: unknown) => r,
}));
vi.mock("@/lib/stores/composition/stores-composition-policy-runtime", () => ({
  loadRuntimeCompositionPolicy: vi.fn(async () => ({ rows: [] })),
}));

const T = "2026-11-27T02:00:00.000000+00:00";

const promo: MemberPromotionProductApi[] = [
  { id: "trade_promote_3", domain: "trade", durationDays: 3, pointCost: 250, isActive: true, revision: 2, updatedAt: T },
  { id: "trade_promote_7", domain: "trade", durationDays: 7, pointCost: 500, isActive: true, revision: 2, updatedAt: T },
  { id: "trade_promote_14", domain: "trade", durationDays: 14, pointCost: 900, isActive: true, revision: 2, updatedAt: T },
  { id: "community_promote_3", domain: "community", durationDays: 3, pointCost: 250, isActive: true, revision: 3, updatedAt: T },
  { id: "community_promote_7", domain: "community", durationDays: 7, pointCost: 500, isActive: true, revision: 3, updatedAt: T },
  { id: "community_promote_14", domain: "community", durationDays: 14, pointCost: 900, isActive: true, revision: 3, updatedAt: T },
];
const fp = (id: string, domain: string, days: number, cost: number, active: boolean, scope: "all" | "topic" | null, sort: number): FeedAdProductApi => ({
  id,
  domain,
  durationDays: days,
  pointCost: cost,
  sortOrder: sort,
  active,
  updatedAt: T,
  communityScope: scope,
  extendMaxDays: 90,
});
const feed: FeedAdProductApi[] = [
  fp("feed_banner_community_3", "community", 3, 750, true, "topic", 30),
  fp("feed_banner_community_7", "community", 7, 1500, true, "topic", 40),
  fp("feed_banner_community_14", "community", 14, 2700, true, "topic", 45),
  fp("feed_banner_community_all_3", "community", 3, 1500, false, "all", 50),
  fp("feed_banner_community_all_7", "community", 7, 3000, false, "all", 55),
  fp("feed_banner_community_all_14", "community", 14, 5400, false, "all", 60),
  fp("feed_banner_trade_3", "trade", 3, 750, true, null, 10),
  fp("feed_banner_trade_7", "trade", 7, 1500, true, null, 20),
  fp("feed_banner_trade_14", "trade", 14, 2700, true, null, 25),
];
const pk = (id: string, kind: string, inv: string, days: number, peso: number, enabled: boolean): DeliveryPackageApi => ({
  id,
  productKind: kind,
  inventoryKey: inv,
  durationDays: days,
  priceAmountMinor: peso * 100,
  enabled,
  displayOrder: days,
  updatedAt: T,
});
const packages: DeliveryPackageApi[] = [
  pk("h7", "banner", "STORES_HOME_HERO", 7, 350, true),
  pk("h15", "banner", "STORES_HOME_HERO", 15, 650, true),
  pk("h30", "banner", "STORES_HOME_HERO", 30, 1100, true),
  pk("s7", "banner", "STORES_SEARCH_TOP", 7, 250, false),
  pk("s15", "banner", "STORES_SEARCH_TOP", 15, 450, false),
  pk("s30", "banner", "STORES_SEARCH_TOP", 30, 790, false),
  pk("f7", "store_sponsored", "STORES_HOME_FEED", 7, 120, true),
  pk("f15", "store_sponsored", "STORES_HOME_FEED", 15, 220, true),
  pk("f30", "store_sponsored", "STORES_HOME_FEED", 30, 390, true),
  pk("c7", "store_sponsored", "STORES_CATEGORY_FEED", 7, 100, true),
  pk("c15", "store_sponsored", "STORES_CATEGORY_FEED", 15, 180, true),
  pk("c30", "store_sponsored", "STORES_CATEGORY_FEED", 30, 320, true),
];
const popupPackages: PopupPackageRow[] = [
  { id: "pp1", code: "POPUP_7D", name: "POPUP_7D", priceMinor: 500_000, durationDays: 7, isActive: false, sortOrder: 7, updatedAt: T },
];
const extension = { extensionEnabled: true, additionalDayPriceMinor: 5000, minimumExtensionDays: 1, maximumExtensionDays: 30 };
const partner = { enabled: true, monthlyFeeMinor: 12_000, acceptingNewMembers: true, advertisingDiscountPercent: 15 };

const cards = () => buildProductCards({ memberPromotion: promo, feed, packages, extension, partner, popupPackages });
const card = (key: string) => {
  const c = cards().find((x) => x.key === key);
  if (!c) throw new Error(`no card ${key}`);
  return c;
};

describe("상품·가격 카드 — 탭별 모양 (6-6)", () => {
  it("정보공유: 주제 탭 · 전체 탭 · 상위노출 카드, 금액·판매는 DB 값 그대로", () => {
    const cs = cards().filter((c) => c.tab === "community");
    expect(cs.map((c) => c.name)).toEqual(["feed_topic", "feed_all", "promotion"]);
    expect(cs[0].rows.map((r) => [r.durationDays, r.amount, r.active])).toEqual([
      [3, 750, true],
      [7, 1500, true],
      [14, 2700, true],
    ]);
    expect(cs[1].rows.every((r) => !r.active)).toBe(true);
    expect(cs[1].confirmBeforeSelling).toBe(true);
    const d = initialProductsDraft(cards());
    expect(productCardSellingNow(cs[0], d)).toBe(true);
    expect(productCardSellingNow(cs[1], d)).toBe(false);
    // 상위노출 기간은 코드가 정한 3개만 — 추가·빼기 잠금, 연장 고정 90
    expect(cs[2].periodLock).toBe("promotion_fixed_periods");
    expect(cs[2].extend).toEqual({ kind: "fixed", value: 90 });
  });

  it("마켓: 피드 배너 · 상위노출", () => {
    expect(cards().filter((c) => c.tab === "trade").map((c) => c.name)).toEqual(["feed_trade", "promotion"]);
    expect(card("trade:feed_trade").rows.map((r) => r.amount)).toEqual([750, 1500, 2700]);
  });

  it("DIPICK: 자리 4개 + 매장 홍보 2개 · 홈 중간·업종 상단 = 운영 광고 전용 · 검색 상단은 판매 켜기 잠금", () => {
    const cs = cards().filter((c) => c.tab === "dipick");
    expect(cs.map((c) => c.name)).toEqual([
      "dipick_hero",
      "dipick_home_middle",
      "dipick_category_top",
      "dipick_search_top",
      "dipick_sponsored_home",
      "dipick_sponsored_category",
    ]);
    expect(cs.filter((c) => c.operatorOnly).map((c) => c.name)).toEqual(["dipick_home_middle", "dipick_category_top"]);
    expect(card("dipick:STORES_HOME_INLINE_1").addTemplate).toBeNull();
    expect(card("dipick:STORES_SEARCH_TOP").sellLock).toBe("search_top_not_sold");
    expect(card("dipick:STORES_HOME_HERO").rows.map((r) => r.amount)).toEqual([35_000, 65_000, 110_000]);
    expect(card("dipick:STORES_HOME_HERO").extend).toEqual({ kind: "delivery_policy", value: 30, enabled: true });
  });

  it("팝업 · Partner 카드", () => {
    expect(card("popup:popup").rows.map((r) => [r.durationDays, r.amount, r.active])).toEqual([[7, 500_000, false]]);
    expect(card("partner:partner").rows[0].amount).toBe(12_000);
    const d = initialProductsDraft(cards());
    expect(d.partner).toEqual({ fee: "120.00", discount: "15", active: true });
  });
});

describe("하루당 금액", () => {
  it("금액 ÷ 일수 반올림 (설계 시안 값)", () => {
    expect(productPerDayAmount(750, 3)).toBe(250);
    expect(productPerDayAmount(1500, 7)).toBe(214);
    expect(productPerDayAmount(2700, 14)).toBe(193);
    expect(productPerDayAmount(65_000, 15)).toBe(4333);
    expect(productPerDayAmount(null, 7)).toBeNull();
    expect(productPerDayAmount(100, 0)).toBeNull();
  });
});

describe("저장 — 바뀐 칸 → 요청", () => {
  const edit = (fn: (d: ProductsDraft) => ProductsDraft) => {
    const cs = cards();
    return { cs, ...productDraftChanges(cs, fn(initialProductsDraft(cs))) };
  };

  it("아무것도 안 바꾸면 0건", () => {
    expect(edit((d) => d).changes).toEqual([]);
  });

  it("주제 탭 7일 1,500P → 1,800P = 1건 · 기존 피드 상품 PATCH(expectedUpdatedAt 포함)", () => {
    const { changes, errors } = edit((d) => ({
      ...d,
      rows: { ...d.rows, "feed:feed_banner_community_7": { ...d.rows["feed:feed_banner_community_7"], amount: "1800" } },
    }));
    expect(errors).toEqual([]);
    expect(changes).toHaveLength(1);
    const c = changes[0];
    expect(c.op).toBe("update");
    if (c.op !== "update") return;
    expect(c.before).toEqual({ days: 7, amount: 1500, active: true });
    expect(c.after).toEqual({ days: 7, amount: 1800, active: true });
    const req = productChangeRequest(c, { reason: " 가격 조정 ", extension: null });
    expect(req).toEqual({
      url: "/api/admin/feed-ad-products",
      method: "PATCH",
      body: {
        id: "feed_banner_community_7",
        expectedUpdatedAt: T,
        durationDays: 7,
        pointCost: 1800,
        isActive: true,
        reason: "가격 조정",
      },
    });
  });

  it("무료 연장 최대 90 → 30 = 카드 안 기간마다 같이 저장 (extendMaxDays)", () => {
    const { changes } = edit((d) => ({ ...d, extend: { ...d.extend, "trade:feed_trade": "30" } }));
    expect(changes).toHaveLength(3);
    for (const c of changes) {
      expect(c.op).toBe("update");
      const req = productChangeRequest(c, { reason: "r", extension: null });
      expect(req?.body.extendMaxDays).toBe(30);
    }
  });

  it("기간 추가 → POST(피드) / create_package(DIPICK) / POST(팝업) · 빼기 → DELETE · 빼기가 추가보다 먼저", () => {
    const { changes, errors } = edit((d) => ({
      ...d,
      rows: { ...d.rows, "feed:feed_banner_trade_14": { ...d.rows["feed:feed_banner_trade_14"], removed: true } },
      added: [
        { tempId: "n1", cardKey: "trade:feed_trade", days: "14", amount: "2500", active: true },
        { tempId: "n2", cardKey: "dipick:STORES_HOME_HERO", days: "60", amount: "2000", active: true },
        { tempId: "n3", cardKey: "popup:popup", days: "14", amount: "9000.50", active: false },
      ],
    }));
    expect(errors).toEqual([]);
    const ordered = orderProductChanges(changes);
    expect(ordered.map((c) => c.op)).toEqual(["remove", "add", "add", "add"]);
    const reqs = ordered.map((c) => productChangeRequest(c, { reason: "r", extension }));
    expect(reqs[0]).toEqual({
      url: "/api/admin/ads-console/products",
      method: "DELETE",
      body: { source: "feed", id: "feed_banner_trade_14", expectedUpdatedAt: T, reason: "r" },
    });
    expect(reqs[1]).toMatchObject({
      url: "/api/admin/ads-console/products",
      method: "POST",
      body: { source: "feed", domain: "trade", communityScope: null, durationDays: 14, pointCost: 2500, isActive: true, extendMaxDays: 90 },
    });
    expect(reqs[2]).toMatchObject({
      url: "/api/admin/delivery-ads/commercial",
      method: "PATCH",
      body: {
        op: "create_package",
        productKey: "banner",
        inventoryKey: "STORES_HOME_HERO",
        code: "60_day",
        durationDays: 60,
        priceAmountMinor: 200_000,
        enabled: true,
      },
    });
    expect(reqs[3]).toMatchObject({ method: "POST", body: { source: "popup_package", durationDays: 14, priceMinor: 900_050, isActive: false } });
  });

  it("같은 카드에 같은 기간 · 금액 없는 판매 · 기간 범위 밖은 오류 (저장 안 함)", () => {
    const { errors } = edit((d) => ({
      ...d,
      added: [
        { tempId: "dup", cardKey: "trade:feed_trade", days: "7", amount: "100", active: true },
        { tempId: "noprice", cardKey: "dipick:STORES_HOME_FEED", days: "60", amount: "", active: true },
        { tempId: "big", cardKey: "community:feed_topic", days: "91", amount: "100", active: true },
      ],
    }));
    expect(errors.map((e) => [e.rowKey, e.code])).toEqual([
      ["big", "invalid_days"],
      ["dup", "duplicate_days"],
      ["noprice", "price_required"],
    ]);
  });

  it("상위노출 기간은 빼지 않는다 · 운영 광고 전용 자리는 기간 추가가 저장되지 않는다", () => {
    const { changes } = edit((d) => ({
      ...d,
      rows: { ...d.rows, "member_promotion:trade_promote_3": { ...d.rows["member_promotion:trade_promote_3"], removed: true } },
      added: [{ tempId: "x", cardKey: "dipick:STORES_CATEGORY_TOP", days: "7", amount: "100", active: true }],
    }));
    expect(changes).toEqual([]);
  });

  it("검색 상단은 판매 켜기가 막힌다 (카드 버튼 · 줄 판매 체크 모두)", () => {
    const cs = cards();
    const search = cs.find((c) => c.key === "dipick:STORES_SEARCH_TOP")!;
    const d0 = initialProductsDraft(cs);
    expect(setProductCardSelling(d0, search, true)).toBe(d0);
    const { changes } = productDraftChanges(cs, {
      ...d0,
      rows: { ...d0.rows, "delivery_package:s7": { ...d0.rows["delivery_package:s7"], active: true } },
    });
    expect(changes).toEqual([]);
  });

  it("카드 「판매 켜기」 = 카드 안 모든 기간 판매 켜짐 (전체 탭 3건)", () => {
    const cs = cards();
    const all = cs.find((c) => c.key === "community:feed_all")!;
    const { changes } = productDraftChanges(cs, setProductCardSelling(initialProductsDraft(cs), all, true));
    expect(changes).toHaveLength(3);
    expect(changes.every((c) => c.op === "update" && c.after.active)).toBe(true);
  });

  it("DIPICK 연장 최대 · Partner 월정액·할인 → 기존 배달 상품 쓰기", () => {
    const { changes } = edit((d) => ({
      ...d,
      extend: { ...d.extend, [DELIVERY_POLICY_EXTEND_KEY]: "45" },
      partner: { fee: "150", discount: "20", active: true },
    }));
    const reqs = orderProductChanges(changes).map((c) => productChangeRequest(c, { reason: "r", extension }));
    expect(reqs[0]?.body).toMatchObject({ op: "update_extension", maximumExtensionDays: 45, extensionEnabled: true, additionalDayPriceMinor: 5000 });
    expect(reqs[1]?.body).toMatchObject({
      op: "update_partner",
      monthlyFeeMinor: 15_000,
      advertisingDiscountPercent: 20,
      enabled: true,
      acceptingNewMembers: true,
    });
  });

  it("미리보기 = 고치는 값 기준 (판매 켜짐 · 금액 있음 · 빠진 기간 제외 · 짧은 기간 먼저)", () => {
    const cs = cards();
    const topic = cs.find((c) => c.key === "community:feed_topic")!;
    const d0 = initialProductsDraft(cs);
    const d = {
      ...d0,
      rows: {
        ...d0.rows,
        "feed:feed_banner_community_3": { ...d0.rows["feed:feed_banner_community_3"], removed: true },
        "feed:feed_banner_community_7": { ...d0.rows["feed:feed_banner_community_7"], amount: "1800" },
      },
      added: [{ tempId: "n", cardKey: topic.key, days: "1", amount: "300", active: true }],
    };
    expect(productCardPreviewPeriods(topic, d).map((p) => [p.days, p.amount])).toEqual([
      [1, 300],
      [7, 1800],
      [14, 2700],
    ]);
  });
});

describe("연장 최대 일수 정본 읽기 (extend-limits)", () => {
  type R = { data: unknown; error: { code?: string; message?: string } | null };
  const fakeSb = (byTable: Record<string, R>) => ({
    from: (table: string) => {
      const r = byTable[table] ?? { data: null, error: null };
      const q = { select: () => q, eq: () => q, maybeSingle: async () => r };
      return q;
    },
  });

  it("상품 값 그대로 · 범위 밖은 기본 90 · 행 없음 null", async () => {
    expect(await readFeedAdProductExtendMaxDays(fakeSb({ feed_ad_products: { data: { extend_max_days: 30 }, error: null } }) as never, "p")).toBe(30);
    expect(await readFeedAdProductExtendMaxDays(fakeSb({ feed_ad_products: { data: { extend_max_days: 999 }, error: null } }) as never, "p")).toBe(90);
    expect(await readFeedAdProductExtendMaxDays(fakeSb({ feed_ad_products: { data: null, error: null } }) as never, "p")).toBeNull();
  });

  it("칸이 없는 DB(42703) = 기본 90 · 그 밖 오류는 던진다", async () => {
    const missing = fakeSb({ feed_ad_products: { data: null, error: { code: "42703", message: "column feed_ad_products.extend_max_days does not exist" } } });
    expect(await readFeedAdProductExtendMaxDays(missing as never, "p")).toBe(FEED_AD_EXTEND_MAX_DAYS_DEFAULT);
    const broken = fakeSb({ feed_ad_products: { data: null, error: { code: "57014", message: "timeout" } } });
    await expect(readFeedAdProductExtendMaxDays(broken as never, "p")).rejects.toThrow("timeout");
  });

  it("회원 신청 → 신청 상품의 값 · 신청 없으면 null", async () => {
    const sb = fakeSb({
      feed_ad_requests: { data: { product_id: "feed_banner_trade_7" }, error: null },
      feed_ad_products: { data: { extend_max_days: 14 }, error: null },
    });
    expect(await readFeedAdRequestExtendMaxDays(sb as never, "req-1")).toBe(14);
    expect(await readFeedAdRequestExtendMaxDays(fakeSb({}) as never, "req-1")).toBeNull();
  });
});

describe("피드 상품 새 기간 — id·정렬 자리", () => {
  it("시드와 같은 id 모양", () => {
    expect(feedAdProductIdFor("community", "all", 30)).toBe("feed_banner_community_all_30");
    expect(feedAdProductIdFor("community", "topic", 30)).toBe("feed_banner_community_30");
    expect(feedAdProductIdFor("trade", null, 5)).toBe("feed_banner_trade_5");
  });
  it("일수 순서 자리에 끼운다", () => {
    const g = [
      { durationDays: 3, sortOrder: 50 },
      { durationDays: 7, sortOrder: 55 },
      { durationDays: 14, sortOrder: 60 },
    ];
    expect(feedAdProductSortOrderFor(g, 30)).toBe(65);
    expect(feedAdProductSortOrderFor(g, 1)).toBe(45);
    const mid = feedAdProductSortOrderFor(g, 10);
    expect(mid).toBeGreaterThan(55);
    expect(mid).toBeLessThan(60);
    expect(feedAdProductSortOrderFor([], 7)).toBe(100);
  });
});

describe("7-13 DIPICK 홈 중간·업종 상단 규격 하나", () => {
  it("최소 800×400 · 2:1 · 3장 넘김 — 그림 안내·자리 수용량과 같은 값", () => {
    for (const [g, key] of [
      [STAGE2_HOME_BEFORE_REST_GEOMETRY, "STORES_HOME_INLINE_1"],
      [STAGE2_BROWSE_TOP_GEOMETRY, "STORES_CATEGORY_TOP"],
    ] as const) {
      const guide = DELIVERY_AD_BANNER_PIXEL_GUIDE[key];
      expect([g.minimumWidth, g.minimumHeight]).toEqual([800, 400]);
      expect([g.minimumWidth, g.minimumHeight]).toEqual([guide.minWidth, guide.minHeight]);
      expect([g.recommendedWidth, g.recommendedHeight]).toEqual([guide.recommendedWidth, guide.recommendedHeight]);
      expect(g.ratioLabel).toBe(guide.ratioLabel);
      expect(g.rotation).toBe("carousel");
      expect(BANNER_PLACEMENT_CAPACITY_SSOT[key].rotationMode).toBe("ordered_carousel");
      expect(STAGE2_TWO_BY_ONE_CAROUSEL_MAX[key]).toBe(3);
      expect(STAGE2_TWO_BY_ONE_CAROUSEL_MAX[key]).toBe(BANNER_PLACEMENT_CAPACITY_SSOT[key].max);
    }
    const { inventoryKey: _a, ...home } = STAGE2_HOME_BEFORE_REST_GEOMETRY;
    const { inventoryKey: _b, ...browse } = STAGE2_BROWSE_TOP_GEOMETRY;
    expect(home).toEqual(browse);
  });
});

describe("7-20 업종 매장 홍보 최대 기본 5", () => {
  it("업종 정책이 비면 5 · 정책 값은 그대로 · 0 은 0", async () => {
    const { categorySponsoredCapacityMax, resolveStoreSponsoredCapacityMax, STORES_CATEGORY_FEED_DEFAULT_MAX } = await import(
      "@/lib/stores/advertising/store-sponsored-capacity"
    );
    expect(STORES_CATEGORY_FEED_DEFAULT_MAX).toBe(5);
    expect(categorySponsoredCapacityMax(null)).toBe(5);
    expect(categorySponsoredCapacityMax(undefined)).toBe(5);
    expect(categorySponsoredCapacityMax(3)).toBe(3);
    expect(categorySponsoredCapacityMax(0)).toBe(0);
    // 정책 행이 하나도 없는 업종 → 예전 null(제한 없음) 대신 5
    const sb = {} as never;
    expect(await resolveStoreSponsoredCapacityMax(sb, { inventoryKey: "STORES_CATEGORY_FEED", primarySlug: "food" })).toBe(5);
    // 홈은 그대로 5 (홈 정책 행 없음 기본)
    expect(await resolveStoreSponsoredCapacityMax(sb, { inventoryKey: "STORES_HOME_FEED" })).toBe(5);
  });
});
