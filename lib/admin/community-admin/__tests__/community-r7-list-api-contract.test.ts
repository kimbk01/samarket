/**
 * R7 목록 표준 — 커뮤니티 목록 API 계약 (가짜 DB).
 * `limit`(20/50/100 만) · `offset` → `.range(offset, offset+limit-1)` · `total` = DB count(exact) · 고정 상한 제거.
 * 파라미터가 없을 때의 기존 응답(다른 호출자 호환)도 함께 고정한다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createFakeCommunitySupabase, type FakeCall, type FakeResult } from "./fake-community-supabase";

let handler: (call: FakeCall) => FakeResult = () => ({ data: [], error: null });
const fake = createFakeCommunitySupabase((c) => handler(c));

vi.mock("@/lib/admin/community-admin/community-admin-guards", () => ({
  requireCommunityAdmin: async () => ({ ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fake.sb }),
}));
// AD2-08 (2026-11-07): 커뮤니티 상위노출 목록 조회 = 공통 광고 화면과 같은 활성 관리자 전원(requireAdminApiActor)
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminApiActor: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: fake.sb }),
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: fake.sb }),
}));
vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: async () => ({ ok: true, userId: "admin-1" }),
}));
vi.mock("@/lib/chat/supabase-server", () => ({
  getSupabaseServer: () => fake.sb,
}));
vi.mock("@/lib/chats/resolve-author-nickname", () => ({
  fetchNicknamesForUserIds: async () => new Map<string, string>(),
}));
vi.mock("@/lib/admin-community/member-identity", () => ({
  loadAdminMemberIdentityMap: async () => new Map(),
  formatAdminMemberLabel: () => "회원",
}));

import { GET as noticesGET } from "@/app/api/admin/community/notices/route";
import { GET as sectionsGET } from "@/app/api/admin/community/sections/route";

const req = (path: string, params: Record<string, string> = {}) =>
  new NextRequest(`http://localhost${path}?${new URLSearchParams(params).toString()}`);

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}


beforeEach(() => {
  fake.calls.length = 0;
  handler = () => ({ data: [], error: null });
});

// 재감사 v2 §7 (2026-12-04): 호출처 없던 `GET /api/admin/community-promotion-orders` 삭제 — 목록 시험 삭제

describe("GET /api/admin/community/notices — 고정 100건 상한 제거", () => {
  it("limit=20&offset=40 → range(40, 59) · total = DB count · 메모리 필터 없음", async () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      id: `n${i}`,
      user_id: "u",
      // 종료 시각이 지난 행도 DB 가 돌려주면 그대로 (행 수 = 페이지, total = count) — 걸러내기는 DB 조건
      notice_ends_at: i === 0 ? "2000-01-01T00:00:00Z" : null,
    }));
    handler = (c) =>
      c.table === "community_posts" && c.filters.some(([k, col]) => k === "eq" && col === "is_notice")
        ? { data: rows, error: null, count: 87 }
        : { data: [], error: null };
    const res = await noticesGET(req("/api/admin/community/notices", { tab: "live", limit: "20", offset: "40" }));
    const j = await json(res);
    const call = fake.calls.find((c) => c.table === "community_posts" && c.filters.some(([, col]) => col === "is_notice"))!;
    expect(call.range).toEqual([40, 59]);
    expect(call.limit).toBeUndefined();
    expect(j.total).toBe(87);
    expect((j.notices as unknown[]).length).toBe(20);
    // 게시 중 = 시작·종료 조건 모두 DB (or 안의 and(or, or))
    const or = call.filters.find(([k]) => k === "or")?.[2];
    expect(String(or)).toContain("notice_ends_at.is.null");
    expect(String(or)).toContain("notice_starts_at.is.null");
  });

  it("limit 이 없으면 기존처럼 최근 100건 (다른 호출자 호환)", async () => {
    await noticesGET(req("/api/admin/community/notices", { tab: "ended" }));
    const call = fake.calls.find((c) => c.table === "community_posts" && c.filters.some(([, col]) => col === "is_notice"))!;
    expect(call.limit).toBe(100);
    expect(call.range).toBeUndefined();
  });
});

describe("GET /api/admin/community/sections — 조회 실패는 오류", () => {
  it("DB 오류 → 500 (「섹션 없음」과 구분)", async () => {
    handler = () => ({ data: null, error: { message: "boom" } });
    const res = await sectionsGET();
    expect(res.status).toBe(500);
  });
});
