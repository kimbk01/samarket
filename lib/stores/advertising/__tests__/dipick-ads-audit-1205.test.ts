/**
 * 디픽(DIPICK) 배달 광고 감사 2026-12-05 — 회귀 시험 (설계 `docs/audit/dipick-audit-2026-12-05/design-ads.md`).
 * 「구조 확인」 = 원문 문자열 검사. 나머지는 동작 시험.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const capacityMock = vi.hoisted(() => ({
  result: { ok: true } as { ok: true } | { ok: false; error: string; messageKo?: string },
}));
vi.mock("@/lib/admin/ads-exposure/capacity-gate", () => ({
  assertDeliveryBannerCapacityAvailable: async () => capacityMock.result,
}));

const routeMock = vi.hoisted(() => ({
  stores: [] as Array<Record<string, unknown>>,
  balances: {} as Record<string, number | null>,
}));
vi.mock("@/lib/auth/get-route-user-id", () => ({ getRouteUserId: async () => "u-1" }));
vi.mock("@/lib/auth/server-guards", () => ({ validateActiveSession: async () => ({ ok: true }) }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => ({}) }));
vi.mock("@/lib/me/load-me-stores-for-user", () => ({
  loadMeStoresListForUser: async () => ({ ok: true, stores: routeMock.stores }),
}));
vi.mock("@/lib/stores/advertising/owner-store-sponsored-writer", () => ({
  listOwnerSponsoredCampaignsForStores: async () => [],
}));
vi.mock("@/lib/stores/advertising/owner-banner-writer", () => ({
  listOwnerBannerCampaignsForStores: async () => [],
}));
vi.mock("@/lib/stores/advertising/delivery-ad-operations-unread", () => ({
  listOwnerDeliveryAdOperationsUnreadByCampaignIds: async () => ({}),
}));
vi.mock("@/lib/stores/advertising/canonical-business-cash-writer", () => ({
  loadStoreBusinessCashBalance: async (_sb: unknown, sid: string) => ({ balanceMinor: routeMock.balances[sid] ?? null }),
}));

import { formatPhtDisplayDateTime } from "@/lib/time/format-pht-display";
import { phtInputsToIso } from "@/lib/time/pht-input";
import { storeCouponSsotMessages } from "@/lib/i18n/catalog/store-coupon-ssot";
import { ownerDeliveryAdsMessages } from "@/lib/i18n/catalog/owner-delivery-ads";
import { deliveryAdsPerformanceMessages } from "@/lib/i18n/catalog/delivery-ads-performance";
import { loadDeliveryAdPlacementPreviewStore } from "@/lib/stores/advertising/load-delivery-ad-placement-preview-store";
import {
  adminCreateDeliveryAdFirstPartyBanner,
  validateAdminFirstPartyBannerInventory,
} from "@/lib/stores/advertising/delivery-ad-admin-first-party-writer";
import { pickOwnerStoreCashBalanceMinor } from "@/lib/stores/advertising/owner-store-cash-balance";
import { hydrateAdminDeliveryAdRows } from "@/lib/stores/advertising/admin-delivery-ad-loader";
import { GET as deliveryAdsHubGET } from "@/app/api/me/delivery-ads/route";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

const HUB = "components/business/owner/ads/OwnerDeliveryAdsHubView.tsx";
const DETAIL = "components/business/owner/ads/OwnerDeliveryAdDetailView.tsx";
const PARTNER = "components/business/owner/ads/OwnerDeliveryAdPartnerView.tsx";
const COUPON = "components/business/owner/OwnerStoreCouponCreatePanel.tsx";
const BANNER_NEW = "components/business/owner/ads/OwnerBannerCreateView.tsx";
const SPONSORED_NEW = "components/business/owner/ads/OwnerStoreSponsoredCreateView.tsx";
const POPUP_NEW = "components/business/owner/ads/OwnerPlatformPopupApplyView.tsx";

describe("A1 사장님 광고 날짜 = PHT", () => {
  it("허브·상세·파트너에 UTC 날짜 자르기 없음 · PHT 포맷터 사용 (구조 확인)", () => {
    for (const f of [HUB, DETAIL, PARTNER]) {
      const src = read(f);
      expect(src).not.toContain("At.slice(0, 10)");
      expect(src).not.toContain('periodStart ?? "").slice(0, 10)');
      expect(src).not.toContain("periodEnd.slice(0, 10)");
      expect(src).toContain("formatPhtDisplayDateTime(");
    }
  });
  it("PHT 00:30 시작은 같은 날 — UTC 자르기면 하루 앞당겨짐", () => {
    const iso = "2026-12-04T16:30:00.000Z";
    expect(formatPhtDisplayDateTime(iso, "ko")).toBe("12월 5일 00:30");
    expect(formatPhtDisplayDateTime(iso, "en")).toBe("Dec 5, 00:30");
    expect(iso.slice(0, 10)).toBe("2026-12-04");
  });
});

describe("A1-추가 쿠폰 만들기 기간 = PHT 입력·표시", () => {
  const prevTz = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = "Asia/Seoul";
  });
  afterEach(() => {
    process.env.TZ = prevTz;
  });
  it("기기 시간대(한국)와 상관없이 PHT 09:00 = UTC 01:00 · 예전 Date.parse 방식은 1시간 어긋남", () => {
    expect(phtInputsToIso("2026-12-05", "09:00")).toBe("2026-12-05T01:00:00.000Z");
    expect(new Date(Date.parse("2026-12-05T09:00")).toISOString()).toBe("2026-12-05T00:00:00.000Z");
  });
  it("패널이 기기 시간대 함수를 쓰지 않음 · 안내 키 ko/en (구조 확인)", () => {
    const src = read(COUPON);
    expect(src).not.toContain("getHours()");
    expect(src).not.toContain("Date.parse(value)");
    expect(src).not.toContain("slice(0, 10).replaceAll");
    expect(src).toContain("phtInputsToIso");
    expect(src).toContain("formatPhtDisplayDateTime");
    expect(src).toContain('t("store_coupon_time_zone_note")');
    expect(storeCouponSsotMessages.ko.store_coupon_time_zone_note).toBe("필리핀 시간 기준");
    expect(storeCouponSsotMessages.en.store_coupon_time_zone_note).toBe("Philippine time");
  });
});

describe("A3 신청 미리보기 「광고」 표기 = 고객 키", () => {
  it("신청 화면·미리보기 본체가 고정 키를 쓰지 않음 (구조 확인)", () => {
    for (const f of [BANNER_NEW, SPONSORED_NEW]) {
      const src = read(f);
      expect(src).not.toContain("owner_ads_customer_ad_tag");
      expect(src).toContain("deliveryAdTagLabelKey(selectedStore?.isSampleStore)");
    }
    expect(read("components/stores/advertising/DeliveryAdPlacementPreview.tsx")).not.toContain('t("store_insertion_sponsored")');
    expect("owner_ads_customer_ad_tag" in ownerDeliveryAdsMessages.ko).toBe(false);
    expect("owner_ads_customer_ad_tag" in ownerDeliveryAdsMessages.en).toBe(false);
  });
  it("미리보기 매장 로더: store_kind=sample → isSampleStore true", async () => {
    const storeRow = {
      id: "s-1",
      slug: "s-1",
      store_name: "Sample",
      profile_image_url: null,
      rating_avg: null,
      review_count: null,
      delivery_available: true,
      pickup_available: true,
      is_visible: true,
      approval_status: "approved",
      store_kind: "sample",
      business_hours_json: null,
      store_categories: null,
      store_topics: null,
    };
    const selects: string[] = [];
    const chain = (table: string) => {
      const c: Record<string, unknown> = {};
      const self = () => c;
      c.select = (cols: string) => {
        selects.push(cols);
        return c;
      };
      for (const m of ["eq", "order", "limit"]) c[m] = self;
      c.maybeSingle = async () => ({ data: table === "stores" ? storeRow : null, error: null });
      c.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
      return c;
    };
    const r = await loadDeliveryAdPlacementPreviewStore({ from: chain } as never, "s-1", "ko");
    expect(r.ok).toBe(true);
    expect(r.ok && r.store.isSampleStore).toBe(true);
    expect(selects[0]).toContain("store_kind");
  });
});

describe("A4 검색 상단 배너 표기 (구조 확인)", () => {
  it("검색 결과 배너가 고정 「광고」 키를 쓰지 않음", () => {
    const src = read("components/delivery/search/DeliverySearchTopBanner.tsx");
    expect(src).not.toContain('safeT("store_insertion_sponsored")');
    expect(src).toContain("deliveryAdTagLabelKey(banner.isSampleStore)");
  });
});

describe("A5 검색 상단 운영 배너 (매장 연결 필수)", () => {
  afterEach(() => {
    capacityMock.result = { ok: true };
  });
  const base = {
    actorUserId: "a-1",
    inventoryKey: "STORES_SEARCH_TOP",
    startAt: new Date(Date.now() + 86_400_000).toISOString(),
    endAt: new Date(Date.now() + 8 * 86_400_000).toISOString(),
    assetPath: "x.png",
    sourceWidth: 900,
    sourceHeight: 300,
  };
  it("운영 등록 허용 지면에 검색 상단", () => {
    expect(validateAdminFirstPartyBannerInventory("STORES_SEARCH_TOP")).toEqual({ ok: true, key: "STORES_SEARCH_TOP" });
  });
  it("매장 없음 → search_top_store_required (저장 안 함)", async () => {
    const r = await adminCreateDeliveryAdFirstPartyBanner({} as never, { ...base });
    expect(r).toEqual({ ok: false, error: "invalid_destination", detail: "search_top_store_required" });
  });
  it("매장 + 같은 기간 1건 이미 있음 → capacity_full", async () => {
    capacityMock.result = { ok: false, error: "capacity_full", messageKo: "full" };
    const r = await adminCreateDeliveryAdFirstPartyBanner({} as never, { ...base, destinationStoreId: "s-1" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toBe("capacity_full");
  });
  it("자리 고르기가 「판매 안 함」으로 운영 등록을 막지 않음 (구조 확인)", () => {
    expect(read("components/admin/ads-console/form/AdsSpotPicker.tsx")).not.toContain("!spot.notSold");
  });
});

describe("A8 허브 할 일 링크 = 광고 매장 (구조 확인)", () => {
  it("할 일 링크가 선택 매장이 아니라 광고의 storeId", () => {
    const src = read(HUB);
    expect(src).toContain("withStoreId(`${DELIVERY_AD_OWNER_ROUTES.detail(c.id)}?focus=operations`, c.storeId)");
    expect(src).not.toContain("?focus=operations`, activeStoreId");
  });
});

describe("A9 매장별 Cash 잔액", () => {
  it("API 는 합계 대신 매장별 잔액 (조회 실패 매장 = null)", async () => {
    routeMock.stores = [
      { id: "s1", store_name: "A", approval_status: "approved", is_visible: true },
      { id: "s2", store_name: "B", approval_status: "approved", is_visible: true },
      { id: "s3", store_name: "C", approval_status: "approved", is_visible: true },
    ];
    routeMock.balances = { s1: 300, s2: 500, s3: null };
    const res = await deliveryAdsHubGET();
    const json = (await res.json()) as { businessCash: Record<string, unknown> };
    expect(json.businessCash.byStoreId).toEqual({ s1: 300, s2: 500, s3: null });
    expect(json.businessCash).not.toHaveProperty("balanceMinor");
  });
  it("pickOwnerStoreCashBalanceMinor — 고른 매장만, 없는 매장·실패 = null", () => {
    const bc = { byStoreId: { s1: 300, s2: null } };
    expect(pickOwnerStoreCashBalanceMinor(bc, "s1")).toBe(300);
    expect(pickOwnerStoreCashBalanceMinor(bc, "s2")).toBeNull();
    expect(pickOwnerStoreCashBalanceMinor(bc, "nope")).toBeNull();
    expect(pickOwnerStoreCashBalanceMinor(bc, "")).toBeNull();
    expect(pickOwnerStoreCashBalanceMinor(null, "s1")).toBeNull();
  });
  it("사장님 광고 화면이 합계 필드를 읽지 않음 (구조 확인)", () => {
    for (const f of [HUB, BANNER_NEW, SPONSORED_NEW, POPUP_NEW]) {
      expect(read(f)).not.toContain("businessCash?.balanceMinor");
    }
  });
});

describe("A10 Cash 확보 판정 = 정본만", () => {
  it("정본 없음 · 레거시 SECURED 있음 → 미확보(review_unfunded)", async () => {
    const id = "b0b0b0b0-0000-4000-8000-000000000001";
    const sb = {
      from(table: string) {
        const c: Record<string, unknown> = {};
        const self = () => c;
        for (const m of ["select", "eq", "in", "order", "limit"]) c[m] = self;
        c.then = (res: (v: unknown) => unknown) =>
          Promise.resolve({
            data: table === "delivery_ad_store_cash_spends" ? [{ product_kind: "banner", campaign_id: id }] : [],
            error: null,
          }).then(res);
        return c;
      },
    };
    const out = await hydrateAdminDeliveryAdRows(sb as never, [], [
      {
        id,
        lifecycle_status: "SUBMITTED",
        review_status: "PENDING",
        campaign_source: "OWNER_PAID",
        start_at: "2026-12-10T00:00:00.000Z",
        end_at: "2026-12-17T00:00:00.000Z",
        image_url: "https://x/a.png",
        store_id: null,
        owner_user_id: null,
      },
    ]);
    expect(out.banner[0]?.listBucket).toBe("review_unfunded");
  });
  it("마이그레이션: 함수 본문에 레거시 spend 없음 · SECURITY DEFINER·search_path 유지 (구조 확인)", () => {
    const sql = read("supabase/migrations/20271206120000_delivery_ad_funding_gate_canonical_only.sql");
    const body = sql.slice(sql.indexOf("CREATE OR REPLACE"));
    expect(body).not.toContain("delivery_ad_store_cash_spends");
    expect(body).toContain("SECURITY DEFINER");
    expect(body).toContain("SET search_path TO 'public'");
    expect(body).toContain("delivery_ad_canonical_bc_fundings");
  });
});

describe("A12 죽은 시트·명세 API·설정 (구조 확인)", () => {
  it("허브에 열리지 않던 충전 시트 없음 · 파일 삭제", () => {
    expect(read(HUB)).not.toContain("OwnerDeliveryAdCashChargeSheet");
    expect(existsSync(join(process.cwd(), "components/business/owner/ads/OwnerDeliveryAdCashChargeSheet.tsx"))).toBe(false);
    expect(existsSync(join(process.cwd(), "app/api/owner/ads/statements/route.ts"))).toBe(false);
    expect(existsSync(join(process.cwd(), "lib/ads/advertising-statement.ts"))).toBe(false);
  });
  it("마이그레이션: 비활성 표시만, DROP 없음", () => {
    const sql = read("supabase/migrations/20271206120100_delivery_ads_dead_settings_deprecate.sql");
    expect(sql).toContain("UPDATE public.store_ad_placements SET is_active = false");
    expect(sql).not.toMatch(/\bDROP\b/i);
  });
});

describe("A14·A16 성과 패널", () => {
  it("A14 인라인 labelKo/labelEn 없음 (구조 확인)", () => {
    const src = read("components/stores/advertising/DeliveryAdPerformancePanel.tsx");
    expect(src).not.toContain("labelKo");
    expect(src).not.toContain("labelEn");
  });
  it("A16 개발자 용어 없음", () => {
    const en = Object.values(deliveryAdsPerformanceMessages.en).join("\n");
    for (const w of ["CTR", "ROAS", "Attributed", "Net spend"]) expect(en).not.toContain(w);
    expect(deliveryAdsPerformanceMessages.ko.delivery_ads_perf_metric_ctr).not.toBe("CTR");
    expect(deliveryAdsPerformanceMessages.ko.delivery_ads_perf_metric_roas).not.toBe("ROAS");
  });
});

describe("A15 상태 이름", () => {
  it("한국어 「접수됨」 ≠ 「검수 중」", () => {
    expect(ownerDeliveryAdsMessages.ko.owner_ads_status_submitted).toBe("접수됨");
    expect(ownerDeliveryAdsMessages.ko.owner_ads_status_submitted).not.toBe(
      ownerDeliveryAdsMessages.ko.owner_ads_status_under_review
    );
  });
});
