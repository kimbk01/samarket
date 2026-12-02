/**
 * 광고 어드민 C2 (설계 plan.html v3 §4 · impl-spec §2·§3) — 승인 대기 · 광고 등록 · 상품·가격 · 결제·환불 내역 동작 시험.
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { approvalMoneyLine, approvalMoneyPreview, paidExtendPreviewMinor } from "@/lib/admin/ads-console/money-preview";
import { formatAdsConsoleMoney } from "@/lib/admin/ads-console/display";
import { approvalActionBody, approvalReasonRequired, toApprovalRows } from "@/lib/admin/ads-console/c2/approval-rows";
import { applyPopupReviewPending, type AdsConsoleRowWithSource } from "@/lib/admin/ads-console/list-model";
import {
  AD_PAYMENT_TYPES,
  POINT_AD_BASE_OR,
  adPaymentSubjectHref,
  cashAdRef,
  cashProductKindToAdKind,
  cashTypeHasRows,
  classifyCashLedgerRow,
  classifyPointLedgerRow,
  mergeAdPaymentRows,
  phtDayStartIso,
  pointAdRef,
  pointTypeOrFilter,
  type AdPaymentRow,
} from "@/lib/admin/ads-console/c2/payments-model";
import {
  cashProductRows,
  extensionSaveRequest,
  parseProductAmountInput,
  pointProductRows,
  productAmountInputValue,
  productSaveRequest,
} from "@/lib/admin/ads-console/c2/products-model";
import { ADS_NEW_KINDS, adsNewKindFromLegacyDomain, isAdsNewKind } from "@/lib/admin/ads-console/c2/new-kinds";
import { loadAdPaymentsPage } from "@/lib/admin/ads-console/c2/payments-server";
import { translate } from "@/lib/i18n/messages";

const ROOT = process.cwd();
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

function row(over: Partial<AdsConsoleRowWithSource>): AdsConsoleRowWithSource {
  return {
    kind: "feed_member",
    group: "feed_banner",
    id: "r1",
    family: "feed_request",
    status: "pending",
    advertiserClass: "member",
    advertiserName: "Kim",
    advertiserId: "u1",
    domain: "community",
    currency: "point",
    payAmount: 1500,
    payStatus: "held",
    refundAmount: null,
    title: "T",
    imageUrl: null,
    destination: null,
    locationKey: "COMMUNITY_TOPIC",
    locationTarget: "travel",
    locationTargetName: "Travel",
    startAt: null,
    endAt: null,
    impressions: null,
    clicks: null,
    pausedBy: null,
    deleteKind: "feed_member",
    linkedRequestId: null,
    linkedCampaignId: null,
    storeId: null,
    isSample: false,
    expired: false,
    ops: null,
    at: "2026-12-01T02:00:00Z",
    ...over,
  };
}

describe("돈 표시 · 승인 돈 미리보기 (목록·상세 같은 함수)", () => {
  it("포인트 = 1,500P · Cash = ₱1,500 Cash (통화 표시 계약 하나)", () => {
    expect(formatAdsConsoleMoney("point", 1500, "ko")).toBe("1,500P");
    expect(formatAdsConsoleMoney("cash", 150000, "ko")).toBe("₱1,500 Cash");
    expect(formatAdsConsoleMoney("cash", 150000, "en")).toBe("₱1,500 Cash");
    expect(formatAdsConsoleMoney("free", 10, "ko")).toBeNull();
    expect(formatAdsConsoleMoney("point", null, "ko")).toBeNull();
  });
  it("포인트 보류 = 승인 차감 확정 / 반려 보류 해제", () => {
    const m = approvalMoneyPreview({ currency: "point", payAmount: 1500, payStatus: "held" });
    expect(m).toMatchObject({ approve: "point_capture", reject: "point_release", amount: 1500 });
    const t = (k: string, v?: Record<string, string | number>) => translate("ko", k as never, v);
    expect(approvalMoneyLine(m, "approve", t, "ko")).toBe("승인하면 보류 1,500P 차감");
    expect(approvalMoneyLine(m, "reject", t, "ko")).toBe("반려하면 1,500P 보류 해제");
  });
  it("Cash 결제됨 = 승인 그대로 / 반려 전액 환불", () => {
    const m = approvalMoneyPreview({ currency: "cash", payAmount: 50000, payStatus: "paid" });
    expect(m).toMatchObject({ approve: "already_paid", reject: "cash_refund_full" });
  });
  it("Cash 미결제 = 결제 확보 전 · 승인할 수 없음(승인 때 차감 경로 없음) · 운영 광고 = 없음 · 금액 모르면 「확인 못 함」", () => {
    const unpaid = approvalMoneyPreview({ currency: "cash", payAmount: 50000, payStatus: "unpaid" });
    expect(unpaid).toMatchObject({ approve: "funding_required", reject: "none" });
    const tk = (k: string, v?: Record<string, string | number>) => translate("ko", k as never, v);
    expect(approvalMoneyLine(unpaid, "approve", tk, "ko")).toBe("결제 확보 전 — 승인할 수 없습니다 (돈 움직임 없음)");
    expect(approvalMoneyLine(unpaid, "approve", tk, "ko")).not.toContain("차감");
    expect(approvalMoneyLine(unpaid, "reject", tk, "ko")).toBe("돈 움직임 없음");
    expect(approvalMoneyPreview({ currency: "free", payAmount: null, payStatus: "none" })).toMatchObject({
      approve: "none",
      reject: "none",
    });
    const t = (k: string) => k;
    expect(approvalMoneyLine(approvalMoneyPreview({ currency: "point", payAmount: null, payStatus: "held" }), "approve", t, "ko")).toBe(
      "ads_console_c2_money_unknown"
    );
  });
  it("유료 연장 미리보기 = 하루 금액 × 일수 (정책 값 없으면 null)", () => {
    expect(paidExtendPreviewMinor(5000, 3)).toBe(15000);
    expect(paidExtendPreviewMinor(null, 3)).toBeNull();
    expect(paidExtendPreviewMinor(5000, 0)).toBeNull();
  });
});

describe("승인 대기 행 — 판정 표 버튼 · 같은 판정", () => {
  it("승인 받는 종류 × 승인 대기만 · 오래된 순 · 상세 주소 · 판정 표 버튼만(항상 켜진 버튼 없음)", () => {
    const rows = toApprovalRows(
      [
        row({ id: "r2" }),
        row({
          kind: "delivery_banner",
          group: "dipick_banner",
          id: "d1",
          advertiserClass: "store",
          currency: "cash",
          payStatus: "paid",
          domain: "delivery",
          at: "2026-12-01T01:00:00Z",
        }),
        row({ id: "live", status: "live" }),
        row({ kind: "trade_promotion", group: "promotion", id: "p" }),
        row({ kind: "popup_owner", group: "popup", id: "po", advertiserClass: "store", currency: "cash", at: "2026-12-01T03:00:00Z" }),
      ],
      new Map([["delivery_banner:d1", { lifecycle: "SUBMITTED", updatedAt: "2026-12-01T00:00:00Z" }]])
    );
    expect(rows.map((r) => `${r.kind}:${r.id}`)).toEqual(["delivery_banner:d1", "feed_member:r2", "popup_owner:po"]);
    expect(rows[0]!.detailHref).toBe("/admin/advertising/ads/delivery_banner/d1");
    expect(rows[0]!.version).toEqual({ lifecycle: "SUBMITTED", updatedAt: "2026-12-01T00:00:00Z" });
    expect(rows[0]!.money.reject).toBe("cash_refund_full");
    expect(rows[1]!.money.approve).toBe("point_capture");
    // 설계 v4 §5-2 순서: 주 버튼(승인) → 수정 요청 → 반려(위험 · 오른쪽)
    expect(rows[0]!.buttons.map((b) => [b.action, b.enabled])).toEqual([
      ["approve", true],
      ["request_changes", true],
      ["reject", true],
    ]);
    // 피드 배너 회원 신청 = 수정 요청 켜짐(반려 + 사유 앞 「수정 요청:」 · 보류 해제 돈 미리보기 · 2026-12-01) ·
    // 매장 팝업 신청 = 수정 요청 처리 없음 → 흐림 + 이유 (숨기지 않음)
    expect(rows[1]!.buttons.find((b) => b.action === "request_changes")).toMatchObject({ enabled: true, money: true });
    expect(rows[2]!.buttons.find((b) => b.action === "request_changes")).toMatchObject({
      enabled: false,
      reasonKey: "ads_console_reason_request_changes_unsupported",
    });
  });
  it("검토 요청된 운영 팝업·당겨서 새로고침 = 승인 대기 (원장 초안 → 검토 id 로만)", () => {
    const rows = applyPopupReviewPending(
      [
        row({ kind: "popup_admin", group: "popup", id: "pa", status: "draft", advertiserClass: "operator", currency: "free" }),
        row({ kind: "ptr", group: "ptr", id: "pt", status: "draft", advertiserClass: "operator", currency: "free" }),
        row({ kind: "popup_admin", group: "popup", id: "other", status: "draft", advertiserClass: "operator", currency: "free" }),
        row({ kind: "feed_admin", group: "feed_banner", id: "pa", status: "draft" }),
      ],
      new Set(["pa", "pt"])
    );
    expect(rows.map((r) => r.status)).toEqual(["pending", "pending", "draft", "draft"]);
    const q = toApprovalRows(rows);
    expect(q.map((r) => r.id)).toEqual(["pa", "pt"]);
    // 수정 요청 = 반려 + 사유 앞 「수정 요청:」 (캠페인 승인 상태에 수정 요청 값 없음 · 2026-12-01)
    expect(q[0]!.buttons.filter((b) => b.enabled).map((b) => b.action)).toEqual(["approve", "request_changes", "reject"]);
  });
  it("조치 몸통 = {kind,id,action,payload} · 배달 광고 판 포함 · 반려·수정 요청 사유 필수", () => {
    expect(approvalActionBody({ kind: "feed_member", id: "r" }, "reject", " 이미지 불량 ")).toEqual({
      kind: "feed_member",
      id: "r",
      action: "reject",
      payload: { reason: "이미지 불량", message: "이미지 불량" },
    });
    expect(approvalActionBody({ kind: "feed_member", id: "r" }, "approve", "")).toMatchObject({ payload: {} });
    expect(
      approvalActionBody({ kind: "delivery_banner", id: "d", version: { lifecycle: "SUBMITTED", updatedAt: "u" } }, "approve", "")
        .payload
    ).toEqual({ expectedLifecycle: "SUBMITTED", expectedUpdatedAt: "u" });
    expect(
      approvalActionBody({ kind: "delivery_banner", id: "d", version: { lifecycle: "SUBMITTED", updatedAt: "u" } }, "reject", "x")
        .payload
    ).toEqual({ reason: "x", message: "x", expectedLifecycle: "SUBMITTED", expectedUpdatedAt: "u" });
    expect(approvalReasonRequired("approve")).toBe(false);
    expect(approvalReasonRequired("reject")).toBe(true);
    expect(approvalReasonRequired("request_changes")).toBe(true);
  });
});

describe("결제·환불 내역 — 분류", () => {
  it("포인트 원장 종류", () => {
    const c = (entry_type: string, related_type = "feed_ad_request", related_id = "") =>
      classifyPointLedgerRow({ entry_type, related_type, related_id });
    expect(c("ad_hold")).toBe("hold");
    expect(c("ad_hold_release")).toBe("hold_release");
    expect(c("ad_purchase", "feed_ad_request", "capture:r")).toBe("deduct");
    expect(c("ad_purchase", "feed_ad_request", "renew:c:k")).toBe("paid_extend");
    expect(c("promotion_extend", "promotion_order", "o")).toBe("paid_extend");
    expect(c("ad_refund", "feed_ad_request", "feed-ad-end-refund:c")).toBe("partial_refund");
    expect(c("ad_refund", "feed_ad_request", "renew-refund:c:k")).toBe("refund");
    expect(c("refund", "promotion_order", "o")).toBe("partial_refund");
    expect(c("spend", "promotion_order", "o")).toBe("deduct");
    expect(c("spend", "point_charge", "x")).toBeNull();
    expect(c("charge", "point_charge", "x")).toBeNull();
  });
  it("종류 거름 문자열이 모두 있고 광고 기본 거름이 광고 종류를 담는다", () => {
    for (const t of AD_PAYMENT_TYPES) expect(pointTypeOrFilter(t).length).toBeGreaterThan(5);
    expect(POINT_AD_BASE_OR).toContain("ad_hold_release");
    expect(POINT_AD_BASE_OR).toContain("promotion_order");
    expect(pointTypeOrFilter("paid_extend")).toContain('related_id.like."renew:*"');
    expect(pointTypeOrFilter("deduct")).toContain('related_id.not.like."renew:*"');
  });
  it("Cash 원장 종류 · 보류·유료 연장 없음", () => {
    expect(classifyCashLedgerRow({ entry_kind: "AD_SPEND" })).toBe("deduct");
    expect(classifyCashLedgerRow({ entry_kind: "AD_REFUND", meta: { reason: "operator_end" } })).toBe("partial_refund");
    expect(classifyCashLedgerRow({ entry_kind: "AD_REFUND", meta: {} })).toBe("refund");
    expect(classifyCashLedgerRow({ entry_kind: "TOP_UP" })).toBeNull();
    expect(cashTypeHasRows("hold")).toBe(false);
    expect(cashTypeHasRows("paid_extend")).toBe(false);
    expect(cashTypeHasRows("deduct")).toBe(true);
  });
  it("광고 연결 키", () => {
    expect(pointAdRef({ related_type: "promotion_order", related_id: "hold:o1" })).toEqual({ by: "promotion_order", orderId: "o1" });
    expect(pointAdRef({ related_type: "promotion_order", related_id: "o2" })).toEqual({ by: "promotion_order", orderId: "o2" });
    expect(pointAdRef({ related_type: "feed_ad_request", related_id: "capture:r1" })).toEqual({ by: "feed_request", requestId: "r1" });
    expect(pointAdRef({ related_type: "feed_ad_request", related_id: "renew:c1:key" })).toEqual({ by: "feed_campaign", campaignId: "c1" });
    expect(pointAdRef({ related_type: "feed_ad_request", related_id: "release:h1" })).toMatchObject({ by: "hold", holdId: "h1" });
    expect(pointAdRef({ related_type: "trade_post_ad", related_id: "x" })).toBeNull();
    const app = "11111111-2222-3333-4444-555555555555";
    expect(cashAdRef({ entry_kind: "AD_SPEND", related_type: "banner", related_id: app })).toEqual({ productKind: "banner", applicationId: app });
    expect(
      cashAdRef({ entry_kind: "AD_REFUND", related_type: "delivery_ad_canonical_bc_fundings", related_id: "f", idempotency_key: `bc_refund:store_sponsored:${app}` })
    ).toEqual({ productKind: "store_sponsored", applicationId: app });
    expect(
      cashAdRef({ entry_kind: "AD_REFUND", related_type: "delivery_ad_canonical_bc_fundings", related_id: "f", meta: { campaign_id: app, product_kind: "banner" } })
    ).toEqual({ productKind: "banner", applicationId: app });
    expect(cashAdRef({ entry_kind: "AD_REFUND", related_type: "delivery_ad_canonical_bc_fundings", related_id: "f" })).toEqual({ fundingId: "f" });
    expect(cashProductKindToAdKind("platform_popup")).toBe("popup_owner");
    expect(cashProductKindToAdKind("partner")).toBeNull();
  });
  it("PHT 날짜 · 합치기 · 내역 주소", () => {
    expect(phtDayStartIso("2026-12-01")).toBe("2026-11-30T16:00:00.000Z");
    expect(phtDayStartIso("2026-12-01", 1)).toBe("2026-12-01T16:00:00.000Z");
    expect(phtDayStartIso("bad")).toBeNull();
    const r = (id: string, at: string) => ({ id, at }) as AdPaymentRow;
    expect(mergeAdPaymentRows([r("p:1", "2026-01-01"), r("p:2", "2026-01-03")], [r("c:1", "2026-01-02")]).map((x) => x.id)).toEqual([
      "p:2",
      "c:1",
      "p:1",
    ]);
    expect(adPaymentSubjectHref({ subjectType: "member", subjectId: "u" })).toBe("/admin/points/ledger?q=u");
    expect(adPaymentSubjectHref({ subjectType: "store", subjectId: "s" })).toBe("/admin/finance/transactions?wallet=CASH&storeId=s");
  });
});

/** 가짜 Supabase — 호출 기록 + 표별 응답 */
function fakeSb(tables: Record<string, { rows: Record<string, unknown>[]; count?: number }>) {
  const calls: Array<{ table: string; ops: Array<[string, unknown[]]> }> = [];
  const sb = {
    from(table: string) {
      const rec = { table, ops: [] as Array<[string, unknown[]]> };
      calls.push(rec);
      const res = tables[table] ?? { rows: [] };
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "or", "in", "eq", "gte", "lt", "order", "range", "filter"]) {
        builder[op] = (...args: unknown[]) => {
          rec.ops.push([op, args]);
          return builder;
        };
      }
      builder.then = (ok: (v: unknown) => unknown) => ok({ data: res.rows, error: null, count: res.count ?? res.rows.length });
      return builder;
    },
  };
  return { sb: sb as never, calls };
}

describe("결제·환불 내역 — 서버 페이지", () => {
  it("두 원장을 서버 건수로 세고 시각순으로 합쳐 한 페이지 · 광고·이름 연결", async () => {
    const uid = "aaaaaaaa-0000-0000-0000-000000000001";
    const sid = "bbbbbbbb-0000-0000-0000-000000000001";
    const order = "cccccccc-0000-0000-0000-000000000001";
    const app = "dddddddd-0000-0000-0000-000000000001";
    const { sb, calls } = fakeSb({
      point_ledger: {
        rows: [
          { id: "p1", user_id: uid, entry_type: "ad_hold", amount: -500, related_type: "promotion_order", related_id: `hold:${order}`, created_at: "2026-12-01T03:00:00Z" },
          { id: "p2", user_id: uid, entry_type: "ad_charge", amount: -100, related_type: "trade_post_ad", related_id: "x", created_at: "2026-12-01T01:00:00Z" },
        ],
        count: 7,
      },
      business_cash_ledger: {
        rows: [
          { id: "c1", store_id: sid, entry_kind: "AD_SPEND", direction: "debit", amount_minor: 150000, related_type: "banner", related_id: app, idempotency_key: null, meta: {}, created_at: "2026-12-01T02:00:00Z" },
        ],
        count: 3,
      },
      point_promotion_orders: { rows: [{ id: order, domain: "community" }] },
      profiles: { rows: [{ id: uid, nickname: "Kim" }] },
      stores: { rows: [{ id: sid, store_name: "Store A" }] },
    });
    const page = await loadAdPaymentsPage(sb, { currency: "all", type: null, from: "2026-12-01", to: null, limit: 2, offset: 0 });
    expect(page.total).toBe(10);
    expect(page.pointTotal).toBe(7);
    expect(page.cashTotal).toBe(3);
    expect(page.rows.map((r) => r.id)).toEqual(["p:p1", "c:c1"]);
    expect(page.rows[0]).toMatchObject({ type: "hold", adKind: "community_promotion", adId: order, subjectName: "Kim", signedAmount: -500 });
    expect(page.rows[1]).toMatchObject({ type: "deduct", adKind: "delivery_banner", adId: app, subjectName: "Store A", signedAmount: -150000 });
    const pl = calls.find((c) => c.table === "point_ledger")!;
    expect(pl.ops.find(([op]) => op === "select")?.[1][1]).toEqual({ count: "exact" });
    expect(pl.ops.some(([op, a]) => op === "gte" && a[1] === "2026-11-30T16:00:00.000Z")).toBe(true);
    expect(pl.ops.some(([op, a]) => op === "range" && a[0] === 0 && a[1] === 1)).toBe(true);
  });
  it("Cash 만 · 보류 거름이면 Cash 원장을 읽지 않는다", async () => {
    const { sb, calls } = fakeSb({});
    const page = await loadAdPaymentsPage(sb, { currency: "cash", type: "hold", from: null, to: null, limit: 20, offset: 0 });
    expect(page.total).toBe(0);
    expect(calls.some((c) => c.table === "business_cash_ledger" || c.table === "point_ledger")).toBe(false);
  });
});

describe("상품·가격", () => {
  const promo = [{ id: "m1", domain: "trade", durationDays: 3, pointCost: 250, isActive: true, revision: 4, updatedAt: "u" }];
  const feed = [
    { id: "f1", domain: "community", durationDays: 7, pointCost: 1500, sortOrder: 1, active: false, updatedAt: "t1", communityScope: "all" as const },
  ];
  it("포인트 탭 = 상위노출(즉시 차감) + 피드 배너(승인 때 차감) · DB 값 그대로", () => {
    const rows = pointProductRows({ memberPromotion: promo, feed });
    expect(rows.map((r) => [r.name, r.payTiming, r.amount, r.active])).toEqual([
      ["promotion", "instant", 250, true],
      ["feed_banner_all", "on_approval", 1500, false],
    ]);
  });
  it("Cash 탭 = DIPICK 패키지(연장 최대 = 연장 정책) + Partner(월정액 수정 · 2026-12-01) + 매장 팝업(updated_at 있으면 수정)", () => {
    const rows = cashProductRows({
      packages: [
        { id: "k1", productKind: "banner", inventoryKey: "STORES_HOME_HERO", durationDays: 7, priceAmountMinor: 150000, enabled: true, displayOrder: 1, updatedAt: "x" },
        { id: "k2", productKind: "partner", inventoryKey: "", durationDays: 30, priceAmountMinor: 1, enabled: true, displayOrder: 1 },
      ],
      extension: { extensionEnabled: true, additionalDayPriceMinor: 100, minimumExtensionDays: 1, maximumExtensionDays: 30 },
      partner: { enabled: true, monthlyFeeMinor: 99900, acceptingNewMembers: true },
      popupPackages: [{ id: "pp", code: "POPUP_7D", name: "n", priceMinor: 500000, durationDays: 7, isActive: false, sortOrder: 10, updatedAt: "u1" }],
    });
    expect(rows.map((r) => [r.source, r.editable, r.extendMaxDays])).toEqual([
      ["delivery_package", true, 30],
      ["partner", true, null],
      ["popup_package", true, null],
    ]);
  });
  it("저장 = 쓰기 API (동시 저장 값 포함) · 매장 팝업 상품 = 새 RPC 경로", () => {
    const [p, f] = pointProductRows({ memberPromotion: promo, feed });
    expect(productSaveRequest(p!, { durationDays: 3, amount: 300, active: true, reason: " r " })).toEqual({
      url: "/api/admin/member-promotion-products",
      method: "PATCH",
      body: { id: "m1", expectedRevision: 4, pointCost: 300, durationDays: 3, isActive: true, reason: "r" },
    });
    expect(productSaveRequest(f!, { durationDays: 7, amount: 1500, active: true, reason: "r" })?.body).toMatchObject({
      id: "f1",
      expectedUpdatedAt: "t1",
    });
    const [pkg, , pop] = cashProductRows({
      packages: [{ id: "k1", productKind: "banner", inventoryKey: "STORES_HOME_HERO", durationDays: 7, priceAmountMinor: 1, enabled: true, displayOrder: 1, updatedAt: "x" }],
      extension: null,
      partner: { enabled: true, monthlyFeeMinor: 1, acceptingNewMembers: true },
      popupPackages: [{ id: "pp", code: "c", name: "n", priceMinor: 1, durationDays: 7, isActive: true, sortOrder: 0, updatedAt: "u2" }],
    });
    expect(productSaveRequest(pkg!, { durationDays: 7, amount: 150000, active: false, reason: "r" })?.body).toMatchObject({
      op: "update_package",
      packageId: "k1",
      priceAmountMinor: 150000,
      expectedUpdatedAt: "x",
    });
    expect(productSaveRequest(pop!, { durationDays: 7, amount: 1, active: true, reason: "r" })).toEqual({
      url: "/api/admin/ads-console/popup-packages",
      method: "PATCH",
      body: { id: "pp", expectedUpdatedAt: "u2", priceMinor: 1, durationDays: 7, isActive: true, reason: "r" },
    });
    expect(
      extensionSaveRequest(
        { extensionEnabled: true, additionalDayPriceMinor: 100, minimumExtensionDays: 1, maximumExtensionDays: 30 },
        { maximumExtensionDays: 14, extensionEnabled: true, reason: "r" }
      ).body
    ).toMatchObject({ op: "update_extension", maximumExtensionDays: 14, additionalDayPriceMinor: 100, minimumExtensionDays: 1 });
  });
  it("금액 입력 — 포인트 정수 · Cash 페소 → minor", () => {
    expect(parseProductAmountInput("point", "1,500")).toBe(1500);
    expect(parseProductAmountInput("point", "1.5")).toBeNull();
    expect(parseProductAmountInput("cash", "1500.5")).toBeNull();
    expect(parseProductAmountInput("cash", "1,500")).toBe(150_000);
    expect(parseProductAmountInput("cash", "abc")).toBeNull();
    expect(productAmountInputValue("cash", 150_000)).toBe("1500");
    expect(productAmountInputValue("point", null)).toBe("");
  });
});

describe("광고 등록", () => {
  it("종류 9개 · 옛 domain 쿼리 (소개 글 작성 없음 — Owner 2026-12-01 「배너에 소개 글 필요 없음」)", () => {
    expect(ADS_NEW_KINDS).toHaveLength(9);
    expect(isAdsNewKind("ptr")).toBe(true);
    expect(isAdsNewKind("boost")).toBe(false);
    expect(adsNewKindFromLegacyDomain("community")).toBe("feed_community");
    expect(adsNewKindFromLegacyDomain("delivery")).toBe("delivery_banner");
    expect(adsNewKindFromLegacyDomain("x")).toBeNull();
  });
});

describe("화면 · 라우트 구조", () => {
  const pages: Record<string, string> = {
    "app/admin/advertising/approvals/page.tsx": "AdsConsoleApprovalsView",
    "app/admin/advertising/new/page.tsx": "AdsConsoleNewHub",
    // 옛 종류 주소 → 자리 먼저 등록 폼으로 넘김 (설계 v4 §6-5)
    "app/admin/advertising/new/[kind]/page.tsx": "adsFormSpotFromLegacySlug",
    "app/admin/advertising/products/page.tsx": "AdsConsoleProductsView",
    "app/admin/advertising/placements/page.tsx": "AdsConsolePlacementsView",
    "app/admin/advertising/payments/page.tsx": "AdsConsolePaymentsView",
    "app/admin/advertising/charges/page.tsx": "AdsConsoleChargesView",
    "app/admin/advertising/history/page.tsx": "AdminAdsHistoryLedgerView",
  };
  it.each(Object.entries(pages))("%s → %s", (p, comp) => {
    expect(existsSync(resolve(ROOT, p))).toBe(true);
    expect(read(p)).toContain(comp);
  });
  const clientFiles = [
    "components/admin/ads-console/approvals/AdsConsoleApprovalsView.tsx",
    "components/admin/ads-console/new/AdsConsoleNewHub.tsx",
    "components/admin/ads-console/form/AdsForm.tsx",
    "components/admin/ads-console/form/AdsSpotPicker.tsx",
    "components/admin/ads-console/form/AdsConsoleEditPanel.tsx",
    "components/admin/ads-console/products/AdsConsoleProductsView.tsx",
    "components/admin/ads-console/placements/AdsConsolePlacementsView.tsx",
    "components/admin/ads-console/payments/AdsConsolePaymentsView.tsx",
    "components/admin/ads-console/charges/AdsConsoleChargesView.tsx",
  ];
  it.each(clientFiles)("%s — use client · 서버 전용 모듈 import 없음 · 날 <button> 없음 · 한글 문자열 없음", (f) => {
    const src = read(f);
    expect(src.startsWith('"use client"')).toBe(true);
    expect(src).not.toMatch(/-server"|next\/server|service-role|lib\/audit|web-push|try-supabase-server/);
    expect(src).not.toMatch(/<button[\s>]/);
    const code = src
      .split("\n")
      .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
      .join("\n");
    expect(code).not.toMatch(/["'`][^"'`\n]*[가-힣][^"'`\n]*["'`]/);
    expect(code).not.toMatch(/>[^<{]*[가-힣][^<]*</);
  });
  it("승인 대기 조치는 통합 조치 API 하나 · 읽기는 승인 대기 API(광고 현황과 같은 판정) · 버튼은 판정 표에서만", () => {
    const src = read("components/admin/ads-console/approvals/AdsConsoleApprovalsView.tsx");
    expect(src).toContain('"/api/admin/ads-console/action"');
    expect(src).toContain("/api/admin/ads-console/approvals");
    expect(src).toContain("row.buttons.map");
    expect(src).not.toMatch(/\(\["approve", "reject", "request_changes"\] as const\)\.map/);
    const list = read("app/api/admin/ads-console/list/route.ts");
    expect(list).toContain("loadActiveAdsConsoleRows");
    expect(read("lib/admin/ads-console/list-model.ts")).toContain("isAdsConsoleAwaitingApproval(r)");
  });
  it("광고 상세 주소 함수 하나 (kinds.ts) · 돈 표시 함수 하나 (display.ts) · 광고주 구분 함수 하나 (kinds.ts)", () => {
    expect(existsSync(resolve(ROOT, "lib/admin/ads-console/c2/ad-money.ts"))).toBe(false);
    expect(read("lib/admin/ads-console/c2/approval-rows.ts")).not.toMatch(/function adsConsoleDetailHref|function advertiserClassOf/);
    expect(read("lib/ads/sanctions/sanction-contract.ts")).not.toContain("adsConsoleItemHref");
    for (const f of clientFiles) expect(read(f)).not.toMatch(/formatAdMoney|c2\/ad-money/);
  });
  it("결제·환불 API 는 읽기 전용 (insert·update·delete·rpc 없음) · 권한 ads", () => {
    const src = read("app/api/admin/ads-console/payments/route.ts") + read("lib/admin/ads-console/c2/payments-server.ts");
    expect(src).not.toMatch(/\.(insert|update|upsert|delete|rpc)\(/);
    expect(src).toContain('requireAdminPermission("ads")');
  });
});
