// @vitest-environment jsdom
/**
 * 가벼운 입구 — 웹·구 바이너리는 실행부를 부르지 않고, 앱 시작은 진행 중 기록이 있을 때만 복구를 부른다 (설계 §10-7 H).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let platform: "android" | null = null;
let pending: { token: string; userId: string } | null = null;
const runMoment = vi.fn();
const runRecovery = vi.fn();

vi.mock("@/lib/app-review/native-app-review-bridge", () => ({
  resolveAppReviewNativePlatform: () => platform,
  getAppReviewPending: async () => (pending ? { state: "some", pending } : { state: "none" }),
}));
vi.mock("@/lib/app-review/app-review-runtime", () => ({
  runAppReviewMomentEntry: (k: string) => runMoment(k),
  runAppReviewRecoveryEntry: () => runRecovery(),
}));

const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => {
  vi.resetModules();
  runMoment.mockClear();
  runRecovery.mockClear();
  window.localStorage.clear();
  platform = null;
  pending = null;
});

describe("앱 리뷰 가벼운 입구", () => {
  it("웹·구 바이너리(플러그인 없음) → 실행부를 부르지 않고 사용일도 세지 않음", async () => {
    const m = await import("@/lib/app-review/note-app-review-moment");
    m.noteAppReviewMoment("lounge_post");
    m.noteAppReviewAppOpen(new Date("2026-12-06T10:00:00"));
    await flush();
    expect(runMoment).not.toHaveBeenCalled();
    expect(runRecovery).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("dibay.appReview.v1.days")).toBeNull();
  });

  it("플러그인 있음 → 좋은 순간에 실행부를 부름", async () => {
    platform = "android";
    const m = await import("@/lib/app-review/note-app-review-moment");
    m.noteAppReviewMoment("friend_accept");
    await flush();
    expect(runMoment).toHaveBeenCalledWith("friend_accept");
  });

  it("앱 시작: 사용일만 기록, 진행 중 없으면 복구를 부르지 않음(요청 0건) / 있으면 부름", async () => {
    platform = "android";
    const m = await import("@/lib/app-review/note-app-review-moment");
    m.noteAppReviewAppOpen(new Date("2026-12-06T10:00:00"));
    await flush();
    expect(JSON.parse(String(window.localStorage.getItem("dibay.appReview.v1.days")))).toEqual(["2026-12-06"]);
    expect(runRecovery).not.toHaveBeenCalled();
    pending = { token: "3b241101-e2bb-4255-8caf-4136c566a962", userId: "u1" };
    m.noteAppReviewAppOpen(new Date("2026-12-06T11:00:00"));
    await flush();
    expect(runRecovery).toHaveBeenCalledTimes(1);
  });
});
