/**
 * 어드민 재감사 v2 §5-7 — 출시 알림 fan-out: 언어는 묶음으로 한 번에 · 알림 만들기 동시 처리 · 45초 마감에서 incomplete 로 멈춤.
 * 이전: 회원마다 언어 단건 읽기(2호출) + 알림을 차례로(1회 최대 209호출) · 예약 작업 maxDuration 없음.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const single = vi.fn(async () => "ko");
const batched = vi.fn(async (_sb: unknown, ids: string[]) => new Map(ids.map((id) => [id, "ko" as const])));
vi.mock("@/lib/notifications/notification-user-language", () => ({
  loadNotificationUserLanguage: (...a: unknown[]) => single(...(a as [])),
  loadNotificationUserLanguages: (...a: unknown[]) => batched(...(a as [unknown, string[]])),
}));
let inFlight = 0;
let maxInFlight = 0;
const dispatch = vi.fn(async (_sb: unknown, _input: { userId: string; title: string }) => {
  inFlight++;
  maxInFlight = Math.max(maxInFlight, inFlight);
  await new Promise((r) => setTimeout(r, 1));
  inFlight--;
  return { ok: true };
});
vi.mock("@/lib/notifications/pipeline/notification-event-dispatcher", () => ({
  createAndDispatchNotificationEvent: (...a: unknown[]) => dispatch(...(a as [unknown, { userId: string; title: string }])),
}));

import { createAppReleaseRunClock, notifyReleaseFanOut, type AppReleaseRow } from "@/lib/app-releases/app-release-sync";

const release: AppReleaseRow = {
  id: "r1",
  platform: "ios",
  version_name: "1.3.0",
  version_code: null,
  released_at: "2026-12-01T00:00:00Z",
  notes_ko: null,
  notes_en: null,
  store_url: null,
  rollout_status: null,
  source: "itunes_lookup",
  notified_at: null,
};

function fakeSb(userCount: number) {
  const seen = new Date().toISOString();
  const devices = Array.from({ length: userCount }, (_, i) => ({ user_id: `u${String(i).padStart(3, "0")}`, app_version: "1.2.0 (10)", last_seen_at: seen }));
  const marked: unknown[] = [];
  const sb = {
    from(table: string) {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "in", "limit"]) b[m] = () => b;
      b.range = async (lo: number, hi: number) => ({ data: table === "user_devices" ? devices.slice(lo, hi + 1) : [], error: null });
      b.update = (patch: unknown) => ({
        eq: async () => (marked.push(patch), { error: null }),
        in: async () => ({ error: null }),
      });
      b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
      return b;
    },
  };
  return { sb: sb as never, marked };
}

beforeEach(() => {
  single.mockClear();
  batched.mockClear();
  dispatch.mockClear();
  inFlight = 0;
  maxInFlight = 0;
});

describe("출시 알림 묶음·마감 (§5-7)", () => {
  it("언어는 묶음(최대 25명)으로 읽고 단건 읽기 0 · 알림 만들기는 동시 5개 이하로 겹친다", async () => {
    const { sb, marked } = fakeSb(60);
    const out = await notifyReleaseFanOut(sb, release, { maxPerRun: 100 });
    expect(out).toMatchObject({ attempted: 60, created: 60, incomplete: false });
    expect(single).not.toHaveBeenCalled();
    expect(batched.mock.calls.map((c) => c[1].length)).toEqual([25, 25, 10]);
    expect(dispatch).toHaveBeenCalledTimes(60);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(5);
    expect(marked).toHaveLength(1); // 끝까지 보냈으면 notified_at 표시
  });

  it("상한은 신규 생성 수 — 상한만큼만 보내고 남으면 incomplete(notified_at 안 씀)", async () => {
    const { sb, marked } = fakeSb(60);
    const out = await notifyReleaseFanOut(sb, release, { maxPerRun: 30 });
    expect(out).toMatchObject({ attempted: 30, created: 30, incomplete: true });
    expect(batched.mock.calls.map((c) => c[1].length)).toEqual([25, 5]);
    expect(marked).toHaveLength(0);
  });

  it("마감이 지나면 다음 묶음을 시작하지 않고 incomplete 로 멈춘다", async () => {
    const { sb, marked } = fakeSb(60);
    let t = 0;
    const clock = { deadlineAt: 45_000, now: () => (t += 30_000) - 30_000 };
    // 묶음 시작 전 확인: 0(통과) · 30,000(통과) · 60,000(마감)
    const out = await notifyReleaseFanOut(sb, release, { maxPerRun: 100, clock });
    expect(out).toMatchObject({ attempted: 50, created: 50, incomplete: true });
    expect(marked).toHaveLength(0);
  });

  it("기본 마감 45초 · 예약 작업 maxDuration 60", () => {
    const c = createAppReleaseRunClock(undefined, () => 1000);
    expect(c.deadlineAt).toBe(46_000);
    const route = readFileSync(join(process.cwd(), "app/api/cron/app-releases-sync/route.ts"), "utf8");
    expect(route).toMatch(/export const maxDuration = 60;/);
  });
});
