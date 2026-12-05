/**
 * 연결부 — 제한 시간 동작과 진행 중 기록 3상태(없음·있음·모름) (설계 §10-9).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const plugin = {
  getPending: vi.fn<() => Promise<{ token?: string; userId?: string }>>(),
};

vi.mock("@capacitor/core", () => ({ registerPlugin: () => plugin }));
vi.mock("@/lib/platform/capacitor-native", () => ({
  isCapacitorNativePlatform: () => true,
  resolveCapacitorShellPlatform: () => "android",
}));

beforeEach(() => {
  vi.useFakeTimers();
  plugin.getPending.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("앱 리뷰 연결부", () => {
  it("withAppReviewTimeout: 제한 시간 안이면 값, 넘으면 거절, 늦게 온 값은 무시", async () => {
    const { withAppReviewTimeout } = await import("@/lib/app-review/native-app-review-bridge");
    await expect(withAppReviewTimeout(Promise.resolve(7), 100)).resolves.toBe(7);
    let late: (v: number) => void = () => undefined;
    const p = withAppReviewTimeout(new Promise<number>((r) => (late = r)), 100);
    const check = expect(p).rejects.toThrow("app_review_timeout");
    await vi.advanceTimersByTimeAsync(101);
    await check;
    late(1);
    await expect(withAppReviewTimeout(Promise.reject(new Error("bridge")), 100)).rejects.toThrow("bridge");
  });

  it("getAppReviewPending: 있음 / 없음 / 오류·시간 초과는 모름", async () => {
    const { getAppReviewPending } = await import("@/lib/app-review/native-app-review-bridge");
    plugin.getPending.mockResolvedValueOnce({ token: "t", userId: "u" });
    await expect(getAppReviewPending()).resolves.toEqual({ state: "some", pending: { token: "t", userId: "u" } });
    plugin.getPending.mockResolvedValueOnce({ token: "t", userId: "" });
    await expect(getAppReviewPending()).resolves.toEqual({ state: "some", pending: { token: "t", userId: "" } });
    plugin.getPending.mockResolvedValueOnce({});
    await expect(getAppReviewPending()).resolves.toEqual({ state: "none" });
    plugin.getPending.mockRejectedValueOnce(new Error("keychain_unavailable"));
    await expect(getAppReviewPending()).resolves.toEqual({ state: "unknown" });
    plugin.getPending.mockReturnValueOnce(new Promise(() => undefined));
    const hung = getAppReviewPending();
    await vi.advanceTimersByTimeAsync(4_001);
    await expect(hung).resolves.toEqual({ state: "unknown" });
  });
});
