/**
 * 어드민 감사 5단계 G3 — 매장 문의 관리자 PATCH (종료 · 관리자 답변). 사장님 답변과 구분 = `answered_by_user_id`
 * (관리자 답변은 관리자 id, 사장님 답변은 매장 사장님 id) — 운영 표의 기존 칸만 쓴다(DB 변경 없음).
 * business 키 · 사유 필수 · 감사 기록 · 사장님 문의 목록·배지 캐시 무효화.
 * 「숨김」은 결정 9(고객 문의 글 숨김 추가 안 함)와 충돌하고 숨김 칸도 없어 받지 않는다(400).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const appendAuditLog = vi.fn(async () => undefined);
const invalidateList = vi.fn();
const invalidateBadge = vi.fn();
let permissionOk = true;

type Row = Record<string, unknown>;
let inquiry: Row | null;
let updates: Array<{ patch: Row; eqs: Array<[string, unknown]> }>;
let updateReturns: Row[];

function makeSb() {
  return {
    from(table: string) {
      let call: { patch: Row; eqs: Array<[string, unknown]> } | null = null;
      const b: Record<string, unknown> = {
        select: () => (call ? Promise.resolve({ data: updateReturns, error: null }) : b),
        eq: (c: string, v: unknown) => {
          if (call) call.eqs.push([c, v]);
          return b;
        },
        in: (c: string, v: unknown) => {
          if (call) call.eqs.push([c, v]);
          return b;
        },
        update: (patch: Row) => {
          call = { patch, eqs: [] };
          updates.push(call);
          return b;
        },
        maybeSingle: async () =>
          table === "stores"
            ? { data: { id: "store-1", owner_user_id: "owner-1" }, error: null }
            : { data: inquiry, error: null },
      };
      return b;
    },
  };
}

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async (key: string) =>
    permissionOk && key === "business"
      ? { ok: true, actor: { userId: "admin-1" } }
      : { ok: false, response: new Response(JSON.stringify({ ok: false, error: "forbidden" }), { status: 403 }) },
}));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => makeSb() }));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: (...a: unknown[]) => appendAuditLog(...(a as [])) }));
vi.mock("@/lib/audit/request-meta", () => ({ getAuditRequestMeta: () => ({ ip: null, userAgent: null }) }));
vi.mock("@/lib/stores/owner-store-inquiries-list-cache", () => ({
  invalidateOwnerStoreInquiriesListCache: (s: string) => invalidateList(s),
}));
vi.mock("@/lib/chats/owner-hub-badge-cache", () => ({
  invalidateOwnerHubBadgeCache: (u: string) => invalidateBadge(u),
}));

import { PATCH } from "@/app/api/admin/store-inquiries/[id]/route";

const ctx = { params: Promise.resolve({ id: "inq-1" }) };
function req(body: unknown) {
  return new Request("http://localhost/api/admin/store-inquiries/inq-1", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as never;
}

beforeEach(() => {
  appendAuditLog.mockClear();
  invalidateList.mockClear();
  invalidateBadge.mockClear();
  permissionOk = true;
  updates = [];
  updateReturns = [{ id: "inq-1" }];
  inquiry = { id: "inq-1", store_id: "store-1", status: "open", answer: null, answered_by_user_id: null };
});

describe("G3 PATCH /api/admin/store-inquiries/[id]", () => {
  it("business 키가 없으면 403 · 쓰기 없음", async () => {
    permissionOk = false;
    expect((await PATCH(req({ action: "close", reason: "중복 문의" }), ctx)).status).toBe(403);
    expect(updates).toHaveLength(0);
  });

  it("사유가 없으면 400 reason_required", async () => {
    const res = await PATCH(req({ action: "close" }), ctx);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("reason_required");
    expect(updates).toHaveLength(0);
  });

  it("「숨김」은 받지 않는다 (결정 9 · 숨김 칸 없음) → 400 unknown_action", async () => {
    const res = await PATCH(req({ action: "hide", reason: "욕설" }), ctx);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("unknown_action");
  });

  it("종료: status=closed (본 상태 조건으로) · 감사 store.inquiry_close · 사장님 목록·배지 캐시 무효화", async () => {
    const res = await PATCH(req({ action: "close", reason: "중복 문의" }), ctx);
    expect(res.status).toBe(200);
    expect(updates[0]!.patch).toEqual({ status: "closed" });
    expect(updates[0]!.eqs).toEqual(expect.arrayContaining([["id", "inq-1"], ["status", "open"]]));
    const audit = (appendAuditLog.mock.calls[0] as unknown[])[1] as Row;
    expect(audit).toMatchObject({ target_type: "store", target_id: "store-1", action: "store.inquiry_close" });
    expect(audit.after_json).toMatchObject({ inquiry_id: "inq-1", status: "closed", reason: "중복 문의" });
    expect(invalidateList).toHaveBeenCalledWith("store-1");
    expect(invalidateBadge).toHaveBeenCalledWith("owner-1");
  });

  it("관리자 답변: answer·answered → answered_by_user_id = 관리자 id (사장님 답변과 구분) · 감사 store.inquiry_admin_answer", async () => {
    const res = await PATCH(req({ action: "answer", answer: "  매장에 확인했습니다. ", reason: "사장님 무응답 7일" }), ctx);
    expect(res.status).toBe(200);
    const patch = updates[0]!.patch;
    expect(patch).toMatchObject({ answer: "매장에 확인했습니다.", status: "answered", answered_by_user_id: "admin-1" });
    expect(typeof patch.answered_at).toBe("string");
    const audit = (appendAuditLog.mock.calls[0] as unknown[])[1] as Row;
    expect(audit.action).toBe("store.inquiry_admin_answer");
    expect(audit.after_json).toMatchObject({ inquiry_id: "inq-1", answered_by: "admin", reason: "사장님 무응답 7일" });
  });

  it("관리자 답변: 빈 답변 400 · 이미 답변된 문의는 덮어쓰지 않는다(409)", async () => {
    expect((await PATCH(req({ action: "answer", answer: " ", reason: "확인" }), ctx)).status).toBe(400);
    inquiry = { ...inquiry!, status: "answered", answer: "사장님 답변", answered_by_user_id: "owner-1" };
    const res = await PATCH(req({ action: "answer", answer: "관리자 답변", reason: "확인" }), ctx);
    expect(res.status).toBe(409);
    expect(updates).toHaveLength(0);
  });

  it("다른 사람이 먼저 바꿨으면(조건 0행) 409 · 감사 없음", async () => {
    updateReturns = [];
    const res = await PATCH(req({ action: "close", reason: "중복 문의" }), ctx);
    expect(res.status).toBe(409);
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("없는 문의 404", async () => {
    inquiry = null;
    expect((await PATCH(req({ action: "close", reason: "중복 문의" }), ctx)).status).toBe(404);
  });
});
