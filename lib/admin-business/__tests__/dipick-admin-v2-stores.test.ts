/**
 * DIPICK 어드민 감사 v2 — 매장 관리 결함 (매장-1·2·7·8·9·10) 실패 재현 시험.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  productOp: vi.fn(),
  storePatch: vi.fn(),
  audit: vi.fn(),
  report: null as Record<string, unknown> | null,
  updates: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async (key: string) => ({ ok: true, actor: { userId: "admin-1" }, key }),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: (...a: unknown[]) => h.audit(...a) }));
vi.mock("@/lib/admin-business/admin-store-product-op.server", () => ({
  executeAdminStoreProductOp: (...a: unknown[]) => h.productOp(...a),
}));
vi.mock("@/lib/admin-business/execute-admin-store-patch-action.server", () => ({
  executeAdminStorePatchAction: (...a: unknown[]) => h.storePatch(...a),
}));
vi.mock("@/lib/stores/try-supabase-stores", () => ({
  tryGetSupabaseForStores: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      let isUpdate = false;
      b.select = () => b;
      b.eq = () => b;
      b.update = (patch: Record<string, unknown>) => {
        isUpdate = true;
        h.updates.push(patch);
        return b;
      };
      b.maybeSingle = async () =>
        isUpdate ? { data: { id: "r1" }, error: null } : { data: h.report, error: null };
      return b;
    },
  }),
}));

import { PATCH as reportPATCH } from "@/app/api/admin/store-reports/[reportId]/route";
import { buildDeliveryRecentActivityItems } from "@/lib/admin/domain-dashboard/load-delivery-recent-activity";
import {
  adminStoreModerationSearchOr,
  parseAdminStoreModerationListFilters,
  ADMIN_STORE_REPORT_STATUSES,
  ADMIN_STORE_REPORT_REASONS,
} from "@/lib/admin-business/admin-store-moderation-list";
import { getDeliveryMetricDefinition } from "@/lib/admin/metrics/delivery-metrics";

function patch(body: Record<string, unknown>) {
  return reportPATCH(
    new Request("https://x.test/api/admin/store-reports/r1", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }) as never,
    { params: Promise.resolve({ reportId: "r1" }) }
  );
}

beforeEach(() => {
  h.productOp.mockReset();
  h.storePatch.mockReset();
  h.audit.mockReset();
  h.updates = [];
  h.report = { status: "open", target_type: "product", target_id: "p1", store_id: "s1" };
});

describe("매장-9 · 신고 조치 = 실제 동작 실행 후 종결", () => {
  it("상품 차단 → 상품 조치 공용 쓰기(block) 실행 후 신고 actioned", async () => {
    h.productOp.mockResolvedValue({ ok: true, storeId: "s1" });
    const res = await patch({ status: "actioned", action_type: "block_product", action_memo: "불법 상품" });
    expect(res.status).toBe(200);
    expect(h.productOp).toHaveBeenCalledTimes(1);
    expect(h.productOp.mock.calls[0][0]).toMatchObject({ productId: "p1", action: "block", memo: "불법 상품" });
    expect(h.updates[0]).toMatchObject({ status: "actioned", action_type: "block_product" });
  });

  it("매장 정지 → 매장 PATCH 공용 쓰기(suspend_store) 실행 후 신고 actioned", async () => {
    // 최종 감사 T-10: 매장 정지는 매장 신고에만
    h.report = { status: "open", target_type: "store", target_id: "s1", store_id: "s1" };
    h.storePatch.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const res = await patch({ status: "actioned", action_type: "suspend_store", action_memo: "반복 사기" });
    expect(res.status).toBe(200);
    expect(h.storePatch.mock.calls[0][0]).toMatchObject({
      id: "s1",
      body: { action: "suspend_store", reason: "반복 사기" },
      actorId: "admin-1",
    });
    expect(h.updates[0]).toMatchObject({ status: "actioned" });
  });

  it("동작 실패 → 신고를 잡았다가 open 으로 되돌림 · 오류 전달 (최종 감사 E-9)", async () => {
    h.report = { status: "open", target_type: "store", target_id: "s1", store_id: "s1" };
    h.storePatch.mockResolvedValue(new Response(JSON.stringify({ ok: false, error: "invalid_transition" }), { status: 409 }));
    const res = await patch({ status: "actioned", action_type: "suspend_store", action_memo: "반복 사기" });
    expect(res.status).toBe(409);
    expect(h.updates).toHaveLength(2);
    expect(h.updates[0]).toMatchObject({ status: "actioned" });
    expect(h.updates[1]).toMatchObject({ status: "open", action_type: null, reviewed_at: null });
  });

  it("리뷰 신고에 매장 정지 → 400, 매장 정지 실행 없음 (최종 감사 T-10)", async () => {
    h.report = { status: "open", target_type: "review", target_id: "rv1", store_id: "s1" };
    const res = await patch({ status: "actioned", action_type: "suspend_store", action_memo: "반복 사기" });
    expect(res.status).toBe(400);
    expect(h.storePatch).not.toHaveBeenCalled();
    expect(h.updates).toHaveLength(0);
  });

  it("조치 종류 없음 → 400 (예전 「조치 완료」처럼 신고 행만 바꾸지 않는다)", async () => {
    const res = await patch({ status: "actioned", action_type: "action", action_memo: "조치함" });
    expect(res.status).toBe(400);
    expect(h.updates).toHaveLength(0);
  });

  it("매장 신고에 상품 차단 → 400", async () => {
    h.report = { status: "open", target_type: "store", target_id: "s1", store_id: "s1" };
    const res = await patch({ status: "actioned", action_type: "block_product", action_memo: "불법 상품" });
    expect(res.status).toBe(400);
    expect(h.productOp).not.toHaveBeenCalled();
  });

  it("기각 → 동작 없이 dismissed", async () => {
    const res = await patch({ status: "dismissed", action_type: "dismiss", action_memo: "근거 없음" });
    expect(res.status).toBe(200);
    expect(h.productOp).not.toHaveBeenCalled();
    expect(h.storePatch).not.toHaveBeenCalled();
    expect(h.updates[0]).toMatchObject({ status: "dismissed" });
  });

  it("이미 처리된 신고 → 409, 동작 실행 없음", async () => {
    h.report = { status: "actioned", target_type: "product", target_id: "p1", store_id: "s1" };
    const res = await patch({ status: "actioned", action_type: "block_product", action_memo: "불법 상품" });
    expect(res.status).toBe(409);
    expect(h.productOp).not.toHaveBeenCalled();
  });
});

describe("매장-2 · 최근 활동 행", () => {
  it("매장 → 매장 상세, 주문 → 주문 상세 · 내용은 언어별 · 이름 없는 관리자 = 「이름 없음」", () => {
    const items = buildDeliveryRecentActivityItems(
      [
        { id: "a1", created_at: "2026-12-02T01:00:00Z", action: "store.suspend_store", actor_id: "u1", target_type: "store", target_id: "s1" },
        { id: "a2", created_at: "2026-12-02T00:00:00Z", action: "store_order.admin_force_cancel", actor_id: "u2", target_type: "store_order", target_id: "o1" },
      ],
      {
        storeNames: new Map([["s1", "소담한식"]]),
        orders: new Map([["o1", { orderNo: "SO-1001" }]]),
        actorLabels: new Map([["u1", "김관리"]]),
      }
    );
    expect(items[0]).toMatchObject({ title: "소담한식", href: "/admin/business/s1" });
    expect(items[0].metaKo).toBe("운영 중지 · 관리자 · 김관리");
    expect(items[0].metaEn).toContain("Store suspended");
    expect(items[1]).toMatchObject({ title: "SO-1001", href: "/admin/stores/orders/o1" });
    expect(items[1].metaKo).toContain("관리자 (이름 없음)");
  });
});

describe("매장-8 · 목록 거름 해석", () => {
  it("허용 값만 · 기간은 필리핀 날짜 → UTC · 검색 or 식 = 내용 + 이름 맞는 매장", () => {
    const f = parseAdminStoreModerationListFilters(
      new URLSearchParams("status=actioned&reason=fraud&from=2026-12-01&to=2026-12-01&q=치킨"),
      { statuses: ADMIN_STORE_REPORT_STATUSES, extraKey: "reason", extras: ADMIN_STORE_REPORT_REASONS }
    );
    expect(f).toMatchObject({ status: "actioned", extra: "fraud", q: "치킨" });
    expect(f.fromIso).toBe("2026-11-30T16:00:00.000Z");
    expect(f.toIso).toBe("2026-12-01T16:00:00.000Z");
    const bad = parseAdminStoreModerationListFilters(new URLSearchParams("status=zzz&reason=x"), {
      statuses: ADMIN_STORE_REPORT_STATUSES,
      extraKey: "reason",
      extras: ADMIN_STORE_REPORT_REASONS,
    });
    expect(bad).toMatchObject({ status: "", extra: "" });
    expect(adminStoreModerationSearchOr("치킨", ["message"], ["s1", "s2"])).toBe("message.ilike.%치킨%,store_id.in.(s1,s2)");
    expect(adminStoreModerationSearchOr("a_b", ["content"], [])).toBe("content.ilike.%a\\_b%");
  });
});

describe("매장-1 · 대시보드 매장 수 = 실매장 기준", () => {
  it("전체 매장 지표는 operational 기준 · 집계 제외 지표가 있다", () => {
    const total = getDeliveryMetricDefinition("delivery.stores_by_state.total");
    expect(total.source).toMatchObject({ description: "business_ops_kpi.operational.totalStores" });
    expect(total.labelKo).toBe("실매장");
    const sample = getDeliveryMetricDefinition("delivery.stores_by_state.excluded_sample");
    expect(sample.section).toBe("state");
    expect(sample.href).toBe("/admin/business?kind=sample&visible=yes");
    const hidden = getDeliveryMetricDefinition("delivery.stores_by_state.excluded_hidden");
    expect(hidden.href).toBe("/admin/business?visible=no");
  });
});
