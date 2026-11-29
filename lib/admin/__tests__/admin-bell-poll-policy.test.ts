/**
 * 2026-11-29 관리자 종 주기 조회 규칙 (Owner 「넣어라」).
 * 예전: 75초마다 + 창이 다시 보일 때마다 시간 제한 없이 → 켜 둔 창이 하루 종일 1,150번 이상.
 * 지금: 입력 없이 10분이면 5분마다(멈추지 않음 — 알림 소리 안전망) · 다시 보임은 75초 지났을 때만.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_BELL_IDLE_AFTER_MS,
  ADMIN_BELL_IDLE_POLL_MS,
  ADMIN_BELL_POLL_CHECK_MS,
  ADMIN_BELL_POLL_MS,
  adminBellPollDue,
} from "@/lib/admin/admin-bell-poll-policy";

/** 15초 판정 시계로 하루 동안 몇 번 읽는지 흉내 (realtimeAt = 실시간 신호로 읽은 시각들) */
function simulateDay(inputEveryMs: number | null, realtimeAt: number[] = []): { n: number; maxGap: number } {
  const DAY = 24 * 60 * 60_000;
  let lastRefreshAt = 0;
  let lastInputAt = 0;
  let n = 0;
  let maxGap = 0;
  const rt = [...realtimeAt].sort((a, b) => a - b);
  for (let t = ADMIN_BELL_POLL_CHECK_MS; t <= DAY; t += ADMIN_BELL_POLL_CHECK_MS) {
    while (rt.length && rt[0] <= t) {
      const at = rt.shift()!;
      maxGap = Math.max(maxGap, at - lastRefreshAt);
      lastRefreshAt = at;
    }
    if (inputEveryMs != null && t % inputEveryMs < ADMIN_BELL_POLL_CHECK_MS) lastInputAt = t;
    if (adminBellPollDue({ now: t, lastRefreshAt, lastInputAt })) {
      maxGap = Math.max(maxGap, t - lastRefreshAt);
      lastRefreshAt = t;
      n += 1;
    }
  }
  return { n, maxGap };
}

describe("관리자 종 주기 조회", () => {
  it("값: 보통 75초 · 입력 없이 10분 뒤 5분마다", () => {
    expect(ADMIN_BELL_POLL_MS).toBe(75_000);
    expect(ADMIN_BELL_IDLE_AFTER_MS).toBe(600_000);
    expect(ADMIN_BELL_IDLE_POLL_MS).toBe(300_000);
  });

  it("쓰는 중(입력 계속)에는 예전처럼 75초마다", () => {
    const { n, maxGap } = simulateDay(60_000);
    expect(n).toBe(1152);
    expect(maxGap).toBe(75_000);
  });

  it("켜 두고 안 보는 창: 하루 1,152번 → 약 290번(멈추지 않음)", () => {
    const { n, maxGap } = simulateDay(null);
    expect(n).toBeLessThan(300);
    expect(n).toBeGreaterThan(280);
    expect(maxGap).toBe(300_000);
  });

  it("실시간 조회가 주기 사이에 끼어도 다음 주기 조회는 「마지막 조회 + 75초」에서 15초 안 (예전 75초 타이머: 최대 약 148초)", () => {
    const realtime = Array.from({ length: 200 }, (_, i) => i * 431_000 + 3_000);
    const { maxGap } = simulateDay(60_000, realtime);
    expect(maxGap).toBeLessThanOrEqual(ADMIN_BELL_POLL_MS + ADMIN_BELL_POLL_CHECK_MS);
  });

  it("실시간 신호로 방금 읽었으면 주기 차례를 건너뛴다", () => {
    expect(adminBellPollDue({ now: 100_000, lastRefreshAt: 90_000, lastInputAt: 100_000 })).toBe(false);
    expect(adminBellPollDue({ now: 165_000, lastRefreshAt: 90_000, lastInputAt: 100_000 })).toBe(true);
  });

  it("종 코드가 규칙을 쓴다 — 다시 보임에도 시간 판정(예전: 보일 때마다 바로 조회)", () => {
    const src = readFileSync(join(process.cwd(), "components/admin/store-points/AdminStorePointPendingProvider.tsx"), "utf8");
    expect(src).not.toContain('if (document.visibilityState === "visible") void refresh();');
    expect(src).toContain("adminBellPollDue(");
    expect(src).toContain("subscribeAdminUserActivity(");
    expect(src).toContain("bellLastRefreshAtRef.current = Date.now();");
    /** 차례 판정은 15초 시계(75초 타이머가 아니라) */
    expect(src).toContain("}, ADMIN_BELL_POLL_CHECK_MS);");
  });
});
