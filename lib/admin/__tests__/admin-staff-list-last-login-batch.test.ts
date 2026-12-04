/**
 * 재감사 v2 §5-5 — GET /api/admin/staff: 관리자마다 auth.admin.getUserById 를 부르던 N+1 을 DB 함수 1회로.
 * 응답(last_login_at 포함)은 예전과 같아야 한다 — 스냅샷은 고치기 전 라우트로 만든 값.
 */
import "@/lib/i18n/admin-catalog";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { makeMemorySupabase, type MemRow } from "./helpers/postgrest-memory-fake";

const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const AUTH: Record<string, MemRow> = {
  [U(1)]: { id: U(1), last_sign_in_at: "2026-12-01T01:00:00.000Z" },
  [U(2)]: { id: U(2), last_sign_in_at: null },
  [U(3)]: { id: U(3), last_sign_in_at: "2026-11-30T09:00:00.000Z" },
};

const TABLES: Record<string, MemRow[]> = {
  admin_memberships: [
    { user_id: U(1), role: "super_admin", admin_tier: "master", status: "active", granted_by: null, created_at: "2026-10-01T00:00:00Z" },
    { user_id: U(2), role: "admin", admin_tier: "manager", status: "active", granted_by: U(1), created_at: "2026-10-02T00:00:00Z" },
    { user_id: U(3), role: "admin", admin_tier: "operator", status: "active", granted_by: U(1), created_at: "2026-10-03T00:00:00Z" },
    { user_id: U(4), role: "admin", admin_tier: "operator", status: "active", granted_by: U(1), created_at: "2026-10-04T00:00:00Z" },
  ],
  profiles: [
    { id: U(1), username: "boss", email: "b@x.test", nickname: "Boss", display_name: null, role: "admin", status: "active", deleted_at: null, created_at: "2026-09-01T00:00:00Z" },
    { id: U(2), username: "m", email: "m@x.test", nickname: null, display_name: "Manager", role: "user", status: "active", deleted_at: null, created_at: "2026-09-02T00:00:00Z" },
    { id: U(3), username: null, email: "o@x.test", nickname: "Op", display_name: null, role: "user", status: "deleted", deleted_at: null, created_at: "2026-09-03T00:00:00Z" },
    { id: U(4), username: "nologin", email: null, nickname: "NoAuth", display_name: null, role: "user", status: "active", deleted_at: null, created_at: "2026-09-04T00:00:00Z" },
  ],
  admin_staff_permissions: [{ user_id: U(3), permission_key: "users" }],
};

let mem: ReturnType<typeof makeMemorySupabase>;
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireSuperAdmin: async () => ({ ok: true, sb: mem.sb, actor: { userId: U(1) } }),
}));

async function run() {
  mem = makeMemorySupabase({
    tables: TABLES,
    authUsers: AUTH,
    rpc: {
      admin_auth_last_sign_in: (args) => ({
        data: ((args.p_user_ids as string[]) ?? [])
          .filter((id) => AUTH[id])
          .map((id) => ({ user_id: id, last_sign_in_at: AUTH[id].last_sign_in_at })),
        error: null,
      }),
    },
  });
  vi.resetModules();
  const { GET } = await import("@/app/api/admin/staff/route");
  const res = await GET();
  return { body: await res.json(), calls: mem.calls };
}

const SNAPSHOT = path.join(__dirname, "fixtures/admin-staff-list-snapshot.json");

describe("GET /api/admin/staff — 마지막 로그인 한 번에 읽기 (§5-5)", () => {
  it("응답이 고치기 전과 같다", async () => {
    const { body } = await run();
    if (process.env.WRITE_ADMIN_STAFF_SNAPSHOT === "1" || !existsSync(SNAPSHOT)) {
      writeFileSync(SNAPSHOT, `${JSON.stringify(body, null, 2)}\n`);
    }
    expect(body).toEqual(JSON.parse(readFileSync(SNAPSHOT, "utf8")));
  });

  it("관리자 수와 상관없이 auth 개별 조회 0회 · DB 호출 4회 이하", async () => {
    const { calls } = await run();
    expect(calls.filter((c) => c.kind === "auth")).toHaveLength(0);
    expect(calls.length).toBeLessThanOrEqual(4);
  });
});
