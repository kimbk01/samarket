// @vitest-environment jsdom
/**
 * 설치 1건 단위 「첫 화면 → 로그인」 단계 — 앱 쪽 (docs/marketing/install-funnel-measurement-design-2026-12-04.md · Owner 「승인 후 구현」 2026-12-04)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({ available: true }));
const auth = vi.hoisted(() => ({ userId: null as string | null, throws: false }));
vi.mock("@/lib/ads-measurement/signup-ad-event.client", () => ({
  adEventsBridge: {
    available: () => bridge.available,
    platform: () => "android",
    readInstallReferrer: async () => ({ available: true, referrer: "utm_source=facebook" }),
    appVersionLabel: async () => "1.3.0 (100)",
  },
}));
vi.mock("@/lib/supabase/client", () => ({
  getSupabaseClient: () => ({
    auth: {
      getSession: async () => {
        if (auth.throws) throw new Error("x");
        return { data: { session: auth.userId ? { user: { id: auth.userId } } : null } };
      },
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
  }),
}));

import {
  INSTALL_REFERRAL_STEP_ENDPOINT,
  createInstallKey,
  manilaDayKey,
  manilaStartOfDayIso,
  normalizeInstallFunnelDetail,
  sanitizeInstallFunnelStepBody,
} from "@/lib/ads-measurement/install-referral-contract";
import {
  checkInstallReturnOpen,
  reportInstallStepOnce,
  resetInstallReferralForTests,
} from "@/lib/ads-measurement/install-referral.client";

const fetchMock = vi.fn();
const KEY = createInstallKey();

function primeSentInstall() {
  window.localStorage.setItem("dibay_install_key", KEY);
  window.localStorage.setItem("dibay_install_referral_sent", "1");
}

function stepBodies() {
  return fetchMock.mock.calls
    .filter((c) => c[0] === INSTALL_REFERRAL_STEP_ENDPOINT)
    .map((c) => JSON.parse(String((c[1] as RequestInit).body)));
}

beforeEach(() => {
  window.localStorage.clear();
  resetInstallReferralForTests();
  bridge.available = true;
  auth.userId = null;
  auth.throws = false;
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("계약 — 단계·이름표", () => {
  it("허용 단계·이름표만 받는다", () => {
    expect(sanitizeInstallFunnelStepBody({ install_key: KEY, step: "login_prompt", detail: "trade_chat" })).toEqual({
      installKey: KEY,
      step: "login_prompt",
      detail: "trade_chat",
    });
    expect(sanitizeInstallFunnelStepBody({ install_key: KEY, step: "first_nav", detail: "anything" })?.detail).toBeNull();
    expect(sanitizeInstallFunnelStepBody({ install_key: KEY, step: "drop_table" })).toBeNull();
    expect(sanitizeInstallFunnelStepBody({ install_key: "verify-x", step: "first_nav" })).toBeNull();
    expect(sanitizeInstallFunnelStepBody({ install_key: KEY, step: "login_start", detail: "facebook" })).toBeNull();
    expect(sanitizeInstallFunnelStepBody({ install_key: KEY, step: "login_fail", detail: "ok" })).toBeNull();
    expect(sanitizeInstallFunnelStepBody({ install_key: KEY, step: "login_prompt", detail: "https://x/y?p=1" })).toBeNull();
    expect(normalizeInstallFunnelDetail("login_start", "Google")).toBe("google");
  });

  it("필리핀 날짜 경계 — UTC 16:00 = 필리핀 다음 날 0시", () => {
    const ms = Date.parse("2026-12-03T16:30:00Z");
    expect(manilaDayKey(ms)).toBe("2026-12-04");
    expect(manilaStartOfDayIso(ms)).toBe("2026-12-03T16:00:00.000Z");
  });
});

describe("앱 — 단계 기록 1번만", () => {
  it("첫 실행 기록을 보낸 앱 기기에서만, 단계마다 1번", async () => {
    primeSentInstall();
    expect(await reportInstallStepOnce("login_prompt", "trade_chat")).toBe(true);
    expect(await reportInstallStepOnce("login_prompt", "community_write")).toBe(false);
    expect(await reportInstallStepOnce("login_start", "kakao")).toBe(true);
    expect(stepBodies()).toEqual([
      { install_key: KEY, step: "login_prompt", detail: "trade_chat" },
      { install_key: KEY, step: "login_start", detail: "kakao" },
    ]);
  });

  it("첫 실행 기록 전·브라우저(부품 없음)·허용 밖 이름표는 보내지 않는다", async () => {
    window.localStorage.setItem("dibay_install_key", KEY);
    expect(await reportInstallStepOnce("first_nav")).toBe(false);
    primeSentInstall();
    bridge.available = false;
    expect(await reportInstallStepOnce("first_nav")).toBe(false);
    bridge.available = true;
    expect(await reportInstallStepOnce("login_start", "facebook")).toBe(false);
    expect(stepBodies()).toEqual([]);
  });

  it("보내기 실패면 표시를 남기지 않아 다음에 다시 보낸다", async () => {
    primeSentInstall();
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect(await reportInstallStepOnce("first_nav")).toBe(false);
    expect(await reportInstallStepOnce("first_nav")).toBe(true);
    expect(stepBodies()).toHaveLength(2);
  });

  it("비회원 전용 단계: 로그인 상태면·세션 확인 실패면 보내지 않는다", async () => {
    primeSentInstall();
    auth.userId = "u1";
    expect(await reportInstallStepOnce("first_nav", null, { guestOnly: true })).toBe(false);
    auth.userId = null;
    auth.throws = true;
    expect(await reportInstallStepOnce("first_nav", null, { guestOnly: true })).toBe(false);
    auth.throws = false;
    expect(await reportInstallStepOnce("first_nav", null, { guestOnly: true })).toBe(true);
    expect(stepBodies()).toEqual([{ install_key: KEY, step: "first_nav", detail: null }]);
  });
});

describe("앱 — 다시 옴", () => {
  it("첫 실행 날과 같은 날이면 안 보내고, 다른 날이면 1번", async () => {
    primeSentInstall();
    const day1 = Date.parse("2026-12-04T02:00:00Z");
    window.localStorage.setItem("dibay_install_first_day", manilaDayKey(day1));
    checkInstallReturnOpen(day1 + 3_600_000);
    await Promise.resolve();
    expect(stepBodies()).toEqual([]);
    checkInstallReturnOpen(day1 + 86_400_000);
    await vi.waitFor(() => expect(stepBodies()).toEqual([{ install_key: KEY, step: "return_open", detail: null }]));
    checkInstallReturnOpen(day1 + 2 * 86_400_000);
    await Promise.resolve();
    expect(stepBodies()).toHaveLength(1);
  });

  it("이 기능 전 설치(첫 날 표시 없음) — 오늘을 첫 날로 두고 오늘은 안 보낸다", async () => {
    primeSentInstall();
    const now = Date.parse("2026-12-05T02:00:00Z");
    checkInstallReturnOpen(now);
    expect(window.localStorage.getItem("dibay_install_first_day")).toBe("2026-12-05");
    await Promise.resolve();
    expect(stepBodies()).toEqual([]);
  });
});

describe("재감사 반영", () => {
  it("첫 실행 기록 전에 생긴 단계는 보류했다가 첫 실행 기록 성공 직후 보낸다", async () => {
    const { reportInstallReferralIfDue } = await import("@/lib/ads-measurement/install-referral.client");
    expect(await reportInstallStepOnce("first_nav", null, { guestOnly: true })).toBe(false);
    expect(await reportInstallStepOnce("login_prompt", "trade_chat", { guestOnly: true })).toBe(false);
    expect(stepBodies()).toEqual([]);
    expect(await reportInstallReferralIfDue()).toBe(true);
    const key = window.localStorage.getItem("dibay_install_key");
    await vi.waitFor(() =>
      expect(stepBodies()).toEqual([
        { install_key: key, step: "first_nav", detail: null },
        { install_key: key, step: "login_prompt", detail: "trade_chat" },
      ]),
    );
  });

  it("같은 단계를 동시에 불러도 1번만 보낸다", async () => {
    primeSentInstall();
    const results = await Promise.all([reportInstallStepOnce("first_nav"), reportInstallStepOnce("first_nav")]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(stepBodies()).toHaveLength(1);
  });
});
