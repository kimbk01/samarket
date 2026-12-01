/**
 * 광고 어드민 C2 — 상품·가격 한 표 (설계 plan.html v3 §4 「상품·가격」 · 시안 8-5).
 * 탭 2개: 포인트 상품(회원 광고) / Cash 상품(매장 광고). 칸: 상품·도메인·일수·금액·결제 시점·연장 최대·판매 여부·수정.
 * 값은 모두 기존 읽기 API(DB)에서 온다 — 이 파일은 그 응답을 한 행 모양으로 바꾸기만 한다 (가격 상수 없음).
 *
 * 저장(수정)은 기존 쓰기만:
 * - member_promotion_products → PATCH /api/admin/member-promotion-products (`admin_update_member_promotion_product`, expectedRevision)
 * - feed_ad_products → PATCH /api/admin/feed-ad-products (`updateFeedAdProduct`, expectedUpdatedAt)
 * - 배달 광고 패키지 · 연장 정책 → PATCH /api/admin/delivery-ads/commercial (op update_package · update_extension)
 * - 매장 팝업 패키지(platform_popup_ad_packages) → 쓰기 함수 없음 = 읽기 전용
 */
import { feedAdExtendMaxDaysOf } from "@/lib/admin/ads-console/extend-limits";

export type AdProductSource = "member_promotion" | "feed" | "delivery_package" | "popup_package" | "partner";
export type AdProductTab = "point" | "cash";
/** 결제 시점 — 상위노출 즉시 차감 · 피드 배너 승인 때 차감 · Cash 광고 신청 때 차감 · Partner 매달 */
export type AdProductPayTiming = "instant" | "on_approval" | "on_submit" | "monthly";
/** 상품 이름 (설계 3절 종류) */
export type AdProductName =
  | "promotion"
  | "feed_banner"
  | "feed_banner_all"
  | "feed_banner_topic"
  | "dipick_banner"
  | "dipick_sponsored"
  | "popup"
  | "partner";
/** 도메인 (설계 3절) */
export type AdProductDomain = "trade" | "community" | "delivery" | "common";

export type AdProductRow = {
  key: string;
  source: AdProductSource;
  tab: AdProductTab;
  id: string;
  name: AdProductName;
  domain: AdProductDomain;
  /** 배달 패키지 자리 키 (STORES_HOME_HERO …) — 화면이 자리 이름으로 바꾼다 */
  placementKey: string | null;
  durationDays: number | null;
  /** 포인트 = 개수 · Cash = minor · null = 금액 미설정 */
  amount: number | null;
  payTiming: AdProductPayTiming;
  /** 연장 최대 일수 — DB 에 값이 있는 상품만 (없으면 null = 「—」) */
  extendMaxDays: number | null;
  active: boolean;
  editable: boolean;
  /** 동시 저장 확인 값 — revision(상위노출) 또는 updated_at(피드·배달) */
  expectedRevision: number | null;
  expectedUpdatedAt: string | null;
  sortOrder: number;
  /** Partner 월정액 저장 때 그대로 보낼 지금 값 (기존 writer `update_partner` 가 할인율·켜짐을 함께 받는다) */
  partner?: { enabled: boolean; advertisingDiscountPercent: number | null; version?: number | null };
};

export type MemberPromotionProductApi = {
  id: string;
  domain: string;
  durationDays: number;
  pointCost: number;
  isActive: boolean;
  revision: number;
  updatedAt?: string | null;
};
export type FeedAdProductApi = {
  id: string;
  domain: string;
  durationDays: number;
  pointCost: number;
  sortOrder: number;
  active: boolean;
  updatedAt: string | null;
  communityScope: "all" | "topic" | null;
  /** 연장 최대 일수 (`feed_ad_products.extend_max_days` · 없으면 기본 90) */
  extendMaxDays?: number | null;
};
export type DeliveryPackageApi = {
  id: string;
  productKind: string;
  inventoryKey: string;
  durationDays: number;
  priceAmountMinor: number | null;
  enabled: boolean;
  displayOrder: number;
  updatedAt?: string | null;
};
export type DeliveryExtensionPolicyApi = {
  extensionEnabled: boolean;
  additionalDayPriceMinor: number | null;
  minimumExtensionDays: number;
  maximumExtensionDays: number;
  /** 동시 저장 확인 (`updated_at` · v4 7-7) */
  updatedAt?: string | null;
} | null;
export type DeliveryPartnerConfigApi = {
  enabled: boolean;
  monthlyFeeMinor: number | null;
  acceptingNewMembers: boolean;
  /** 광고 할인율 (0~100) — 월정액 저장 때 지금 값 그대로 보낸다 */
  advertisingDiscountPercent?: number;
  /** 동시 저장 확인 (`version` · v4 7-7) */
  version?: number;
} | null;
export type PopupPackageRow = {
  id: string;
  code: string;
  name: string;
  priceMinor: number;
  durationDays: number;
  isActive: boolean;
  sortOrder: number;
  /** 낙관적 잠금 (`admin_update_platform_popup_ad_package`) */
  updatedAt: string | null;
};

const domainOf = (d: string): AdProductDomain => (d === "trade" ? "trade" : d === "community" ? "community" : "common");

export function pointProductRows(input: {
  memberPromotion: readonly MemberPromotionProductApi[];
  feed: readonly FeedAdProductApi[];
}): AdProductRow[] {
  const promo: AdProductRow[] = input.memberPromotion.map((p) => ({
    key: `member_promotion:${p.id}`,
    source: "member_promotion",
    tab: "point",
    id: p.id,
    name: "promotion",
    domain: domainOf(p.domain),
    placementKey: null,
    durationDays: p.durationDays,
    amount: p.pointCost,
    payTiming: "instant",
    extendMaxDays: null,
    active: p.isActive,
    editable: true,
    expectedRevision: Number.isFinite(p.revision) ? p.revision : null,
    expectedUpdatedAt: p.updatedAt ?? null,
    sortOrder: p.durationDays,
  }));
  const feed: AdProductRow[] = input.feed.map((p) => ({
    key: `feed:${p.id}`,
    source: "feed",
    tab: "point",
    id: p.id,
    name: p.communityScope === "all" ? "feed_banner_all" : p.communityScope === "topic" ? "feed_banner_topic" : "feed_banner",
    domain: domainOf(p.domain),
    placementKey: null,
    durationDays: p.durationDays,
    amount: p.pointCost,
    payTiming: "on_approval",
    // 피드 배너 연장 최대 = 상품 값 (관리자 무료 연장 한 번 · 회원 갱신 누적 상한 — extend-limits.ts)
    extendMaxDays: feedAdExtendMaxDaysOf(p.extendMaxDays),
    active: p.active,
    editable: true,
    expectedRevision: null,
    expectedUpdatedAt: p.updatedAt,
    sortOrder: p.sortOrder,
  }));
  const order = (r: AdProductRow) => `${r.name === "promotion" ? 0 : 1}|${r.domain}|${r.name}|${String(r.sortOrder).padStart(6, "0")}`;
  return [...promo, ...feed].sort((a, b) => order(a).localeCompare(order(b)));
}

export function cashProductRows(input: {
  packages: readonly DeliveryPackageApi[];
  extension: DeliveryExtensionPolicyApi;
  partner: DeliveryPartnerConfigApi;
  popupPackages: readonly PopupPackageRow[] | null;
}): AdProductRow[] {
  const extMax = input.extension && input.extension.extensionEnabled ? input.extension.maximumExtensionDays : null;
  const pk: AdProductRow[] = input.packages
    .filter((p) => p.productKind === "banner" || p.productKind === "store_sponsored")
    .map((p) => ({
      key: `delivery_package:${p.id}`,
      source: "delivery_package",
      tab: "cash",
      id: p.id,
      name: p.productKind === "banner" ? "dipick_banner" : "dipick_sponsored",
      domain: "delivery",
      placementKey: p.inventoryKey,
      durationDays: p.durationDays,
      amount: p.priceAmountMinor,
      payTiming: "on_submit",
      extendMaxDays: extMax,
      active: p.enabled,
      editable: true,
      expectedRevision: null,
      expectedUpdatedAt: p.updatedAt ?? null,
      sortOrder: p.displayOrder,
    }));
  const partner: AdProductRow[] = input.partner
    ? [
        {
          key: "partner:default",
          source: "partner",
          tab: "cash",
          id: "default",
          name: "partner",
          domain: "delivery",
          placementKey: null,
          durationDays: null,
          amount: input.partner.monthlyFeeMinor,
          payTiming: "monthly",
          extendMaxDays: null,
          active: input.partner.enabled && input.partner.acceptingNewMembers,
          // 월정액·판매(새 가입 받기) = 기존 writer(`update_partner`) · 할인율 등은 「자세히 편집」
          editable: true,
          expectedRevision: null,
          expectedUpdatedAt: null,
          sortOrder: 10_000,
          partner: {
            enabled: input.partner.enabled,
            advertisingDiscountPercent: Number.isInteger(input.partner.advertisingDiscountPercent)
              ? Number(input.partner.advertisingDiscountPercent)
              : null,
            version: Number.isInteger(input.partner.version) ? Number(input.partner.version) : null,
          },
        },
      ]
    : [];
  const popup: AdProductRow[] = (input.popupPackages ?? []).map((p) => ({
    key: `popup_package:${p.id}`,
    source: "popup_package",
    tab: "cash",
    id: p.id,
    name: "popup",
    domain: "common",
    placementKey: null,
    durationDays: p.durationDays,
    amount: p.priceMinor,
    payTiming: "on_submit",
    extendMaxDays: null,
    active: p.isActive,
    editable: Boolean(p.updatedAt),
    expectedRevision: null,
    expectedUpdatedAt: p.updatedAt,
    sortOrder: 20_000 + p.sortOrder,
  }));
  const order = (r: AdProductRow) => `${r.name}|${r.placementKey ?? ""}|${String(r.sortOrder).padStart(6, "0")}|${String(r.durationDays ?? 0).padStart(4, "0")}`;
  return [...pk.sort((a, b) => order(a).localeCompare(order(b))), ...partner, ...popup];
}

/** 저장 요청 (기존 쓰기 API 그대로) — 화면 입력(일수·금액·판매·사유) → { url, body } */
export function productSaveRequest(
  row: AdProductRow,
  edit: { durationDays: number; amount: number; active: boolean; reason: string; extendMaxDays?: number | null }
): { url: string; method: "PATCH"; body: Record<string, unknown> } | null {
  const reason = edit.reason.trim();
  switch (row.source) {
    case "member_promotion":
      return {
        url: "/api/admin/member-promotion-products",
        method: "PATCH",
        body: {
          id: row.id,
          expectedRevision: row.expectedRevision,
          pointCost: Math.floor(edit.amount),
          durationDays: Math.floor(edit.durationDays),
          isActive: edit.active,
          reason,
        },
      };
    case "feed":
      return {
        url: "/api/admin/feed-ad-products",
        method: "PATCH",
        body: {
          id: row.id,
          expectedUpdatedAt: row.expectedUpdatedAt ?? "",
          durationDays: Math.floor(edit.durationDays),
          pointCost: Math.floor(edit.amount),
          isActive: edit.active,
          ...(edit.extendMaxDays != null ? { extendMaxDays: Math.floor(edit.extendMaxDays) } : {}),
          reason,
        },
      };
    case "delivery_package":
      return {
        url: "/api/admin/delivery-ads/commercial",
        method: "PATCH",
        body: {
          op: "update_package",
          packageId: row.id,
          priceAmountMinor: Math.round(edit.amount),
          durationDays: Math.floor(edit.durationDays),
          enabled: edit.active,
          ...(row.expectedUpdatedAt ? { expectedUpdatedAt: row.expectedUpdatedAt } : {}),
          reason,
        },
      };
    case "partner":
      // Partner 월정액 — 기존 writer(`adminUpdateDeliveryAdPartnerConfig`) · 할인율은 지금 값 그대로(모르면 저장하지 않음 — 0 으로 덮어쓰기 방지) ·
      // 판매 끄기 = 새 가입만 막음(가입 중인 매장은 그대로) · 켜기 = 사용 + 새 가입 받기
      if (row.partner?.advertisingDiscountPercent == null) return null;
      return {
        url: "/api/admin/delivery-ads/commercial",
        method: "PATCH",
        body: {
          op: "update_partner",
          monthlyFeeMinor: Math.round(edit.amount),
          advertisingDiscountPercent: row.partner.advertisingDiscountPercent,
          ...(row.partner.version != null ? { expectedVersion: row.partner.version } : {}),
          ...(edit.active ? { enabled: true, acceptingNewMembers: true } : { acceptingNewMembers: false }),
          reason,
        },
      };
    case "popup_package":
      return {
        url: "/api/admin/ads-console/popup-packages",
        method: "PATCH",
        body: {
          id: row.id,
          expectedUpdatedAt: row.expectedUpdatedAt ?? "",
          priceMinor: Math.round(edit.amount),
          durationDays: Math.floor(edit.durationDays),
          isActive: edit.active,
          reason,
        },
      };
    default:
      return null;
  }
}

/** Cash 연장 최대 일수 저장 (`update_extension` — 다른 연장 칸은 지금 값 그대로 보낸다) */
export function extensionSaveRequest(
  current: NonNullable<DeliveryExtensionPolicyApi>,
  edit: { maximumExtensionDays: number; extensionEnabled: boolean; reason: string }
) {
  return {
    url: "/api/admin/delivery-ads/commercial",
    method: "PATCH" as const,
    body: {
      op: "update_extension",
      extensionEnabled: edit.extensionEnabled,
      additionalDayPriceMinor: current.additionalDayPriceMinor,
      minimumExtensionDays: current.minimumExtensionDays,
      maximumExtensionDays: Math.floor(edit.maximumExtensionDays),
      // 처음 읽은 updated_at — 그 사이 다른 관리자가 저장했으면 서버가 409 (v4 7-7)
      ...(current.updatedAt ? { expectedUpdatedAt: current.updatedAt } : {}),
      reason: edit.reason.trim(),
    },
  };
}

/** 포인트 입력은 정수 · Cash 입력은 페소(소수 2자리) → minor */
export function parseProductAmountInput(tab: AdProductTab, raw: string): number | null {
  const t = String(raw ?? "").trim().replace(/,/g, "");
  if (!t) return null;
  if (tab === "point") return /^\d+$/.test(t) ? Number(t) : null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [a, b = ""] = t.split(".");
  return Number(a) * 100 + Number((b + "00").slice(0, 2));
}

export function productAmountInputValue(tab: AdProductTab, amount: number | null): string {
  if (amount == null) return "";
  if (tab === "point") return String(amount);
  return (amount / 100).toFixed(2);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 설계 v4 · 6-6 「상품·가격 — 영역별 카드」 (Owner 「권장안대로 승인」 2026-12-01 · plan-v4.html 6-6 · 7-7)
 * 탭 5개: 정보공유(포인트) · 마켓(포인트) · DIPICK(Cash) · 팝업(Cash) · Partner(Cash). 카드 하나 = 자리(상품) 하나.
 * 카드 안 기간 줄(기간 · 금액 · 하루당 · 판매 · 빼기) + 「기간 추가」 + 바닥 사실(무료 연장 최대 · 결제 시점).
 * 값은 DB(기존 읽기 API)에서만 — 이 모델은 카드 모양·바뀐 칸·저장 요청만 만든다 (가격 상수 없음).
 * ──────────────────────────────────────────────────────────────────────────── */

export type ProductsTabV4 = "community" | "trade" | "dipick" | "popup" | "partner";
export const PRODUCTS_TABS_V4: readonly ProductsTabV4[] = ["community", "trade", "dipick", "popup", "partner"];
export const productsTabCurrency = (tab: ProductsTabV4): AdProductTab => (tab === "community" || tab === "trade" ? "point" : "cash");

/** 카드 이름 — 화면이 i18n 키로 바꾼다 (ads-v4-e 카탈로그) */
export type ProductCardName =
  | "feed_topic"
  | "feed_all"
  | "feed_trade"
  | "promotion"
  | "dipick_hero"
  | "dipick_home_middle"
  | "dipick_category_top"
  | "dipick_search_top"
  | "dipick_sponsored_home"
  | "dipick_sponsored_category"
  | "popup"
  | "partner";

/** 고객 화면 미리보기 종류 — 실제 신청 화면과 같은 금액 표기 */
export type ProductPreviewKind = "member_feed" | "member_promotion" | "owner_package" | "owner_popup" | "owner_partner" | "none";

export type ProductCardExtend =
  /** 피드 배너 — 상품 값(`extend_max_days`) · 카드의 모든 기간에 같이 저장 */
  | { kind: "feed"; value: number }
  /** DIPICK — 연장 정책 표 하나(`maximum_extension_days`) · 모든 DIPICK 카드가 같은 값 */
  | { kind: "delivery_policy"; value: number | null; enabled: boolean }
  /** 상위노출 — DB 함수 고정 90일 (고칠 수 없음) */
  | { kind: "fixed"; value: number }
  | { kind: "none" };

/** 「기간 추가」로 새 줄을 만들 때 필요한 값 */
export type ProductCardAddTemplate =
  | { source: "feed"; domain: "trade" | "community"; communityScope: "all" | "topic" | null }
  | { source: "delivery_package"; productKind: "banner" | "store_sponsored"; inventoryKey: string }
  | { source: "popup_package" };

/** 기간을 추가·뺄 수 없는 이유 (흐림 + 이유 한 줄) */
export type ProductPeriodLock = "promotion_fixed_periods" | "operator_only_no_purchase" | "partner_monthly" | null;
/** 판매를 켤 수 없는 이유 */
export type ProductSellLock = "search_top_not_sold" | "operator_only_no_purchase" | null;

export type ProductCard = {
  key: string;
  tab: ProductsTabV4;
  name: ProductCardName;
  currency: AdProductTab;
  /** 기간 줄 (기간 짧은 것 먼저) */
  rows: AdProductRow[];
  /** 판매하는 상품이 없는 자리 = 「운영 광고 전용」 카드 */
  operatorOnly: boolean;
  periodLock: ProductPeriodLock;
  sellLock: ProductSellLock;
  extend: ProductCardExtend;
  payTiming: AdProductPayTiming;
  addTemplate: ProductCardAddTemplate | null;
  preview: ProductPreviewKind;
  /** 기간 상한 (DB 검사 값) */
  maxDays: number;
  /** 판매 안 함일 때 금액 확인 안내 (정보공유 전체 탭 — Owner 결정 10-2) */
  confirmBeforeSelling: boolean;
};

const byDays = (a: AdProductRow, b: AdProductRow) => (a.durationDays ?? 0) - (b.durationDays ?? 0) || a.sortOrder - b.sortOrder;

/** DIPICK 탭 카드 순서 = 자리 4개(홈 상단 · 홈 중간 · 업종 상단 · 검색 상단) + 매장 홍보 2개 (설계 6-6) */
const DIPICK_CARD_DEFS: ReadonlyArray<{
  name: ProductCardName;
  productKind: "banner" | "store_sponsored";
  inventoryKey: string;
  /** 매장이 살 수 있는 자리인지 (배달 상품 자리 키) — 아니면 「운영 광고 전용」 */
  purchasable: boolean;
}> = [
  { name: "dipick_hero", productKind: "banner", inventoryKey: "STORES_HOME_HERO", purchasable: true },
  { name: "dipick_home_middle", productKind: "banner", inventoryKey: "STORES_HOME_INLINE_1", purchasable: false },
  { name: "dipick_category_top", productKind: "banner", inventoryKey: "STORES_CATEGORY_TOP", purchasable: false },
  { name: "dipick_search_top", productKind: "banner", inventoryKey: "STORES_SEARCH_TOP", purchasable: true },
  { name: "dipick_sponsored_home", productKind: "store_sponsored", inventoryKey: "STORES_HOME_FEED", purchasable: true },
  { name: "dipick_sponsored_category", productKind: "store_sponsored", inventoryKey: "STORES_CATEGORY_FEED", purchasable: true },
];

export function buildProductCards(input: {
  memberPromotion: readonly MemberPromotionProductApi[];
  feed: readonly FeedAdProductApi[];
  packages: readonly DeliveryPackageApi[];
  extension: DeliveryExtensionPolicyApi;
  partner: DeliveryPartnerConfigApi;
  popupPackages: readonly PopupPackageRow[] | null;
}): ProductCard[] {
  const point = pointProductRows({ memberPromotion: input.memberPromotion, feed: input.feed });
  const cash = cashProductRows({
    packages: input.packages,
    extension: input.extension,
    partner: input.partner,
    popupPackages: input.popupPackages,
  });
  const cards: ProductCard[] = [];
  const feedExtend = (rows: AdProductRow[]): ProductCardExtend => ({
    kind: "feed",
    // 카드 안 기간들이 다른 값을 갖고 있으면 가장 작은 값을 보인다 (저장하면 모두 같은 값이 된다)
    value: rows.length ? Math.min(...rows.map((r) => r.extendMaxDays ?? feedAdExtendMaxDaysOf(null))) : feedAdExtendMaxDaysOf(null),
  });
  const pointCard = (
    tab: "community" | "trade",
    name: ProductCardName,
    rows: AdProductRow[],
    template: ProductCardAddTemplate | null
  ): ProductCard => ({
    key: `${tab}:${name}`,
    tab,
    name,
    currency: "point",
    rows: [...rows].sort(byDays),
    operatorOnly: false,
    periodLock: name === "promotion" ? "promotion_fixed_periods" : null,
    sellLock: null,
    extend: name === "promotion" ? { kind: "fixed", value: PROMOTION_EXTEND_FIXED_DAYS } : feedExtend(rows),
    payTiming: name === "promotion" ? "instant" : "on_approval",
    addTemplate: template,
    preview: name === "promotion" ? "member_promotion" : "member_feed",
    maxDays: 90,
    confirmBeforeSelling: name === "feed_all",
  });
  const feedRows = point.filter((r) => r.source === "feed");
  const promo = point.filter((r) => r.source === "member_promotion");
  // 정보공유(community) — 주제 탭 배너 · 전체 탭 배너 · 상위노출
  const communityFeed = feedRows.filter((r) => r.domain === "community");
  cards.push(
    pointCard(
      "community",
      "feed_topic",
      communityFeed.filter((r) => r.name !== "feed_banner_all"),
      { source: "feed", domain: "community", communityScope: "topic" }
    ),
    pointCard("community", "feed_all", communityFeed.filter((r) => r.name === "feed_banner_all"), {
      source: "feed",
      domain: "community",
      communityScope: "all",
    }),
    pointCard("community", "promotion", promo.filter((r) => r.domain === "community"), null),
    pointCard("trade", "feed_trade", feedRows.filter((r) => r.domain === "trade"), {
      source: "feed",
      domain: "trade",
      communityScope: null,
    }),
    pointCard("trade", "promotion", promo.filter((r) => r.domain === "trade"), null)
  );

  const ext: ProductCardExtend = input.extension
    ? { kind: "delivery_policy", value: input.extension.maximumExtensionDays, enabled: input.extension.extensionEnabled }
    : { kind: "none" };
  for (const def of DIPICK_CARD_DEFS) {
    const rows = cash.filter((r) => r.source === "delivery_package" && r.placementKey === def.inventoryKey).sort(byDays);
    const operatorOnly = !def.purchasable && rows.length === 0;
    cards.push({
      key: `dipick:${def.inventoryKey}`,
      tab: "dipick",
      name: def.name,
      currency: "cash",
      rows,
      operatorOnly,
      periodLock: def.purchasable ? null : "operator_only_no_purchase",
      sellLock: !def.purchasable ? "operator_only_no_purchase" : def.inventoryKey === "STORES_SEARCH_TOP" ? "search_top_not_sold" : null,
      extend: ext,
      payTiming: "on_submit",
      addTemplate: def.purchasable ? { source: "delivery_package", productKind: def.productKind, inventoryKey: def.inventoryKey } : null,
      preview: "owner_package",
      maxDays: 365,
      confirmBeforeSelling: false,
    });
  }
  cards.push({
    key: "popup:popup",
    tab: "popup",
    name: "popup",
    currency: "cash",
    rows: cash.filter((r) => r.source === "popup_package").sort(byDays),
    operatorOnly: false,
    periodLock: null,
    sellLock: null,
    extend: { kind: "none" },
    payTiming: "on_submit",
    addTemplate: input.popupPackages == null ? null : { source: "popup_package" },
    preview: "owner_popup",
    maxDays: 365,
    confirmBeforeSelling: false,
  });
  cards.push({
    key: "partner:partner",
    tab: "partner",
    name: "partner",
    currency: "cash",
    rows: cash.filter((r) => r.source === "partner"),
    operatorOnly: false,
    periodLock: "partner_monthly",
    sellLock: null,
    extend: { kind: "none" },
    payTiming: "monthly",
    addTemplate: null,
    preview: "owner_partner",
    maxDays: 0,
    confirmBeforeSelling: false,
  });
  return cards;
}

/** 상위노출 무료 연장 고정 상한 (extend-limits `PROMOTION_FREE_EXTEND_MAX_DAYS` 와 같은 값 — DB `admin_promotion_extend_free`) */
export const PROMOTION_EXTEND_FIXED_DAYS = 90;

/** 하루당 금액 — 금액 ÷ 일수 반올림 (포인트 = 개수 · Cash = minor). 일수·금액이 없으면 null */
export function productPerDayAmount(amount: number | null | undefined, days: number | null | undefined): number | null {
  if (amount == null || days == null || !Number.isFinite(amount) || !Number.isFinite(days) || days <= 0) return null;
  return Math.round(amount / days);
}

/* ── 고치는 중인 값 (draft) ─────────────────────────────────────────────── */

export type ProductRowDraft = { days: string; amount: string; active: boolean; removed: boolean };
export type ProductAddedDraft = { tempId: string; cardKey: string; days: string; amount: string; active: boolean };
export type ProductPartnerDraft = { fee: string; discount: string; active: boolean };
export type ProductsDraft = {
  rows: Record<string, ProductRowDraft>;
  added: ProductAddedDraft[];
  /** 카드 키 → 무료 연장 최대 일수 입력 (피드 카드) · "delivery_policy" → DIPICK 연장 정책 */
  extend: Record<string, string>;
  partner: ProductPartnerDraft | null;
};

export const DELIVERY_POLICY_EXTEND_KEY = "delivery_policy";

export function initialProductsDraft(cards: readonly ProductCard[]): ProductsDraft {
  const rows: Record<string, ProductRowDraft> = {};
  const extend: Record<string, string> = {};
  let partner: ProductPartnerDraft | null = null;
  for (const c of cards) {
    for (const r of c.rows) {
      if (r.source === "partner") {
        partner = {
          fee: productAmountInputValue("cash", r.amount),
          discount: r.partner?.advertisingDiscountPercent == null ? "" : String(r.partner.advertisingDiscountPercent),
          active: r.active,
        };
        continue;
      }
      rows[r.key] = { days: String(r.durationDays ?? ""), amount: productAmountInputValue(c.currency, r.amount), active: r.active, removed: false };
    }
    if (c.extend.kind === "feed") extend[c.key] = String(c.extend.value);
    if (c.extend.kind === "delivery_policy" && c.extend.value != null) extend[DELIVERY_POLICY_EXTEND_KEY] = String(c.extend.value);
  }
  return { rows, added: [], extend, partner };
}

/** 카드 머리 「판매 켜기/끄기」 — 카드 안 (빼지 않은) 모든 기간의 판매를 같이 바꾼다 */
export function setProductCardSelling(draft: ProductsDraft, card: ProductCard, active: boolean): ProductsDraft {
  if (card.sellLock && active) return draft;
  const rows = { ...draft.rows };
  for (const r of card.rows) {
    const d = rows[r.key];
    if (d && !d.removed) rows[r.key] = { ...d, active };
  }
  const added = draft.added.map((a) => (a.cardKey === card.key ? { ...a, active } : a));
  const partner = card.name === "partner" && draft.partner ? { ...draft.partner, active } : draft.partner;
  return { ...draft, rows, added, partner };
}

/** 카드가 지금(고치는 값 기준) 판매 중인지 — 판매 켜진 기간이 하나라도 있으면 판매 중 */
export function productCardSellingNow(card: ProductCard, draft: ProductsDraft): boolean {
  if (card.name === "partner") return Boolean(draft.partner?.active);
  const rowsOn = card.rows.some((r) => {
    const d = draft.rows[r.key];
    return d ? !d.removed && d.active : r.active;
  });
  return rowsOn || draft.added.some((a) => a.cardKey === card.key && a.active);
}

/* ── 바뀐 칸 → 저장 묶음 ─────────────────────────────────────────────────── */

export type ProductPeriodValue = { days: number; amount: number | null; active: boolean };

export type ProductChange =
  | {
      op: "update";
      cardKey: string;
      row: AdProductRow;
      before: ProductPeriodValue;
      after: ProductPeriodValue;
      /** 피드 카드 — 연장 최대 일수가 바뀌면 같이 저장 */
      extendBefore: number | null;
      extendAfter: number | null;
    }
  | { op: "add"; cardKey: string; template: ProductCardAddTemplate; after: ProductPeriodValue; extendAfter: number | null }
  | { op: "remove"; cardKey: string; row: AdProductRow; before: ProductPeriodValue }
  | { op: "extension"; cardKey: string; before: number | null; after: number }
  | {
      op: "partner";
      cardKey: string;
      row: AdProductRow;
      before: { fee: number | null; discount: number | null; active: boolean };
      after: { fee: number; discount: number; active: boolean };
    };

export type ProductDraftError = { cardKey: string; rowKey: string | null; code: "invalid_days" | "invalid_amount" | "duplicate_days" | "price_required" | "invalid_extend" | "invalid_discount" };

function parseDays(raw: string, max: number): number | null {
  const t = String(raw ?? "").trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= max ? n : null;
}

/** 고치는 값과 DB 값을 비교해 바뀐 것만 — 검사 오류가 하나라도 있으면 저장하지 않는다 */
export function productDraftChanges(
  cards: readonly ProductCard[],
  draft: ProductsDraft
): { changes: ProductChange[]; errors: ProductDraftError[] } {
  const changes: ProductChange[] = [];
  const errors: ProductDraftError[] = [];
  for (const card of cards) {
    if (card.name === "partner") {
      const row = card.rows[0];
      if (!row || !draft.partner) continue;
      const fee = parseProductAmountInput("cash", draft.partner.fee);
      const discountText = draft.partner.discount.trim();
      const discount = /^\d+$/.test(discountText) ? Number(discountText) : null;
      if (fee == null) errors.push({ cardKey: card.key, rowKey: row.key, code: "invalid_amount" });
      if (discount == null || discount > 100) errors.push({ cardKey: card.key, rowKey: row.key, code: "invalid_discount" });
      if (fee == null || discount == null || discount > 100) continue;
      const before = { fee: row.amount, discount: row.partner?.advertisingDiscountPercent ?? null, active: row.active };
      if (before.fee !== fee || before.discount !== discount || before.active !== draft.partner.active) {
        changes.push({ op: "partner", cardKey: card.key, row, before, after: { fee, discount, active: draft.partner.active } });
      }
      continue;
    }
    // 연장 최대 일수 (피드 카드)
    let extendAfter: number | null = null;
    if (card.extend.kind === "feed") {
      const raw = String(draft.extend[card.key] ?? card.extend.value).trim();
      const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
      if (!Number.isInteger(n) || n < 1 || n > 365) {
        errors.push({ cardKey: card.key, rowKey: null, code: "invalid_extend" });
      } else extendAfter = n;
    }
    const seenDays = new Map<number, string>();
    const noteDays = (days: number, rowKey: string) => {
      if (seenDays.has(days)) errors.push({ cardKey: card.key, rowKey, code: "duplicate_days" });
      else seenDays.set(days, rowKey);
    };
    const removes: ProductChange[] = [];
    for (const row of card.rows) {
      const d = draft.rows[row.key];
      const before: ProductPeriodValue = { days: row.durationDays ?? 0, amount: row.amount, active: row.active };
      if (!d) continue;
      if (d.removed && !card.periodLock) {
        removes.push({ op: "remove", cardKey: card.key, row, before });
        continue;
      }
      const days = parseDays(d.days, card.maxDays);
      const amount = d.amount.trim() === "" ? null : parseProductAmountInput(card.currency, d.amount);
      if (days == null) {
        errors.push({ cardKey: card.key, rowKey: row.key, code: "invalid_days" });
        continue;
      }
      if (d.amount.trim() !== "" && amount == null) {
        errors.push({ cardKey: card.key, rowKey: row.key, code: "invalid_amount" });
        continue;
      }
      // 판매를 켜려면 금액이 있어야 한다 (배달 상품 writer `price_required_to_enable` 과 같은 규칙) · 포인트 상품은 금액 필수
      if ((d.active || card.currency === "point") && (amount == null || amount <= 0)) {
        errors.push({ cardKey: card.key, rowKey: row.key, code: "price_required" });
        continue;
      }
      noteDays(days, row.key);
      const after: ProductPeriodValue = { days, amount, active: card.sellLock && d.active && !row.active ? row.active : d.active };
      const extendBefore = card.extend.kind === "feed" ? row.extendMaxDays : null;
      const extendChanged = extendAfter != null && extendBefore !== extendAfter;
      if (after.days !== before.days || after.amount !== before.amount || after.active !== before.active || extendChanged) {
        changes.push({
          op: "update",
          cardKey: card.key,
          row,
          before,
          after,
          extendBefore,
          extendAfter: extendChanged ? extendAfter : null,
        });
      }
    }
    for (const a of draft.added.filter((x) => x.cardKey === card.key)) {
      if (!card.addTemplate || card.periodLock) continue;
      const days = parseDays(a.days, card.maxDays);
      const amount = a.amount.trim() === "" ? null : parseProductAmountInput(card.currency, a.amount);
      if (days == null) {
        errors.push({ cardKey: card.key, rowKey: a.tempId, code: "invalid_days" });
        continue;
      }
      // 새 기간은 금액이 있어야 만든다 (포인트 상품 표 point_cost > 0 · 팝업 price_minor > 0)
      if (amount == null || amount <= 0) {
        errors.push({ cardKey: card.key, rowKey: a.tempId, code: a.amount.trim() === "" ? "price_required" : "invalid_amount" });
        continue;
      }
      noteDays(days, a.tempId);
      changes.push({
        op: "add",
        cardKey: card.key,
        template: card.addTemplate,
        after: { days, amount, active: card.sellLock ? false : a.active },
        extendAfter: card.extend.kind === "feed" ? extendAfter : null,
      });
    }
    changes.push(...removes);
  }
  // DIPICK 연장 정책 (모든 DIPICK 카드 공통 한 값)
  const dipick = cards.find((c) => c.extend.kind === "delivery_policy");
  if (dipick && dipick.extend.kind === "delivery_policy" && draft.extend[DELIVERY_POLICY_EXTEND_KEY] != null) {
    const raw = String(draft.extend[DELIVERY_POLICY_EXTEND_KEY]).trim();
    const n = /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isInteger(n) || n < 1 || n > 365) errors.push({ cardKey: DELIVERY_POLICY_EXTEND_KEY, rowKey: null, code: "invalid_extend" });
    else if (n !== dipick.extend.value) changes.push({ op: "extension", cardKey: DELIVERY_POLICY_EXTEND_KEY, before: dipick.extend.value, after: n });
  }
  return { changes, errors };
}

/** 저장 순서 — 빼기 먼저(같은 기간을 빼고 다시 넣을 수 있게) → 고치기 → 추가 → 연장 정책 → Partner */
const CHANGE_ORDER: Record<ProductChange["op"], number> = { remove: 0, update: 1, add: 2, extension: 3, partner: 4 };
export function orderProductChanges(changes: readonly ProductChange[]): ProductChange[] {
  return [...changes].sort((a, b) => CHANGE_ORDER[a.op] - CHANGE_ORDER[b.op]);
}

export const ADS_CONSOLE_PRODUCTS_PERIODS_API = "/api/admin/ads-console/products";

export type ProductChangeRequest = { url: string; method: "PATCH" | "POST" | "DELETE"; body: Record<string, unknown> };

/** 바뀐 것 하나 → 서버 요청 하나 (기존 쓰기 API 우선 · 기간 추가·빼기만 새 API) */
export function productChangeRequest(
  change: ProductChange,
  ctx: { reason: string; extension: DeliveryExtensionPolicyApi }
): ProductChangeRequest | null {
  const reason = ctx.reason.trim();
  switch (change.op) {
    case "update":
      return productSaveRequest(change.row, {
        durationDays: change.after.days,
        amount: change.after.amount ?? 0,
        active: change.after.active,
        reason,
        extendMaxDays: change.extendAfter,
      });
    case "remove":
      return {
        url: ADS_CONSOLE_PRODUCTS_PERIODS_API,
        method: "DELETE",
        body: { source: change.row.source, id: change.row.id, expectedUpdatedAt: change.row.expectedUpdatedAt ?? "", reason },
      };
    case "add": {
      const t = change.template;
      if (t.source === "feed") {
        return {
          url: ADS_CONSOLE_PRODUCTS_PERIODS_API,
          method: "POST",
          body: {
            source: "feed",
            domain: t.domain,
            communityScope: t.communityScope,
            durationDays: change.after.days,
            pointCost: change.after.amount,
            isActive: change.after.active,
            ...(change.extendAfter != null ? { extendMaxDays: change.extendAfter } : {}),
            reason,
          },
        };
      }
      if (t.source === "popup_package") {
        return {
          url: ADS_CONSOLE_PRODUCTS_PERIODS_API,
          method: "POST",
          body: { source: "popup_package", durationDays: change.after.days, priceMinor: change.after.amount, isActive: change.after.active, reason },
        };
      }
      // DIPICK — 기존 배달 상품 쓰기(`create_package` · business 권한) 그대로. 이름·코드는 시드와 같은 모양(「7_day」·「7 days」)
      return {
        url: "/api/admin/delivery-ads/commercial",
        method: "PATCH",
        body: {
          op: "create_package",
          productKey: t.productKind,
          inventoryKey: t.inventoryKey,
          code: `${change.after.days}_day`,
          displayName: `${change.after.days} days`,
          durationDays: change.after.days,
          priceAmountMinor: change.after.amount,
          enabled: change.after.active,
          displayOrder: change.after.days,
          reason,
        },
      };
    }
    case "extension":
      if (!ctx.extension) return null;
      return extensionSaveRequest(ctx.extension, {
        maximumExtensionDays: change.after,
        extensionEnabled: ctx.extension.extensionEnabled,
        reason,
      });
    case "partner":
      return {
        url: "/api/admin/delivery-ads/commercial",
        method: "PATCH",
        body: {
          op: "update_partner",
          monthlyFeeMinor: change.after.fee,
          advertisingDiscountPercent: change.after.discount,
          // 처음 읽은 version — 그 사이 다른 관리자가 저장했으면 서버가 409 (v4 7-7)
          ...(change.row.partner?.version != null ? { expectedVersion: change.row.partner.version } : {}),
          // 판매 끄기 = 새 가입만 막음(가입 중인 매장은 그대로) · 켜기 = 사용 + 새 가입 받기
          ...(change.after.active ? { enabled: true, acceptingNewMembers: true } : { acceptingNewMembers: false }),
          reason,
        },
      };
    default:
      return null;
  }
}

/** 미리보기 — 고치는 값 기준으로 고객이 실제로 볼 기간 (판매 켜짐 · 금액 있음 · 빼지 않음 · 기간 짧은 것 먼저) */
export function productCardPreviewPeriods(card: ProductCard, draft: ProductsDraft): Array<{ key: string; days: number; amount: number }> {
  const out: Array<{ key: string; days: number; amount: number }> = [];
  for (const r of card.rows) {
    const d = draft.rows[r.key];
    if (!d || d.removed || !d.active) continue;
    const days = parseDays(d.days, Math.max(card.maxDays, 1));
    const amount = parseProductAmountInput(card.currency, d.amount);
    if (days != null && amount != null && amount > 0) out.push({ key: r.key, days, amount });
  }
  for (const a of draft.added) {
    if (a.cardKey !== card.key || !a.active || card.sellLock) continue;
    const days = parseDays(a.days, Math.max(card.maxDays, 1));
    const amount = parseProductAmountInput(card.currency, a.amount);
    if (days != null && amount != null && amount > 0) out.push({ key: a.tempId, days, amount });
  }
  // 판매를 켤 수 없는 자리는 DB 에서 이미 켜진 기간만 고객에게 보인다
  const visible = card.sellLock ? out.filter((p) => card.rows.some((r) => r.key === p.key && r.active)) : out;
  return visible.sort((a, b) => a.days - b.days);
}
