/**
 * DIPICK Partner 감사 2026-12-05 — P5·P7·P8·P13①·P14② 사장님 Partner 화면 문구·구조.
 * 설계 `docs/audit/dipick-audit-2026-12-05/design-partner.md` P5·P7·P8·P13·P14.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ownerDeliveryAdsMessages } from "@/lib/i18n/catalog/owner-delivery-ads";
import { adminDeliveryAdsMessages } from "@/lib/i18n/catalog/admin-delivery-ads";
import { adsV4EMessages } from "@/lib/i18n/catalog/ads-v4-e";
import { adsConsole1201Messages } from "@/lib/i18n/catalog/ads-console-1201";
import { copyAdminMessages } from "@/lib/i18n/catalog/copy-admin";
import { copyAdminB4StoresMessages } from "@/lib/i18n/catalog/copy-admin-b4-stores";
import { ownerAdErrorKey, ownerPartnerErrorKey } from "@/lib/stores/advertising/owner-ad-error-copy";

type Catalog = { ko: Record<string, string>; en: Record<string, string> };

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

/** P5 — 30일 1회 이용료인데 「월 회비/월정액/monthly」로 보이던 키 */
const PERIOD_KEYS: Array<[Catalog, string]> = [
  [ownerDeliveryAdsMessages as unknown as Catalog, "owner_ads_partner_fee_label"],
  [ownerDeliveryAdsMessages as unknown as Catalog, "owner_ads_partner_payment_note"],
  [copyAdminMessages as unknown as Catalog, "admin_monthly_fee_php"],
  [copyAdminB4StoresMessages as unknown as Catalog, "admin_stores_enter_monthly_fee_as_number_php"],
  [copyAdminB4StoresMessages as unknown as Catalog, "admin_stores_partner_save_desc"],
  [adsV4EMessages as unknown as Catalog, "ads_v4_e_card_partner"],
  [adsV4EMessages as unknown as Catalog, "ads_v4_e_lock_partner_monthly"],
  [adsV4EMessages as unknown as Catalog, "ads_v4_e_partner_fee"],
  [adsConsole1201Messages as unknown as Catalog, "ads_console_c2_product_partner"],
  [adsConsole1201Messages as unknown as Catalog, "ads_console_editor_notice_products"],
  [adsConsole1201Messages as unknown as Catalog, "ads_console_editor_notice_partner"],
  [adminDeliveryAdsMessages as unknown as Catalog, "admin_delivery_ads_partner_memberships_desc"],
  [adminDeliveryAdsMessages as unknown as Catalog, "admin_delivery_ads_partner_payment_note"],
];

describe("P5 — Partner 이용료는 30일 1회 (월 회비 아님)", () => {
  it("ko 에 「월 회비」「월정액」, en 에 monthly 가 없다", () => {
    for (const [cat, key] of PERIOD_KEYS) {
      expect(cat.ko[key], key).toBeTruthy();
      expect(cat.ko[key], key).not.toMatch(/월 ?회비|월정액|미구현/);
      expect(cat.en[key], key).not.toMatch(/monthly|not implemented/i);
    }
  });

  it("기간 안내·해지/취소 확인 문구가 ko·en 둘 다 있다", () => {
    const m = ownerDeliveryAdsMessages as unknown as Catalog;
    for (const key of [
      "owner_ads_partner_fee_period_note",
      "owner_ads_partner_cancel_confirm_title",
      "owner_ads_partner_cancel_confirm_body",
      "owner_ads_partner_keep_btn",
      "owner_ads_partner_withdraw_cta",
      "owner_ads_partner_withdraw_confirm_title",
      "owner_ads_partner_withdraw_confirm_body",
      "owner_ads_partner_status_withdrawn",
      "owner_ads_partner_no_store",
    ]) {
      expect(m.ko[key], key).toBeTruthy();
      expect(m.en[key], key).toBeTruthy();
    }
    expect(m.ko.owner_ads_partner_fee_period_note).toContain("{days}");
    expect(m.ko.owner_ads_partner_cancel_confirm_body).toContain("{date}");
    expect(m.ko.owner_ads_partner_withdraw_confirm_body).toContain("{amount}");
  });
});

describe("P7 — 가입 실패 이유별 문구 (예전엔 전부 「처리에 실패」)", () => {
  it("Partner 오류 코드가 일반 실패 문구로 떨어지지 않는다", () => {
    for (const code of [
      "store_not_approved",
      "store_suspended",
      "not_accepting",
      "config_disabled",
      "fee_not_configured",
      "already_open",
      "illegal_transition",
      "not_found",
    ]) {
      expect(ownerPartnerErrorKey(code), code).not.toBe("owner_ads_error_generic");
    }
    expect(ownerPartnerErrorKey("illegal_transition")).toBe("owner_ads_error_state_changed");
  });

  it("「새로 불러왔어요」는 Partner 화면에만 — 다른 광고 화면의 not_found 는 그대로", () => {
    expect(ownerAdErrorKey("not_found")).toBe("owner_ads_error_generic");
  });
});

describe("P13① — Partner 설명에 개발 용어 없음", () => {
  it("ko 에 organic ranking 이 없다", () => {
    const m = ownerDeliveryAdsMessages as unknown as Catalog;
    expect(m.ko.owner_ads_partner_desc).not.toMatch(/organic|ranking/i);
    expect(m.en.owner_ads_partner_desc).not.toMatch(/organic/i);
  });
});

describe("P5·P7·P8·P14② — 사장님 Partner 화면 구조 (구조 확인)", () => {
  const view = read("components/business/owner/ads/OwnerDeliveryAdPartnerView.tsx");

  it("해지 버튼은 바로 실행하지 않고 확인 시트를 연다", () => {
    expect(view).not.toMatch(/onClick=\{\(\) => void run\("cancel_request"\)\}/);
    expect(view).toContain('setConfirm("cancel_request")');
    expect(view).toContain('setConfirm("withdraw")');
    expect(view).toContain("owner_ads_partner_cancel_confirm_body");
  });

  it("기간은 PHT 표시 함수로, 서버 영어 상태 문구(statusLabel)는 쓰지 않는다", () => {
    expect(view).toContain("formatPhtDisplayDateTime(data.membership.periodStart");
    expect(view).toContain("formatPhtDisplayDateTime(data.membership.periodEnd");
    expect(view).not.toContain("statusLabel");
    expect(view).not.toMatch(/periodEnd\.slice\(0, 10\)/);
  });

  it("매장 0곳이면 빈 상태 안내를 보인다", () => {
    expect(view).toContain("data-owner-partner-no-store");
    expect(view).toContain("owner_ads_partner_no_store");
  });

  it("가입 버튼을 숨기면 이유를 보인다", () => {
    expect(view).toContain("data-owner-partner-apply-blocked");
  });
});

describe("P14① — 입점 계약 화면: 매장 없음은 「불러오지 못함」이 아니다 (구조 확인)", () => {
  it("storeId 없을 때 전용 빈 상태로 먼저 끝난다", () => {
    const view = read("components/business/owner/OwnerStorePartnerAgreementView.tsx");
    const noStore = view.indexOf("if (!storeId) {");
    const failed = view.indexOf("if (failed || !data) {");
    expect(noStore).toBeGreaterThan(-1);
    expect(failed).toBeGreaterThan(noStore);
    const branch = view.slice(noStore, failed);
    expect(branch).toContain("owner_partner_no_store");
    expect(branch).not.toContain("partner_load_failed");
  });
});

describe("P13②③④ — 이름 「Partner 멤버십」 통일", () => {
  it("광고 안내·고객센터·어드민·Cash 안내 ko 에 「광고 파트너」「파트너 멤버십」「파트너 결제」가 없다", async () => {
    const { pointsUiMessages } = await import("@/lib/i18n/catalog/points-ui");
    const { supportUiMessages } = await import("@/lib/i18n/catalog/support-ui");
    const pts = pointsUiMessages as unknown as Catalog;
    const sup = supportUiMessages as unknown as Catalog;
    const adm = adminDeliveryAdsMessages as unknown as Catalog;
    const own = ownerDeliveryAdsMessages as unknown as Catalog;
    for (const v of [
      pts.ko.ad_guide_name_partner,
      sup.ko.support_ref_partner_membership,
      adm.ko.admin_delivery_ads_partner_manage_desc,
      own.ko.owner_ads_business_cash_ad_only,
    ]) {
      expect(v).toContain("Partner 멤버십");
      expect(v).not.toMatch(/파트너/);
    }
    expect(pts.en.ad_guide_name_partner).toBe("Partner membership");
  });

  it("어드민 Partner 화면 이동 줄은 키로 (구조 확인)", () => {
    const view = read("components/admin/stores/AdminDeliveryAdPartnerMembershipsView.tsx");
    expect(view).not.toContain("Delivery › Ads");
    expect(view).toContain("admin_delivery_ads_partner_breadcrumb");
  });
});
