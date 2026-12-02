/**
 * 광고 감사 2026-12-01 계약 충돌 1 — Owner 「× 하면 하루 안 뜸」 · 「권장안대로 진행」 2026-12-02.
 * 같은 기기 손님 → 로그인: 손님 때 닫은 팝업 숨김을 지킨다(서버 = 기기 손님 숨김 함께 읽기 · 앱 = 닫은 기록 유지).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { decidePlatformPopupIdentity } from "@/lib/platform-popup/popup-app-session";
import { loadPlatformPopupCandidates } from "@/lib/platform-popup/load-popup-candidates";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";

describe("앱 — 손님 → 로그인은 닫은 기록을 지우지 않는다", () => {
  it("손님 → 같은 기기 회원: 다시 조회는 하되(changed) 닫은 기록 유지 — 예전: 지움", () => {
    expect(decidePlatformPopupIdentity({ previous: "anon:dev-1", authReady: true, userId: U1, deviceKey: "dev-1" })).toEqual({
      identity: U1,
      changed: true,
      resetSessionCloses: false,
    });
  });
  it("회원 → 다른 회원 · 로그아웃은 지운다(CX-06)", () => {
    expect(decidePlatformPopupIdentity({ previous: U1, authReady: true, userId: U2, deviceKey: "dev-1" }).resetSessionCloses).toBe(true);
    expect(decidePlatformPopupIdentity({ previous: U1, authReady: true, userId: null, deviceKey: "dev-1" }).resetSessionCloses).toBe(true);
  });
  it("다른 기기 키의 손님 → 회원은 지운다", () => {
    expect(decidePlatformPopupIdentity({ previous: "anon:dev-0", authReady: true, userId: U1, deviceKey: "dev-1" }).resetSessionCloses).toBe(true);
  });
  it("팝업 호스트가 그 판정으로만 닫은 기록을 지운다 (구조 확인)", () => {
    const src = readFileSync(join(process.cwd(), "components/platform-popup/GlobalPopupHost.tsx"), "utf8");
    expect(src).toMatch(/if \(decision\.resetSessionCloses\) \{\s*clearPlatformPopupSessionBlockedCampaigns\(\);\s*clearPlatformPopupSessionEndedSurfaces\(\);/);
  });
});

function fakeSb(tables: Record<string, unknown[]>) {
  const calls: { table: string; ops: [string, unknown[]][] }[] = [];
  return {
    calls,
    rpc: () => Promise.resolve({ data: [], error: null }),
    from(table: string) {
      const rec = { table, ops: [] as [string, unknown[]][] };
      calls.push(rec);
      const chain: object = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") return (res: (v: unknown) => unknown) => Promise.resolve({ data: tables[table] ?? [], error: null }).then(res);
            return (...args: unknown[]) => {
              rec.ops.push([String(prop), args]);
              return chain;
            };
          },
        }
      );
      return chain;
    },
  };
}
const TABLES = {
  platform_popup_campaigns: [
    { id: "a", status: "active", approval_status: "approved", priority: 1, start_at: null, end_at: null, cta_type: "internal_page", cta_target: "/market", presentation_type: "artwork_full" },
  ],
  platform_popup_creatives: [],
  platform_popup_campaign_surfaces: [],
  platform_popup_user_suppressions: [],
};
const suppressOps = (sb: ReturnType<typeof fakeSb>) => sb.calls.find((c) => c.table === "platform_popup_user_suppressions")!.ops;

describe("서버 — 회원 조회 때 이 기기 손님 숨김도 함께 (조회 1번)", () => {
  it("회원 + 기기 키 → user_id 또는 (user_id 없음 + 이 기기) — 예전: user_id 만", async () => {
    const sb = fakeSb(TABLES);
    await loadPlatformPopupCandidates(sb as never, { userId: U1, guestDeviceKey: "dev-1" });
    expect(suppressOps(sb)).toContainEqual(["or", [`user_id.eq.${U1},and(user_id.is.null,anonymous_device_key.eq.dev-1)`]]);
    expect(sb.calls.filter((c) => c.table === "platform_popup_user_suppressions")).toHaveLength(1);
  });
  it("기기 키 형식이 이상하면 넣지 않는다(filter 주입 방지) · 회원 숨김만", async () => {
    const sb = fakeSb(TABLES);
    await loadPlatformPopupCandidates(sb as never, { userId: U1, guestDeviceKey: "x,user_id.neq.null" });
    expect(suppressOps(sb)).toContainEqual(["eq", ["user_id", U1]]);
    expect(suppressOps(sb).some(([m, a]) => m === "or" && String(a[0]).includes("anonymous_device_key"))).toBe(false);
  });
  it("손님은 예전 그대로 기기 키", async () => {
    const sb = fakeSb(TABLES);
    await loadPlatformPopupCandidates(sb as never, { userId: null, anonymousDeviceKey: "dev-1" });
    expect(suppressOps(sb)).toContainEqual(["eq", ["anonymous_device_key", "dev-1"]]);
  });
  it("팝업·PTR 조회 라우트가 회원이면 기기 키를 넘긴다 (구조 확인)", () => {
    for (const f of ["app/api/platform-popup/resolve/route.ts", "app/api/platform-popup/ptr-reveal/route.ts"]) {
      expect(readFileSync(join(process.cwd(), f), "utf8")).toContain("guestDeviceKey: userId ? anonymousDeviceKey : null");
    }
  });
});

describe("이벤트 방문 · 조회 묶기 — 같은 원칙", () => {
  it("회원 + 기기 키 → 손님 때 방문한 이벤트도 같은 조회 1번에", async () => {
    const { loadSessionCoordinatedEventIds } = await import("@/lib/platform-promotion-lifecycle/load-content-visits");
    const ops: [string, unknown[]][] = [];
    const chain: object = new Proxy(
      {},
      {
        get(_t, prop) {
          if (prop === "then") return (res: (v: unknown) => unknown) => Promise.resolve({ data: [{ event_id: "e1" }], error: null }).then(res);
          return (...args: unknown[]) => {
            ops.push([String(prop), args]);
            return chain;
          };
        },
      }
    );
    const out = await loadSessionCoordinatedEventIds({ from: () => chain } as never, { sessionKey: "s1", userId: U1, anonymousDeviceKey: "dev-1" });
    expect([...out]).toEqual(["e1"]);
    expect(ops).toContainEqual(["or", [`user_id.eq.${U1},and(user_id.is.null,anonymous_device_key.eq.dev-1)`]]);
  });
  it("조회 묶는 키에 지금 계정 — 로그인 직전 손님 조회를 회원이 함께 받지 않음 (구조 확인)", () => {
    const src = readFileSync(join(process.cwd(), "lib/platform-popup/fetch-platform-popup-resolve-client.ts"), "utf8");
    expect(src).toContain("const who = getBoundAuthUserId() ?? \"anon\";");
  });
});
