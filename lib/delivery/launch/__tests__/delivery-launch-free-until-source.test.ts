/**
 * 「~까지 무료」 단일 출처 (수수료 감면 2026-11-30): 오픈 기념 감면 규칙의 끝(포함 날짜)이 배달 오픈 설정의
 * freeUntil 을 대신한다. 감면 기능이 운영 DB 에 없을 때만 예전 칸을 쓴다.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => null }));

import { readDeliveryLaunchSettings } from "@/lib/delivery/launch/delivery-launch-settings.server";

function sb(promise: { data: unknown; error: { message: string } | null }) {
  const row = { mode: "recruiting", free_until: "2027-02-28", fab_enabled: true, content: {}, revision: 3, updated_by: null, updated_at: null };
  return {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
    }),
    rpc: async (name: string) => {
      expect(name).toBe("store_fee_relief_launch_promise");
      return promise;
    },
  } as never;
}

describe("readDeliveryLaunchSettings — freeUntil source", () => {
  it("감면 규칙 끝(제외) 2027-04-01 00:00 PHT → 무료 날짜 2027-03-31, 원본 칸은 rawFreeUntil 로 보존", async () => {
    const r = await readDeliveryLaunchSettings(
      sb({ data: { id: "p", kind: "free", scope: "all", starts_at: "2026-11-30T00:00:00Z", ends_at: "2027-03-31T16:00:00Z", is_launch_promise: true }, error: null })
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.freeUntilSource).toBe("relief");
    expect(r.settings.freeUntil).toBe("2027-03-31");
    expect(r.rawFreeUntil).toBe("2027-02-28");
  });

  it("약속 규칙이 없거나 끝났으면 무료 날짜 없음 (예전 칸을 쓰지 않는다)", async () => {
    const r = await readDeliveryLaunchSettings(sb({ data: null, error: null }));
    expect(r.ok && r.freeUntilSource).toBe("relief");
    expect(r.ok && r.settings.freeUntil).toBeNull();
  });

  it("감면 기능이 운영 DB 에 없으면 예전 칸(free_until) 그대로", async () => {
    const r = await readDeliveryLaunchSettings(
      sb({ data: null, error: { message: "Could not find the function public.store_fee_relief_launch_promise in the schema cache" } })
    );
    expect(r.ok && r.freeUntilSource).toBe("settings");
    expect(r.ok && r.settings.freeUntil).toBe("2027-02-28");
  });
});
