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
import { FEED_AD_FREE_EXTEND_MAX_DAYS } from "@/lib/admin/ads-console/extend-limits";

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
} | null;
export type DeliveryPartnerConfigApi = {
  enabled: boolean;
  monthlyFeeMinor: number | null;
  acceptingNewMembers: boolean;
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
    // 피드 배너 무료 연장 상한 = 처리 함수 값 (extend-limits.ts · 회원 유료 갱신은 상품 일수만큼 다시 구매)
    extendMaxDays: FEED_AD_FREE_EXTEND_MAX_DAYS,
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
          editable: false,
          expectedRevision: null,
          expectedUpdatedAt: null,
          sortOrder: 10_000,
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
  edit: { durationDays: number; amount: number; active: boolean; reason: string }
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
