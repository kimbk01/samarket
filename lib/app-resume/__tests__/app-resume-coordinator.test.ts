import { describe, expect, it, vi } from "vitest";
import {
  type AppResumeContext,
  createAppResumeCoordinator,
  decideTask,
  type AppResumeCoordinatorDeps,
  type AppResumeSessionOutcome,
} from "@/lib/app-resume/app-resume-coordinator";

function makeDeps(over: Partial<AppResumeCoordinatorDeps> = {}, session: AppResumeSessionOutcome = "fresh") {
  let t = 1_000;
  const resolveSession = vi.fn(async () => session);
  const deps: AppResumeCoordinatorDeps = {
    now: () => t,
    resolveSession,
    waitForIdle: vi.fn(async () => {}),
    isOnline: () => true,
    waitForOnline: vi.fn(async () => {}),
    hasOwnLiveCall: () => false,
    ...over,
  };
  return { deps, resolveSession, advance: (ms: number) => (t += ms) };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

function resume(c: ReturnType<typeof createAppResumeCoordinator>, advance: (ms: number) => void, ms = 10_000) {
  c.noteHidden("h");
  advance(ms);
  c.noteVisible("v");
}

describe("decideTask — 결과 6종 × 등급 3종 (FAIL-CLOSED 표)", () => {
  const table: Record<AppResumeSessionOutcome, [string, string, string]> = {
    // [required, optional, none]
    fresh: ["run", "run", "run"],
    refreshed: ["run", "run", "run"],
    pending: ["defer", "defer", "run"],
    error: ["defer", "defer", "run"],
    invalid: ["cancel", "cancel", "run"],
    guest: ["cancel", "run", "run"],
  };
  for (const [session, [req, opt, none]] of Object.entries(table) as [AppResumeSessionOutcome, [string, string, string]][]) {
    it(session, () => {
      expect(decideTask("required", session)).toBe(req);
      expect(decideTask("optional", session)).toBe(opt);
      expect(decideTask("none", session)).toBe(none);
    });
  }
});

describe("복귀 1회화·숨김 조건 (기존 계약 유지)", () => {
  it("한 번의 복귀에 신호가 여러 개 와도 작업은 1회", async () => {
    const { deps, advance } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "a", lane: "auth", auth: "required", run });
    c.noteHidden("visibility_hidden");
    c.noteHidden("app_inactive");
    advance(10_000);
    c.noteVisible("visibility_visible");
    c.noteVisible("app_active");
    c.noteVisible("pageshow_persisted");
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0].hiddenMs).toBe(10_000);
  });
  it("앱 시작은 복귀가 아니다", async () => {
    const { deps } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "a", lane: "auth", auth: "none", run });
    c.noteVisible("v");
    await flush();
    expect(run).not.toHaveBeenCalled();
  });
  it("minHiddenMs 미만이면 실행 안 함", async () => {
    const { deps, advance } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "r", lane: "background", auth: "optional", minHiddenMs: 300_000, run });
    resume(c, advance, 299_999);
    await flush();
    expect(run).not.toHaveBeenCalled();
    resume(c, advance, 300_000);
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("통화 중이면 background 생략", async () => {
    const { deps, advance } = makeDeps({ hasOwnLiveCall: () => true });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const bg = vi.fn();
    const fg = vi.fn();
    c.register({ id: "bg", lane: "background", auth: "none", run: bg });
    c.register({ id: "fg", lane: "auth", auth: "none", run: fg });
    resume(c, advance);
    await flush();
    expect(fg).toHaveBeenCalledTimes(1);
    expect(bg).not.toHaveBeenCalled();
  });
});

describe("인증 FAIL-CLOSED", () => {
  it("공개 작업은 세션 판정 없이 실행(인증과 분리)", async () => {
    const { deps, advance, resolveSession } = makeDeps({}, "pending");
    const c = createAppResumeCoordinator(deps, { visible: true });
    const pub = vi.fn();
    c.register({ id: "pub", lane: "auth", auth: "none", run: pub });
    resume(c, advance);
    await flush();
    expect(pub).toHaveBeenCalledTimes(1);
    expect(resolveSession).not.toHaveBeenCalled();
  });

  it("pending: 인증 필수 작업은 실행하지 않고 보류 → 세션 이벤트 1회에 재판정 후 실행", async () => {
    let outcome: AppResumeSessionOutcome = "pending";
    const { deps, advance } = makeDeps({ resolveSession: vi.fn(async () => outcome) });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "req", lane: "auth", auth: "required", run });
    resume(c, advance);
    await flush();
    expect(run).not.toHaveBeenCalled();
    expect(c.getState().deferred).toBe(1);
    outcome = "refreshed";
    c.noteSessionEvent("refreshed");
    c.noteSessionEvent("refreshed"); // 중복 이벤트
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0].session).toBe("refreshed");
  });

  it("보류 재판정에서도 미확정이면 폐기 — 무한 재시도 없음", async () => {
    const resolveSession = vi.fn(async () => "pending" as AppResumeSessionOutcome);
    const { deps, advance } = makeDeps({ resolveSession });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "req", lane: "auth", auth: "required", run });
    resume(c, advance);
    await flush();
    c.noteSessionEvent("refreshed");
    await flush();
    c.noteSessionEvent("refreshed");
    c.noteSessionEvent("signed_in");
    await flush();
    expect(run).not.toHaveBeenCalled();
    expect(resolveSession).toHaveBeenCalledTimes(2); // 복귀 1 + 이벤트 1
    expect(c.getState().deferred).toBe(0);
  });

  it("invalid: 인증 필수·선택 모두 취소, 이후 이벤트에도 실행 안 함", async () => {
    const { deps, advance } = makeDeps({}, "invalid");
    const c = createAppResumeCoordinator(deps, { visible: true });
    const req = vi.fn();
    const opt = vi.fn();
    c.register({ id: "req", lane: "auth", auth: "required", run: req });
    c.register({ id: "opt", lane: "background", auth: "optional", run: opt });
    resume(c, advance);
    await flush();
    c.noteSessionEvent("signed_in");
    await flush();
    expect(req).not.toHaveBeenCalled();
    expect(opt).not.toHaveBeenCalled();
  });

  it("guest: 필수 취소, 선택(공개 탭 프리페치 등)은 실행", async () => {
    const { deps, advance } = makeDeps({}, "guest");
    const c = createAppResumeCoordinator(deps, { visible: true });
    const req = vi.fn();
    const opt = vi.fn();
    c.register({ id: "req", lane: "auth", auth: "required", run: req });
    c.register({ id: "opt", lane: "background", auth: "optional", run: opt });
    resume(c, advance);
    await flush();
    expect(req).not.toHaveBeenCalled();
    expect(opt).toHaveBeenCalledTimes(1);
  });

  it("세션 변경(abort) 시 보류 작업 폐기 — 이후 이벤트에도 실행 안 함", async () => {
    let outcome: AppResumeSessionOutcome = "pending";
    const { deps, advance } = makeDeps({ resolveSession: vi.fn(async () => outcome) });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "req", lane: "auth", auth: "required", run });
    resume(c, advance);
    await flush();
    c.abortCurrent("account_changed");
    outcome = "fresh";
    c.noteSessionEvent("signed_in");
    await flush();
    expect(run).not.toHaveBeenCalled();
  });

  it("판정 중 다시 숨겨지면 아무것도 실행 안 함", async () => {
    let release!: (o: AppResumeSessionOutcome) => void;
    const { deps, advance } = makeDeps({
      resolveSession: () => new Promise<AppResumeSessionOutcome>((r) => (release = r)),
    });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "req", lane: "auth", auth: "required", run });
    resume(c, advance);
    c.noteHidden("h2");
    release("fresh");
    await flush();
    expect(run).not.toHaveBeenCalled();
  });

  it("같은 epoch·같은 작업 ID 는 1회 — 다음 복귀에서는 다시 실행", async () => {
    const { deps, advance } = makeDeps({}, "fresh");
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "req", lane: "auth", auth: "required", run });
    resume(c, advance);
    await flush();
    c.noteSessionEvent("refreshed");
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    resume(c, advance);
    await flush();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("오프라인이면 online 까지 대기, 작업 오류는 다른 작업을 막지 않음", async () => {
    let online = false;
    let releaseOnline!: () => void;
    const errors: string[] = [];
    const { deps, advance } = makeDeps({
      isOnline: () => online,
      waitForOnline: () => new Promise<void>((r) => (releaseOnline = r)),
      onTaskError: (id) => void errors.push(id),
    });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const ok = vi.fn();
    c.register({ id: "bad", lane: "auth", auth: "required", run: () => { throw new Error("x"); } });
    c.register({ id: "ok", lane: "auth", auth: "required", run: ok });
    resume(c, advance);
    await flush();
    expect(ok).not.toHaveBeenCalled();
    online = true;
    releaseOnline();
    await flush();
    expect(ok).toHaveBeenCalledTimes(1);
    expect(errors).toEqual(["bad"]);
  });
});

describe("연결 복귀 신호 (설계 resume-network-recovery-2026-12-03 §5-2 D1)", () => {
  it("기존 작업(triggers 없음)은 연결 복귀에 불리지 않는다 — 동작 무변경", async () => {
    const { deps } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "legacy", lane: "auth", auth: "none", run });
    c.noteReconnected("online");
    await flush();
    expect(run).not.toHaveBeenCalled();
  });
  it("reconnect 작업은 화면이 보이는 중 연결 복귀 신호에 1회 실행되고 trigger=reconnect 를 받는다", async () => {
    const { deps } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "r", lane: "auth", auth: "none", triggers: ["reconnect"], run });
    c.noteReconnected("online");
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]![0].trigger).toBe("reconnect");
    expect(run.mock.calls[0]![0].source).toBe("online");
  });
  it("숨김 중 온 신호는 바로 실행하지 않고 다음 보임에 1회 실행", async () => {
    const { deps, advance } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "r", lane: "auth", auth: "none", triggers: ["reconnect"], run });
    c.noteHidden("h");
    c.noteReconnected("online");
    await flush();
    expect(run).not.toHaveBeenCalled();
    advance(5_000);
    c.noteVisible("v");
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    // 그 다음 복귀에는 신호가 없으니 실행 안 함
    resume(c, advance);
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
  });
  it("감사 2차 §7-10: 실행 중에 온 신호는 버리지 않고 1개만 미뤄 끝난 뒤 1번 더 — 여러 개 와도 1번", async () => {
    const { deps } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const releases: (() => void)[] = [];
    const run = vi.fn((_ctx: AppResumeContext) => new Promise<void>((r) => releases.push(r)));
    c.register({ id: "r", lane: "auth", auth: "none", triggers: ["reconnect"], run });
    c.noteReconnected("online");
    await flush();
    c.noteReconnected("health_ok");
    c.noteReconnected("health_ok");
    c.noteReconnected("online");
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    releases[0]!();
    await flush();
    await flush();
    expect(run).toHaveBeenCalledTimes(2); // 미룬 1개
    expect(run.mock.calls[1]![0].source).toBe("online"); // 마지막 신호
    releases[1]!();
    await flush();
    await flush();
    expect(run).toHaveBeenCalledTimes(2); // 더 미룬 것 없음
    c.noteReconnected("health_ok");
    await flush();
    expect(run).toHaveBeenCalledTimes(3);
  });
  it("감사 2차 §7-10: 미룬 신호가 있는 채 숨기면 다음 보임에 함께 실행", async () => {
    const { deps, advance } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn((_ctx: AppResumeContext) => new Promise<void>(() => {}));
    c.register({ id: "r", lane: "auth", auth: "none", triggers: ["reconnect"], run });
    c.noteReconnected("online");
    await flush();
    c.noteReconnected("health_ok");
    c.noteHidden("h");
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    advance(1_000);
    c.noteVisible("v");
    await flush();
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0].trigger).toBe("resume");
  });
  it("감사 2차 §7-9: 실행 전에 해제된 작업은 실행하지 않는다", async () => {
    let idle!: () => void;
    const { deps } = makeDeps({ waitForIdle: vi.fn(() => new Promise<void>((r) => (idle = r))) });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    const off = c.register({ id: "bg", lane: "background", auth: "none", triggers: ["reconnect"], run });
    c.noteReconnected("online");
    await flush();
    off();
    idle();
    await flush();
    expect(run).not.toHaveBeenCalled();
  });
  it("복귀·연결 복귀가 겹쳐도 같은 작업은 동시에 1번만", async () => {
    const { deps, advance } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    let release!: () => void;
    const run = vi.fn(() => new Promise<void>((r) => (release = r)));
    c.register({ id: "both", lane: "auth", auth: "none", triggers: ["resume", "reconnect"], run });
    resume(c, advance);
    await flush();
    c.noteReconnected("online");
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    release();
    await flush();
  });
  it("숨기면 진행 중인 연결 복귀 실행이 취소된다(signal abort)", async () => {
    const { deps } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    let seen: AbortSignal | null = null;
    c.register({
      id: "r",
      lane: "auth",
      auth: "none",
      triggers: ["reconnect"],
      run: (ctx) => {
        seen = ctx.signal;
        return new Promise<void>(() => {});
      },
    });
    c.noteReconnected("online");
    await flush();
    c.noteHidden("h");
    expect(seen!.aborted).toBe(true);
  });
  it("ui 레인·resume 전용 작업은 연결 복귀로 불리지 않는다", async () => {
    const { deps } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const ui = vi.fn();
    c.register({ id: "ui", lane: "ui", auth: "none", triggers: ["reconnect"], run: ui });
    c.noteReconnected("online");
    await flush();
    expect(ui).not.toHaveBeenCalled();
  });
});

describe("재감사 F4 — 얼어붙은 이전 실행이 새 복귀를 막지 않는다", () => {
  it("이전 복귀의 실행이 끝나지 않은 채 숨김→복귀하면 새 복귀에서 다시 실행", async () => {
    const { deps, advance } = makeDeps();
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn(() => new Promise<void>(() => {})); // 끝나지 않는 fetch (Android 백그라운드 정지)
    c.register({ id: "sound", lane: "auth", auth: "none", run });
    resume(c, advance);
    await flush();
    expect(run).toHaveBeenCalledTimes(1);
    resume(c, advance, 5 * 60_000);
    await flush();
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe("복귀 관문 — 새 배포 판정 먼저 (재감사 10-4 7번 · H3)", () => {
  it("관문이 끝나기 전에는 auth·background 작업이 나가지 않고, ui 는 바로", async () => {
    let open: () => void = () => {};
    const gate = new Promise<void>((r) => (open = r));
    const { deps, advance } = makeDeps({ waitForResumeGate: vi.fn(() => gate) });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const ui = vi.fn();
    const auth = vi.fn();
    const bg = vi.fn();
    c.register({ id: "ui", lane: "ui", auth: "none", run: ui });
    c.register({ id: "a", lane: "auth", auth: "required", run: auth });
    c.register({ id: "b", lane: "background", auth: "none", run: bg });
    resume(c, advance);
    expect(ui).toHaveBeenCalledTimes(1);
    await flush();
    expect(auth).not.toHaveBeenCalled();
    expect(bg).not.toHaveBeenCalled();
    open();
    await vi.waitFor(() => expect(auth).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(bg).toHaveBeenCalledTimes(1));
  });

  it("관문 중 다시 숨겨지면(새로고침·백그라운드) 작업은 나가지 않는다", async () => {
    let open: () => void = () => {};
    const gate = new Promise<void>((r) => (open = r));
    const { deps, advance } = makeDeps({ waitForResumeGate: () => gate });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const auth = vi.fn();
    c.register({ id: "a", lane: "auth", auth: "required", run: auth });
    resume(c, advance);
    c.noteHidden("h2");
    open();
    await flush();
    await flush();
    expect(auth).not.toHaveBeenCalled();
  });

  it("연결 복귀(reconnect) 실행은 관문을 기다리지 않는다", async () => {
    const gate = vi.fn(() => new Promise<void>(() => {}));
    const { deps } = makeDeps({ waitForResumeGate: gate });
    const c = createAppResumeCoordinator(deps, { visible: true });
    const run = vi.fn();
    c.register({ id: "r", lane: "auth", auth: "none", triggers: ["reconnect"], run });
    c.noteReconnected("test");
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    expect(gate).not.toHaveBeenCalled();
  });
});

