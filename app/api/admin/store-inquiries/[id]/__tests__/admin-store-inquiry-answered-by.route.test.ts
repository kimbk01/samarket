/**
 * 어드민 감사 5단계 G3 후속 — 매장 문의 목록 「답한 사람」 판정.
 * 답한 사람 id 가 관리자 계정(`admin_memberships` · 상태 무관)이면 admin, 그 밖은 owner.
 * (예전: 「지금 사장님 id 가 아니면 관리자」 → 사장님이 바뀐 매장의 옛 사장님 답변이 관리자 답변으로 보였다.)
 * 관리자 표 조회는 지금 사장님이 아닌 답변자 id 를 모아 1번만 · 그런 답변자가 없으면 조회 없음.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
let inquiries: Row[];
let calls: Array<{ table: string; ins: Array<[string, unknown]> }>;

function makeSb() {
  return {
    from(table: string) {
      const call = { table, ins: [] as Array<[string, unknown]> };
      calls.push(call);
      const data = () => {
        if (table === "store_inquiries") return inquiries;
        if (table === "stores") return [{ id: "store-1", store_name: "One", owner_user_id: "owner-new" }];
        if (table === "admin_memberships") {
          const ids = (call.ins.find(([c]) => c === "user_id")?.[1] ?? []) as string[];
          return ids.includes("admin-1") ? [{ user_id: "admin-1" }] : [];
        }
        return [];
      };
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        order: () => b,
        gte: () => b,
        lt: () => b,
        or: () => b,
        range: () => b,
        in: (c: string, v: unknown) => {
          call.ins.push([c, v]);
          return b;
        },
        limit: () => b,
        then: (resolve: (v: unknown) => unknown) => resolve({ data: data(), error: null, count: data().length }),
      };
      return b;
    },
  };
}

vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: async () => true }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => makeSb() }));
vi.mock("@/lib/admin-business/load-store-hub-summary", () => ({ loadActorLabels: async () => new Map() }));

import { GET } from "@/app/api/admin/store-inquiries/route";

const base = { store_id: "store-1", from_user_id: "u-1", inquiry_type: "store", subject: "s", content: "c", created_at: "2026-12-01T00:00:00Z" };

beforeEach(() => {
  calls = [];
  inquiries = [
    { ...base, id: "i-old", status: "answered", answer: "옛 사장님 답", answered_by_user_id: "owner-old" },
    { ...base, id: "i-admin", status: "answered", answer: "관리자 답", answered_by_user_id: "admin-1" },
    { ...base, id: "i-now", status: "answered", answer: "지금 사장님 답", answered_by_user_id: "owner-new" },
    { ...base, id: "i-open", status: "open", answer: null, answered_by_user_id: null },
  ];
});

describe("G3 답한 사람 = 관리자 계정이면 admin, 그 밖은 owner", () => {
  it("옛 사장님 답변 = owner · 관리자 = admin · 지금 사장님 = owner · 답 없음 = null", async () => {
    const j = (await (await GET(new Request("http://x/api/admin/store-inquiries"))).json()) as {
      inquiries: Array<{ id: string; answered_by_role: string | null }>;
    };
    const role = Object.fromEntries(j.inquiries.map((r) => [r.id, r.answered_by_role]));
    expect(role).toEqual({ "i-old": "owner", "i-admin": "admin", "i-now": "owner", "i-open": null });
  });

  it("관리자 표 조회 1번 · 지금 사장님이 아닌 답변자만 묻는다", async () => {
    await GET(new Request("http://x/api/admin/store-inquiries"));
    const adminCalls = calls.filter((c) => c.table === "admin_memberships");
    expect(adminCalls).toHaveLength(1);
    expect((adminCalls[0]!.ins[0]![1] as string[]).sort()).toEqual(["admin-1", "owner-old"]);
  });

  it("답변자가 모두 지금 사장님이면 관리자 표를 읽지 않는다", async () => {
    inquiries = [inquiries[2]!];
    await GET(new Request("http://x/api/admin/store-inquiries"));
    expect(calls.some((c) => c.table === "admin_memberships")).toBe(false);
  });
});
