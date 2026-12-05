// @vitest-environment jsdom
/**
 * 실행부 동작 시험 — 좋은 순간 → 2초 → 서버 선점 → claimed 일 때만 시스템 창 (설계 §4-5).
 * 네이티브 플러그인·서버는 가짜로 바꾸고, 실제 흐름(시간 경과·주소 변경·대화상자)을 재현한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requestReview = vi.fn(async () => undefined);
let platform: "android" | "ios" | null = "android";
let storeInstall = true;
let userId: string | null = "user-1";
let activeCallId: string | null = null;

vi.mock("@/lib/app-review/native-app-review-bridge", () => ({
  resolveAppReviewNativePlatform: () => platform,
  isAppReviewStoreInstall: async () => storeInstall,
  requestNativeAppReview: () => requestReview(),
}));
vi.mock("@/lib/call/active-call-session", () => ({
  getActiveCallSessionCallId: () => activeCallId,
}));
vi.mock("@/lib/auth/get-current-user", () => ({
  getCurrentUser: () => (userId ? { id: userId } : null),
}));

const FIVE_DAYS = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"];

function mockClaim(result: string, extra: Record<string, unknown> = {}) {
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, result, ...extra }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function runMoment(during?: () => void) {
  const { noteAppReviewMoment } = await import("@/lib/app-review/app-review-runtime");
  noteAppReviewMoment("lounge_post");
  await vi.advanceTimersByTimeAsync(1_000); // 화면 이동 시간
  during?.();
  await vi.advanceTimersByTimeAsync(2_500); // 2초 그대로
  await vi.runOnlyPendingTimersAsync();
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.spyOn(performance, "now").mockReturnValue(60_000); // 앱 연 지 60초
  window.localStorage.clear();
  window.localStorage.setItem("dibay.appReview.v1.days", JSON.stringify(FIVE_DAYS));
  window.history.replaceState(null, "", "/philife/post-1");
  document.body.innerHTML = "";
  requestReview.mockClear();
  platform = "android";
  storeInstall = true;
  userId = "user-1";
  activeCallId = null;
  document.documentElement.removeAttribute("data-network-notice");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("앱 리뷰 요청 실행부", () => {
  it("claimed → 서버에 플랫폼과 함께 1번 요청하고 시스템 창을 부른다", async () => {
    const fetchMock = mockClaim("claimed");
    await runMoment();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/me/app-review/claim");
    expect(JSON.parse(String(init.body))).toEqual({ platform: "android" });
    expect(requestReview).toHaveBeenCalledTimes(1);
  });

  it("claimed 뒤 같은 계정 다음 좋은 순간 → 서버도 창도 다시 없음 (계정당 1번)", async () => {
    const fetchMock = mockClaim("claimed");
    await runMoment();
    await runMoment();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestReview).toHaveBeenCalledTimes(1);
  });

  it("already(다른 폰에서 이미) → 창 없음, 이 기기도 다시 묻지 않음", async () => {
    const fetchMock = mockClaim("already");
    await runMoment();
    await runMoment();
    expect(requestReview).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("too_new → 창 없음, 가입 7일 전까지 서버도 다시 부르지 않음", async () => {
    const fetchMock = mockClaim("too_new", { eligible_at: "2099-01-01T00:00:00Z" });
    await runMoment();
    await runMoment();
    expect(requestReview).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("2초 안에 다른 화면으로 이동 → 서버 요청 없음", async () => {
    const fetchMock = mockClaim("claimed");
    await runMoment(() => {
      window.setTimeout(() => window.history.pushState(null, "", "/philife"), 500);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(requestReview).not.toHaveBeenCalled();
  });

  it("대화상자(시트)가 열려 있음 → 서버 요청 없음", async () => {
    const fetchMock = mockClaim("claimed");
    await runMoment(() => {
      const d = document.createElement("div");
      d.setAttribute("role", "dialog");
      document.body.appendChild(d);
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("통화 중(벨 포함) → 서버 요청 없음", async () => {
    const fetchMock = mockClaim("claimed");
    await runMoment(() => {
      activeCallId = "call-1";
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(requestReview).not.toHaveBeenCalled();
  });

  it("수신 통화 띠·실패 화면(role=alert) → 서버 요청 없음", async () => {
    const fetchMock = mockClaim("claimed");
    await runMoment(() => {
      document.body.innerHTML = '<div role="alert">incoming</div>';
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("네트워크 안내 띠·오프라인 → 서버 요청 없음", async () => {
    const fetchMock = mockClaim("claimed");
    await runMoment(() => {
      document.documentElement.setAttribute("data-network-notice", "offline");
    });
    document.documentElement.removeAttribute("data-network-notice");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await runMoment();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("선점 응답 사이 통화가 오면 → 기록은 남지만 창은 띄우지 않음", async () => {
    const fetchMock = vi.fn(async () => {
      activeCallId = "call-2";
      return new Response(JSON.stringify({ ok: true, result: "claimed" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    await runMoment();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requestReview).not.toHaveBeenCalled();
  });

  it("스토어 설치본 아님(APK·TestFlight) → 서버 기록 없음 (계정 기회를 쓰지 않음)", async () => {
    storeInstall = false;
    const fetchMock = mockClaim("claimed");
    await runMoment();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("연 날 5일 미만 → 서버 요청 없음", async () => {
    window.localStorage.setItem("dibay.appReview.v1.days", JSON.stringify(FIVE_DAYS.slice(0, 4)));
    const fetchMock = mockClaim("claimed");
    await runMoment();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("서버 실패 → 창 없음, 다음 좋은 순간에 다시 시도", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 500 }));
    vi.stubGlobal("fetch", fetchMock);
    await runMoment();
    await runMoment();
    expect(requestReview).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("웹(플러그인 없음) → 아무것도 안 함", async () => {
    platform = null;
    const fetchMock = mockClaim("claimed");
    await runMoment();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
