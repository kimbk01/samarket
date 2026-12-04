/**
 * 재감사 v2 §5-6 — 알림 일괄 보관·복원: 100건을 건마다 4회씩 차례로(읽기 2 + 처리 + 감사) → DB 함수 1회
 * (처리와 감사 기록이 한 트랜잭션). 응답 모양 `{ ok, action, results[{id, ok, error?}] }` 은 그대로.
 */
import "@/lib/i18n/admin-catalog";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { makeMemorySupabase } from "@/lib/admin/__tests__/helpers/postgrest-memory-fake";
import { CAMPAIGN_ARCHIVABLE_STATUSES } from "@/lib/admin/notification-campaigns/campaign-status-machine";

const ID = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let mem: ReturnType<typeof makeMemorySupabase>;
let rpcArgs: Record<string, unknown> | null = null;

vi.mock("@/lib/admin/require-admin-api", () => ({ requireAdminApiUser: async () => ({ ok: true, userId: ID(99) }) }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => mem.sb }));

async function post(body: unknown) {
  const { POST } = await import("@/app/api/admin/notification-campaigns/bulk-actions/route");
  const res = await POST(new NextRequest("http://x/api", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}

describe("알림 일괄 보관 — DB 함수 1회 (§5-6)", () => {
  it("100건이어도 DB 호출 1회 · 결과는 건마다", async () => {
    const ids = Array.from({ length: 100 }, (_, i) => ID(i + 1));
    mem = makeMemorySupabase({
      tables: {},
      rpc: {
        admin_notification_campaigns_bulk_archive: (a) => {
          rpcArgs = a;
          return {
            data: (a.p_ids as string[]).map((id, i) => (i === 0 ? { id, ok: false, error: "campaign_not_archivable" } : { id, ok: true })),
            error: null,
          };
        },
      },
    });
    const r = await post({ action: "archive", ids });
    expect(mem.calls).toHaveLength(1);
    expect(rpcArgs).toMatchObject({ p_action: "archive", p_actor: ID(99), p_archivable_statuses: [...CAMPAIGN_ARCHIVABLE_STATUSES] });
    expect(r.body.ok).toBe(false);
    expect(r.body.action).toBe("archive");
    expect(r.body.results).toHaveLength(100);
    expect(r.body.results[0]).toEqual({ id: ids[0], ok: false, error: "campaign_not_archivable" });
    expect(r.body.results[1]).toEqual({ id: ids[1], ok: true });
  });

  it("uuid 아닌 id 는 DB 에 보내지 않고 조회 실패로 돌려준다", async () => {
    mem = makeMemorySupabase({
      tables: {},
      rpc: { admin_notification_campaigns_bulk_archive: (a) => ({ data: (a.p_ids as string[]).map((id) => ({ id, ok: true })), error: null }) },
    });
    const r = await post({ action: "unarchive", ids: ["nope", ID(1)] });
    expect(r.body.results).toEqual([
      { id: "nope", ok: false, error: "campaign_lookup_failed" },
      { id: ID(1), ok: true },
    ]);
  });

  it("DB 함수 실패 = 모든 줄 실패(고정 코드), 원문 노출 없음", async () => {
    mem = makeMemorySupabase({ tables: {}, rpc: {} });
    const r = await post({ action: "archive", ids: [ID(1)] });
    expect(r.body.results).toEqual([{ id: ID(1), ok: false, error: "update_failed" }]);
  });
});
