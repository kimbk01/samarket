/**
 * 광고 설계 v4 — 작업자 F (용어 7-17 · 충전 승인 7-18 · 옛 화면 넘김 7-19 · 광고 이력 6-11 · 결제 합계 6-9) 동작 시험.
 */
import "@/lib/i18n/admin-catalog";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";
import {
  ADS_CONSOLE_LEGACY_EDIT_ROUTES,
  ADS_CONSOLE_LEGACY_ROUTES,
  adsConsoleLegacyEditFallbackHref,
  adsConsoleLegacyRedirectHref,
} from "@/lib/admin/ads-console/legacy-redirects";
import {
  chargeFocusApiUrl,
  chargeListApiUrl,
  chargeRowOfCash,
  chargeRowOfPoint,
  parseChargeStatusFilter,
  withFocusRowFirst,
} from "@/components/admin/ads-console/charges/charges-model";
import {
  AD_HISTORY_DID_FILTERS,
  AD_HISTORY_TARGET_KIND,
  adHistoryActionFilter,
  adHistoryChanges,
  adHistoryDidOfAction,
  adHistoryReason,
  adHistoryTargetTypesOfGroup,
} from "@/lib/admin/ads-history/admin-action-history";
import { ADS_CONSOLE_AUDIT_TARGET_TYPES } from "@/lib/admin/ads-console/server/load-ads-console";
import { adsConsoleHistoryVerb } from "@/lib/admin/ads-console/display";
import {
  addToMonthTotals,
  adPaymentsCsv,
  csvCell,
  phtMonthRange,
  sumCashLedgerRows,
  sumPointLedgerRows,
} from "@/lib/admin/ads-console/c2/payments-month";
import type { PointChargeRequest } from "@/lib/types/point";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("7-17 용어 — 어드민 광고 화면 값에 금지 말이 없다", () => {
  // 어드민 감사 9단계 L4: 안 쓰는 부품과 함께 쓰는 곳이 없어진 문구 키는 카탈로그에서 삭제 — 목록에서 뺌
  const keys = [
    "admin_lounge_slots_title",
    "admin_event_promotion",
    "admin_admin_direct_ad",
    "admin_menu_ads_execution_group",
    "admin_menu_delivery_ads_cash_queue",
    "feed_ad_dest_none_image_only_hint",
    "ads_console_grid_hint",
  ];
  const banned = /라운지|관리자 직접 광고|이벤트 프로모션|노출 관리|캠페인|영역·상품|·예약·/;
  it.each(keys)("%s", (k) => {
    const ko = translate("ko", k as never);
    expect(ko).not.toBe(k);
    expect(ko).not.toMatch(banned);
    expect(translate("en", k as never)).not.toMatch(/Lounge|lounge|Admin direct|Event promotion|Campaign|operations/);
  });
});

describe("7-18 · 7-19 옛 주소 넘김 — 거름 값 유지", () => {
  it("Cash 충전 대기열 → 충전 승인 Cash 탭 · 신청 한 건 · 매장 거름 · 상태 유지", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(adsConsoleLegacyRedirectHref("/admin/delivery-ads/cash-charges", { requestId: id, storeId: "s1", status: "APPROVED" })).toBe(
      `/admin/advertising/charges?charge=cash&requestId=${id}&store_id=s1&status=approved`
    );
    // 모르는 상태·대기 = 기본(처리 대기)
    expect(adsConsoleLegacyRedirectHref("/admin/delivery-ads/cash-charges", { status: "PENDING" })).toBe(
      "/admin/advertising/charges?charge=cash"
    );
  });
  // 정보 공유 `/admin/community/point-charges` 는 넘기지 않고 범위판으로 연다 (정보 공유 설계 v2 §5-2 · 2026-12-02)
  it("포인트 충전 옛 주소 → 충전 승인 포인트 탭 하나 (마켓 충전은 6단계부터 범위판)", () => {
    expect(adsConsoleLegacyRedirectHref("/admin/point-charges", {})).toBe("/admin/advertising/charges?charge=point");
    // 어드민 감사 6단계 (2026-12-03 · §1-3): `/admin/trade/point-charges` 는 넘기지 않고 마켓 › 충전 신청 범위판(scope=trade)으로 연다
    expect((ADS_CONSOLE_LEGACY_ROUTES as readonly string[]).includes("/admin/trade/point-charges")).toBe(false);
    expect(adsConsoleLegacyRedirectHref("/admin/point-charges", { status: "open" })).toBe("/admin/advertising/charges?charge=point");
    expect(adsConsoleLegacyRedirectHref("/admin/point-charges", { status: "rejected" })).toBe(
      "/admin/advertising/charges?charge=point&status=rejected"
    );
  });
  it("상위노출 가격·배달 상품 설정 → 상품·가격 · 배달 자리 → 자리·순서 · 인트로 → 전체 광고 인트로", () => {
    expect(adsConsoleLegacyRedirectHref("/admin/trade-ad-policies", {})).toBe("/admin/advertising/products?tab=point");
    expect(adsConsoleLegacyRedirectHref("/admin/delivery-ads/commercial-settings", {})).toBe("/admin/advertising/products?tab=cash");
    expect(adsConsoleLegacyRedirectHref("/admin/delivery-ads/inventory", {})).toBe("/admin/advertising/placements?domain=delivery");
    expect(adsConsoleLegacyRedirectHref("/admin/platform-promotion/intro", {})).toBe("/admin/advertising/placements?spot=app_intro");
  });
  it("넘김 목록의 옛 주소는 page.tsx 가 실제로 넘긴다 (인트로는 이전 앱용 장면 탭만 남김)", () => {
    // 어드민 감사 9단계 L6: 문자열 그대로 넘기던 옛 주소는 next.config 이동 표(config/admin-legacy-redirects.json)가 넘긴다
    const configRules = JSON.parse(read("config/admin-legacy-redirects.json")) as Array<{ source: string; destination: string }>;
    for (const r of ADS_CONSOLE_LEGACY_ROUTES) {
      const rule = configRules.find((x) => x.source === r);
      if (rule) {
        expect(rule.destination, r).toBe(adsConsoleLegacyRedirectHref(r, {}));
        continue;
      }
      const src = read(`app${r}/page.tsx`);
      expect(src, r).toMatch(/redirect\(/);
    }
  });
  it("홈 구성·이벤트 화면은 남기고 광고 부분만 안내 링크", () => {
    expect(read("app/admin/menus/home-layout/page.tsx")).toContain('<AdsConsoleEditorNotice screen="home_layout" />');
    expect(read("app/admin/platform-events/page.tsx")).toContain('<AdsConsoleEditorNotice screen="platform_events" />');
  });
});

describe("7-19 종류별 옛 편집 화면 → 광고 상세", () => {
  it("모든 옛 편집 page 가 같은 도우미로 넘긴다", () => {
    for (const route of Object.keys(ADS_CONSOLE_LEGACY_EDIT_ROUTES)) {
      // 운영 팝업 상세는 넘기지 않고 옛 편집 화면 그대로 (형태 선택·그림 전체형 · 설계 v3 · 2026-12-01)
      if (route === "/admin/platform-popup/[campaignId]") continue;
      const file = `app${route}/page.tsx`;
      expect(existsSync(path.join(ROOT, file)), file).toBe(true);
      expect(read(file), file).toContain(`adsConsoleLegacyEditRedirectHref("${route}"`);
    }
  });
  it("못 찾으면 그 종류 전체 광고 목록", () => {
    expect(adsConsoleLegacyEditFallbackHref("/admin/delivery-ads/[campaignId]")).toBe("/admin/advertising/ads?kind=delivery_banner");
    expect(adsConsoleLegacyEditFallbackHref("/admin/feed-ads/[campaignId]/edit")).toBe("/admin/advertising/ads?group=feed_banner");
  });
  it("서버: 후보 중 원장에 있는 행 · 피드 캠페인은 신청 행으로 · 이상한 id 는 목록", async () => {
    vi.resetModules();
    const rowsByKind: Record<string, string[]> = { delivery_sponsored: ["c-2"] };
    vi.doMock("@/lib/admin/ads-console/server/load-ads-console", () => ({
      loadAdsConsoleRow: async (_sb: unknown, kind: string, id: string) =>
        (rowsByKind[kind] ?? []).includes(id) ? { kind, id } : null,
    }));
    const tables: Record<string, unknown> = {
      feed_ad_campaigns: { id: "f-1", request_id: "r-1", source: "MEMBER_REQUESTED" },
      feed_ad_requests: { id: "r-1" },
    };
    const sb = {
      from(t: string) {
        const q = {
          select: () => q,
          eq: () => q,
          limit: async () => ({ data: [] }),
          maybeSingle: async () => ({ data: tables[t] ?? null }),
        };
        return q;
      },
    };
    vi.doMock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => sb }));
    const mod = await import("@/lib/admin/ads-console/legacy-edit-redirect-server");
    expect(await mod.adsConsoleLegacyEditRedirectHref("/admin/delivery-ads/[campaignId]", "c-2")).toBe(
      "/admin/advertising/ads/delivery_sponsored/c-2?edit=1"
    );
    expect(await mod.adsConsoleLegacyEditRedirectHref("/admin/delivery-ads/[campaignId]", "zzz")).toBe(
      "/admin/advertising/ads?kind=delivery_banner"
    );
    expect(await mod.adsConsoleLegacyEditRedirectHref("/admin/feed-ads/[campaignId]/edit", "f-1")).toBe(
      "/admin/advertising/ads/feed_member/r-1?edit=1"
    );
    expect(await mod.adsConsoleLegacyEditRedirectHref("/admin/ptr-reveal-ads/[campaignId]", "../x")).toBe(
      "/admin/advertising/ads?kind=ptr"
    );
    vi.doUnmock("@/lib/admin/ads-console/server/load-ads-console");
    vi.doUnmock("@/lib/supabase/try-supabase-server");
  });
});

describe("7-18 충전 승인 — 같은 칸 한 표", () => {
  const point = {
    id: "p1",
    userId: "u1",
    userNickname: "홍길동",
    planId: "x",
    planName: "x",
    paymentMethod: "bank_transfer",
    paymentAmount: 1000,
    pointAmount: 1100,
    appliedRate: 1,
    rateVersion: 1,
    requestStatus: "waiting_confirm",
    depositorName: "",
    receiptImageUrl: "https://x/r.png",
    requestedAt: "2026-12-01T01:00:00Z",
    updatedAt: "2026-12-01T01:00:00Z",
  } as unknown as PointChargeRequest;

  it("포인트·Cash 행이 같은 모양 — 처리 대기만 승인·반려", () => {
    const p = chargeRowOfPoint(point);
    expect(p).toMatchObject({ tab: "point", applicantName: "홍길동", amount: 1100, paidPhp: 1000, state: "open", canAct: true });
    expect(p.evidenceText).toBeNull();
    expect(p.evidenceImageUrl).toBe("https://x/r.png");
    const c = chargeRowOfCash({
      id: "c1",
      store_id: "s1",
      store_name: " ",
      owner_user_id: "o1",
      amount_minor: 150000,
      status: "REJECTED",
      created_at: "2026-12-01T00:00:00Z",
      reject_reason: null,
      decided_reason: "입금 없음",
      payment_method: "apple_iap",
      payment_reference: "apple:TX9",
    });
    expect(c).toMatchObject({ tab: "cash", applicantName: null, amount: 150000, state: "rejected", canAct: false, rejectReason: "입금 없음" });
    expect(c.appleTxn).toBe("TX9");
    expect(Object.keys(p).sort()).toEqual(Object.keys(c).sort());
  });
  it("상태 거름 → 두 API 형식", () => {
    expect(parseChargeStatusFilter(undefined)).toBe("open");
    expect(chargeListApiUrl({ tab: "point", status: "open", page: 2, size: 50 })).toBe(
      "/api/admin/point-charges?status=open&limit=50&offset=50"
    );
    expect(chargeListApiUrl({ tab: "cash", status: "open", page: 1, size: 20, storeId: "s1" })).toBe(
      "/api/admin/business-cash-charges?status=PENDING&limit=20&offset=0&store_id=s1"
    );
    expect(chargeListApiUrl({ tab: "cash", status: "approved", page: 1, size: 20 })).toContain("status=APPROVED");
    expect(chargeFocusApiUrl("cash", "r9")).toBe("/api/admin/business-cash-charges?status=all&request_id=r9");
  });
  it("딥링크 한 건은 맨 위에 한 번만", () => {
    const a = chargeRowOfPoint(point);
    const b = { ...a, id: "p2" };
    expect(withFocusRowFirst([b, a], a).map((r) => r.id)).toEqual(["p1", "p2"]);
  });
  it("처리는 기존 서버 경로 그대로", () => {
    const src = read("components/admin/ads-console/charges/AdsConsoleChargesView.tsx");
    expect(src).toContain("runPointChargeAction(");
    expect(src).toContain('fetch("/api/admin/business-cash-charges"');
    expect(src).toContain("confirmAdminAction(");
    expect(src).not.toMatch(/<button\b/);
    expect(src).not.toContain("AdminPointChargeListPage");
    expect(src).not.toContain("AdminDeliveryAdCashChargeQueuePage");
  });
});

describe("6-11 광고 이력", () => {
  it("광고 상세 이력의 기록 이름 전부를 종류로 푼다 (빠지면 표에서 종류가 비어 보임)", () => {
    const missing = ADS_CONSOLE_AUDIT_TARGET_TYPES.filter((t) => !(t in AD_HISTORY_TARGET_KIND));
    expect(missing).toEqual([]);
  });
  it("종류 거름 → 기록 이름 (DIPICK 배너만)", () => {
    const tts = adHistoryTargetTypesOfGroup("dipick_banner", ADS_CONSOLE_AUDIT_TARGET_TYPES);
    expect(tts).toContain("ad:delivery_banner");
    expect(tts).toContain("delivery_ad_banner");
    expect(tts).not.toContain("ad:delivery_sponsored");
    expect(adHistoryTargetTypesOfGroup(null, ["a", "b"])).toEqual(["a", "b"]);
  });
  it("한 일 묶음 — 광고 상세 이력과 같은 낱말", () => {
    expect(adHistoryDidOfAction("feed_ad_campaign.start")).toBe("create");
    expect(adHistoryDidOfAction("admin_promotion_extend_free")).toBe("update");
    expect(adHistoryDidOfAction("feed_ad_request.approve")).toBe("approve");
    expect(adHistoryDidOfAction("admin_ad_undelete")).toBe("undelete");
    expect(adHistoryDidOfAction("admin_ad_delete")).toBe("delete");
    expect(adHistoryDidOfAction("feed_ad_campaign.end")).toBe("end");
    expect(adHistoryDidOfAction("ad.pause")).toBe("pause");
  });
  it("서버 거름 패턴이 같은 낱말을 고른다 (되살리기는 삭제에 안 섞임 · 연장은 종료에 안 섞임)", () => {
    const like = (pat: string, v: string) => new RegExp(`^${pat.replace(/\./g, "\\.").replace(/[*%]/g, ".*").replace(/_/g, ".")}$`, "i").test(v);
    const matches = (did: (typeof AD_HISTORY_DID_FILTERS)[number], action: string) => {
      const f = adHistoryActionFilter(did);
      const ors = f.or.split(",").map((x) => x.replace(/^action\.(ilike|eq)\./, ""));
      return ors.some((p) => like(p, action)) && !f.notIlike.some((p) => like(p, action));
    };
    const samples = [
      "feed_ad_campaign.start",
      "feed_ad_campaign.end",
      "admin_promotion_extend_free",
      "admin_ad_delete",
      "admin_ad_undelete",
      "feed_ad_request.approve",
      "feed_ad_request.reject",
      "feed_ad_campaign.pause",
      "admin_banner.update",
    ];
    for (const a of samples) {
      const did = adHistoryDidOfAction(a);
      expect(did, a).not.toBe("other");
      expect(matches(did as (typeof AD_HISTORY_DID_FILTERS)[number], a), `${did} ← ${a}`).toBe(true);
      for (const other of AD_HISTORY_DID_FILTERS) if (other !== did) expect(matches(other, a), `${other} ✗ ${a}`).toBe(false);
    }
    expect(adsConsoleHistoryVerb("admin_ad_undelete")).toBe("undelete");
  });
  it("수정 전→후 — 아는 칸만 이름, 나머지는 개수 · 사유", () => {
    const r = adHistoryChanges(
      { end_at: "2026-12-08T06:00:00Z", title: "A", updated_at: "x", foo: 1 },
      { end_at: "2026-12-15T06:00:00Z", title: "A", updated_at: "y", foo: 2, reason: "연장" }
    );
    expect(r.changes).toEqual([{ field: "end", before: "2026-12-08T06:00:00Z", after: "2026-12-15T06:00:00Z" }]);
    expect(r.otherCount).toBe(1);
    expect(adHistoryChanges(null, { a: 1 })).toEqual({ changes: [], otherCount: 0 });
    expect(adHistoryReason({ reason: "옛" }, { reason: " 새 " })).toBe("새");
    expect(adHistoryReason(null, {})).toBeNull();
  });
  it("화면 문구에 「캠페인」「영역·상품」 없음 · 옛 주소 링크 없음", () => {
    const src = read("components/admin/ads-console/history/AdsConsoleHistoryView.tsx");
    expect(src).not.toMatch(/\/admin\/advertising\/(operations|boosts|applications)/);
    expect(src).not.toContain("AdminAdsHistoryLedgerView");
    expect(translate("ko", "ads_v4_f_history_col_did")).toBe("한 일");
  });
});

describe("6-9 결제·환불 내역 — 이번 달 합계 · CSV", () => {
  it("나감 = 차감+유료 연장 · 돌려줌 = 환불+환급 · 보류는 건수만", () => {
    const p = sumPointLedgerRows([
      { entry_type: "ad_charge", amount: -1500, related_type: "feed_ad_request", related_id: "capture:r1" },
      { entry_type: "promotion_extend", amount: -500, related_type: "promotion_order", related_id: "o1" },
      { entry_type: "ad_refund", amount: 300, related_type: "feed_ad_request", related_id: "feed-ad-end-refund:c1" },
      { entry_type: "ad_hold", amount: -1500, related_type: "feed_ad_request", related_id: "hold:r2" },
      { entry_type: "earn", amount: 999, related_type: "x", related_id: "y" },
    ]);
    expect(p).toEqual({ spent: 2000, returned: 300, net: 1700, holdCount: 1, rowCount: 4 });
    const c = sumCashLedgerRows([
      { entry_kind: "AD_SPEND", amount_minor: 35000 },
      { entry_kind: "AD_REFUND", amount_minor: 10000, meta: { reason: "operator_end" } },
    ]);
    expect(c).toMatchObject({ spent: 35000, returned: 10000, net: 25000 });
    expect(addToMonthTotals(c, null, 5)).toBe(c);
  });
  it("PHT 달 범위 (12월 → 1월 넘어감)", () => {
    expect(phtMonthRange("2026-12")).toEqual({ month: "2026-12", fromIso: "2026-11-30T16:00:00.000Z", toIso: "2026-12-31T16:00:00.000Z" });
    // 12-01 07:00 PHT = 11-30 23:00 UTC → PHT 달은 12월
    expect(phtMonthRange(null, Date.parse("2026-11-30T23:00:00Z")).month).toBe("2026-12");
  });
  it("CSV — 따옴표·수식 막기 · BOM · Cash 는 정수 PHP", () => {
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-1500")).toBe("-1500");
    const csv = adPaymentsCsv(
      [
        { id: "c:1", at: "2026-12-01T00:00:00Z", currency: "BUSINESS_CASH", type: "deduct", signedAmount: -35000, subjectType: "store", subjectId: "s1", subjectName: "가게", adKind: "delivery_banner", adId: "a1" },
      ],
      {
        header: ["t", "c"],
        classOf: () => "매장 광고",
        currencyOf: () => "Cash",
        typeOf: () => "차감",
        kindOf: () => "DIPICK 배너",
        timeOf: () => "12-01 08:00 PHT",
      }
    );
    expect(csv.startsWith("\uFEFFt,c\r\n")).toBe(true);
    expect(csv).toContain("12-01 08:00 PHT,매장 광고,가게,Cash,차감,-350,DIPICK 배너,a1");
  });
});
