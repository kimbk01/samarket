/**
 * 설계 v4 후속 (작업자 E · 2026-12-01)
 * 1) 업종 매장 홍보 최대 수 — 고객 화면(정책 해석)도 정책이 비면 5 · 0 은 0 (7-20)
 * 2) Partner·연장 정책 쓰기 — 처음 읽은 version · updated_at 이 다르면 덮어쓰지 않고 stale_updated_at(라우트 409) (7-7)
 */
import { describe, expect, it } from "vitest";
import {
  resolveBrowseScopePolicy,
  STORES_BROWSE_DEFAULT_MAX_INSERTION,
  type StoresBrowseScopePolicyRow,
} from "@/lib/stores/product/stores-browse-scope-policy-catalog";
import {
  adminUpdateDeliveryAdExtensionPolicy,
  adminUpdateDeliveryAdPartnerConfig,
} from "@/lib/stores/advertising/delivery-ad-commercial-admin-writer";
import {
  buildProductCards,
  extensionSaveRequest,
  initialProductsDraft,
  productChangeRequest,
  productDraftChanges,
} from "@/lib/admin/ads-console/c2/products-model";

const row = (patch: Partial<StoresBrowseScopePolicyRow>): StoresBrowseScopePolicyRow => ({
  scopeKey: patch.subSlug ? `food/${patch.subSlug}` : "food",
  primarySlug: "food",
  subSlug: null,
  enabled: true,
  displayTitleKo: null,
  displayTitleEn: null,
  adEnabled: true,
  couponEnabled: "inherit",
  maxInsertion: "inherit",
  intervalEveryN: "inherit",
  presentationMode: "inherit",
  scheduleStart: "inherit",
  scheduleEnd: "inherit",
  ...patch,
} as StoresBrowseScopePolicyRow);

describe("7-20 고객 업종 목록 — 매장 홍보 최대 기본 5", () => {
  it("정책 행이 없거나 비면 5 (예전 null = 제한 없음)", () => {
    expect(STORES_BROWSE_DEFAULT_MAX_INSERTION).toBe(5);
    expect(resolveBrowseScopePolicy({ primarySlug: "food", subSlug: null, primaryRow: null, subRow: null }).maxInsertion).toBe(5);
    expect(
      resolveBrowseScopePolicy({ primarySlug: "food", subSlug: null, primaryRow: row({ maxInsertion: null }), subRow: null }).maxInsertion
    ).toBe(5);
  });
  it("정책 값은 그대로 · 0 은 0", () => {
    expect(
      resolveBrowseScopePolicy({ primarySlug: "food", subSlug: null, primaryRow: row({ maxInsertion: 2 }), subRow: null }).maxInsertion
    ).toBe(2);
    expect(
      resolveBrowseScopePolicy({ primarySlug: "food", subSlug: null, primaryRow: row({ maxInsertion: 0 }), subRow: null }).maxInsertion
    ).toBe(0);
  });
  it("소분류 별도 설정의 빈 값 = 대분류 값(기본 5) 상속", () => {
    const r = resolveBrowseScopePolicy({
      primarySlug: "food",
      subSlug: "pizza",
      primaryRow: null,
      subRow: row({ subSlug: "pizza", maxInsertion: null }),
    });
    expect(r.maxInsertion).toBe(5);
  });
});

/** 표 하나짜리 가짜 DB — update 는 eq 조건이 모두 맞는 행만 바꾼다 */
function fakeDb(tables: Record<string, Record<string, unknown> | null>) {
  const inserts: Array<{ table: string; row: unknown }> = [];
  const updates: Array<{ table: string; filters: Record<string, unknown> }> = [];
  const sb = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      let patch: Record<string, unknown> | null = null;
      const matches = () => {
        const r = tables[table];
        return r && Object.entries(filters).every(([k, v]) => String(r[k]) === String(v)) ? r : null;
      };
      const q = {
        select: () => q,
        eq: (k: string, v: unknown) => {
          filters[k] = v;
          return q;
        },
        update: (p: Record<string, unknown>) => {
          patch = p;
          return q;
        },
        insert: async (r: unknown) => {
          inserts.push({ table, row: r });
          return { error: null };
        },
        maybeSingle: async () => {
          const hit = matches();
          if (patch) {
            updates.push({ table, filters: { ...filters } });
            if (hit) tables[table] = { ...hit, ...patch };
            return { data: hit ? tables[table] : null, error: null };
          }
          return { data: hit, error: null };
        },
      };
      return q;
    },
  };
  return { sb: sb as never, inserts, updates, tables };
}

const T0 = "2026-11-27T02:00:00.123456+00:00";

describe("7-7 Partner 저장 — version 확인", () => {
  const base = () => ({
    delivery_ad_partner_config: { id: "default", version: 4, monthly_fee_minor: 12000, advertising_discount_percent: 15 },
  });
  it("읽은 version 과 같으면 저장 · version +1 · 감사 1행", async () => {
    const db = fakeDb(base());
    const r = await adminUpdateDeliveryAdPartnerConfig(db.sb, {
      monthlyFeeMinor: 15000,
      advertisingDiscountPercent: 20,
      expectedVersion: 4,
      actorUserId: "admin-1",
      reason: "가격 조정",
    });
    expect(r).toEqual({ ok: true });
    expect(db.tables.delivery_ad_partner_config).toMatchObject({ monthly_fee_minor: 15000, version: 5 });
    expect(db.updates[0].filters).toMatchObject({ id: "default", version: 4 });
    expect(db.inserts).toHaveLength(1);
  });
  it("다른 관리자가 먼저 저장(version 5) → stale_updated_at · 값 그대로 · 감사 없음", async () => {
    const db = fakeDb({ delivery_ad_partner_config: { ...base().delivery_ad_partner_config, version: 5 } });
    const r = await adminUpdateDeliveryAdPartnerConfig(db.sb, {
      monthlyFeeMinor: 15000,
      advertisingDiscountPercent: 20,
      expectedVersion: 4,
      actorUserId: "admin-1",
      reason: "가격 조정",
    });
    expect(r).toEqual({ ok: false, error: "stale_updated_at" });
    expect(db.tables.delivery_ad_partner_config).toMatchObject({ monthly_fee_minor: 12000, version: 5 });
    expect(db.inserts).toHaveLength(0);
  });
});

describe("7-7 연장 정책 저장 — updated_at 확인", () => {
  const base = () => ({
    delivery_ad_extension_policy: { id: "default", updated_at: T0, maximum_extension_days: 30, extension_enabled: true },
  });
  it("읽은 updated_at 과 같으면 저장", async () => {
    const db = fakeDb(base());
    const r = await adminUpdateDeliveryAdExtensionPolicy(db.sb, {
      extensionEnabled: true,
      additionalDayPriceMinor: 5000,
      maximumExtensionDays: 45,
      expectedUpdatedAt: T0,
      actorUserId: "admin-1",
      reason: "연장 조정",
    });
    expect(r).toEqual({ ok: true });
    expect(db.tables.delivery_ad_extension_policy).toMatchObject({ maximum_extension_days: 45 });
    expect(db.updates[0].filters).toMatchObject({ id: "default", updated_at: T0 });
  });
  it("그 사이 저장됨 → stale_updated_at · 덮어쓰기 없음", async () => {
    const db = fakeDb({ delivery_ad_extension_policy: { ...base().delivery_ad_extension_policy, updated_at: "2026-11-30T00:00:00+00:00" } });
    const r = await adminUpdateDeliveryAdExtensionPolicy(db.sb, {
      extensionEnabled: true,
      additionalDayPriceMinor: 5000,
      maximumExtensionDays: 45,
      expectedUpdatedAt: T0,
      actorUserId: "admin-1",
      reason: "연장 조정",
    });
    expect(r).toEqual({ ok: false, error: "stale_updated_at" });
    expect(db.tables.delivery_ad_extension_policy).toMatchObject({ maximum_extension_days: 30 });
    expect(db.updates).toHaveLength(0);
  });
});

describe("7-7 상품·가격 화면이 읽은 값을 보낸다", () => {
  const extension = { extensionEnabled: true, additionalDayPriceMinor: 5000, minimumExtensionDays: 1, maximumExtensionDays: 30, updatedAt: T0 };
  const partner = { enabled: true, monthlyFeeMinor: 12000, acceptingNewMembers: true, advertisingDiscountPercent: 15, version: 4 };
  it("연장 정책 → expectedUpdatedAt · Partner → expectedVersion", () => {
    const cards = buildProductCards({ memberPromotion: [], feed: [], packages: [], extension, partner, popupPackages: [] });
    const d0 = initialProductsDraft(cards);
    const { changes } = productDraftChanges(cards, {
      ...d0,
      extend: { ...d0.extend, delivery_policy: "45" },
      partner: { fee: "150", discount: "20", active: true },
    });
    const reqs = changes.map((c) => productChangeRequest(c, { reason: "r", extension }));
    expect(reqs.find((q) => q?.body.op === "update_extension")?.body).toMatchObject({ expectedUpdatedAt: T0, maximumExtensionDays: 45 });
    expect(reqs.find((q) => q?.body.op === "update_partner")?.body).toMatchObject({ expectedVersion: 4, monthlyFeeMinor: 15000 });
    expect(extensionSaveRequest(extension, { maximumExtensionDays: 10, extensionEnabled: true, reason: "r" }).body.expectedUpdatedAt).toBe(T0);
  });
});
