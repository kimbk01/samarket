import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import {
  feeReliefHttpStatus,
  feeReliefPublicError,
  parseFeeReliefDraftBody,
  parseFeeReliefPatchBody,
} from "@/app/api/admin/fee-reliefs/fee-relief-route-helpers";

/**
 * 관리자 감면 API — 읽기는 관리자(isRouteAdmin), 쓰기는 super_admin(requireSuperAdmin) + 감사 기록,
 * revision 충돌(409)은 다시 저장하지 않는다. (수수료 정책 API 와 같은 문)
 */
const requireSuperAdmin = vi.fn();
const isRouteAdmin = vi.fn(async () => true);
const updateFeeReliefRule = vi.fn();
const getFeeReliefRule = vi.fn();
const getFeeReliefRuleRow = vi.fn();
const revalidateTag = vi.fn();
vi.mock("next/cache", () => ({ revalidateTag: (...a: unknown[]) => revalidateTag(...a) }));
vi.mock("@/lib/delivery/launch/delivery-launch-settings.server", () => ({ DELIVERY_LAUNCH_SERVER_CACHE_TAG: "delivery-launch" }));
const appendAuditLog = vi.fn(async () => undefined);
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireSuperAdmin: () => requireSuperAdmin(),
  requireAdminApiActor: async () => ({ ok: true, actor: { isSuperAdmin: true } }),
}));
vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: () => isRouteAdmin() }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => ({}) }));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: (...a: unknown[]) => appendAuditLog(...(a as [])) }));
vi.mock("@/lib/audit/request-meta", () => ({ getAuditRequestMeta: () => ({ ip: null, userAgent: null }) }));
vi.mock("@/lib/admin/load-admin-actor-names", () => ({
  loadAdminActorNames: async () => new Map(),
  adminActorLabel: () => null,
}));
vi.mock("@/lib/stores/fee-relief/fee-relief.server", () => ({
  updateFeeReliefRule: (...a: unknown[]) => updateFeeReliefRule(...a),
  getFeeReliefRule: (...a: unknown[]) => getFeeReliefRule(...a),
  getFeeReliefRuleRow: (...a: unknown[]) => getFeeReliefRuleRow(...a),
  loadFeeReliefSummary: async () => ({ ok: true, value: { totals: {}, byStore: [], byRule: [] } }),
}));

const ID = "a0000000-0000-4000-8000-000000000001";
const RULE = {
  id: ID,
  nameKo: "n",
  nameEn: "n",
  kind: "free",
  reliefFeePercent: null,
  scope: "all",
  categoryId: null,
  topicId: null,
  storeIds: [],
  startsAt: "2026-12-01T00:00:00Z",
  endsAt: "2027-03-01T00:00:00Z",
  isLaunchPromise: true,
  reason: "r",
  cancelledAt: null,
  revision: 3,
  createdAt: "",
  updatedAt: "",
};

function patchReq(body: unknown) {
  return new NextRequest(`http://localhost/api/admin/fee-reliefs/${ID}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

describe("admin fee relief route helpers", () => {
  it("maps error codes to HTTP status and hides unknown DB text", () => {
    expect(feeReliefHttpStatus("stale_revision")).toBe(409);
    expect(feeReliefHttpStatus("not_found")).toBe(404);
    expect(feeReliefHttpStatus("forbidden")).toBe(403);
    expect(feeReliefHttpStatus("migration_missing")).toBe(503);
    expect(feeReliefHttpStatus("end_in_past")).toBe(400);
    expect(feeReliefHttpStatus("duplicate key value violates")).toBe(500);
    expect(feeReliefPublicError("duplicate key value violates")).toBe("server_error");
    expect(feeReliefPublicError("before_signed_promise")).toBe("before_signed_promise");
  });

  it("parses draft and patch bodies", () => {
    expect(parseFeeReliefDraftBody({ kind: "x", scope: "all" })).toBeNull();
    const d = parseFeeReliefDraftBody({ kind: "rate", scope: "store", reliefFeePercent: "3", storeIds: ["s1", "s1", " "] });
    expect(d?.reliefFeePercent).toBe(3);
    expect(d?.storeIds).toEqual(["s1"]);
    expect(parseFeeReliefPatchBody({ revision: 1, action: "stop", reason: "x" })).toEqual({ error: "reason_required" });
    expect(parseFeeReliefPatchBody({ revision: 1, action: "change_end", reason: "ok", newEndDay: "x" })).toEqual({
      error: "invalid_window",
    });
    expect(parseFeeReliefPatchBody({ revision: 1, action: "delete", reason: "ok" })).toEqual({ error: "invalid_input" });
    expect(parseFeeReliefPatchBody({ revision: 2, action: "change_end", reason: "ok", newEndDay: "2027-02-28" })).toEqual({
      revision: 2,
      action: "change_end",
      newEndDay: "2027-02-28",
      reason: "ok",
    });
  });
});

describe("PATCH /api/admin/fee-reliefs/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    requireSuperAdmin.mockResolvedValue({ ok: true, actor: { userId: "u1", isSuperAdmin: true } });
    getFeeReliefRule.mockResolvedValue({ ok: true, value: { rule: RULE, logs: [], stoppedAt: null } });
    getFeeReliefRuleRow.mockResolvedValue({ ok: true, value: RULE });
  });

  it("returns 409 on stale revision, calls the DB once and writes no audit", async () => {
    updateFeeReliefRule.mockResolvedValue({ ok: false, error: "stale_revision" });
    const { PATCH } = await import("@/app/api/admin/fee-reliefs/[id]/route");
    const res = await PATCH(patchReq({ revision: 3, action: "stop", reason: "end early" }), { params: Promise.resolve({ id: ID }) });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, error: "stale_revision" });
    expect(updateFeeReliefRule).toHaveBeenCalledTimes(1);
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("change_end sends the Manila end day as exclusive next-day 00:00 PHT and audits", async () => {
    updateFeeReliefRule.mockResolvedValue({ ok: true, value: { ...RULE, revision: 4 } });
    const { PATCH } = await import("@/app/api/admin/fee-reliefs/[id]/route");
    const res = await PATCH(patchReq({ revision: 3, action: "change_end", newEndDay: "2027-02-28", reason: "extend" }), {
      params: Promise.resolve({ id: ID }),
    });
    expect(res.status).toBe(200);
    expect(updateFeeReliefRule.mock.calls[0]?.[1]).toMatchObject({
      id: ID,
      revision: 3,
      action: "change_end",
      newEndsAt: "2027-02-28T16:00:00.000Z",
      actorId: "u1",
    });
    expect(appendAuditLog).toHaveBeenCalledTimes(1);
    // 오픈 기념 약속을 바꾸면 「~까지 무료」 저장본(60초)을 바로 비운다 · 감사 이전 값은 규칙 한 줄만 읽는다(변경 기록 없음)
    expect(revalidateTag).toHaveBeenCalledWith("delivery-launch", { expire: 0 });
    expect(getFeeReliefRuleRow).toHaveBeenCalledTimes(1);
    expect(getFeeReliefRule).not.toHaveBeenCalled();
  });

  it("a non-promise rule change does not touch the opening cache", async () => {
    getFeeReliefRuleRow.mockResolvedValue({ ok: true, value: { ...RULE, isLaunchPromise: false } });
    updateFeeReliefRule.mockResolvedValue({ ok: true, value: { ...RULE, isLaunchPromise: false, revision: 4 } });
    const { PATCH } = await import("@/app/api/admin/fee-reliefs/[id]/route");
    const res = await PATCH(patchReq({ revision: 3, action: "stop", reason: "end early" }), { params: Promise.resolve({ id: ID }) });
    expect(res.status).toBe(200);
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("before_signed_promise returns the signed end and no write", async () => {
    updateFeeReliefRule.mockResolvedValue({ ok: false, error: "before_signed_promise", signedPromiseEnd: "2027-03-01T00:00:00+08:00" });
    const { PATCH } = await import("@/app/api/admin/fee-reliefs/[id]/route");
    const res = await PATCH(patchReq({ revision: 3, action: "stop", reason: "end early" }), { params: Promise.resolve({ id: ID }) });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ ok: false, error: "before_signed_promise", signedPromiseEnd: "2027-03-01T00:00:00+08:00" });
    expect(appendAuditLog).not.toHaveBeenCalled();
    expect(revalidateTag).not.toHaveBeenCalled();
  });

  it("writes are super_admin only", async () => {
    requireSuperAdmin.mockResolvedValue({ ok: false, response: new Response(null, { status: 403 }) });
    const { PATCH } = await import("@/app/api/admin/fee-reliefs/[id]/route");
    const res = await PATCH(patchReq({ revision: 3, action: "stop", reason: "end early" }), { params: Promise.resolve({ id: ID }) });
    expect(res.status).toBe(403);
    expect(updateFeeReliefRule).not.toHaveBeenCalled();
  });
});

describe("route gates (structure check)", () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
  it("list/create: GET = one admin check (requireAdminApiActor), POST = requireSuperAdmin + audit + cache; preview is read-only", () => {
    const list = read("app/api/admin/fee-reliefs/route.ts");
    // 권한 확인은 요청당 1번 — 읽기 문(관리자)과 쓰기 버튼 여부(최고 관리자)를 같은 결과로 (마무리 감사)
    expect(list).not.toContain("isRouteAdmin");
    expect(list.match(/requireAdminApiActor\(\)/g)).toHaveLength(1);
    expect(list).toContain("res.value.isLaunchPromise) revalidateTag(DELIVERY_LAUNCH_SERVER_CACHE_TAG");
    const detail = read("app/api/admin/fee-reliefs/[id]/route.ts");
    expect(detail).not.toContain("isRouteAdmin");
    expect(detail.match(/requireAdminApiActor\(\)/g)).toHaveLength(1);
    expect(list).toMatch(/export async function POST[\s\S]*requireSuperAdmin\(\)[\s\S]*appendAuditLog/);
    expect(list).toContain('"this_month"');
    const preview = read("app/api/admin/fee-reliefs/preview/route.ts");
    expect(preview).toContain("isRouteAdmin()");
    expect(preview).not.toContain("appendAuditLog");
  });
});
