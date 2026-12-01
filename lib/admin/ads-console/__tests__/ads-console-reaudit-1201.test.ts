/**
 * 광고 콘솔 독립 재감사 결함 (2026-12-01) — 미결제 승인 · 감사 기록 이름 · 보류 해제 연결 · 승인 대기 읽기 ·
 * 409 이유 · 승인 대기 광고주 구분 · 이벤트 INLINE 상태 거름 · 제재 화면 종류/구분.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { translate } from "@/lib/i18n/messages";
import {
  adsConsoleActionAllowed,
  adsConsoleApprovalFundingMissing,
  resolveAdsConsoleButtons,
} from "@/lib/admin/ads-console/action-matrix";
import { approvalMoneyLine, approvalMoneyPreview } from "@/lib/admin/ads-console/money-preview";
import {
  ADS_CONSOLE_APPROVAL_KINDS,
  ADS_CONSOLE_APPROVAL_QUEUE_OR,
  ADS_CONSOLE_AUDIT_TARGET_TYPES,
  combineLedgerOrFilters,
  ledgerStatusOrFilter,
  loadAdsConsoleRows,
} from "@/lib/admin/ads-console/server/load-ads-console";
import { loadApprovalQueue } from "@/lib/admin/ads-console/server/approval-queue";
import {
  adsConsoleApprovalsHref,
  filterApprovalRows,
  parseApprovalFilterParams,
  toApprovalRows,
} from "@/lib/admin/ads-console/c2/approval-rows";
import { pointAdRef, pointAdRefOfHold } from "@/lib/admin/ads-console/c2/payments-model";
import { loadAdPaymentsPage } from "@/lib/admin/ads-console/c2/payments-server";
import { adsConsoleActionFailureOf } from "@/lib/admin/ads-console/display";
import { adsConsoleFeedCampaignIdentity } from "@/lib/admin/ads-console/kinds";
import { adsConsoleRowFromLedger, filterAdsConsoleRows } from "@/lib/admin/ads-console/list-model";
import { ADMIN_DELIVERY_AD_PRODUCTS } from "@/lib/stores/advertising/admin-delivery-ad-contract";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const tKo = (k: string, v?: Record<string, string | number>) => translate("ko", k as never, v);

/** 가짜 Supabase — rpc·표 호출 기록 */
function fakeSb(handlers: {
  rpc?: (name: string) => unknown[];
  table?: (name: string) => unknown[];
}) {
  const calls: Array<{ kind: "rpc" | "from"; name: string; ops: Array<[string, unknown[]]> }> = [];
  const chain = (rec: (typeof calls)[number], rows: () => unknown[]) => {
    const b: Record<string, unknown> = {};
    for (const op of ["select", "eq", "in", "or", "order", "limit", "range", "not", "gte", "lt", "is", "maybeSingle"]) {
      b[op] = (...a: unknown[]) => {
        rec.ops.push([op, a]);
        return b;
      };
    }
    b.then = (ok: (v: unknown) => unknown) => ok({ data: rows(), error: null, count: rows().length });
    return b;
  };
  const sb = {
    rpc(name: string) {
      const rec = { kind: "rpc" as const, name, ops: [] as Array<[string, unknown[]]> };
      calls.push(rec);
      return chain(rec, () => handlers.rpc?.(name) ?? []);
    },
    from(name: string) {
      const rec = { kind: "from" as const, name, ops: [] as Array<[string, unknown[]]> };
      calls.push(rec);
      return chain(rec, () => handlers.table?.(name) ?? []);
    },
  };
  return { sb: sb as never, calls };
}

function ledgerRow(over: Record<string, unknown>): Record<string, unknown> {
  return {
    family: "delivery",
    source_id: "11111111-1111-1111-1111-111111111111",
    kind: "delivery_banner",
    ledger_domain: "delivery",
    status_tab: "pending",
    advertiser_type: "store",
    advertiser_id: "22222222-2222-2222-2222-222222222222",
    pay_currency: "BUSINESS_CASH",
    pay_amount: 150000,
    pay_status: "unpaid",
    deleted: false,
    at: "2026-12-01T00:00:00Z",
    ...over,
  };
}

describe("1. Cash 미결제 승인 — 승인 때 차감 없음 · 결제 확보 전 승인 불가", () => {
  it("돈 줄 = 「결제 확보 전 — 승인할 수 없습니다」 (예전 「승인하면 ₱ 차감」 아님)", () => {
    const m = approvalMoneyPreview({ currency: "cash", payAmount: 150000, payStatus: "unpaid" });
    expect(approvalMoneyLine(m, "approve", tKo, "ko")).toBe("결제 확보 전 — 승인할 수 없습니다 (돈 움직임 없음)");
    expect(translate("en", "ads_console_c2_money_approve_funding_required" as never)).toBe(
      "Payment not secured — can't approve (no money moves)"
    );
  });
  it("DIPICK 배너·매장 홍보·매장 팝업 미결제 → 승인 흐림 + 이유 · 조치 API 도 거부 · 반려는 켜짐", () => {
    for (const kind of ["delivery_banner", "delivery_sponsored", "popup_owner"] as const) {
      const input = { kind, status: "pending" as const, advertiserClass: "store" as const, payStatus: "unpaid" };
      const approve = resolveAdsConsoleButtons(input).find((b) => b.action === "approve")!;
      expect(approve).toMatchObject({ enabled: false, reasonKey: "ads_console_reason_funding_not_secured" });
      expect(resolveAdsConsoleButtons(input).find((b) => b.action === "reject")?.enabled).toBe(true);
      expect(adsConsoleActionAllowed(input, "approve")).toEqual({ ok: false, reasonKey: "ads_console_reason_funding_not_secured" });
    }
    expect(tKo("ads_console_reason_funding_not_secured")).toBe("결제 확보 전 — 승인할 수 없습니다");
  });
  it("결제됨·운영 광고·포인트 광고는 승인 켜짐", () => {
    expect(adsConsoleApprovalFundingMissing({ kind: "delivery_banner", advertiserClass: "store", payStatus: "paid" })).toBe(false);
    expect(adsConsoleApprovalFundingMissing({ kind: "delivery_banner", advertiserClass: "operator", payStatus: "unpaid" })).toBe(false);
    expect(adsConsoleApprovalFundingMissing({ kind: "feed_member", advertiserClass: "member", payStatus: "unpaid" })).toBe(false);
    expect(
      resolveAdsConsoleButtons({ kind: "delivery_banner", status: "pending", advertiserClass: "store", payStatus: "paid" }).find(
        (b) => b.action === "approve"
      )?.enabled
    ).toBe(true);
  });
  it("승인 대기 목록 행도 같은 판정 (흐린 승인 + 이유)", () => {
    const row = adsConsoleRowFromLedger(ledgerRow({}))!;
    const [a] = toApprovalRows([row]);
    expect(a.money.approve).toBe("funding_required");
    expect(a.buttons.find((b) => b.action === "approve")).toMatchObject({ enabled: false });
  });
  it("처리 함수 근거 — 배달 광고 funding_required · 매장 팝업 payment_not_funded (원문 확인)", () => {
    expect(read("supabase/migrations/20270604140000_stage3_3d1_ads_lifecycle_period_snapshot.sql")).toContain(
      "'error', 'funding_required'"
    );
    const popup = read("lib/platform-popup/owner-request-approve.ts");
    expect(popup).toContain('request.paymentStatus !== "funded"');
    expect(popup).toContain('"payment_not_funded"');
  });
});

describe("2. 감사 기록 이름 — 조치 API 가 부르는 처리기의 기록 이름 전부", () => {
  /** 조치 API(dispatch-ads-console-action.ts)가 부르는 처리기 원문 → 기록 이름(targetType·target_type 글자) */
  const WRITERS = [
    "lib/admin/ads-console/server/dispatch-ads-console-action.ts",
    // 홈 배너·이벤트 배너(상단) 일시중지·재개·종료 (구현자 Y 2026-12-01)
    "lib/admin/ads-console/server/operator-banner-actions.ts",
    "app/api/admin/advertising-workspace/action/route.ts",
    "lib/admin/advertising-workspace/feed-ad-admin-actions.ts",
    "lib/admin/community-admin/community-promotion-order-action.ts",
    "lib/ads/admin-reject-feed-ad-request.ts",
    "lib/platform-popup/admin-transitions.ts",
    "lib/platform-popup/admin-campaign-writer.ts",
    "lib/platform-popup/owner-request-approve.ts",
    "app/api/admin/banners/[id]/route.ts",
    "app/api/admin/launch-intro/pool/[creativeId]/route.ts",
  ];
  const literalTypes = (src: string) =>
    [...src.matchAll(/(?:targetType|target_type)\s*:\s*"([^"]+)"/g)].map((m) => m[1]!);

  it("처리기 원문의 기록 이름이 모두 이력 읽기 목록에 있다", () => {
    const missing: string[] = [];
    for (const f of WRITERS) {
      const types = literalTypes(read(f));
      expect(types.length, f).toBeGreaterThan(0);
      for (const t of types) if (!ADS_CONSOLE_AUDIT_TARGET_TYPES.includes(t)) missing.push(`${f}: ${t}`);
    }
    expect(missing).toEqual([]);
  });
  it("틀 이름(`delivery_ad_${product}` · `advertising:${family}` · `ad:${kind}`)도 포함", () => {
    for (const p of ADMIN_DELIVERY_AD_PRODUCTS) expect(ADS_CONSOLE_AUDIT_TARGET_TYPES).toContain(`delivery_ad_${p}`);
    expect(ADS_CONSOLE_AUDIT_TARGET_TYPES).toContain("advertising:feed_banner");
    expect(ADS_CONSOLE_AUDIT_TARGET_TYPES).toContain("ad:popup_owner");
    expect(ADS_CONSOLE_AUDIT_TARGET_TYPES).toContain("ad:intro");
  });
  it("내정보 배너·인트로 (빠졌던 3개)", () => {
    for (const t of ["admin_banner", "launch_intro_creative", "launch_intro"]) expect(ADS_CONSOLE_AUDIT_TARGET_TYPES).toContain(t);
  });
  it("마이그레이션 광고 함수의 기록 이름도 포함 (피드 배너·상위노출)", () => {
    for (const t of ["feed_ad_request", "feed_ad_campaign", "community_promotion_order", "trade_promotion_order"]) {
      expect(ADS_CONSOLE_AUDIT_TARGET_TYPES).toContain(t);
    }
  });
});

describe("3. 보류 해제·보상(release:/compensate:) = 보류 표 id", () => {
  it("모델: 보류 표 id 로 표시 → 보류 표에서 신청·주문 id 로 푼다", () => {
    expect(pointAdRef({ related_type: "promotion_order", related_id: "release:h2" })).toEqual({
      by: "hold",
      holdId: "h2",
      relatedType: "promotion_order",
    });
    const feed = new Map([["h1", "req-1"]]);
    const promo = new Map([["h2", "ord-2"]]);
    expect(pointAdRefOfHold({ holdId: "h1", relatedType: "feed_ad_request" }, feed, promo)).toEqual({ by: "feed_request", requestId: "req-1" });
    expect(pointAdRefOfHold({ holdId: "h2", relatedType: "promotion_order" }, feed, promo)).toEqual({ by: "promotion_order", orderId: "ord-2" });
    expect(pointAdRefOfHold({ holdId: "h2", relatedType: "feed_ad_request" }, feed, promo)).toBeNull();
  });
  it("서버: 포인트 원장이 아니라 feed_ad_point_holds·promotion_point_holds 를 읽어 광고에 연결", async () => {
    const uid = "aaaaaaaa-0000-0000-0000-000000000001";
    const feedHold = "eeeeeeee-0000-0000-0000-000000000001";
    const promoHold = "eeeeeeee-0000-0000-0000-000000000002";
    const req = "ffffffff-0000-0000-0000-000000000001";
    const order = "cccccccc-0000-0000-0000-000000000001";
    const { sb, calls } = fakeSb({
      table: (name) => {
        if (name === "point_ledger")
          return [
            { id: "p1", user_id: uid, entry_type: "ad_hold_release", amount: 750, related_type: "feed_ad_request", related_id: `release:${feedHold}`, created_at: "2026-12-01T03:00:00Z" },
            { id: "p2", user_id: uid, entry_type: "ad_hold_release", amount: 250, related_type: "promotion_order", related_id: `release:${promoHold}`, created_at: "2026-12-01T02:00:00Z" },
          ];
        if (name === "feed_ad_point_holds") return [{ id: feedHold, request_id: req }];
        if (name === "promotion_point_holds") return [{ id: promoHold, promotion_order_id: order }];
        if (name === "point_promotion_orders") return [{ id: order, domain: "trade" }];
        return [];
      },
    });
    const page = await loadAdPaymentsPage(sb, { currency: "point", type: null, from: null, to: null, limit: 20, offset: 0 });
    expect(page.rows.map((r) => [r.adKind, r.adId])).toEqual([
      ["feed_member", req],
      ["trade_promotion", order],
    ]);
    // 보류 해제 연결에 포인트 원장 id 조회(예전 잘못된 경로)를 쓰지 않는다
    const ledgerReads = calls.filter((c) => c.name === "point_ledger");
    expect(ledgerReads).toHaveLength(1);
    expect(calls.find((c) => c.name === "feed_ad_point_holds")?.ops.find(([op]) => op === "in")?.[1]).toEqual(["id", [feedHold]]);
    expect(calls.find((c) => c.name === "promotion_point_holds")?.ops.find(([op]) => op === "in")?.[1]).toEqual(["id", [promoHold]]);
  });
});

describe("4. 승인 대기 = 승인 대기 후보 행만 읽는다 (잘림 없음) · 그래도 넘으면 공통 안내", () => {
  it("원장 읽기에 승인 종류·승인 대기 조건을 건다 · 홈 배너는 읽지 않는다", async () => {
    const { sb, calls } = fakeSb({ rpc: () => [ledgerRow({})] });
    const out = await loadAdsConsoleRows(sb, {}, { approvalQueue: true });
    expect(out.rows).toHaveLength(1);
    const rpc = calls.find((c) => c.kind === "rpc")!;
    expect(rpc.ops.find(([op]) => op === "in")?.[1]).toEqual(["kind", [...ADS_CONSOLE_APPROVAL_KINDS]]);
    expect(rpc.ops.filter(([op]) => op === "or").map(([, a]) => a[0])).toEqual([ADS_CONSOLE_APPROVAL_QUEUE_OR]);
    expect(ADS_CONSOLE_APPROVAL_KINDS).toEqual(
      expect.arrayContaining(["feed_member", "delivery_banner", "delivery_sponsored", "popup_admin", "popup_owner", "ptr"])
    );
    expect(ADS_CONSOLE_APPROVAL_KINDS).not.toContain("trade_promotion");
  });
  it("loadApprovalQueue 가 이 좁은 읽기를 쓰고 truncated 를 넘긴다", async () => {
    const { sb, calls } = fakeSb({ rpc: () => [ledgerRow({})] });
    const q = await loadApprovalQueue(sb, "ko");
    expect(q.rows).toHaveLength(1);
    expect(q.truncated).toBe(false);
    const rpc = calls.find((c) => c.kind === "rpc")!;
    expect(rpc.ops.some(([op, a]) => op === "or" && a[0] === ADS_CONSOLE_APPROVAL_QUEUE_OR)).toBe(true);
  });
  it("화면: truncated 면 공통 안내 문구 (ads_console_truncated)", () => {
    const src = read("components/admin/ads-console/approvals/AdsConsoleApprovalsView.tsx");
    expect(src).toContain('t("ads_console_truncated")');
    expect(src).toContain("setTruncated(j.truncated === true)");
  });
});

describe("5. 상세 조치 409 action_not_allowed → 이유 문구 + 다시 읽기", () => {
  it("이유 키를 돌려주고 다시 읽기 표시", () => {
    expect(adsConsoleActionFailureOf(409, { ok: false, error: "action_not_allowed", reasonKey: "ads_console_reason_funding_not_secured" })).toEqual({
      code: "action_not_allowed",
      reasonKey: "ads_console_reason_funding_not_secured",
      reload: true,
    });
    expect(adsConsoleActionFailureOf(500, { error: "x" })).toEqual({ code: "x", reasonKey: null, reload: false });
    expect(adsConsoleActionFailureOf(409, { error: "stale_version" })).toMatchObject({ reasonKey: null, reload: true });
  });
  it("상세 화면이 이유 문구를 보이고 load() 를 부른다 · 결과 띠가 번역 문구를 받는다", () => {
    const src = read("components/admin/ads-console/AdsConsoleDetailPage.tsx");
    expect(src).toContain("adsConsoleActionFailureOf(r.status, r.body)");
    expect(src).toContain("message: t(fail.reasonKey)");
    expect(src).toContain("if (fail.reload) await load();");
    expect(read("components/admin/ui/AdminStateViews.tsx")).toContain("result.message ?? adminOperatorErrorMessage(result.code, ko)");
  });
});

describe("6. 승인 대기 광고주 구분 거름 (?class=)", () => {
  const rows = [
    { group: "feed_banner", domain: "trade", kind: "feed_member", advertiserClass: "member" },
    { group: "dipick_banner", domain: "delivery", kind: "delivery_banner", advertiserClass: "store" },
    { group: "popup", domain: "common", kind: "popup_admin", advertiserClass: "operator" },
  ] as const;
  it("광고 현황 칸 링크가 고른 구분을 넘긴다", () => {
    expect(adsConsoleApprovalsHref("store")).toBe("/admin/advertising/approvals?class=store");
    expect(adsConsoleApprovalsHref(null)).toBe("/admin/advertising/approvals");
    expect(read("components/admin/ads-console/AdsConsoleOverviewPage.tsx")).toContain("href={adsConsoleApprovalsHref(cls)}");
  });
  it("주소 ?class= 를 읽어 거른다 (잘못된 값은 무시)", () => {
    const get = (q: string) => (k: string) => new URLSearchParams(q).get(k);
    expect(parseApprovalFilterParams(get("class=store")).advertiserClass).toBe("store");
    expect(parseApprovalFilterParams(get("class=bad")).advertiserClass).toBeNull();
    const f = { group: null, domain: null, kind: null };
    expect(filterApprovalRows(rows, { ...f, advertiserClass: "member" }).map((r) => r.kind)).toEqual(["feed_member"]);
    expect(filterApprovalRows(rows, { ...f, advertiserClass: "operator" }).map((r) => r.kind)).toEqual(["popup_admin"]);
    expect(filterApprovalRows(rows, { ...f, advertiserClass: null })).toHaveLength(3);
  });
  it("승인 대기 화면에 광고주 거름 칸", () => {
    const src = read("components/admin/ads-console/approvals/AdsConsoleApprovalsView.tsx");
    expect(src).toContain("onChange={(v) => setParams({ class: v })}");
    expect(src).toContain("options={ADS_CONSOLE_ADVERTISER_CLASSES}");
  });
});

describe("7. 이벤트 INLINE 피드 배너 — 전체 원장(live) · 한 건(ended) 상태 거름 일치", () => {
  const ev = { kind: "feed_event", family: "feed_campaign", ledger_domain: "trade", advertiser_type: "event", pay_currency: "NONE", pay_status: "none" };
  it("종료 거름 = 종료 탭 + 삭제 안 된 feed_event (원장 탭과 상관없이)", () => {
    expect(ledgerStatusOrFilter("ended")).toBe("status_tab.in.(ended),and(kind.eq.feed_event,deleted.eq.false)");
    expect(ledgerStatusOrFilter("live")).toBe("status_tab.in.(live,waiting)");
    expect(ledgerStatusOrFilter(null)).toBeNull();
  });
  it("종료 거름 원장 읽기에 그 조건 · live 로 온 feed_event 가 종료 결과에 들어간다", async () => {
    const { sb, calls } = fakeSb({ rpc: () => [ledgerRow({ ...ev, status_tab: "live" })] });
    const out = await loadAdsConsoleRows(sb, { status: "ended" });
    expect(out.rows.map((r) => r.status)).toEqual(["ended"]);
    expect(filterAdsConsoleRows(out.rows, { status: "ended" })).toHaveLength(1);
    const rpc = calls.find((c) => c.kind === "rpc")!;
    expect(rpc.ops.find(([op]) => op === "or")?.[1][0]).toBe(ledgerStatusOrFilter("ended"));
  });
  it("노출 중 거름 = feed_event 제외 (원장이 live 로 줘도)", async () => {
    const { sb } = fakeSb({ rpc: () => [ledgerRow({ ...ev, status_tab: "live" }), ledgerRow({ status_tab: "live", pay_status: "paid" })] });
    const out = await loadAdsConsoleRows(sb, { status: "live" });
    expect(out.rows.map((r) => r.kind)).toEqual(["delivery_banner"]);
  });
  it("or 조건 여러 개 = 하나의 or 매개변수", () => {
    expect(combineLedgerOrFilters([])).toBeNull();
    expect(combineLedgerOrFilters(["a.eq.1"])).toBe("a.eq.1");
    expect(combineLedgerOrFilters(["a.eq.1,b.eq.2", "c.eq.3"])).toBe("and(or(a.eq.1,b.eq.2),or(c.eq.3))");
  });
});

describe("8. 결제·환불 · 승인 대기 화면 — 늦은 응답 무시 (AbortController)", () => {
  for (const f of [
    "components/admin/ads-console/payments/AdsConsolePaymentsView.tsx",
    "components/admin/ads-console/approvals/AdsConsoleApprovalsView.tsx",
  ]) {
    it(f, () => {
      const src = read(f);
      expect(src).toContain("inflightRef.current?.abort()");
      expect(src).toContain("signal: ctrl.signal");
      expect(src).toContain("if (ctrl.signal.aborted) return;");
      expect(src).toContain("useEffect(() => () => inflightRef.current?.abort(), [])");
    });
  }
});

describe("9. 제재 화면 종류·구분 = 원장(광고 상세)과 같은 규칙", () => {
  const cid = "c1";
  it("신청 기록 있음 = feed_member · 신청 id · 회원 광고", () => {
    expect(adsConsoleFeedCampaignIdentity({ campaignId: cid, existingRequestId: "r1", eventLinked: true, source: "ADMIN" })).toEqual({
      kind: "feed_member",
      adId: "r1",
      advertiserClass: "member",
    });
  });
  it("이벤트 연결 = feed_event · 운영 광고", () => {
    expect(adsConsoleFeedCampaignIdentity({ campaignId: cid, existingRequestId: null, eventLinked: true, source: "MEMBER_REQUESTED" })).toEqual({
      kind: "feed_event",
      adId: cid,
      advertiserClass: "operator",
    });
  });
  it("신청 기록 없는 회원 캠페인 = feed_member · 캠페인 id · 회원 광고 (예전 제재 화면: 운영 광고로 잘못 보임)", () => {
    expect(adsConsoleFeedCampaignIdentity({ campaignId: cid, existingRequestId: null, eventLinked: false, source: "member_requested" })).toEqual({
      kind: "feed_member",
      adId: cid,
      advertiserClass: "member",
    });
  });
  it("그 밖 = feed_admin · 운영 광고 · 원장 한 건 함수와 같은 판정 순서", () => {
    expect(adsConsoleFeedCampaignIdentity({ campaignId: cid, existingRequestId: null, eventLinked: false, source: "ADMIN" }).kind).toBe("feed_admin");
    const sql = read("supabase/migrations/20271201130000_ads_console_perf.sql");
    expect(sql).toContain("CASE WHEN c.event_id IS NOT NULL THEN 'feed_event'");
    expect(sql).toContain("WHEN upper(coalesce(c.source, '')) = 'MEMBER_REQUESTED' THEN 'feed_member' ELSE 'feed_admin' END");
  });
  it("제재 읽기가 이 함수와 실제 신청 존재 여부를 쓴다", () => {
    const src = read("lib/ads/sanctions/sanction-reads.ts");
    expect(src).toContain("adsConsoleFeedCampaignIdentity({");
    expect(src).toContain('select("id, name, request_id, source")');
    expect(src).toContain("existingRequests.has(c.request_id)");
  });
});

describe("10. 설계 시안 8-5 피드 배너 연장 최대 = 코드 상한 90일", () => {
  it("시안 칸 90일 + 정정 메모", () => {
    const html = read("docs/audit/ads-contract-redesign-2026-11-30/plan.html");
    expect(html).not.toContain("<td>승인 때 차감</td><td>30일</td>");
    expect(html.match(/<td>승인 때 차감<\/td><td>90일<\/td>/g)).toHaveLength(3);
    expect(html).toContain("작업자 오기 정정 2026-12-01");
  });
});
