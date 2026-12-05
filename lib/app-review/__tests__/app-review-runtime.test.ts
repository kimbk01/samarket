// @vitest-environment jsdom
/**
 * 실행부 동작 시험 — 설계 §10-7 순서(토큰 먼저 기록 → 선점 → 폰 확인·띄움 → 안 띄웠으면 되돌림 · 판단 불가면 복구로).
 * 네이티브 플러그인·서버는 가짜로 바꾸고, 시간 경과·주소 변경·통화·거절·시간 초과를 재현한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Pending = { token: string; userId: string } | null;
const native = {
  ready: true as boolean,
  storeInstall: true,
  busy: false,
  recent: false,
  beginOk: true,
  pending: null as Pending,
  pendingUnknown: false,
  launched: new Set<string>(),
  requestImpl: null as null | ((token: string) => Promise<{ launched: boolean; reason?: string }>),
  wasLaunchedImpl: null as null | ((token: string) => Promise<boolean | null>),
};
const calls: string[] = [];
let userId: string | null = "user-1";
let activeCallId: string | null = null;

vi.mock("@/lib/app-review/native-app-review-bridge", () => ({
  resolveAppReviewNativePlatform: () => (native.ready ? "android" : null),
  resolveAppReviewReadyPlatform: async () => (native.ready ? "android" : null),
  isAppReviewStoreInstall: async () => native.storeInstall,
  isAppReviewNativeBusy: async () => native.busy,
  isAppReviewDeviceRecentlyLaunched: async () => native.recent,
  beginAppReviewClaim: async (token: string, uid: string) => {
    calls.push("beginClaim");
    if (!native.beginOk) return false;
    native.pending = { token, userId: uid };
    return true;
  },
  getAppReviewPending: async () =>
    native.pendingUnknown ? { state: "unknown" } : native.pending ? { state: "some", pending: native.pending } : { state: "none" },
  clearAppReviewPending: async (token: string) => {
    calls.push("clearPending");
    if (native.pending?.token === token) native.pending = null;
  },
  wasAppReviewLaunched: async (token: string) => {
    calls.push("wasLaunched");
    if (native.wasLaunchedImpl) return native.wasLaunchedImpl(token);
    return native.launched.has(token);
  },
  requestNativeAppReview: async (token: string, timeoutMs: number) => {
    calls.push("requestReview");
    const impl =
      native.requestImpl ??
      (async (t: string) => {
        native.launched.add(t);
        return { launched: true };
      });
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("app_review_timeout")), timeoutMs);
      impl(token).then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          clearTimeout(timer);
          reject(e);
        }
      );
    });
  },
}));
vi.mock("@/lib/auth/get-current-user", () => ({ getCurrentUser: () => (userId ? { id: userId } : null) }));
vi.mock("@/lib/call/active-call-session", () => ({ getActiveCallSessionCallId: () => activeCallId }));

const FIVE_DAYS = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];
const DAY = 24 * 60 * 60 * 1000;

type Reply = { status: number; body: Record<string, unknown> } | "network";
function server(claim: Reply, release: Reply = { status: 200, body: { ok: true, result: "released" } }, onClaim?: () => void) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    const isClaim = url.endsWith("/claim");
    calls.push(isClaim ? "POST claim" : "POST release");
    if (isClaim) onClaim?.();
    const r = isClaim ? claim : release;
    if (r === "network") throw new TypeError("network");
    return new Response(JSON.stringify(r.body), { status: r.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const claimed = { status: 200, body: { ok: true, result: "claimed" } };

async function runtime() {
  return await import("@/lib/app-review/app-review-runtime");
}

async function runMoment(during?: () => void) {
  const m = await runtime();
  m.runAppReviewMomentEntry("lounge_post");
  await vi.advanceTimersByTimeAsync(1_000);
  during?.();
  await vi.advanceTimersByTimeAsync(2_500);
  await vi.advanceTimersByTimeAsync(11_000);
  await vi.runOnlyPendingTimersAsync();
}

function bodyOf(fetchMock: ReturnType<typeof vi.fn>, i: number) {
  return JSON.parse(String((fetchMock.mock.calls[i] as unknown as [string, RequestInit])[1].body)) as Record<string, unknown>;
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.spyOn(performance, "now").mockReturnValue(60_000);
  window.localStorage.clear();
  window.localStorage.setItem("dibay.appReview.v1.days", JSON.stringify(FIVE_DAYS));
  window.history.replaceState(null, "", "/philife/post-1");
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-network-notice");
  Object.assign(native, {
    ready: true,
    storeInstall: true,
    busy: false,
    recent: false,
    beginOk: true,
    pending: null,
    pendingUnknown: false,
    launched: new Set<string>(),
    requestImpl: null,
    wasLaunchedImpl: null,
  });
  calls.length = 0;
  userId = "user-1";
  activeCallId = null;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("앱 리뷰 요청 실행부 v3", () => {
  it("claimed → 토큰을 폰에 먼저 기록 → 같은 토큰으로 선점 → 창 → 진행 중 지움, 같은 계정은 다시 없음", async () => {
    const fetchMock = server(claimed);
    await runMoment();
    expect(calls.slice(0, 4)).toEqual(["beginClaim", "POST claim", "requestReview", "clearPending"]);
    const body = bodyOf(fetchMock, 0);
    expect(body.platform).toBe("android");
    expect(native.launched.has(String(body.token))).toBe(true);
    expect(native.pending).toBeNull();
    calls.length = 0;
    await runMoment();
    expect(calls).toEqual([]);
  });

  it("폰이 「띄우지 않음」(벨·통화) → 그 토큰으로 되돌림, 기기 24시간 기다림, 계정 기억 지움", async () => {
    native.requestImpl = async () => ({ launched: false, reason: "audio_mode" });
    const fetchMock = server(claimed);
    await runMoment();
    expect(calls).toContain("POST release");
    expect(bodyOf(fetchMock, 1).token).toBe(bodyOf(fetchMock, 0).token);
    expect(native.pending).toBeNull();
    expect(window.localStorage.getItem("dibay.appReview.v1.account.user-1")).toBeNull();
    calls.length = 0;
    await runMoment();
    expect(calls).toEqual([]);
  });

  it("창 요청 거절·시간 초과 → 바로 되돌리지 않고 폰에 묻는다: 안 띄웠으면 되돌림", async () => {
    native.requestImpl = () => new Promise(() => undefined);
    server(claimed);
    await runMoment();
    expect(calls).toEqual(["beginClaim", "POST claim", "requestReview", "wasLaunched", "POST release", "clearPending"]);
  });

  it("창 요청 거절 + 폰은 띄웠다고 답함 → 되돌리지 않음(두 번 묻지 않음)", async () => {
    native.requestImpl = async (t) => {
      native.launched.add(t);
      throw new Error("bridge");
    };
    server(claimed);
    await runMoment();
    expect(calls).not.toContain("POST release");
    expect(native.pending).toBeNull();
  });

  it("창 요청 거절 + 폰 확인도 실패 → 되돌리지 않고 진행 중을 남김(다음 실행 복구)", async () => {
    native.requestImpl = async () => {
      throw new Error("bridge");
    };
    native.wasLaunchedImpl = async () => null;
    server(claimed);
    await runMoment();
    expect(calls).not.toContain("POST release");
    expect(native.pending).not.toBeNull();
  });

  it("선점 응답 유실(네트워크) → 창 없음, 진행 중 남김, 24시간 다시 안 함", async () => {
    server("network");
    await runMoment();
    expect(calls).toEqual(["beginClaim", "POST claim"]);
    expect(native.pending).not.toBeNull();
    calls.length = 0;
    native.pending = null;
    await runMoment();
    expect(calls).toEqual([]);
  });

  it("already → 창 없음, 진행 중 지움, 30일 기다림", async () => {
    server({ status: 200, body: { ok: true, result: "already" } });
    await runMoment();
    expect(calls).toEqual(["beginClaim", "POST claim", "clearPending"]);
    const memo = JSON.parse(String(window.localStorage.getItem("dibay.appReview.v1.account.user-1"))) as { until: number };
    expect(memo.until - Date.now()).toBeGreaterThan(29 * DAY);
  });

  it("폰 저장 실패 → 서버에 기록하지 않음", async () => {
    native.beginOk = false;
    const fetchMock = server(claimed);
    await runMoment();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("폰이 통화·벨 중 · 이 기기 1년 안 띄움 · 스토어 설치본 아님 · 계약 v3 아님 → 서버 요청 없음", async () => {
    const fetchMock = server(claimed);
    for (const set of [
      () => (native.busy = true),
      () => (native.recent = true),
      () => (native.storeInstall = false),
      () => (native.ready = false),
    ]) {
      Object.assign(native, { busy: false, recent: false, storeInstall: true, ready: true });
      set();
      await runMoment();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("2초 사이 웹 통화 상태·수신 띠(role=alert)·대화상자·네트워크 안내 → 서버 요청 없음", async () => {
    const fetchMock = server(claimed);
    const cases = [
      () => (activeCallId = "c1"),
      () => (document.body.innerHTML = '<div role="alert">incoming</div>'),
      () => (document.body.innerHTML = '<div role="dialog">sheet</div>'),
      () => document.documentElement.setAttribute("data-network-notice", "offline"),
    ];
    for (const c of cases) {
      activeCallId = null;
      document.body.innerHTML = "";
      document.documentElement.removeAttribute("data-network-notice");
      await runMoment(c);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("선점 응답 사이 웹에서 통화 시작 → 창 없이 폰 확인 뒤 되돌림", async () => {
    server(claimed, undefined, () => (activeCallId = "c2"));
    await runMoment();
    expect(calls).not.toContain("requestReview");
    expect(calls).toContain("POST release");
  });

  it("남은 진행 중(같은 계정) → 좋은 순간보다 복구 먼저: 안 띄웠으면 되돌림 · 새 선점 없음", async () => {
    native.pending = { token: "3b241101-e2bb-4255-8caf-4136c566a962", userId: "user-1" };
    const fetchMock = server(claimed);
    await runMoment();
    expect(calls).toEqual(["wasLaunched", "POST release", "clearPending"]);
    expect(bodyOf(fetchMock, 0).token).toBe("3b241101-e2bb-4255-8caf-4136c566a962");
  });

  it("남은 진행 중이 다른 계정 것 → 지금 계정으로 토큰 되돌림(막히지 않음) · 그 계정 기억만 지움", async () => {
    native.pending = { token: "3b241101-e2bb-4255-8caf-4136c566a962", userId: "other" };
    window.localStorage.setItem("dibay.appReview.v1.account.other", JSON.stringify({ state: "wait", until: Date.now() + DAY }));
    window.localStorage.setItem("dibay.appReview.v1.account.user-1", JSON.stringify({ state: "wait", until: Date.now() + DAY }));
    const fetchMock = server(claimed);
    const m = await runtime();
    expect(await m.recoverAppReviewPending()).toBe(true);
    expect(calls).toEqual(["wasLaunched", "POST release", "clearPending"]);
    expect(bodyOf(fetchMock, 0).token).toBe("3b241101-e2bb-4255-8caf-4136c566a962");
    expect(native.pending).toBeNull();
    expect(window.localStorage.getItem("dibay.appReview.v1.account.other")).toBeNull();
    expect(window.localStorage.getItem("dibay.appReview.v1.account.user-1")).not.toBeNull();
  });

  it("남은 진행 중 + 로그인 없음 → 요청 없음 · 되돌림 5xx → 하루 안에는 다시 안 함", async () => {
    native.pending = { token: "3b241101-e2bb-4255-8caf-4136c566a962", userId: "user-1" };
    userId = null;
    const fetchMock = server(claimed, { status: 500, body: { ok: false } });
    const m = await runtime();
    expect(await m.recoverAppReviewPending()).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    userId = "user-1";
    expect(await m.recoverAppReviewPending()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(native.pending).not.toBeNull();
    expect(await m.recoverAppReviewPending()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + DAY + 1);
    await m.recoverAppReviewPending();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("폰 진행 중 기록을 읽지 못함(모름) → 새 토큰 기록·선점 없음", async () => {
    native.pendingUnknown = true;
    const fetchMock = server(claimed);
    await runMoment();
    expect(calls).not.toContain("beginClaim");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("폰이 이유 없이(또는 알 수 없는 이유로) 띄우지 않음 → 되돌림 + 기기 24시간 기다림(다른 계정도 선점 안 함)", async () => {
    native.requestImpl = async () => ({ launched: false, reason: "no_activity" });
    server(claimed);
    await runMoment();
    expect(calls).toContain("POST release");
    const until = Number(window.localStorage.getItem("dibay.appReview.v1.deviceWait"));
    expect(until - Date.now()).toBeGreaterThan(23 * 60 * 60 * 1000);
    userId = "user-2";
    calls.length = 0;
    native.requestImpl = null;
    await runMoment();
    expect(calls).toEqual([]);
  });

  it("창 요청 시간 초과 뒤 폰이 「안 띄움」 → 되돌림 + 기기 24시간 기다림", async () => {
    native.requestImpl = () => new Promise(() => undefined);
    server(claimed);
    await runMoment();
    expect(calls).toContain("POST release");
    expect(Number(window.localStorage.getItem("dibay.appReview.v1.deviceWait"))).toBeGreaterThan(Date.now());
  });

  it("되돌림 400 → 끝(진행 중 지움) · 401(로그인 만료) → 진행 중 남김, 하루 뒤 다시", async () => {
    native.pending = { token: "3b241101-e2bb-4255-8caf-4136c566a962", userId: "user-1" };
    server(claimed, { status: 400, body: { ok: false } });
    let m = await runtime();
    await m.recoverAppReviewPending();
    expect(native.pending).toBeNull();

    vi.resetModules();
    native.pending = { token: "4b241101-e2bb-4255-8caf-4136c566a962", userId: "user-1" };
    const fetchMock = server(claimed, { status: 401, body: { ok: false } });
    m = await runtime();
    await m.recoverAppReviewPending();
    expect(native.pending).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await m.recoverAppReviewPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("진행 중 계정이 빈 값(iOS 예전 상태) → 토큰으로 되돌려 정리", async () => {
    native.pending = { token: "3b241101-e2bb-4255-8caf-4136c566a962", userId: "" };
    server(claimed);
    const m = await runtime();
    await m.recoverAppReviewPending();
    expect(calls).toEqual(["wasLaunched", "POST release", "clearPending"]);
    expect(native.pending).toBeNull();
  });

  it("창 요청이 끝나지 않아도 10초 뒤 풀려 다음 좋은 순간이 동작", async () => {
    native.requestImpl = () => new Promise(() => undefined);
    native.wasLaunchedImpl = async () => null;
    server(claimed);
    await runMoment();
    native.pending = null;
    window.localStorage.clear();
    window.localStorage.setItem("dibay.appReview.v1.days", JSON.stringify(FIVE_DAYS));
    userId = "user-2";
    native.requestImpl = null;
    calls.length = 0;
    await runMoment();
    expect(calls).toContain("POST claim");
  });

  it("구형 WebView(randomUUID·AbortSignal.timeout 없음)에서도 같은 형식 토큰으로 선점, 서버 무응답은 8초에 끊김", async () => {
    const origUuid = Object.getOwnPropertyDescriptor(globalThis.crypto, "randomUUID");
    Object.defineProperty(globalThis.crypto, "randomUUID", { value: undefined, configurable: true });
    const origTimeout = AbortSignal.timeout;
    Object.defineProperty(AbortSignal, "timeout", { value: undefined, configurable: true });
    try {
      const m = await runtime();
      for (let i = 0; i < 20; i++) {
        expect(m.createAppReviewToken()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      }
      let aborted = false;
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_url: string, init?: RequestInit) =>
            new Promise((_r, reject) => {
              calls.push("POST claim");
              init?.signal?.addEventListener("abort", () => {
                aborted = true;
                reject(new DOMException("aborted", "AbortError"));
              });
            })
        )
      );
      await runMoment();
      expect(calls.slice(0, 2)).toEqual(["beginClaim", "POST claim"]);
      expect(aborted).toBe(true);
      expect(native.pending).not.toBeNull();
    } finally {
      Object.defineProperty(AbortSignal, "timeout", { value: origTimeout, configurable: true });
      if (origUuid) Object.defineProperty(globalThis.crypto, "randomUUID", origUuid);
      else delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID;
    }
  });
});
