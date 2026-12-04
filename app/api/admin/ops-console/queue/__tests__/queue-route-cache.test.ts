/**
 * 재감사 v2 §5-3 — 운영 콘솔 대기열 라우트 15초 서버 공유 캐시(종 캐시와 같은 방식) + 탭 사이 나눠 주기.
 */
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>>, viewer: "admin-a" }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: () => Promise<unknown>) => fn }));
vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: async () => ({ ok: true, userId: rpc.viewer }),
}));
vi.mock("@/lib/chat/supabase-server", () => ({
  getSupabaseServer: () => ({
    rpc: async (_name: string, args: Record<string, unknown>) => {
      rpc.calls.push(args);
      return { data: { rows: [], total: 0, generated_at: "2026-12-04T00:00:00Z" }, error: null };
    },
  }),
}));

import { GET } from "@/app/api/admin/ops-console/queue/route";
import { clearAdminShortSharedCache } from "@/lib/admin/ops-console/admin-short-shared-cache";
import { opsConsoleQueueCacheKey } from "@/app/api/admin/ops-console/queue/queue-cache-key";

const req = (qs: string) => new NextRequest(`http://localhost/api/admin/ops-console/queue?${qs}`);

beforeEach(() => {
  rpc.calls.length = 0;
  rpc.viewer = "admin-a";
  clearAdminShortSharedCache();
});

describe("§5-3 대기열 라우트 공유 캐시", () => {
  it("같은 조건 주기 조회 N번(관리자 창·탭 N개) = DB 함수 1번", async () => {
    for (let i = 0; i < 4; i++) {
      const res = await GET(req("tab=risk&focus=all&group=store"));
      expect(res.status).toBe(200);
    }
    rpc.viewer = "admin-b";
    await GET(req("tab=risk&focus=all&group=store"));
    expect(rpc.calls).toHaveLength(1);
  });

  it("fresh=1(처음 열기·새로고침·처리 직후)은 캐시를 건너뛴다", async () => {
    await GET(req("tab=risk&focus=all&group=store"));
    await GET(req("tab=risk&focus=all&group=store&fresh=1"));
    expect(rpc.calls).toHaveLength(2);
  });

  it("「내 담당」은 관리자마다 따로(다른 관리자 목록을 받지 않음)", async () => {
    await GET(req("tab=risk&focus=mine&group=store"));
    rpc.viewer = "admin-b";
    await GET(req("tab=risk&focus=mine&group=store"));
    expect(rpc.calls).toHaveLength(2);
    expect(rpc.calls.map((c) => c.p_viewer)).toEqual(["admin-a", "admin-b"]);
    expect(opsConsoleQueueCacheKey({ tab: "risk", focus: "all", group: "store", limit: 20, offset: 0, viewer: "x" })).toBe(
      opsConsoleQueueCacheKey({ tab: "risk", focus: "all", group: "store", limit: 20, offset: 0, viewer: "y" })
    );
  });

  it("화면: 15초 주기는 다른 탭이 나눠 준 결과가 있으면 건너뛰고, 사람이 부른 조회는 fresh=1", () => {
    const page = fs.readFileSync(path.join(process.cwd(), "components/admin/ops-console/AdminOpsConsolePage.tsx"), "utf8");
    expect(page).toContain("openAdminCrossTabResultShare<QueuePayload>(ADMIN_OPS_QUEUE_RESULT_CHANNEL)");
    expect(page).toMatch(/periodic && !adminSharedPollDue\(/);
    expect(page).toContain('periodic ? "" : "&fresh=1"');
    expect(page).toContain("periodic: true");
  });
});
