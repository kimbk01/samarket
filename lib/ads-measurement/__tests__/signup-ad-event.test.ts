/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 가입 완료 광고 신호 (설계 docs/audit/ads-signup-event-design-2026-11-29.md) — 실제 상태 변화로 확인(문자열 검사 아님).
 * 보냄: 서버 판정 「완료」 + 계정 7일 안 + 처음 + 앱 플러그인 있음.
 * 안 보냄: 미완료 · 모름 · 예전 회원 · 두 번째 · 플러그인 없음(구 앱·브라우저) · 광고 부품이 하나도 안 받음.
 */
const signupComplete = vi.fn(async (_o: { method: string }) => ({ meta: true, firebase: true, tiktok: true }) as Record<string, boolean>);
vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({ signupComplete: (o: { method: string }) => signupComplete(o) }),
}));

const NOW = Date.parse("2026-11-29T03:00:00Z");
let sessionUser: { id: string; created_at?: string; app_metadata?: Record<string, unknown> } | null = null;
vi.mock("@/lib/supabase/client", () => ({
  getSupabaseClient: () => ({
    auth: { getSession: async () => ({ data: { session: sessionUser ? { user: sessionUser } : null } }) },
  }),
}));

import {
  resetRegistrationPendingForTests,
  setRegistrationPendingFromServer,
} from "@/lib/auth/registration-pending-state.client";
import {
  installAdSignupEvent,
  isNewAccountForAdSignup,
  normalizeAdSignupMethod,
  resetAdSignupEventForTests,
  resolveAdSignupMethod,
  sendAdSignupEventIfDue,
} from "@/lib/ads-measurement/signup-ad-event.client";

function setNativeApp(pluginAvailable: boolean) {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    isPluginAvailable: (name: string) => pluginAvailable && name === "DibayAdEvents",
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  resetRegistrationPendingForTests();
  resetAdSignupEventForTests();
  signupComplete.mockClear();
  signupComplete.mockImplementation(async () => ({ meta: true, firebase: true, tiktok: true }));
  window.localStorage.clear();
  setNativeApp(true);
  sessionUser = { id: "u-new", created_at: "2026-11-28T10:00:00Z", app_metadata: { provider: "google" } };
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

describe("가입 완료 순간 1회만 보낸다", () => {
  it("빠진 단계(주소) → 완료로 바뀌면 보낸다, 다시 알려도 두 번째는 안 보낸다", async () => {
    installAdSignupEvent();
    setRegistrationPendingFromServer("address");
    await flush();
    expect(signupComplete).not.toHaveBeenCalled();

    setRegistrationPendingFromServer(null);
    await flush();
    expect(signupComplete).toHaveBeenCalledTimes(1);
    expect(signupComplete).toHaveBeenCalledWith({ method: "google" });

    // 앱 재실행처럼 모듈 상태를 지우고 다시 완료를 받아도 기기 기록 때문에 안 보낸다
    resetRegistrationPendingForTests();
    resetAdSignupEventForTests();
    installAdSignupEvent();
    setRegistrationPendingFromServer(null);
    await flush();
    expect(signupComplete).toHaveBeenCalledTimes(1);
  });

  it("미완료·모름이면 안 보낸다", async () => {
    setRegistrationPendingFromServer("phone");
    expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
    setRegistrationPendingFromServer("terms"); // 동의 단계 = 「모름」
    expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
    expect(signupComplete).not.toHaveBeenCalled();
  });

  it("계정 생성 7일 넘은 예전 회원은 완료돼도 안 보낸다", async () => {
    sessionUser = { id: "u-old", created_at: "2026-10-01T00:00:00Z", app_metadata: { provider: "kakao" } };
    setRegistrationPendingFromServer(null);
    expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
    expect(signupComplete).not.toHaveBeenCalled();
  });

  it("플러그인 없는 구 앱·브라우저는 아무것도 안 한다", async () => {
    setNativeApp(false);
    setRegistrationPendingFromServer(null);
    expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
    expect(signupComplete).not.toHaveBeenCalled();
  });

  it("광고 부품이 하나도 받지 못하면 기록하지 않아 다음 기회에 다시 보낸다", async () => {
    signupComplete.mockImplementationOnce(async () => ({ meta: false, firebase: false, tiktok: false }));
    setRegistrationPendingFromServer(null);
    expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
    expect(await sendAdSignupEventIfDue(NOW)).toBe(true);
    expect(signupComplete).toHaveBeenCalledTimes(2);
  });

  it("플러그인 호출이 실패(거부)해도 앱 흐름에 오류를 던지지 않고 기록하지 않는다", async () => {
    signupComplete.mockImplementationOnce(async () => {
      throw new Error("UNIMPLEMENTED");
    });
    setRegistrationPendingFromServer(null);
    expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
    expect(window.localStorage.getItem("dibay_ad_signup_sent:u-new")).toBeNull();
  });

  it("세션이 없으면 안 보낸다", async () => {
    sessionUser = null;
    setRegistrationPendingFromServer(null);
    expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
    expect(signupComplete).not.toHaveBeenCalled();
  });
});

describe("재감사 보완 — 실패 상황 재현", () => {
  it("완료 알림이 동시에 두 번 와도 한 번만 보낸다", async () => {
    let release: (v: Record<string, boolean>) => void = () => undefined;
    signupComplete.mockImplementationOnce(() => new Promise((r) => (release = r)));
    setRegistrationPendingFromServer(null);
    const first = sendAdSignupEventIfDue(NOW);
    const second = await sendAdSignupEventIfDue(NOW); // 첫 호출이 끝나기 전
    expect(second).toBe(false);
    await flush();
    release({ meta: true, firebase: true, tiktok: true });
    expect(await first).toBe(true);
    expect(signupComplete).toHaveBeenCalledTimes(1);
  });

  it("기기 저장소 쓰기만 실패해도 같은 실행에서 다시 보내지 않는다", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    try {
      setRegistrationPendingFromServer(null);
      expect(await sendAdSignupEventIfDue(NOW)).toBe(true);
      expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
      expect(signupComplete).toHaveBeenCalledTimes(1);
    } finally {
      setItem.mockRestore();
    }
  });

  it("기기 저장소 읽기가 실패하면 중복을 막을 수 없으므로 보내지 않는다", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    try {
      setRegistrationPendingFromServer(null);
      expect(await sendAdSignupEventIfDue(NOW)).toBe(false);
      expect(signupComplete).not.toHaveBeenCalled();
    } finally {
      getItem.mockRestore();
    }
  });

  it("네이티브 가입(Android Google·iOS Apple)은 provider 가 email 이어도 마커로 가입 방법을 보낸다", async () => {
    sessionUser = { id: "u-g", created_at: "2026-11-28T10:00:00Z", app_metadata: { provider: "email", dibay_native_provider: "google" } };
    setRegistrationPendingFromServer(null);
    expect(await sendAdSignupEventIfDue(NOW)).toBe(true);
    expect(signupComplete).toHaveBeenLastCalledWith({ method: "google" });
    expect(resolveAdSignupMethod({ provider: "email", dibay_native_provider: "apple" })).toBe("apple");
    expect(resolveAdSignupMethod({ provider: "kakao" })).toBe("kakao");
    expect(resolveAdSignupMethod({ provider: "email" })).toBe("email");
    expect(resolveAdSignupMethod({ provider: "email", dibay_native_provider: "evil" })).toBe("email");
    expect(resolveAdSignupMethod(null)).toBe("other");
  });
});

describe("값 정리", () => {
  it("가입 방법은 정해진 값만 보낸다", () => {
    expect(normalizeAdSignupMethod("google")).toBe("google");
    expect(normalizeAdSignupMethod("custom:kakao")).toBe("kakao");
    expect(normalizeAdSignupMethod("apple")).toBe("apple");
    expect(normalizeAdSignupMethod("email")).toBe("email");
    expect(normalizeAdSignupMethod("phone")).toBe("other");
    expect(normalizeAdSignupMethod(undefined)).toBe("other");
  });

  it("계정 7일 판정 — 경계·미래·잘못된 값", () => {
    expect(isNewAccountForAdSignup("2026-11-22T03:00:00Z", NOW)).toBe(true);
    expect(isNewAccountForAdSignup("2026-11-22T02:59:59Z", NOW)).toBe(false);
    expect(isNewAccountForAdSignup("2026-11-30T00:00:00Z", NOW)).toBe(false);
    expect(isNewAccountForAdSignup("not-a-date", NOW)).toBe(false);
    expect(isNewAccountForAdSignup(undefined, NOW)).toBe(false);
  });
});
