/**
 * 최종 감사 W1 — 게시물 상세·수정 (docs/audit/admin-trade-market-final-audit-2026-12-02.md).
 * D11 완료 시각 = 목록과 같은 함수 · §5 상세 호출 줄이기 · D12 주제 변경(옛 칸 지우기·거래 종류) · E5 입력 400
 * · PATCH 글 1번 읽기 · E1·E2 저장 값 → 한국어 이름.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resolveTradeComposition } from "@/lib/trade/category-form/resolve-composition";
import { translate } from "@/lib/i18n/messages";

type Call = { table: string; filters: Array<[string, string, unknown]> };
type Result = { data: unknown; error: unknown; count?: number | null };
const calls: Call[] = [];
let handler: (c: Call) => Result = () => ({ data: [], error: null });
const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];

function from(table: string) {
  const call: Call = { table, filters: [] };
  const b: Record<string, unknown> = {};
  const chain = (fn: (...a: unknown[]) => void) => (...a: unknown[]) => {
    fn(...a);
    return b;
  };
  const filter = (kind: string) => chain((c, v) => call.filters.push([kind, String(c), v]));
  const resolve = () => {
    calls.push(call);
    return Promise.resolve(handler(call));
  };
  Object.assign(b, {
    select: chain(() => undefined),
    eq: filter("eq"),
    in: filter("in"),
    is: filter("is"),
    not: filter("not"),
    or: filter("or"),
    order: chain(() => undefined),
    limit: chain(() => undefined),
    range: chain(() => undefined),
    maybeSingle: resolve,
    then: (ok: (v: Result) => unknown, err?: (e: unknown) => unknown) => resolve().then(ok, err),
  });
  return b;
}
const fakeSb = {
  from,
  rpc: async (fn: string, args: Record<string, unknown>) => {
    rpcs.push({ fn, args });
    return { data: { ok: true, updated_at: "2026-12-02T00:00:00Z" }, error: null };
  },
};

const CAT_CAR = "c0000000-0000-4000-8000-0000000000c2";
const CAT_JOB = "c0000000-0000-4000-8000-0000000000b3";
const CAT_SLUG: Record<string, string> = { [CAT_CAR]: "used-car", [CAT_JOB]: "jobs" };

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", sb: fakeSb }),
}));
vi.mock("@/lib/admin-community/member-identity", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  loadAdminMemberIdentityMap: async () => new Map(),
}));
vi.mock("@/lib/i18n/admin-server-language", () => ({ adminServerText: async (k: string) => k }));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateTradePostDetailSharedCache: () => undefined }));
vi.mock("@/lib/admin/trade-admin/trade-admin-rpc", async (orig) => ({
  ...(await orig<typeof import("@/lib/admin/trade-admin/trade-admin-rpc")>()),
  notifyTradePostOwnerAfterAdminAction: async () => true,
}));
vi.mock("@/lib/trade/category-form/load-composition-for-filter", () => ({
  loadResolvedTradeCompositionByCategoryId: async (_sb: unknown, id: string | null | undefined) => {
    const slug = id ? CAT_SLUG[id] : undefined;
    return slug ? resolveTradeComposition({ slug }) : null;
  },
}));

import { GET as detailGET, PATCH } from "@/app/api/admin/trade/posts/[id]/route";
import {
  adminTradeCityDisplayName,
  adminTradeLguDisplayName,
  adminTradeMetaValueDisplay,
  adminTradeRegionDisplayName,
} from "@/lib/admin/trade-admin/trade-post-edit-fields";

const PID = "a1a1a1a1-0000-4000-8000-0000000000aa";
const params = { params: Promise.resolve({ id: PID }) };
const patchReq = (patch: unknown, expectedUpdatedAt: unknown = "2026-12-01T00:00:00Z") =>
  new NextRequest(`http://localhost/api/admin/trade/posts/${PID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ patch, reason: "관리자 정정 사유입니다", expectedUpdatedAt }),
  });

beforeEach(() => {
  calls.length = 0;
  rpcs.length = 0;
  handler = () => ({ data: [], error: null });
});

describe("D11 상세 완료 시각 = 목록과 같은 함수 · §5 호출 줄이기", () => {
  it("판매 시각(sold_at)이 있으면 그 값 — 판매자 완료 기록이 없어도 (강제 완료 글)", async () => {
    handler = (c) => {
      if (c.table === "posts")
        return {
          data: { id: PID, user_id: "s1", seller_listing_state: "completed", sold_at: "2026-11-30T03:00:00Z", sold_buyer_id: "b1", trade_lgu_id: "1380300000" },
          error: null,
        };
      if (c.table === "product_chats") return { data: [{ id: "r1", buyer_id: "b1", seller_completed_at: null }], error: null, count: 1 };
      if (c.table === "trade_national_lgu") return { data: { display_name: "Makati" }, error: null };
      return { data: [], error: null };
    };
    const json = await (await detailGET(new NextRequest(`http://localhost/x`), params)).json();
    expect(json.post.completed_at).toBe("2026-11-30T03:00:00Z");
    expect(json.post.region_label).toBe("Makati");
    // 거래 채팅은 1번만 (완료 시각 따로 읽지 않음) · 판매자 회원(profiles)도 따로 읽지 않음
    expect(calls.filter((c) => c.table === "product_chats")).toHaveLength(1);
    expect(calls.some((c) => c.table === "profiles")).toBe(false);
  });
  it("판매 시각이 없으면 이미 읽은 거래 채팅 줄의 판매자 완료 시각", async () => {
    handler = (c) => {
      if (c.table === "posts") return { data: { id: PID, seller_listing_state: "completed", sold_at: null, sold_buyer_id: "b1" }, error: null };
      if (c.table === "product_chats")
        return { data: [{ id: "r1", buyer_id: "b1", seller_completed_at: "2026-06-08T09:56:00Z" }], error: null, count: 1 };
      return { data: [], error: null };
    };
    const json = await (await detailGET(new NextRequest(`http://localhost/x`), params)).json();
    expect(json.post.completed_at).toBe("2026-06-08T09:56:00Z");
    expect(calls.filter((c) => c.table === "product_chats")).toHaveLength(1);
  });
});

describe("D12 주제 변경 — 옛 칸 지우기 · 거래 종류는 서버가 새 주제로", () => {
  it("중고차 → 일자리: trade_type=job, 옛 주제만의 칸(주행거리) null, 화면이 보낸 trade_type 은 무시", async () => {
    handler = (c) =>
      c.table === "posts"
        ? { data: { trade_category_id: CAT_CAR, meta: { mileage: "30000", currency: "PHP" } }, error: null }
        : { data: [], error: null };
    const res = await PATCH(patchReq({ trade_category_id: CAT_JOB, trade_type: "product" }), params);
    expect(res.status).toBe(200);
    const p = rpcs[0]!.args.p_patch as Record<string, unknown>;
    expect(p.trade_type).toBe("job");
    expect(p.trade_category_id).toBe(CAT_JOB);
    expect(p.meta).toEqual({ mileage: null });
  });
  it("일자리 → 중고차: trade_type=product", async () => {
    handler = (c) => (c.table === "posts" ? { data: { trade_category_id: CAT_JOB, meta: {} }, error: null } : { data: [], error: null });
    await PATCH(patchReq({ trade_category_id: CAT_CAR }), params);
    expect((rpcs[0]!.args.p_patch as Record<string, unknown>).trade_type).toBe("product");
  });
  it("주제를 안 바꾸면 trade_type 을 보내지 않는다 (화면 값도 버림)", async () => {
    await PATCH(patchReq({ title: "새 제목", trade_type: "job" }), params);
    expect(rpcs[0]!.args.p_patch).toEqual({ title: "새 제목" });
  });
});

describe("E5 잘못된 입력 → 400 (DB 형 변환 500 아님)", () => {
  it.each([
    [{ title: "a" }, "어제", "invalid_expected_updated_at"],
    [{ price: "abc" }, undefined, "invalid_price"],
    [{ price: -1 }, undefined, "invalid_price"],
    [{ is_free_share: "yes" }, undefined, "invalid_boolean"],
    [{ trade_category_id: "cat-x" }, undefined, "invalid_category"],
  ])("%j → 400", async (patch, expected, code) => {
    const res = await PATCH(patchReq(patch, expected ?? "2026-12-01T00:00:00Z"), params);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(code);
    expect(rpcs).toHaveLength(0);
  });
});

describe("§5 PATCH — 지역과 칸을 같이 바꿔도 글은 1번만 읽는다", () => {
  it("posts 읽기 1번", async () => {
    handler = (c) =>
      c.table === "posts"
        ? { data: { trade_category_id: CAT_CAR, meta: {}, region: "manila", city: "m2", trade_lgu_id: "1380300000" }, error: null }
        : { data: [], error: null };
    const res = await PATCH(patchReq({ region: "manila", city: "m2", trade_lgu_id: "1380300000", meta: { mileage: "1000" } }), params);
    expect(res.status).toBe(200);
    expect(calls.filter((c) => c.table === "posts")).toHaveLength(1);
  });
});

describe("E1·E2 저장 값 → 이름 (영어 코드 금지)", () => {
  it("일자리 선택지 = 고객 일자리 상세와 같은 이름", () => {
    expect(adminTradeMetaValueDisplay("hire_gender", "male", "ko")).toBe(translate("ko", "jobs_gender_male"));
    expect(adminTradeMetaValueDisplay("hire_week_days_pipe", "mon|tue", "ko")).toBe(
      `${translate("ko", "jobs_weekday_mon")}, ${translate("ko", "jobs_weekday_tue")}`
    );
    expect(adminTradeMetaValueDisplay("seek_time_slots", "morning|fulltime", "ko")).toBe(
      `${translate("ko", "jobs_seek_morning")}, ${translate("ko", "jobs_seek_fulltime")}`
    );
    expect(adminTradeMetaValueDisplay("seeker_languages", "tl", "ko")).toBe(translate("ko", "jobs_lang_tl"));
    expect(adminTradeMetaValueDisplay("hire_meal", true, "ko")).toBe(translate("ko", "ui_jobs_value_yes"));
    expect(adminTradeMetaValueDisplay("pay_type", "monthly", "ko")).toBe(translate("ko", "jobs_pay_monthly"));
  });
  it("장소(지도 값) = 표시 주소, JSON 아님", () => {
    const v = adminTradeMetaValueDisplay("trade_meet_spot", { display_line: "SM Makati", lat: 1, lng: 2 }, "ko");
    expect(v).toBe("SM Makati");
  });
  it("지역·동네·시·군 id → 이름", () => {
    expect(adminTradeRegionDisplayName("manila")).toBeTruthy();
    expect(adminTradeRegionDisplayName("manila")).not.toBe("manila");
    expect(adminTradeCityDisplayName("manila", "m2")).toBeTruthy();
    expect(adminTradeCityDisplayName("manila", "m2")).not.toBe("m2");
    expect(adminTradeLguDisplayName("1380300000")).toMatch(/Makati/i);
  });
});
