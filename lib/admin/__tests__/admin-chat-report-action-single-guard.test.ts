/**
 * 재감사 v2 §4-8 잔여 — POST /api/admin/chat/report-queue/action: 공통 틀 가드(`requireAdminFirst`) 뒤에
 * 출처별 가드(방 권한·거래·거래 채팅)가 관리자 확인(`requireAdminApiActor`)을 **한 번 더** 돌던 것.
 * 같은 요청의 actor 를 넘겨 관리자 확인은 1번이어야 한다 (출처 3종 모두).
 */
import "@/lib/i18n/admin-catalog";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { makeMemorySupabase } from "./helpers/postgrest-memory-fake";

let mem: ReturnType<typeof makeMemorySupabase>;
let actorCalls = 0;
vi.mock("@/lib/admin/require-admin-permission", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/admin/require-admin-permission")>();
  return {
    ...real,
    requireAdminApiActor: async () => {
      actorCalls += 1;
      return {
        ok: true,
        sb: mem.sb,
        actor: { userId: "a", profile: { id: "a" }, role: "admin", permissions: ["chats", "products"], isSuperAdmin: false },
      };
    },
  };
});

async function post(body: Record<string, unknown>) {
  mem = makeMemorySupabase({ tables: {} });
  actorCalls = 0;
  const { POST } = await import("@/app/api/admin/chat/report-queue/action/route");
  const res = await POST(
    new NextRequest("http://x/api/admin/chat/report-queue/action", { method: "POST", body: JSON.stringify(body) })
  );
  return { status: res.status, actorCalls };
}

describe("chat/report-queue/action — 관리자 확인 1번 (§4-8 잔여)", () => {
  for (const source of ["messenger", "trade_chat", "trade_report"] as const) {
    it(`${source}: 관리자 확인 1번 · 출처별 판정은 같은 actor 로`, async () => {
      const r = await post({ source, id: "00000000-0000-4000-8000-000000000001", action: "reviewing", reason: "검토 시작 사유" });
      expect(r.status).toBe(404);
      expect(r.actorCalls).toBe(1);
    });
  }
});
