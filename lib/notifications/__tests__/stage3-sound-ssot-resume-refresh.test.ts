/**
 * 알림 3단계 3-1 D (2026-12-03) — 로그인 첫 로드 때 복귀 작업을 1번만 등록하고, 5분 이상 숨김 뒤에만 다시 받는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const registerAppResumeTask = vi.fn((_task: unknown) => () => {});
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: unknown) => registerAppResumeTask(task),
}));

describe("알림음 설정 — 앱 복귀 때 다시 받기", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    vi.resetModules();
    registerAppResumeTask.mockClear();
    vi.stubGlobal("window", globalThis);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 500 })));
  });

  it("첫 로드 여러 번 → 복귀 작업 1개(background·로그인 필요·5분)", async () => {
    const m = await import("@/lib/notifications/notification-sound-ssot-client-hydrate");
    m.armNotificationSoundSsotFirstLoad("app_boot");
    m.armNotificationSoundSsotFirstLoad("session_authenticated");
    await vi.waitFor(() => expect(registerAppResumeTask).toHaveBeenCalledTimes(1));
    const task = registerAppResumeTask.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(task).toMatchObject({
      id: "notification-sound-ssot-resume-refresh",
      lane: "background",
      auth: "required",
      minHiddenMs: 5 * 60_000,
    });
    expect(m.isNotificationSoundSsotResumeRefreshRegisteredForTests()).toBe(true);
    m.cancelNotificationSoundSsotFirstLoad();
  });

  it("복귀 작업 실행 → 설정 API 1회 요청", async () => {
    const m = await import("@/lib/notifications/notification-sound-ssot-client-hydrate");
    m.armNotificationSoundSsotFirstLoad("app_boot");
    await vi.waitFor(() => expect(registerAppResumeTask).toHaveBeenCalled());
    m.cancelNotificationSoundSsotFirstLoad();
    m.resetNotificationSoundSsotClientHydrateForTests();
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    fetchMock.mockClear();
    const task = registerAppResumeTask.mock.calls[0]?.[0] as { run: () => Promise<void> };
    await task.run();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe("/api/app/notification-sound-ssot");
  });
});
