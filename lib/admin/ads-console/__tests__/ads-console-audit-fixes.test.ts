/**
 * 광고 어드민 통합 — 독립 UI/UX/CTA 감사 보완 (2026-12-01) 래칫.
 * 키 하나 = 개념 하나 · 사전 용어 · 기간 거름 · 이력 처리 이름 · 제재 종료 권한 키 · 포인트 원장 저장/화면 글자 분리 · 메뉴.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { adsConsole1201Messages } from "@/lib/i18n/catalog/ads-console-1201";
import { adsSanction1201Messages } from "@/lib/i18n/catalog/ads-sanction-1201";
import { MESSAGES } from "@/lib/i18n/messages";
import { adsConsolePeriodOverlaps } from "@/lib/admin/ads-console/list-model";
import { adsConsoleHistoryVerb, adsConsoleCurrencyOfKind } from "@/lib/admin/ads-console/display";
import { adsConsoleAdvertiserClassOf, adsConsoleDetailHref } from "@/lib/admin/ads-console/kinds";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";
import { buildPointLedgerDescription, localizePointLedgerDescription } from "@/lib/points/point-ledger-description";
import { FEED_AD_FREE_EXTEND_MAX_DAYS } from "@/lib/admin/ads-console/extend-limits";
import { pointProductRows } from "@/lib/admin/ads-console/c2/products-model";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

describe("키 하나 = 개념 하나 (중복 키 가족 삭제)", () => {
  const ko = adsConsole1201Messages.ko as Record<string, string>;
  const en = adsConsole1201Messages.en as Record<string, string>;
  const removed = [
    /^ads_console_c2_kind_(?!unknown$)/,
    /^ads_console_c2_adv_(member|store|operator|operator_name)$/,
    /^ads_console_c2_domain_/,
    /^ads_console_c2_currency_/,
    /^ads_console_c2_free$/,
    /^ads_console_c2_btn_(approve|reject|request_changes|edit|detail)$/,
    /^ads_console_sanction_(false_ad|banned_category|copyright|report_accumulated|other)$/,
    /^ads_console_(advertiser_unnamed|dialog_cancel|money_refund)$/,
    /^ads_console_c2_(filter_all|done|col_domain|filter_currency)$/,
  ];
  it.each(removed.map((r) => [r.source, r]))("삭제된 키 가족 %s 가 카탈로그에 없다", (_s, re) => {
    expect(Object.keys(ko).filter((k) => re.test(k))).toEqual([]);
    expect(Object.keys(en).filter((k) => re.test(k))).toEqual([]);
  });
  it("제재 종류·취소·전체 키는 콘솔 키 하나", () => {
    const s = adsSanction1201Messages.ko as Record<string, string>;
    expect(Object.keys(s).filter((k) => /^ads_sanction_(kind_|cancel_btn$|filter_all$|advertiser_operator$)/.test(k))).toEqual([]);
  });
  it("같은 개념은 같은 말 (영어)", () => {
    expect(en.ads_console_action_start).toBe("Go live");
    expect(en.ads_console_action_sanction_end).toBe("End for violation");
    expect(en.ads_console_open_editor).toBe("Open full editor");
    expect(en.ads_console_card_ending_soon).toBe(en.ads_console_filter_ending_soon);
    expect(en.ads_console_pay_held).toBe(en.ads_console_c2_pay_type_hold);
    expect(en.ads_console_card_sanctioned).toBe("Restricted");
    expect((adsSanction1201Messages.en as Record<string, string>).ads_sanction_status_active).toBe("Restricted");
    expect((adsSanction1201Messages.en as Record<string, string>).ads_sanction_tab_events).toBe("Ended for violation");
    expect(ko.ads_console_col_period).toBe("기간 (PHT)");
    expect(ko.ads_console_col_kind_location).toBe("종류 · 나오는 곳");
    expect(ko.ads_console_money_entry_ad_refund).toBe("환불·환급");
    expect(en.ads_console_money_entry_other).toBe("Points entry");
    expect(en.ads_console_end_preview).toBe("Operator reason: refund {amount}");
  });
  it("상위노출 영어 = Top listing (회원·어드민 화면)", () => {
    const enAll = MESSAGES.en as unknown as Record<string, string>;
    for (const k of ["points_promotion", "promo_sheet_title", "tier1_point_promotion", "mypage_oa_ads_kind_promo", "admin_menu_ads_paid"]) {
      expect(enAll[k]).toBe("Top listing");
    }
  });
});

describe("나오는 곳 = 사전 용어", () => {
  it("원장 위치 문구에 거래·커뮤니티·배달·PTR·앱 시작 인트로 없음", () => {
    const ko = MESSAGES.ko as unknown as Record<string, string>;
    const en = MESSAGES.en as unknown as Record<string, string>;
    const keys = Object.keys(ko).filter((k) => /^ads_ledger_(loc|surface|ptr|screen|domain|kind)_/.test(k));
    expect(keys.length).toBeGreaterThan(20);
    for (const k of keys) {
      expect(ko[k], k).not.toMatch(/거래|커뮤니티|배달|PTR|앱 시작|사장님|browse/);
      expect(en[k], k).not.toMatch(/\bTrade\b|\bCommunity\b|\bDelivery\b|\bPTR\b|\bOwner\b|browse/);
    }
  });
});

describe("기간 거름 (PHT 날짜)", () => {
  const r = (startAt: string | null, endAt: string | null) => ({ startAt, endAt });
  it("겹치면 통과 · 범위 밖이면 빠짐 · 값 없으면 열린 끝", () => {
    expect(adsConsolePeriodOverlaps(r("2026-12-01T00:00:00Z", "2026-12-05T00:00:00Z"), "2026-12-03", "2026-12-10")).toBe(true);
    expect(adsConsolePeriodOverlaps(r("2026-12-11T00:00:00Z", null), "2026-12-03", "2026-12-10")).toBe(false);
    expect(adsConsolePeriodOverlaps(r(null, "2026-12-01T00:00:00Z"), "2026-12-03", null)).toBe(false);
    expect(adsConsolePeriodOverlaps(r(null, null), "2026-12-03", "2026-12-10")).toBe(true);
    expect(adsConsolePeriodOverlaps(r("2026-12-11T00:00:00Z", null), null, null)).toBe(true);
  });
});

describe("이력 · 광고주 구분 · 상세 주소 · 결제 단위", () => {
  it("감사 코드 → 처리 이름 (코드 그대로 쓰지 않음)", () => {
    expect(adsConsoleHistoryVerb("feed_ad_request.approve")).toBe("approve");
    expect(adsConsoleHistoryVerb("platform_popup_owner_request.revision_required")).toBe("request_changes");
    expect(adsConsoleHistoryVerb("feed_ad_campaign.start")).toBe("start");
    expect(adsConsoleHistoryVerb("platform_popup.transition")).toBe("status_change");
    expect(adsConsoleHistoryVerb("feed_ad_request.extend_compensation")).toBe("extend");
    expect(adsConsoleHistoryVerb("admin_ad.undelete")).toBe("undelete");
    expect(adsConsoleHistoryVerb("weird")).toBe("other");
    const ko = MESSAGES.ko as unknown as Record<string, string>;
    for (const v of ["approve", "status_change", "other"]) expect(ko[`ads_console_history_action_${v}`]).toBeTruthy();
  });
  it("광고주 구분 함수 하나 — 신청 기록 없는 회원 광고(unknown) = 회원 광고 · 이벤트 = 운영 광고", () => {
    expect(adsConsoleAdvertiserClassOf("unknown")).toBe("member");
    expect(adsConsoleAdvertiserClassOf("event")).toBe("operator");
    expect(adsConsoleAdvertiserClassOf("store")).toBe("store");
    expect(adsConsoleDetailHref("ptr", "a b")).toBe("/admin/advertising/ads/ptr/a%20b");
    expect(adsConsoleCurrencyOfKind("delivery_banner")).toBe("cash");
    expect(adsConsoleCurrencyOfKind("community_promotion")).toBe("point");
  });
});

describe("제재 종료 권한 · 신고 처리 · 복사", () => {
  it("제재 종료는 종류별 쓰기 키 검사 (배달·매장 팝업 = business · 그 밖 = ads)", () => {
    const src = read("lib/admin/ads-console/server/dispatch-ads-console-action.ts");
    expect(src).toMatch(/requireAdminPermission\(adsConsoleSanctionPermissionKey\(row\.kind\)\)/);
  });
  it("신고에서 온 상세는 reportId 를 제재 종료 몸통에 싣는다", () => {
    expect(read("app/admin/advertising/ads/[kind]/[id]/page.tsx")).toContain("reportId");
    expect(read("components/admin/ads-console/AdsConsoleDetailPage.tsx")).toMatch(/reportId: action === "sanction_end"/);
  });
});

describe("포인트 원장 — 저장 글자와 화면 글자 분리", () => {
  it("저장은 옛 글자 그대로 · 화면은 사전 글자 (옛 행·새 행 같은 길)", () => {
    const stored = buildPointLedgerDescription("point_desc_feed_ad_capture", { cost: 300 });
    expect(stored).toBe("피드 광고 승인 — 300P 확정");
    expect(localizePointLedgerDescription("ko", stored)).toBe("피드 배너 승인 — 300P 차감");
    expect(localizePointLedgerDescription("en", stored)).toBe("Feed banner approved — 300P charged");
    expect(localizePointLedgerDescription("ko", "피드 광고 신청 — 포인트 보류")).toBe("피드 배너 신청 — 포인트 보류");
  });
});

describe("연장 최대 · 메뉴", () => {
  it("피드 배너 무료 연장 상한 = 상품 「연장 최대 일수」 하나 (상품·가격 표 · 상세 입력 · 서버 · 값 없으면 기본)", () => {
    // 무료 연장 = 누적 상한(처음 종료일 + 상품 연장 최대 일수 · 광고 설계 v4 G3) — 정본 읽기는 extend-limits.ts
    expect(read("lib/ads/admin-compensate-extend-feed-ad-campaign.ts")).toContain("readFeedAdFreeExtendCap");
    expect(read("lib/admin/ads-console/extend-limits.ts")).toContain("readFeedAdProductExtendMaxDays(sb, String(r.product_id");
    const [row] = pointProductRows({
      memberPromotion: [],
      feed: [{ id: "f", domain: "trade", durationDays: 7, pointCost: 1, sortOrder: 1, active: true, updatedAt: "u", communityScope: null }],
    });
    expect(row!.extendMaxDays).toBe(FEED_AD_FREE_EXTEND_MAX_DAYS);
    const [row2] = pointProductRows({
      memberPromotion: [],
      feed: [{ id: "f", domain: "trade", durationDays: 7, pointCost: 1, sortOrder: 1, active: true, updatedAt: "u", communityScope: null, extendMaxDays: 45 }],
    });
    expect(row2!.extendMaxDays).toBe(45);
  });
  it("이벤트 배너 독립 메뉴 없음 · 옛 목록 주소 → 전체 광고 이벤트 배너", () => {
    expect(read("components/admin/admin-menu.ts")).not.toContain('key: "promotion-banners"');
    expect(adsConsoleLegacyRedirectHref("/admin/platform-promotion/banners", {})).toBe("/admin/advertising/ads?kind=event_hero");
    expect(read("app/admin/platform-promotion/banners/page.tsx")).toContain("adsConsoleLegacyRedirectHref");
  });
  it("모든 광고·배너 화면 같은 바깥 틀", () => {
    for (const f of [
      "AdsConsoleListPage.tsx",
      "AdsConsoleDetailPage.tsx",
      "AdsConsoleOverviewPage.tsx",
      "approvals/AdsConsoleApprovalsView.tsx",
      "payments/AdsConsolePaymentsView.tsx",
      "products/AdsConsoleProductsView.tsx",
      "placements/AdsConsolePlacementsView.tsx",
      "sanctions/AdminAdsSanctionsPage.tsx",
    ]) {
      expect(read(`components/admin/ads-console/${f}`), f).toContain("ADS_CONSOLE_PAGE_CLASS");
    }
  });
});
