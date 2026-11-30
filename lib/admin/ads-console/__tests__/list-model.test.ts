/**
 * 전체 광고 목록 모델 (원장 행 + 홈 배너 합치기 · 거름 · 광고 현황 집계) · 옛 주소 넘김 · 운영 피드 노출 시작 판정.
 */
import { describe, expect, it } from "vitest";
import {
  adsConsoleRowFromLedger,
  adsConsoleRowsFromHomeBanners,
  filterAdsConsoleRows,
  homeBannerStatus,
  sortAdsConsoleRows,
  summarizeAdsConsole,
} from "@/lib/admin/ads-console/list-model";
import {
  adsConsoleAdvertiserClassOf,
  adsConsoleCurrencyOf,
  adsConsoleDomainOfLedger,
  adsConsoleStatusOfLedgerTab,
  parseAdsConsoleDomainParam,
} from "@/lib/admin/ads-console/kinds";
import {
  ADS_CONSOLE_LEGACY_ROUTES,
  adsConsoleLegacyRedirectHref,
  adsConsoleOverviewLegacyRedirect,
} from "@/lib/admin/ads-console/legacy-redirects";
import { planOperatorFeedAdStart } from "@/lib/admin/ads-console/server/start-operator-feed-ad";
import { adsConsoleEndFault } from "@/lib/admin/ads-console/end-reasons";
import type { HomeBannerConfig } from "@/lib/home/home-layout-contract";

const NOW = Date.parse("2026-12-01T04:00:00Z"); // 12:00 PHT

function ledger(over: Record<string, unknown>): Record<string, unknown> {
  return {
    family: "feed_campaign",
    source_id: "11111111-1111-4111-8111-111111111111",
    kind: "feed_admin",
    ledger_domain: "community",
    status_tab: "live",
    advertiser_type: "operator",
    pay_currency: "NONE",
    pay_status: "none",
    start_at: "2026-11-30T14:41:00Z",
    end_at: "2026-12-14T14:41:00Z",
    title: "PH필쩐 전당포",
    deleted: false,
    delete_kind: "feed_campaign",
    ...over,
  };
}

const banner = (over: Partial<HomeBannerConfig>): HomeBannerConfig =>
  ({
    id: "b1",
    imageUrl: "/images/home-banners/hero-info.jpg",
    title: { ko: "홈 배너", en: "Home banner" },
    href: "/philife",
    visible: true,
    startsAt: "",
    endsAt: "",
    ...over,
  }) as HomeBannerConfig;

describe("원장 → 목록 행", () => {
  it("상태 8개 (incomplete = 초안 · waiting = 노출 중 · 삭제 표시 = 삭제됨)", () => {
    expect(adsConsoleStatusOfLedgerTab("incomplete")).toBe("draft");
    expect(adsConsoleStatusOfLedgerTab("waiting")).toBe("live");
    expect(adsConsoleStatusOfLedgerTab("pending")).toBe("pending");
    expect(adsConsoleStatusOfLedgerTab("live", true)).toBe("deleted");
    expect(adsConsoleStatusOfLedgerTab("anything")).toBe("ended");
  });

  it("광고주 구분 · 결제 단위 · 도메인", () => {
    expect(adsConsoleAdvertiserClassOf("event")).toBe("operator");
    expect(adsConsoleAdvertiserClassOf("unknown")).toBe("member");
    expect(adsConsoleAdvertiserClassOf("store")).toBe("store");
    expect(adsConsoleCurrencyOf("POINT")).toBe("point");
    expect(adsConsoleCurrencyOf("BUSINESS_CASH")).toBe("cash");
    expect(adsConsoleCurrencyOf("NONE")).toBe("free");
    expect(adsConsoleDomainOfLedger("mypage")).toBe("common");
    expect(adsConsoleDomainOfLedger("platform")).toBe("common");
    expect(adsConsoleDomainOfLedger("delivery")).toBe("delivery");
    expect(parseAdsConsoleDomainParam("platform")).toBe("common");
    expect(parseAdsConsoleDomainParam("dipick")).toBe("delivery");
    expect(parseAdsConsoleDomainParam("all")).toBeNull();
  });

  it("행 변환 — 모르는 종류(옛 함수 행)는 버린다", () => {
    expect(adsConsoleRowFromLedger({ kind: "post_ad" })).toBeNull();
    const r = adsConsoleRowFromLedger(ledger({}), NOW)!;
    expect(r).toMatchObject({ kind: "feed_admin", group: "feed_banner", status: "live", advertiserClass: "operator", currency: "free", domain: "community" });
  });

  it("홈 배너 → 운영 광고 · 앱 공통 · 무료 · 상태는 visible·기간 값으로", () => {
    expect(homeBannerStatus({ visible: false, startsAt: "", endsAt: "" }, NOW)).toBe("paused");
    expect(homeBannerStatus({ visible: true, startsAt: "2026-12-05T00:00:00Z", endsAt: "" }, NOW)).toBe("scheduled");
    expect(homeBannerStatus({ visible: true, startsAt: "", endsAt: "2026-11-01T00:00:00Z" }, NOW)).toBe("ended");
    const rows = adsConsoleRowsFromHomeBanners([banner({})], NOW);
    expect(rows[0]).toMatchObject({ kind: "home_banner", group: "home_banner", advertiserClass: "operator", domain: "common", currency: "free", status: "live", title: "홈 배너" });
  });
});

describe("거름 · 정렬 · 광고 현황", () => {
  const rows = [
    adsConsoleRowFromLedger(ledger({}), NOW)!,
    adsConsoleRowFromLedger(
      ledger({ source_id: "2", kind: "feed_member", family: "feed_request", advertiser_type: "member", pay_currency: "POINT", pay_status: "held", pay_amount: 1500, status_tab: "pending", title: "회원 배너", start_at: null, end_at: null }),
      NOW
    )!,
    adsConsoleRowFromLedger(
      ledger({ source_id: "3", kind: "delivery_banner", ledger_domain: "delivery", advertiser_type: "store", pay_currency: "BUSINESS_CASH", pay_status: "paid", pay_amount: 150000, title: "매장 배너", start_at: "2026-11-30T20:00:00Z", end_at: "2026-12-02T20:00:00Z" }),
      NOW
    )!,
    adsConsoleRowFromLedger(ledger({ source_id: "4", deleted: true }), NOW)!,
    ...adsConsoleRowsFromHomeBanners([banner({})], NOW),
  ];

  it("광고주 구분 · 도메인 · 종류 이름 · 상태 · 결제 · 검색어", () => {
    expect(filterAdsConsoleRows(rows, { advertiserClass: "member" }, NOW).map((r) => r.id)).toEqual(["2"]);
    expect(filterAdsConsoleRows(rows, { domain: "delivery" }, NOW).map((r) => r.id)).toEqual(["3"]);
    expect(filterAdsConsoleRows(rows, { group: "home_banner" }, NOW).map((r) => r.id)).toEqual(["b1"]);
    expect(filterAdsConsoleRows(rows, { currency: "cash" }, NOW).map((r) => r.id)).toEqual(["3"]);
    expect(filterAdsConsoleRows(rows, { q: "전당포" }, NOW).map((r) => r.id)).toEqual(["11111111-1111-4111-8111-111111111111"]);
    // 삭제됨은 「삭제됨」 거름에서만
    expect(filterAdsConsoleRows(rows, {}, NOW).some((r) => r.status === "deleted")).toBe(false);
    expect(filterAdsConsoleRows(rows, { status: "deleted" }, NOW)).toHaveLength(1);
    expect(filterAdsConsoleRows(rows, { endingSoon: true }, NOW).map((r) => r.id)).toEqual(["3"]);
  });

  it("정렬 — 승인 대기 먼저", () => {
    expect(sortAdsConsoleRows(rows)[0].status).toBe("pending");
  });

  it("광고 현황 — 승인 대기 · 노출 중(구분별) · 3일 안에 끝남 · 이번 달 Cash 수입 · 도메인 × 종류", () => {
    const s = summarizeAdsConsole(rows, NOW);
    expect(s.pending).toBe(1);
    expect(s.live).toBe(3);
    expect(s.liveByClass).toEqual({ member: 0, store: 1, operator: 2 });
    expect(s.endingSoon).toBe(1);
    expect(s.monthCashIncome).toBe(150000);
    expect(s.monthPointIncome).toBe(0);
    expect(s.grid.community.feed_banner).toEqual({ active: 1, total: 2 });
    expect(s.grid.common.home_banner).toEqual({ active: 1, total: 1 });
    expect(summarizeAdsConsole(rows, NOW, "store").live).toBe(1);
  });
});

describe("옛 주소 → 새 화면 (거름 유지)", () => {
  it("모든 옛 목록 주소가 새 화면으로 간다", () => {
    for (const r of ADS_CONSOLE_LEGACY_ROUTES) {
      const href = adsConsoleLegacyRedirectHref(r, {});
      expect(href.startsWith("/admin/advertising/"), `${r} → ${href}`).toBe(true);
    }
  });

  it("거름 쿼리 유지", () => {
    expect(adsConsoleLegacyRedirectHref("/admin/advertising/boosts", { domain: "trade", status: "pending" })).toBe(
      "/admin/advertising/ads?domain=trade&group=promotion&status=pending"
    );
    expect(adsConsoleLegacyRedirectHref("/admin/trade/promotions", { status: "live" })).toBe(
      "/admin/advertising/ads?domain=trade&group=promotion&status=live"
    );
    expect(adsConsoleLegacyRedirectHref("/admin/platform-popup", { domain: "delivery" })).toBe(
      "/admin/advertising/ads?domain=delivery&group=popup"
    );
    expect(adsConsoleLegacyRedirectHref("/admin/advertising/applications", { kind: "feed_member", status: "pending" })).toBe(
      "/admin/advertising/approvals?kind=feed_member&status=pending"
    );
    expect(adsConsoleLegacyRedirectHref("/admin/ad-applications", { domain: "feed" })).toBe("/admin/advertising/approvals?group=feed_banner");
    expect(adsConsoleLegacyRedirectHref("/admin/advertising/lounge-slots", {})).toBe("/admin/advertising/placements");
  });

  it("광고 현황에 옛 원장 거름이 붙으면 전체 광고로", () => {
    expect(adsConsoleOverviewLegacyRedirect({ domain: "delivery" })).toBeNull();
    expect(adsConsoleOverviewLegacyRedirect({ advertiser: "u1" })).toBe("/admin/advertising/ads?advertiser=u1");
    expect(adsConsoleOverviewLegacyRedirect({ store_id: "s1", status: "incomplete" })).toBe(
      "/admin/advertising/ads?status=draft&advertiser=s1"
    );
  });
});

describe("운영 피드 배너 노출 시작 · 종료 사유", () => {
  const row = { status: "draft", source: "ADMIN_DIRECT", start_at: "2026-11-30T00:00:00Z", end_at: "2026-12-10T00:00:00Z", deleted_at: null };
  it("초안 + 기간 + 그림 → 노출 중 / 시작 전이면 노출 예약", () => {
    expect(planOperatorFeedAdStart(row, 1, NOW)).toEqual({ ok: true, next: "active" });
    expect(planOperatorFeedAdStart({ ...row, start_at: "2026-12-05T00:00:00Z" }, 1, NOW)).toEqual({ ok: true, next: "scheduled" });
  });
  it("초안 아님 · 회원 신청 · 그림 없음 · 끝 없음 거부", () => {
    expect(planOperatorFeedAdStart({ ...row, status: "active" }, 1, NOW)).toMatchObject({ ok: false, error: "not_draft" });
    expect(planOperatorFeedAdStart({ ...row, source: "MEMBER_REQUESTED" }, 1, NOW)).toMatchObject({ ok: false });
    expect(planOperatorFeedAdStart(row, 0, NOW)).toMatchObject({ ok: false, error: "creative_required" });
    expect(planOperatorFeedAdStart({ ...row, end_at: null }, 1, NOW)).toMatchObject({ ok: false, error: "end_at_required" });
  });
  it("종료 사유 → 귀책: 운영 사유 = operator · 광고주 사유 = member · 운영 광고 = none", () => {
    expect(adsConsoleEndFault("operator", "member")).toBe("operator");
    expect(adsConsoleEndFault("advertiser", "store")).toBe("member");
    expect(adsConsoleEndFault("policy", "member")).toBeNull();
    expect(adsConsoleEndFault(null, "operator")).toBe("none");
  });
});
