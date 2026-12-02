/**
 * 광고 감사 2026-12-01 돈 관련 (Owner 「돈 관련 진행」) — 실패 상황 재현 시험.
 */
import { describe, expect, it, vi } from "vitest";
import { makeFakeSb } from "@/lib/ads/__tests__/helpers/fake-supabase-1104f";
import { resolveAdsConsoleButtons, type AdsConsoleMatrixInput } from "@/lib/admin/ads-console/action-matrix";
import { adsConsoleBulkBody, parseAdsConsoleBulkBody } from "@/lib/admin/ads-console/bulk-actions";
import { withFeedAdCaptureAmount } from "@/lib/admin/ads-console/c2/payments-model";
import { sumPointLedgerRows } from "@/lib/admin/ads-console/c2/payments-month";
import { adminExtendDeliveryAdCampaign } from "@/lib/stores/advertising/admin-delivery-ad-extension-writer";

describe("결함 1 — 유료 연장 버튼: 정책이 꺼져 있으면 흐리고 이유", () => {
  const base: AdsConsoleMatrixInput = { kind: "delivery_banner", status: "live", advertiserClass: "store", id: "c1" };
  it("정책 꺼짐 → 흐림 + 정책 꺼짐 이유 · 켜짐/모름 → 켜짐", () => {
    const off = resolveAdsConsoleButtons({ ...base, paidExtensionEnabled: false }).find((b) => b.action === "extend_paid");
    expect(off).toMatchObject({ enabled: false, reasonKey: "ads_console_reason_extend_paid_policy_off" });
    expect(resolveAdsConsoleButtons({ ...base, paidExtensionEnabled: true }).find((b) => b.action === "extend_paid")?.enabled).toBe(true);
    expect(resolveAdsConsoleButtons(base).find((b) => b.action === "extend_paid")?.enabled).toBe(true);
  });
});

describe("결함 1·2 — 연장 = DB 함수 하나", () => {
  const camp = {
    id: "11111111-1111-4111-8111-111111111111",
    lifecycle_status: "ACTIVE",
    start_at: "2026-12-01T00:00:00.000Z",
    end_at: "2026-12-10T00:00:00.000Z",
    updated_at: "2026-12-01T01:00:00.123456+00:00",
    store_id: "22222222-2222-4222-8222-222222222222",
    owner_user_id: "33333333-3333-4333-8333-333333333333",
    campaign_source: "OWNER_PAID",
  };
  const policy = {
    id: "default",
    extension_enabled: true,
    additional_day_price_minor: 10000,
    currency: "PHP",
    minimum_extension_days: 1,
    maximum_extension_days: 30,
    extension_unit_days: 1,
  };
  it("유료 연장: 함수에 uuid·견적 그대로 넘기고, 표에 직접 쓰지 않는다(예전: 문자열을 uuid 인자에 넣어 늘 실패)", async () => {
    const fake = makeFakeSb(
      { store_banner_ad_campaigns: [camp], delivery_ad_extension_policy: [policy] },
      { rpc: () => ({ ok: true, payment_status: "CHARGED", snapshot_id: "s1", spend_ledger_id: "l1" }) }
    );
    const r = await adminExtendDeliveryAdCampaign(fake.sb, {
      adminUserId: "44444444-4444-4444-8444-444444444444",
      productKind: "banner",
      campaignId: camp.id,
      expectedUpdatedAt: camp.updated_at,
      requestedDays: 3,
      extensionKind: "PAID",
      reason: "사장님 요청",
    });
    expect(r).toMatchObject({ ok: true, paymentStatus: "CHARGED", daysAdded: 3, snapshotId: "s1" });
    expect(fake.rpcCalls).toHaveLength(1);
    const a = fake.rpcCalls[0]!.args as Record<string, unknown>;
    expect(fake.rpcCalls[0]!.fn).toBe("admin_delivery_ad_extend");
    expect(a).toMatchObject({ p_campaign_id: camp.id, p_extension_kind: "PAID", p_days: 3, p_expected_updated_at: camp.updated_at });
    expect(Number(a.p_amount_minor)).toBeGreaterThan(0);
    expect(fake.calls.filter((c) => c.mode !== "select")).toHaveLength(0);
  });

  it("다른 관리자가 먼저 바꿈(함수가 stale) → 409 · 「연장됨」 아님(예전: 0행 갱신도 성공)", async () => {
    const fake = makeFakeSb(
      { store_banner_ad_campaigns: [camp], delivery_ad_extension_policy: [policy] },
      { rpc: () => ({ ok: false, error: "stale_updated_at" }) }
    );
    const r = await adminExtendDeliveryAdCampaign(fake.sb, {
      adminUserId: "44444444-4444-4444-8444-444444444444",
      productKind: "banner",
      campaignId: camp.id,
      expectedUpdatedAt: camp.updated_at,
      requestedDays: 2,
      extensionKind: "ADMIN_FREE_COMPENSATION",
      reason: "보상",
    });
    expect(r).toMatchObject({ ok: false, error: "stale_updated_at", httpStatus: 409 });
  });
});

describe("결함 3 — 이번 달 합계: 회원 배너 확정 행은 짝 보류 금액으로", () => {
  it("보류 −8,000(지난달) + 확정 0(이번 달) → 나감 8,000", () => {
    const holds = new Map([["req-1", 8000]]);
    const monthRows = [{ entry_type: "ad_purchase", amount: 0, related_type: "feed_ad_request", related_id: "capture:req-1" }];
    expect(sumPointLedgerRows(monthRows).spent).toBe(0);
    const fixed = monthRows.map((r) => withFeedAdCaptureAmount(r, holds));
    expect(sumPointLedgerRows(fixed)).toMatchObject({ spent: 8000, net: 8000 });
  });
  it("짝 보류가 없거나 금액이 있는 확정 행은 그대로", () => {
    const r1 = { entry_type: "ad_purchase", amount: 0, related_type: "feed_ad_request", related_id: "capture:none" };
    expect(withFeedAdCaptureAmount(r1, new Map()).amount).toBe(0);
    const r2 = { entry_type: "ad_purchase", amount: -500, related_type: "feed_ad_request", related_id: "capture:req-1" };
    expect(withFeedAdCaptureAmount(r2, new Map([["req-1", 8000]])).amount).toBe(-500);
  });
});

describe("결함 4 — 묶음 조치가 목록에서 본 판을 보낸다", () => {
  it("본문·해석 모두 판을 유지", () => {
    const body = adsConsoleBulkBody(
      "pause",
      [
        { kind: "delivery_banner", id: "11111111-1111-4111-8111-111111111111", version: { lifecycle: "ACTIVE", updatedAt: "2026-12-01T01:00:00+00:00" } },
        { kind: "feed_admin", id: "22222222-2222-4222-8222-222222222222" },
      ],
      { reason: "점검", fault: null, lang: "ko" }
    );
    expect(body.items[0]).toMatchObject({ expectedLifecycle: "ACTIVE", expectedUpdatedAt: "2026-12-01T01:00:00+00:00" });
    expect(body.items[1]).not.toHaveProperty("expectedUpdatedAt");
    const parsed = parseAdsConsoleBulkBody(body);
    expect(parsed.ok && parsed.items[0]).toMatchObject({ expectedLifecycle: "ACTIVE", expectedUpdatedAt: "2026-12-01T01:00:00+00:00" });
  });

  it("단건 조치는 판이 없을 때 DB 현재값으로 채우지 않는다(구조 확인)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/admin/ads-console/server/run-ads-console-action.ts", "utf8");
    expect(src).not.toMatch(/lifecycle_status, updated_at/);
    expect(src).not.toMatch(/payload = \{ \.\.\.payload, expectedLifecycle/);
  });
});

describe("결함 6·7 — 오류 원문·말없이 줄어드는 숫자", () => {
  it("검토 요청 팝업 읽기 실패는 던진다(빈 집합으로 삼키지 않음)", async () => {
    vi.doMock("server-only", () => ({}));
    const { loadPopupReviewIds } = await import("@/lib/admin/ads-console/server/approval-queue");
    const sb = {
      from: () => {
        const q: Record<string, unknown> = {};
        for (const k of ["select", "is", "or"]) q[k] = () => q;
        q.limit = async () => ({ data: null, error: { message: "boom" } });
        return q;
      },
    };
    await expect(loadPopupReviewIds(sb as never)).rejects.toThrow("popup_review_read_failed");
  });
  it("Cash 충전 목록 실패 응답에 DB 원문 없음(구조 확인)", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("app/api/admin/business-cash-charges/route.ts", "utf8")).not.toMatch(/error: error\.message/);
  });
});

describe("재감사 반영 (구조 확인)", () => {
  it("연장 함수: 판·종료 시각은 밀리초까지 비교(승인 때 저장된 마이크로초 종료 시각에도 연장 가능)", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync("supabase/migrations/20271202120000_delivery_ad_extend_atomic.sql", "utf8");
    expect(sql).toMatch(/date_trunc\('milliseconds', v_end\) IS DISTINCT FROM date_trunc\('milliseconds', p_previous_end_at\)/);
    expect(sql).toMatch(/date_trunc\('milliseconds', v_updated\) IS DISTINCT FROM date_trunc\('milliseconds', p_expected_updated_at\)/);
  });
  it("종료 환급: 구간별(첫 결제는 원래 기간 · 유료 연장은 그 구간)", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync("supabase/migrations/20271202120000_delivery_ad_extend_atomic.sql", "utf8");
    expect(sql).toContain("select min(previous_end_at), max(new_end_at) into v_first_end, v_last_end");
    expect(sql).toMatch(/if v_now <= v_start then\s+v_refund := v_paid \+ v_ext_paid;/);
    expect(sql).toContain("v_refund := least(v_refund, v_paid + v_ext_paid);");
    expect(sql).toContain("lag(new_end_at) over (order by created_at, id) as prev_new");
    expect(sql).toMatch(/v_seg\.final_extension_amount_minor \* v_seg_left \/ v_seg_len/);
  });
  it("목록 단건 조치·종료 미리보기도 판을 보낸다", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("components/admin/ads-console/AdsConsoleListPage.tsx", "utf8");
    expect(src.match(/\.\.\.versionPayload\(/g)?.length).toBe(2);
  });
});
