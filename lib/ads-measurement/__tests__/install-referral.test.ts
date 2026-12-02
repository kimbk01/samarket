// @vitest-environment jsdom
/**
 * 설치 출처 「첫 실행 때 저장」 (docs/audit/install-referral-first-open-design-2026-12-02.md · Owner 「권장안대로 구현」 2026-12-02)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bridge = vi.hoisted(() => ({
  available: true,
  platform: "android" as "android" | "ios" | null,
  readInstallReferrer: vi.fn(),
}));
vi.mock("@/lib/ads-measurement/signup-ad-event.client", () => ({
  adEventsBridge: {
    available: () => bridge.available,
    platform: () => bridge.platform,
    readInstallReferrer: () => bridge.readInstallReferrer(),
    appVersionLabel: async () => "1.3.0 (100)",
  },
}));
vi.mock("@/lib/supabase/client", () => ({ getSupabaseClient: () => null }));

import {
  createInstallKey,
  isInstallKey,
  sanitizeInstallReferralBody,
} from "@/lib/ads-measurement/install-referral-contract";
import {
  getOrCreateInstallKey,
  linkInstallReferralIfDue,
  reportInstallReferralIfDue,
  resetInstallReferralForTests,
} from "@/lib/ads-measurement/install-referral.client";

const fetchMock = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  resetInstallReferralForTests();
  bridge.available = true;
  bridge.platform = "android";
  bridge.readInstallReferrer.mockReset();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function sentBodies(url: string) {
  return fetchMock.mock.calls.filter((c) => c[0] === url).map((c) => JSON.parse(String((c[1] as RequestInit).body)));
}

describe("계약 — 설치 키·본문", () => {
  it("설치 키 = ik_ + 32자 영숫자", () => {
    const k = createInstallKey();
    expect(isInstallKey(k)).toBe(true);
    expect(isInstallKey("ik_short")).toBe(false);
    expect(isInstallKey("xx_" + "a".repeat(32))).toBe(false);
  });

  it("키·플랫폼이 틀리면 기록하지 않는다 · 알 수 없는 필드는 버린다", () => {
    const key = createInstallKey();
    expect(sanitizeInstallReferralBody({ install_key: "bad", platform: "android" })).toBeNull();
    expect(sanitizeInstallReferralBody({ install_key: key, platform: "web" })).toBeNull();
    const ok = sanitizeInstallReferralBody({ install_key: key, platform: "android", available: true, referrer: "gclid=x", user_id: "u" });
    expect(ok).toMatchObject({ installKey: key, platform: "android", available: true, referrer: "gclid=x" });
    expect(ok).not.toHaveProperty("user_id");
  });
});

describe("앱 — 첫 실행 기록", () => {
  it("리퍼러를 읽어 1회만 보낸다 (두 번째 실행은 안 보냄)", async () => {
    bridge.readInstallReferrer.mockResolvedValue({ available: true, referrer: "gclid=abc", referrerClickTs: 1796100000 });
    expect(await reportInstallReferralIfDue()).toBe(true);
    expect(await reportInstallReferralIfDue()).toBe(false);
    const bodies = sentBodies("/api/telemetry/install-referral");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ platform: "android", available: true, referrer: "gclid=abc", app_version: "1.3.0 (100)" });
    expect(isInstallKey(bodies[0].install_key)).toBe(true);
    expect(bodies[0].install_key).toBe(getOrCreateInstallKey());
  });

  it("일시 실패(연결 끊김)는 보내지 않고 다음 실행 때 다시 읽는다", async () => {
    bridge.readInstallReferrer.mockResolvedValueOnce({ available: false, reason: "disconnected" });
    expect(await reportInstallReferralIfDue()).toBe(false);
    bridge.readInstallReferrer.mockResolvedValueOnce({ available: true, referrer: "utm_source=google-play&utm_medium=organic" });
    expect(await reportInstallReferralIfDue()).toBe(true);
    expect(sentBodies("/api/telemetry/install-referral")).toHaveLength(1);
  });

  it("서버 전송 실패면 표시를 남기지 않아 다시 보낸다", async () => {
    bridge.readInstallReferrer.mockResolvedValue({ available: true, referrer: "" });
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await reportInstallReferralIfDue()).toBe(false);
    expect(await reportInstallReferralIfDue()).toBe(true);
  });

  it("브라우저·구 앱(부품 없음)이면 아무것도 안 한다", async () => {
    bridge.available = false;
    expect(await reportInstallReferralIfDue()).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("iOS 는 리퍼러 없음도 보낸다(설치 수 측정)", async () => {
    bridge.platform = "ios";
    bridge.readInstallReferrer.mockResolvedValue({ available: false, reason: "ios" });
    expect(await reportInstallReferralIfDue()).toBe(true);
    expect(sentBodies("/api/telemetry/install-referral")[0]).toMatchObject({ platform: "ios", available: false });
  });
});

describe("앱 — 로그인 회원 연결", () => {
  it("첫 실행 기록을 보내기 전에는 연결하지 않는다", async () => {
    getOrCreateInstallKey();
    expect(await linkInstallReferralIfDue("user-1")).toBe(false);
    expect(sentBodies("/api/telemetry/install-referral/link")).toHaveLength(0);
  });

  it("기록 뒤 회원·기기당 1회 연결 — 같은 키를 보낸다", async () => {
    bridge.readInstallReferrer.mockResolvedValue({ available: true, referrer: "utm_source=apps.facebook.com" });
    await reportInstallReferralIfDue();
    expect(await linkInstallReferralIfDue("user-1")).toBe(true);
    expect(await linkInstallReferralIfDue("user-1")).toBe(false);
    const links = sentBodies("/api/telemetry/install-referral/link");
    expect(links).toEqual([{ install_key: getOrCreateInstallKey() }]);
  });

  it("다른 회원으로 로그인하면 그 회원 연결을 1회 보낸다(서버는 비어 있을 때만 채움)", async () => {
    bridge.readInstallReferrer.mockResolvedValue({ available: true, referrer: "" });
    await reportInstallReferralIfDue();
    await linkInstallReferralIfDue("user-1");
    expect(await linkInstallReferralIfDue("user-2")).toBe(true);
  });
});
