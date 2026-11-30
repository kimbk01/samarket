/**
 * 광고 제한 — 판정(DB 함수 하나 · 실패는 통과) · 등록·해제 검증 · 구매 차단 응답 403 ad_restricted.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: vi.fn(async () => undefined) }));

import { appendAuditLog } from "@/lib/audit/append-audit-log";
import {
  isAdvertiserRestricted,
  isAnyAdvertiserRestricted,
  liftRestriction,
  restrictAdvertiser,
} from "@/lib/ads/sanctions/restrictions";
import { adRestrictedResponse, blockIfAdRestricted } from "@/lib/ads/sanctions/purchase-gate";
import { adRestrictionEndsAt, adRestrictionState } from "@/lib/ads/sanctions/sanction-contract";
import { createFakeSb, filterValue } from "./fake-sb";

const MEMBER = "11111111-1111-4111-8111-111111111111";
const STORE = "22222222-2222-4222-8222-222222222222";
const ADMIN = "33333333-3333-4333-8333-333333333333";
const ROW = "44444444-4444-4444-8444-444444444444";

function restrictedSb(restricted: Set<string>, extra?: Parameters<typeof createFakeSb>[0]["tables"]) {
  return createFakeSb({
    rpc: (fn, args) =>
      fn === "ad_advertiser_is_restricted"
        ? { data: restricted.has(`${args.p_subject_type}:${args.p_subject_id}`), error: null }
        : { data: null, error: null },
    tables: extra,
  });
}

describe("isAdvertiserRestricted", () => {
  it("DB 함수 ad_advertiser_is_restricted 결과를 그대로 쓴다", async () => {
    const { sb, rpcCalls } = restrictedSb(new Set([`member:${MEMBER}`]));
    expect(await isAdvertiserRestricted(sb, "member", MEMBER)).toBe(true);
    expect(await isAdvertiserRestricted(sb, "store", STORE)).toBe(false);
    expect(rpcCalls[0]).toEqual({
      fn: "ad_advertiser_is_restricted",
      args: { p_subject_type: "member", p_subject_id: MEMBER },
    });
  });

  it("함수 없음·오류는 제한 없음으로 통과 (DB 적용 전 배포에 모든 구매가 막히지 않게)", async () => {
    const { sb } = createFakeSb({ rpc: () => ({ data: null, error: { message: "x", code: "PGRST202" } }) });
    expect(await isAdvertiserRestricted(sb, "member", MEMBER)).toBe(false);
  });

  it("빈 id 는 DB 를 부르지 않고 false", async () => {
    const { sb, rpcCalls } = restrictedSb(new Set());
    expect(await isAdvertiserRestricted(sb, "store", "")).toBe(false);
    expect(rpcCalls).toHaveLength(0);
  });

  it("사장님 = 회원 또는 매장 하나라도 제한이면 제한", async () => {
    const { sb } = restrictedSb(new Set([`store:${STORE}`]));
    expect(
      await isAnyAdvertiserRestricted(sb, [
        { type: "member", id: MEMBER },
        { type: "store", id: STORE },
      ])
    ).toBe(true);
    expect(await isAnyAdvertiserRestricted(sb, [{ type: "member", id: MEMBER }])).toBe(false);
  });
});

describe("isAnyAdvertiserRestricted — 여러 대상 한 번에", () => {
  it("배열 함수 ad_advertiser_any_restricted 가 있으면 DB 를 한 번만 부른다", async () => {
    const { sb, rpcCalls } = createFakeSb({
      rpc: (fn) => (fn === "ad_advertiser_any_restricted" ? { data: true, error: null } : { data: false, error: null }),
    });
    expect(
      await isAnyAdvertiserRestricted(sb, [
        { type: "member", id: MEMBER },
        { type: "store", id: STORE },
      ])
    ).toBe(true);
    expect(rpcCalls).toEqual([
      {
        fn: "ad_advertiser_any_restricted",
        args: { p_subject_types: ["member", "store"], p_subject_ids: [MEMBER, STORE] },
      },
    ]);
  });

  it("배열 함수가 아직 없으면(PGRST202) 대상마다 예전 함수로", async () => {
    const { sb, rpcCalls } = createFakeSb({
      rpc: (fn, args) =>
        fn === "ad_advertiser_any_restricted"
          ? { data: null, error: { message: "missing", code: "PGRST202" } }
          : { data: args.p_subject_type === "store", error: null },
    });
    expect(
      await isAnyAdvertiserRestricted(sb, [
        { type: "member", id: MEMBER },
        { type: "store", id: STORE },
      ])
    ).toBe(true);
    expect(rpcCalls.map((c) => c.fn)).toEqual([
      "ad_advertiser_any_restricted",
      "ad_advertiser_is_restricted",
      "ad_advertiser_is_restricted",
    ]);
  });
});

describe("구매 차단 응답", () => {
  it("제한 중이면 403 { ok:false, error:'ad_restricted' }", async () => {
    const { sb } = restrictedSb(new Set([`member:${MEMBER}`]));
    const res = await blockIfAdRestricted(sb, [{ type: "member", id: MEMBER }]);
    expect(res?.status).toBe(403);
    expect(await res?.json()).toEqual({ ok: false, error: "ad_restricted", code: "ad_restricted" });
  });

  it("제한 없으면 null (다음 단계로)", async () => {
    const { sb } = restrictedSb(new Set());
    expect(await blockIfAdRestricted(sb, [{ type: "member", id: MEMBER }])).toBeNull();
  });

  it("adRestrictedResponse 는 403", () => {
    expect(adRestrictedResponse().status).toBe(403);
  });
});

describe("restrictAdvertiser", () => {
  const base = { subjectType: "member", subjectId: MEMBER, duration: "7d", reasonCode: "false_ad", adminId: ADMIN };

  it("잘못된 값은 400 (구분·기간·사유)", async () => {
    const { sb } = restrictedSb(new Set());
    expect(await restrictAdvertiser(sb, { ...base, subjectType: "user" })).toMatchObject({ ok: false, httpStatus: 400 });
    expect(await restrictAdvertiser(sb, { ...base, duration: "90d" })).toMatchObject({ error: "invalid_duration" });
    expect(await restrictAdvertiser(sb, { ...base, reasonCode: "spam" })).toMatchObject({ error: "invalid_reason_code" });
    expect(await restrictAdvertiser(sb, { ...base, subjectId: "abc" })).toMatchObject({ error: "subject_required" });
  });

  it("대상이 없으면 404 subject_not_found", async () => {
    const { sb } = restrictedSb(new Set(), { profiles: () => ({ data: null, error: null }) });
    expect(await restrictAdvertiser(sb, base)).toMatchObject({ ok: false, error: "subject_not_found", httpStatus: 404 });
  });

  it("이미 제한 중이면 409 already_restricted (중복 등록 없음)", async () => {
    const { sb, queries } = restrictedSb(new Set([`member:${MEMBER}`]), {
      profiles: () => ({ data: { id: MEMBER }, error: null }),
    });
    expect(await restrictAdvertiser(sb, base)).toMatchObject({ ok: false, error: "already_restricted", httpStatus: 409 });
    expect(queries.some((q) => q.op === "insert")).toBe(false);
  });

  it("7일 등록 = ends_at 7일 뒤 · 감사 ad_restriction.create", async () => {
    const now = new Date("2026-12-01T00:00:00.000Z");
    const { sb, queries } = restrictedSb(new Set(), {
      stores: () => ({ data: { id: STORE }, error: null }),
      ad_advertiser_restrictions: () => ({ data: { id: ROW }, error: null }),
    });
    const res = await restrictAdvertiser(sb, { ...base, subjectType: "store", subjectId: STORE, memo: " note ", now });
    expect(res).toEqual({ ok: true, id: ROW });
    const ins = queries.find((q) => q.op === "insert");
    expect(ins?.payload).toMatchObject({
      subject_type: "store",
      subject_id: STORE,
      starts_at: "2026-12-01T00:00:00.000Z",
      ends_at: "2026-12-08T00:00:00.000Z",
      reason_code: "false_ad",
      memo: "note",
      created_by: ADMIN,
    });
    expect(appendAuditLog).toHaveBeenCalledWith(sb, expect.objectContaining({ action: "ad_restriction.create" }));
  });
});

describe("liftRestriction", () => {
  it("해제 안 된 행만 해제 (lifted_at is null 조건)", async () => {
    const { sb, queries } = createFakeSb({
      tables: {
        ad_advertiser_restrictions: (q) =>
          q.op === "update"
            ? { data: [{ id: ROW }], error: null }
            : { data: { id: ROW, subject_type: "member", subject_id: MEMBER, lifted_at: null }, error: null },
      },
    });
    expect(await liftRestriction(sb, { id: ROW, adminId: ADMIN })).toEqual({ ok: true, id: ROW });
    const upd = queries.find((q) => q.op === "update")!;
    expect(filterValue(upd, "is", "lifted_at")).toBeNull();
    expect(upd.payload).toMatchObject({ lifted_by: ADMIN });
  });

  it("이미 해제된 행은 409 already_lifted", async () => {
    const { sb } = createFakeSb({
      tables: {
        ad_advertiser_restrictions: () => ({
          data: { id: ROW, subject_type: "member", subject_id: MEMBER, lifted_at: "2026-12-01T00:00:00Z" },
          error: null,
        }),
      },
    });
    expect(await liftRestriction(sb, { id: ROW, adminId: ADMIN })).toMatchObject({ ok: false, error: "already_lifted" });
  });
});

describe("계약 값", () => {
  it("기간 3개 — 7일·30일·영구(null)", () => {
    const now = new Date("2026-12-01T00:00:00.000Z");
    expect(adRestrictionEndsAt("7d", now)).toBe("2026-12-08T00:00:00.000Z");
    expect(adRestrictionEndsAt("30d", now)).toBe("2026-12-31T00:00:00.000Z");
    expect(adRestrictionEndsAt("permanent", now)).toBeNull();
  });

  it("상태 = 해제 > 기간 끝남 > 제한 중 (DB 판정과 같음)", () => {
    const now = new Date("2026-12-10T00:00:00.000Z");
    expect(adRestrictionState({ ends_at: null, lifted_at: null }, now)).toBe("active");
    expect(adRestrictionState({ ends_at: "2026-12-08T00:00:00.000Z", lifted_at: null }, now)).toBe("expired");
    expect(adRestrictionState({ ends_at: null, lifted_at: "2026-12-09T00:00:00.000Z" }, now)).toBe("lifted");
  });
});
