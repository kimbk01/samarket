/**
 * 어드민 감사 5단계 G1 — 매장 배너(store_banners)·고객용 매장 공지(store_notices)를 관리자가 보고 내린다.
 * GET(관리자 전원) · PATCH 숨김/다시 보이기 · DELETE (business 키 · 사유 필수 · 감사 기록 · 고객 매장 캐시 무효화).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const appendAuditLog = vi.fn(async () => undefined);
const bump = vi.fn();
const revalidate = vi.fn();
const removeImages = vi.fn(async () => ({ removed: [], failed: [] }));
let permissionOk = true;
let routeAdmin = true;

type Row = Record<string, unknown>;
let rowsByTable: Record<string, Row[]>;
let tableError: Record<string, { code?: string; message: string } | null>;
let calls: Array<{ table: string; op: string; patch?: Row; eqs: Array<[string, unknown]> }>;

function makeSb() {
  return {
    from(table: string) {
      const call: { table: string; op: string; patch?: Row; eqs: Array<[string, unknown]> } = { table, op: "select", eqs: [] };
      calls.push(call);
      const result = () => {
        const err = tableError[table] ?? null;
        if (err) return { data: null, error: err };
        if (call.op !== "select") return { data: null, error: null };
        const rows = (rowsByTable[table] ?? []).filter((r) => call.eqs.every(([c, v]) => r[c] === v));
        return { data: rows, error: null };
      };
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => {
          call.eqs.push([c, v]);
          return b;
        },
        order: () => b,
        update: (patch: Row) => {
          call.op = "update";
          call.patch = patch;
          return b;
        },
        delete: () => {
          call.op = "delete";
          return b;
        },
        maybeSingle: async () => {
          const r = result();
          return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: r.error };
        },
        then: (resolve: (v: unknown) => unknown) => resolve(result()),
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
vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: async () => routeAdmin }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => makeSb() }));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: (...a: unknown[]) => appendAuditLog(...(a as [])) }));
vi.mock("@/lib/audit/request-meta", () => ({ getAuditRequestMeta: () => ({ ip: null, userAgent: null }) }));
vi.mock("@/lib/stores/store-public-shared-cache-generation", () => ({
  bumpStorePublicSharedCacheGeneration: (r: string) => bump(r),
}));
vi.mock("@/lib/stores/revalidate-store-consumer-paths", () => ({
  revalidateStoreConsumerPathsBySlug: (s: string) => revalidate(s),
}));
vi.mock("@/lib/stores/store-public-cache-invalidate-server", () => ({ invalidateStorePublicCachesForSlugOnServer: vi.fn() }));
vi.mock("@/lib/media/canonical-image-lifecycle.server", () => ({
  removeCanonicalImagesFromPublicUrls: (...a: unknown[]) => removeImages(...(a as [])),
  collectCanonicalImagePublicUrls: (v: unknown) => (Array.isArray(v) ? v : []),
  diffRemovedImageUrls: () => [],
}));

import * as bannersRoute from "@/app/api/admin/stores/[id]/banners/route";
import * as noticesRoute from "@/app/api/admin/stores/[id]/notices/route";

const ctx = { params: Promise.resolve({ id: "store-1" }) };
function req(method: string, body?: unknown) {
  return new Request("http://localhost/api/admin/stores/store-1/x", {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }) as never;
}

beforeEach(() => {
  appendAuditLog.mockClear();
  bump.mockClear();
  revalidate.mockClear();
  removeImages.mockClear();
  permissionOk = true;
  routeAdmin = true;
  calls = [];
  tableError = {};
  rowsByTable = {
    stores: [{ id: "store-1", slug: "store-one" }],
    store_banners: [
      { id: "b-1", store_id: "store-1", image_url: "https://x/b.png", title: "Sale", is_active: true },
      { id: "b-9", store_id: "store-9", image_url: "https://x/o.png", title: "Other", is_active: true },
    ],
    store_notices: [{ id: "n-1", store_id: "store-1", title: "Closed Monday", is_active: true, images_json: [] }],
  };
});

describe("G1 매장 배너 — 관리자", () => {
  it("GET: 관리자 전원 · 이 매장 배너 목록 (응답 모양 = 사장님 GET 과 같은 banners 배열)", async () => {
    const res = await bannersRoute.GET(req("GET"), ctx);
    expect(res.status).toBe(200);
    const j = (await res.json()) as { ok: boolean; banners: Row[] };
    expect(j.ok).toBe(true);
    expect(j.banners.map((b) => b.id)).toEqual(["b-1"]);
  });

  it("GET: 관리자가 아니면 403", async () => {
    routeAdmin = false;
    expect((await bannersRoute.GET(req("GET"), ctx)).status).toBe(403);
  });

  it("PATCH 숨김: business 키가 없으면 403 · 쓰기 없음", async () => {
    permissionOk = false;
    const res = await bannersRoute.PATCH(req("PATCH", { banner_id: "b-1", is_active: false, reason: "규정 위반 이미지" }), ctx);
    expect(res.status).toBe(403);
    expect(calls.filter((c) => c.op !== "select")).toHaveLength(0);
  });

  it("PATCH 숨김: 사유가 없으면 400 reason_required · 쓰기 없음", async () => {
    const res = await bannersRoute.PATCH(req("PATCH", { banner_id: "b-1", is_active: false }), ctx);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("reason_required");
    expect(calls.filter((c) => c.op !== "select")).toHaveLength(0);
  });

  it("PATCH 숨김: is_active=false 저장(이 매장 행만) · 감사 store.banner_hide · 고객 매장 캐시 무효화", async () => {
    const res = await bannersRoute.PATCH(req("PATCH", { banner_id: "b-1", is_active: false, reason: "규정 위반 이미지" }), ctx);
    expect(res.status).toBe(200);
    const up = calls.find((c) => c.table === "store_banners" && c.op === "update");
    expect(up?.patch).toEqual({ is_active: false });
    expect(up?.eqs).toEqual(expect.arrayContaining([["id", "b-1"], ["store_id", "store-1"]]));
    const audit = (appendAuditLog.mock.calls[0] as unknown[])[1] as Row;
    expect(audit).toMatchObject({ target_type: "store", target_id: "store-1", action: "store.banner_hide" });
    expect(audit.after_json).toMatchObject({ banner_id: "b-1", is_active: false, reason: "규정 위반 이미지" });
    expect(audit.before_json).toMatchObject({ is_active: true });
    expect(revalidate).toHaveBeenCalledWith("store-one");
    expect(bump).toHaveBeenCalled();
  });

  it("PATCH: 다른 매장 배너면 404 · 감사 없음", async () => {
    const res = await bannersRoute.PATCH(req("PATCH", { banner_id: "b-9", is_active: false, reason: "규정 위반" }), ctx);
    expect(res.status).toBe(404);
    expect(appendAuditLog).not.toHaveBeenCalled();
  });

  it("DELETE: 사유 필수 · 삭제 + 감사 store.banner_delete + 캐시 무효화", async () => {
    expect((await bannersRoute.DELETE(req("DELETE", { banner_id: "b-1" }), ctx)).status).toBe(400);
    const res = await bannersRoute.DELETE(req("DELETE", { banner_id: "b-1", reason: "사장님 요청 삭제" }), ctx);
    expect(res.status).toBe(200);
    const del = calls.find((c) => c.table === "store_banners" && c.op === "delete");
    expect(del?.eqs).toEqual(expect.arrayContaining([["id", "b-1"], ["store_id", "store-1"]]));
    const audit = (appendAuditLog.mock.calls[0] as unknown[])[1] as Row;
    expect(audit).toMatchObject({ target_id: "store-1", action: "store.banner_delete" });
    expect(audit.after_json).toMatchObject({ banner_id: "b-1", reason: "사장님 요청 삭제" });
    expect(bump).toHaveBeenCalled();
  });
});

describe("G1 고객용 매장 공지 — 관리자", () => {
  it("GET: 이 매장 공지 목록 (notices 배열)", async () => {
    const j = (await (await noticesRoute.GET(req("GET"), ctx)).json()) as { ok: boolean; notices: Row[] };
    expect(j.ok).toBe(true);
    expect(j.notices.map((n) => n.id)).toEqual(["n-1"]);
  });

  it("GET: 테이블이 없으면 빈 목록이 아니라 503 store_notices_unavailable", async () => {
    tableError.store_notices = { code: "PGRST205", message: "Could not find the table 'public.store_notices'" };
    const res = await noticesRoute.GET(req("GET"), ctx);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: string }).error).toBe("store_notices_unavailable");
  });

  it("PATCH 다시 보이기: is_active=true · 감사 store.notice_show · 사유 필수", async () => {
    rowsByTable.store_notices[0]!.is_active = false;
    expect((await noticesRoute.PATCH(req("PATCH", { notice_id: "n-1", is_active: true }), ctx)).status).toBe(400);
    const res = await noticesRoute.PATCH(req("PATCH", { notice_id: "n-1", is_active: true, reason: "확인 완료" }), ctx);
    expect(res.status).toBe(200);
    expect(calls.find((c) => c.table === "store_notices" && c.op === "update")?.patch).toEqual({ is_active: true });
    expect(((appendAuditLog.mock.calls[0] as unknown[])[1] as Row).action).toBe("store.notice_show");
    expect(bump).toHaveBeenCalled();
  });

  it("DELETE: business 키 없으면 403 · 있으면 삭제 + 감사 store.notice_delete", async () => {
    permissionOk = false;
    expect((await noticesRoute.DELETE(req("DELETE", { notice_id: "n-1", reason: "허위 공지" }), ctx)).status).toBe(403);
    permissionOk = true;
    const res = await noticesRoute.DELETE(req("DELETE", { notice_id: "n-1", reason: "허위 공지" }), ctx);
    expect(res.status).toBe(200);
    expect(calls.some((c) => c.table === "store_notices" && c.op === "delete")).toBe(true);
    expect(((appendAuditLog.mock.calls[0] as unknown[])[1] as Row).action).toBe("store.notice_delete");
  });
});
