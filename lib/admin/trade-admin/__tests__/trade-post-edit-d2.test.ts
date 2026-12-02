/**
 * 재감사 v2 D-2 — 관리자 거래 글 수정에 주제별 칸(meta)·지역 (가짜 DB).
 * meta 키는 고객 글쓰기와 같은 칸 구성(Field Library + composition)에 있는 것만 DB 함수로 넘기고,
 * 모르는 키는 400 invalid_meta_key. 지역 칸은 문자열(≤80)만. 화면은 바뀐 칸만 보낸다.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { resolveTradeComposition } from "@/lib/trade/category-form/resolve-composition";
import {
  adminTradeAllowedMetaKeys,
  adminTradeEditMetaFields,
  buildAdminTradeEditColumnPatch,
  buildAdminTradeEditMetaPatch,
  buildAdminTradeLocationPatch,
  readAdminTradeEditValues,
} from "@/lib/admin/trade-admin/trade-post-edit-fields";

type Rpc = { fn: string; args: Record<string, unknown> };
const rpcs: Rpc[] = [];
let postRow: Record<string, unknown> | null = { trade_category_id: "c0000000-0000-4000-8000-0000000000e1" };
/** 주제 id → 고객 글쓰기 칸 구성 slug */
const CAT_SLUG: Record<string, string> = { "c0000000-0000-4000-8000-0000000000e1": "real-estate", "c0000000-0000-4000-8000-0000000000c2": "used-car" };
const loadedCats: Array<string | null | undefined> = [];

function from() {
  const b: Record<string, unknown> = {};
  const self = () => b;
  Object.assign(b, {
    select: self,
    eq: self,
    maybeSingle: async () => ({ data: postRow, error: null }),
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

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", sb: fakeSb }),
}));
vi.mock("@/lib/i18n/admin-server-language", () => ({ adminServerText: async (k: string) => k }));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateTradePostDetailSharedCache: () => undefined }));
vi.mock("@/lib/admin/trade-admin/trade-admin-rpc", async (orig) => ({
  ...(await orig<typeof import("@/lib/admin/trade-admin/trade-admin-rpc")>()),
  notifyTradePostOwnerAfterAdminAction: async () => true,
}));
vi.mock("@/lib/trade/category-form/load-composition-for-filter", () => ({
  loadResolvedTradeCompositionByCategoryId: async (_sb: unknown, id: string | null | undefined) => {
    loadedCats.push(id);
    const slug = id ? CAT_SLUG[id] : undefined;
    return slug ? resolveTradeComposition({ slug }) : null;
  },
}));

import { PATCH } from "@/app/api/admin/trade/posts/[id]/route";

const PID = "a1a1a1a1-0000-4000-8000-0000000000aa";
const params = { params: Promise.resolve({ id: PID }) };
const patchReq = (patch: unknown) =>
  new NextRequest(`http://localhost/api/admin/trade/posts/${PID}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ patch, reason: "관리자 정정 사유입니다", expectedUpdatedAt: "2026-12-01T00:00:00Z" }),
  });

beforeEach(() => {
  rpcs.length = 0;
  loadedCats.length = 0;
  postRow = { trade_category_id: "c0000000-0000-4000-8000-0000000000e1" };
});

describe("PATCH /api/admin/trade/posts/[id] — 주제별 칸·지역 (D-2)", () => {
  it("부동산 글: 보증금·월세(허용 키) → DB 함수 p_patch.meta 로 그대로, 지운 칸(null)도 넘김", async () => {
    const res = await PATCH(patchReq({ meta: { deposit: "50000", monthly: "12000", has_premium: null } }), params);
    expect(res.status).toBe(200);
    expect(rpcs).toHaveLength(1);
    expect(rpcs[0].fn).toBe("admin_trade_post_edit");
    expect(rpcs[0].args.p_patch).toEqual({ meta: { deposit: "50000", monthly: "12000", has_premium: null } });
    expect(loadedCats).toEqual(["c0000000-0000-4000-8000-0000000000e1"]);
  });

  it("주제에 없는 키 → 400 invalid_meta_key, DB 함수 안 부름", async () => {
    const res = await PATCH(patchReq({ meta: { deposit: "1", is_admin_promoted: true } }), params);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("invalid_meta_key");
    expect(json.key).toBe("is_admin_promoted");
    expect(rpcs).toHaveLength(0);
  });

  it("다른 주제 칸(부동산 글에 중고차 주행거리) → 400 invalid_meta_key", async () => {
    const res = await PATCH(patchReq({ meta: { mileage: "30000" } }), params);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_meta_key");
    expect(rpcs).toHaveLength(0);
  });

  it("같은 패치에서 주제를 바꾸면 새 주제 칸으로 검사, 옛 주제 칸은 지우기(null)만 허용", async () => {
    const ok = await PATCH(patchReq({ trade_category_id: "c0000000-0000-4000-8000-0000000000c2", meta: { mileage: "30000", deposit: null } }), params);
    expect(ok.status).toBe(200);
    expect(rpcs).toHaveLength(1);
    expect(loadedCats.sort()).toEqual(["c0000000-0000-4000-8000-0000000000c2", "c0000000-0000-4000-8000-0000000000e1"]);

    rpcs.length = 0;
    const bad = await PATCH(patchReq({ trade_category_id: "c0000000-0000-4000-8000-0000000000c2", meta: { deposit: "1" } }), params);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("invalid_meta_key");
    expect(rpcs).toHaveLength(0);
  });

  it("meta 값이 객체·배열이면 400 invalid_meta_value, meta 가 객체가 아니면 invalid_meta", async () => {
    const r1 = await PATCH(patchReq({ meta: { deposit: { x: 1 } } }), params);
    expect((await r1.json()).error).toBe("invalid_meta_value");
    const r2 = await PATCH(patchReq({ meta: ["deposit"] }), params);
    expect((await r2.json()).error).toBe("invalid_meta");
    expect(rpcs).toHaveLength(0);
  });

  it("지역: 문자열이면 통과, 숫자·81자 → 400 invalid_location", async () => {
    // 추가 감사 F5: Manila › Makati(m2) = 시·군 1380300000 (앱 목록 지역 표)
    const ok = await PATCH(patchReq({ region: "manila", city: "m2", trade_lgu_id: "1380300000" }), params);
    expect(ok.status).toBe(200);
    expect(rpcs[0].args.p_patch).toEqual({ region: "manila", city: "m2", trade_lgu_id: "1380300000" });
    /** meta 없으면 글·주제 조회 없이 바로 DB 함수 */
    expect(loadedCats).toEqual([]);

    rpcs.length = 0;
    const num = await PATCH(patchReq({ region: 12 }), params);
    expect(num.status).toBe(400);
    expect((await num.json()).error).toBe("invalid_location");
    const long = await PATCH(patchReq({ trade_lgu_id: "x".repeat(81) }), params);
    expect((await long.json()).error).toBe("invalid_location");
    expect(rpcs).toHaveLength(0);
  });

  it("추가 감사 F5: 동네와 시·군이 다르면 400 location_mismatch · DB 함수 안 부름", async () => {
    // 동네만 Makati 로 바꾸고 시·군은 저장된 City of Manila(1380600000) 그대로 → 목록 위치가 동네와 달라짐
    postRow = { trade_category_id: "c0000000-0000-4000-8000-0000000000e1", region: "manila", city: "m3", trade_lgu_id: "1380600000" };
    const bad = await PATCH(patchReq({ city: "m2" }), params);
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe("location_mismatch");
    // 시·군만 다른 곳으로 바꿔도 같은 오류
    const bad2 = await PATCH(patchReq({ trade_lgu_id: "1381300000" }), params);
    expect((await bad2.json()).error).toBe("location_mismatch");
    expect(rpcs).toHaveLength(0);
    // 지역만 Cebu 로 바꾸고(동네 비움) 시·군은 Makati 그대로 → 막음 (재감사 지적)
    postRow = { trade_category_id: "c0000000-0000-4000-8000-0000000000e1", region: "manila", city: "m2", trade_lgu_id: "1380300000" };
    const regionOnly = await PATCH(patchReq({ region: "cebu", city: "" }), params);
    expect((await regionOnly.json()).error).toBe("location_mismatch");
    // 같은 지역 안에서 동네만 비우는 것은 허용
    const sameRegion = await PATCH(patchReq({ city: "" }), params);
    expect(sameRegion.status).toBe(200);
    rpcs.length = 0;
    // 표에 없는 옛 자유 입력 지역(Metro Manila)은 시·군을 따로 바꿀 수 있다
    postRow = { trade_category_id: "c0000000-0000-4000-8000-0000000000e1", region: "Metro Manila", city: "Quezon City", trade_lgu_id: "1381300000" };
    const legacy = await PATCH(patchReq({ trade_lgu_id: "1380600000" }), params);
    expect(legacy.status).toBe(200);
  });

  it("추가 감사 F4: 일자리 조건부 칸·거래 희망 장소는 지우기(null)만 — 값을 넣으면 400", async () => {
    CAT_SLUG["cat-job"] = "jobs";
    postRow = { trade_category_id: "cat-job" };
    const cleared = await PATCH(patchReq({ meta: { hire_gender: null, seeker_visa: null, trade_meet_spot: null } }), params);
    expect(await cleared.clone().json()).toMatchObject({ ok: true });
    expect(cleared.status).toBe(200);
    expect((rpcs[0].args.p_patch as { meta: unknown }).meta).toEqual({ hire_gender: null, seeker_visa: null, trade_meet_spot: null });
    rpcs.length = 0;
    const setVal = await PATCH(patchReq({ meta: { hire_gender: "female" } }), params);
    expect(setVal.status).toBe(400);
    expect((await setVal.json()).error).toBe("invalid_meta_value");
    const meet = await PATCH(patchReq({ meta: { trade_meet_spot: { display_line: "다른 곳" } } }), params);
    expect((await meet.json()).error).toBe("invalid_meta_value");
    // 일자리가 아닌 주제에서 일자리 조건부 키는 모르는 키
    postRow = { trade_category_id: "c0000000-0000-4000-8000-0000000000e1" };
    const other = await PATCH(patchReq({ meta: { hire_gender: null } }), params);
    expect((await other.json()).error).toBe("invalid_meta_key");
    expect(rpcs).toHaveLength(0);
  });

  it("기존 칸만 고칠 때는 예전처럼 그대로 넘긴다", async () => {
    const res = await PATCH(patchReq({ title: "새 제목", price: 1000 }), params);
    expect(res.status).toBe(200);
    expect(rpcs[0].args.p_patch).toEqual({ title: "새 제목", price: 1000 });
  });
});

describe("화면 도우미 — 바뀐 칸만 보낸다", () => {
  const re = resolveTradeComposition({ slug: "real-estate" });
  const fields = adminTradeEditMetaFields(re);

  it("칸 목록 = 고객 글쓰기 칸 정의(Field Library 저장 키)", () => {
    const keys = fields.map((f) => f.metaKey);
    expect(keys).toEqual(expect.arrayContaining(["deposit", "monthly", "deal_type", "size_sq", "room_count"]));
    expect(keys).not.toContain("mileage");
    /** 서버 허용 키 ⊇ 화면 칸 */
    const allowed = adminTradeAllowedMetaKeys(re);
    for (const k of keys) expect(allowed.has(k)).toBe(true);
  });

  it("안 바꾼 칸은 패치에 없음, 바꾼 칸·비운 칸·체크만 들어감", () => {
    const meta = { deposit: "50000", monthly: "12000", deal_type: "임대", has_premium: true };
    const initial = readAdminTradeEditValues(fields, meta, {});
    expect(buildAdminTradeEditMetaPatch(fields, initial, { ...initial })).toBeNull();
    const fid = (k: string) => fields.find((f) => f.metaKey === k)!.id;
    const patch = buildAdminTradeEditMetaPatch(fields, initial, {
      ...initial,
      [fid("deposit")]: "60000",
      [fid("monthly")]: "  ",
      [fid("has_premium")]: false,
      /** 앞뒤 공백만 다른 값은 안 바뀐 것 */
      [fid("deal_type")]: " 임대 ",
    });
    // 체크를 끄면 고객 글쓰기와 같이 키 삭제(null) — 재감사 D-2 보완
    expect(patch).toEqual({ deposit: "60000", monthly: null, has_premium: null });
  });

  it("일자리 급여 「15,000」 → 고객 저장 함수처럼 숫자 15000 · 같은 값을 담는 열(pay_amount)도 같이", () => {
    const jobFields = adminTradeEditMetaFields(resolveTradeComposition({ slug: "jobs" }));
    const pay = jobFields.find((f) => f.metaKey === "pay_amount");
    expect(pay).toBeTruthy();
    const initial = readAdminTradeEditValues(jobFields, { pay_amount: 12000 }, {});
    const current = { ...initial, [pay!.id]: "15,000" };
    expect(buildAdminTradeEditMetaPatch(jobFields, initial, current)).toEqual({ pay_amount: 15000 });
    expect(buildAdminTradeEditColumnPatch(jobFields, initial, current)).toEqual({ pay_amount: 15000 });
    // 비우면 meta 키 삭제 · 열도 null
    const cleared = { ...initial, [pay!.id]: "" };
    expect(buildAdminTradeEditMetaPatch(jobFields, initial, cleared)).toEqual({ pay_amount: null });
    expect(buildAdminTradeEditColumnPatch(jobFields, initial, cleared)).toEqual({ pay_amount: null });
  });

  it("중고차 제조사·모델은 car_model 1칸", () => {
    const carFields = adminTradeEditMetaFields(resolveTradeComposition({ slug: "used-car" }));
    expect(carFields.filter((f) => f.metaKey === "car_model")).toHaveLength(1);
  });

  it("지역은 바뀐 칸만, 비우면 null", () => {
    const initial = { region: "manila", city: "m2", trade_lgu_id: "PH-1" };
    expect(buildAdminTradeLocationPatch(initial, { ...initial })).toEqual({});
    expect(buildAdminTradeLocationPatch(initial, { region: "manila", city: "m3", trade_lgu_id: "" })).toEqual({
      city: "m3",
      trade_lgu_id: null,
    });
  });
});

describe("급여 열 검사 — checkAdminTradePayColumnsPatch", () => {
  it("숫자 급여·글 급여 종류·null 은 통과, 글자 급여·음수·긴 종류는 400 invalid_pay", async () => {
    const { checkAdminTradePayColumnsPatch } = await import("@/lib/admin/trade-admin/trade-post-edit-fields");
    expect(checkAdminTradePayColumnsPatch({ pay_amount: 15000, pay_type: "monthly" })).toEqual({ ok: true });
    expect(checkAdminTradePayColumnsPatch({ pay_amount: null, pay_type: null })).toEqual({ ok: true });
    expect(checkAdminTradePayColumnsPatch({ pay_amount: "15,000" })).toEqual({ ok: false, error: "invalid_pay", key: "pay_amount" });
    expect(checkAdminTradePayColumnsPatch({ pay_amount: -1 })).toEqual({ ok: false, error: "invalid_pay", key: "pay_amount" });
    expect(checkAdminTradePayColumnsPatch({ pay_type: "x".repeat(41) })).toEqual({ ok: false, error: "invalid_pay", key: "pay_type" });
  });
});

describe("가격 칸 맞춤 — syncAdminTradePriceBackedPatch (렌터카 일일 요금 = 가격 열)", () => {
  it("위쪽 가격만 바꾸면 그 칸 meta 도 같은 값 · 칸만 바꾸면 열 패치 · 둘 다 다르게 바꾸면 충돌", async () => {
    const m = await import("@/lib/admin/trade-admin/trade-post-edit-fields");
    const rentFields = m.adminTradeEditMetaFields(resolveTradeComposition({ slug: "rent-car" }));
    const pf = m.adminTradePriceBackedField(rentFields);
    expect(pf?.metaKey).toBe("daily_price");
    const initial = m.readAdminTradeEditValues(rentFields, { daily_price: 2000 }, { price: 2000 });

    const onlyMain: Record<string, unknown> = { price: 2500 };
    expect(m.syncAdminTradePriceBackedPatch(rentFields, initial, { ...initial }, onlyMain)).toEqual({ conflict: false });
    expect((onlyMain.meta as Record<string, unknown>).daily_price).toBe(2500);

    const current = { ...initial, [pf!.id]: "3,000" };
    expect(m.buildAdminTradeEditColumnPatch(rentFields, initial, current)).toEqual({ price: 3000 });
    expect(m.syncAdminTradePriceBackedPatch(rentFields, initial, current, {})).toEqual({ conflict: false });

    expect(m.syncAdminTradePriceBackedPatch(rentFields, initial, current, { price: 2500 })).toEqual({ conflict: true });
    expect(m.syncAdminTradePriceBackedPatch(rentFields, initial, current, { price: 3000 })).toEqual({ conflict: false });
  });

  it("숫자 칸 「0」은 0 (null 아님)", async () => {
    const m = await import("@/lib/admin/trade-admin/trade-post-edit-fields");
    expect(m.adminTradeNumberOrNull("0")).toBe(0);
    expect(m.adminTradeNumberOrNull("15,000")).toBe(15000);
    expect(m.adminTradeNumberOrNull("abc")).toBeNull();
  });
});
