// @vitest-environment jsdom
/**
 * 내 정보 신선도 계약 (2026-12-04 감사) — 실패 재현:
 * 어드민이 닉네임을 바꾼 뒤(서버 viza) 열린 앱의 시작 프로필(zxzx22)이 5분이 지나도 다시 읽히지 않던 결함.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchFresh = vi.fn();
vi.mock("@/lib/profile/fetch-me-profile-deduped", () => ({
  fetchMeProfileFresh: (...a: unknown[]) => fetchFresh(...a),
}));

import { getAppBootSnapshot, setAppBootProfile } from "@/lib/app-boot/app-boot-store";
import {
  __resetSelfProfileFreshnessForTest,
  isSelfProfileStale,
  markSelfProfileServerRead,
  refreshSelfProfileIfStale,
  SELF_PROFILE_FRESH_MS,
  SELF_PROFILE_RETRY_AFTER_FAIL_MS,
} from "@/lib/app-boot/self-profile-freshness";
import { PROFILE_UPDATED_EVENT } from "@/lib/profile/profile-update-events";
import type { ProfileRow } from "@/lib/profile/types";

const UID = "578af885-075a-4252-b53b-dc321c4fb68b";
const row = (nickname: string) => ({ id: UID, nickname, display_name: nickname, username: "zxzx22" }) as unknown as ProfileRow;

describe("self profile freshness", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T09:20:00Z"));
    __resetSelfProfileFreshnessForTest();
    fetchFresh.mockReset();
    setAppBootProfile(row("zxzx22"));
    markSelfProfileServerRead(UID);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("5분 안에는 다시 읽지 않는다", async () => {
    vi.advanceTimersByTime(SELF_PROFILE_FRESH_MS - 1);
    expect(isSelfProfileStale()).toBe(false);
    expect(await refreshSelfProfileIfStale("t")).toBe(false);
    expect(fetchFresh).not.toHaveBeenCalled();
  });

  it("5분이 지나면 다시 읽어 바뀐 닉네임을 합치고 화면 갱신 이벤트를 보낸다", async () => {
    vi.advanceTimersByTime(SELF_PROFILE_FRESH_MS);
    fetchFresh.mockResolvedValueOnce(row("viza"));
    const onUpdated = vi.fn();
    window.addEventListener(PROFILE_UPDATED_EVENT, onUpdated);
    expect(await refreshSelfProfileIfStale("t")).toBe(true);
    window.removeEventListener(PROFILE_UPDATED_EVENT, onUpdated);
    expect(getAppBootSnapshot().profile?.nickname).toBe("viza");
    expect(onUpdated).toHaveBeenCalledTimes(1);
    expect(isSelfProfileStale()).toBe(false);
  });

  it("값이 같으면 화면 갱신 이벤트 없음 · 동시 호출은 1회로 합류", async () => {
    vi.advanceTimersByTime(SELF_PROFILE_FRESH_MS);
    fetchFresh.mockResolvedValueOnce(row("zxzx22"));
    const onUpdated = vi.fn();
    window.addEventListener(PROFILE_UPDATED_EVENT, onUpdated);
    const [a, b] = await Promise.all([refreshSelfProfileIfStale("a"), refreshSelfProfileIfStale("b")]);
    window.removeEventListener(PROFILE_UPDATED_EVENT, onUpdated);
    expect([a, b]).toEqual([false, false]);
    expect(fetchFresh).toHaveBeenCalledTimes(1);
    expect(onUpdated).not.toHaveBeenCalled();
  });

  it("다른 계정 응답은 합치지 않는다", async () => {
    vi.advanceTimersByTime(SELF_PROFILE_FRESH_MS);
    fetchFresh.mockResolvedValueOnce({ ...row("other"), id: "00000000-0000-4000-8000-000000000001" });
    expect(await refreshSelfProfileIfStale("t")).toBe(false);
    expect(getAppBootSnapshot().profile?.nickname).toBe("zxzx22");
  });

  it("다시 읽기 실패 뒤 1분 안에는 같은 요청을 다시 보내지 않는다 (장애 때 요청 증폭 방지)", async () => {
    vi.advanceTimersByTime(SELF_PROFILE_FRESH_MS);
    fetchFresh.mockResolvedValueOnce(null);
    expect(await refreshSelfProfileIfStale("t")).toBe(false);
    expect(await refreshSelfProfileIfStale("t2")).toBe(false);
    expect(fetchFresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SELF_PROFILE_RETRY_AFTER_FAIL_MS);
    fetchFresh.mockResolvedValueOnce(row("viza"));
    expect(await refreshSelfProfileIfStale("t3")).toBe(true);
    expect(fetchFresh).toHaveBeenCalledTimes(2);
  });
});
