/**
 * 진입 재감사 2단계 — 기기 등록 성공 기록을 기기 저장소에 남겨 새 문서(앱 실행·OS 복원·새로고침)마다 POST 하지 않는다.
 * 「새 문서」는 vi.resetModules 뒤 모듈을 다시 불러 메모리 기록이 없는 상태로 흉내 낸다(저장소는 유지).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceRegisterIdentity } from "@/lib/push/device-register/device-register-identity";

class MemoryStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  raw(): string {
    return JSON.stringify([...this.map.entries()]);
  }
}

const fcm: DeviceRegisterIdentity = {
  userId: "user-aaa-111",
  deviceId: "device-bbb-222",
  pushToken: "fcm-token-abcdefghijkl",
  platform: "android",
  pushProvider: "fcm",
  appVersion: "1.3.1 (104)",
};

const voip: DeviceRegisterIdentity = {
  userId: "user-aaa-111",
  deviceId: "device-bbb-222",
  pushToken: "voip-token-zyxwvutsr",
  platform: "ios",
  pushProvider: "voip_apns",
  appVersion: "1.3.1 (79)",
};

let storage: MemoryStorage;

async function freshDocument() {
  vi.resetModules();
  const once = await import("@/lib/push/device-register/register-device-once");
  return once;
}

const okPost = () => vi.fn(async () => ({ ok: true as const }));

describe("device register persisted success (stage 2)", () => {
  beforeEach(() => {
    storage = new MemoryStorage();
    vi.stubGlobal("window", { localStorage: storage });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("same user on a new document: login prepare does not force, and the POST is skipped", async () => {
    const doc1 = await freshDocument();
    doc1.prepareDeviceRegisterAfterLogin(fcm.userId);
    const post1 = okPost();
    await doc1.registerDeviceOnce(fcm, "doc1", post1);
    expect(post1).toHaveBeenCalledTimes(1);

    const doc2 = await freshDocument();
    doc2.prepareDeviceRegisterAfterLogin(fcm.userId);
    const post2 = okPost();
    const r = await doc2.registerDeviceOnce(fcm, "doc2", post2);
    expect(r).toEqual({ ok: true });
    expect(post2).not.toHaveBeenCalled();
  });

  it("does not store the token or user id in plain text", async () => {
    const doc = await freshDocument();
    await doc.registerDeviceOnce(fcm, "doc", okPost());
    expect(storage.raw()).not.toContain(fcm.pushToken);
    expect(storage.raw()).not.toContain(fcm.userId);
  });

  it("a different user forces registration and clears the previous user's record", async () => {
    const doc1 = await freshDocument();
    await doc1.registerDeviceOnce(fcm, "doc1", okPost());

    const doc2 = await freshDocument();
    const other = { ...fcm, userId: "user-other-999" };
    doc2.prepareDeviceRegisterAfterLogin(other.userId);
    const post = okPost();
    await doc2.registerDeviceOnce(other, "doc2", post);
    expect(post).toHaveBeenCalledTimes(1);

    const persisted = await import("@/lib/push/device-register/device-register-persisted-success");
    expect(persisted.hasPersistedDeviceRegisterForUser(fcm.userId)).toBe(false);
    expect(persisted.hasPersistedDeviceRegisterForUser(other.userId)).toBe(true);
  });

  it("token change registers again on a new document", async () => {
    const doc1 = await freshDocument();
    await doc1.registerDeviceOnce(fcm, "doc1", okPost());
    const doc2 = await freshDocument();
    const post = okPost();
    await doc2.registerDeviceOnce({ ...fcm, pushToken: "fcm-token-rotated-000" }, "doc2", post);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("app update (new version) registers again on a new document", async () => {
    const doc1 = await freshDocument();
    await doc1.registerDeviceOnce(fcm, "doc1", okPost());
    const doc2 = await freshDocument();
    const post = okPost();
    await doc2.registerDeviceOnce({ ...fcm, appVersion: "1.3.2 (105)" }, "doc2", post);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("logout clear (no user id) wipes the record → next login forces", async () => {
    const doc1 = await freshDocument();
    await doc1.registerDeviceOnce(fcm, "doc1", okPost());
    doc1.clearDeviceRegisterGateForUser();

    const doc2 = await freshDocument();
    doc2.prepareDeviceRegisterAfterLogin(fcm.userId);
    const post = okPost();
    await doc2.registerDeviceOnce(fcm, "doc2", post);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("registers again after the 6 hour TTL and refreshes the stored time", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T00:00:00Z"));
    const doc1 = await freshDocument();
    await doc1.registerDeviceOnce(fcm, "doc1", okPost());

    vi.setSystemTime(new Date("2026-12-04T05:59:00Z"));
    const doc2 = await freshDocument();
    const post2 = okPost();
    await doc2.registerDeviceOnce(fcm, "doc2", post2);
    expect(post2).not.toHaveBeenCalled();

    vi.setSystemTime(new Date("2026-12-04T06:01:00Z"));
    const doc3 = await freshDocument();
    const post3 = okPost();
    await doc3.registerDeviceOnce(fcm, "doc3", post3);
    expect(post3).toHaveBeenCalledTimes(1);

    // 갱신된 성공 시각 기준 → 바로 다음 문서는 건너뜀
    vi.setSystemTime(new Date("2026-12-04T06:05:00Z"));
    const doc4 = await freshDocument();
    const post4 = okPost();
    await doc4.registerDeviceOnce(fcm, "doc4", post4);
    expect(post4).not.toHaveBeenCalled();
  });

  it("a record stamped in the future (clock moved back) is ignored", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T10:00:00Z"));
    const doc1 = await freshDocument();
    await doc1.registerDeviceOnce(fcm, "doc1", okPost());
    vi.setSystemTime(new Date("2026-12-04T09:00:00Z"));
    const doc2 = await freshDocument();
    const post = okPost();
    await doc2.registerDeviceOnce(fcm, "doc2", post);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("failed POST leaves no record → next document registers", async () => {
    const doc1 = await freshDocument();
    await doc1.registerDeviceOnce(fcm, "doc1", vi.fn(async () => ({ ok: false as const, error: "x" })));
    const doc2 = await freshDocument();
    const post = okPost();
    await doc2.registerDeviceOnce(fcm, "doc2", post);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("iPhone: apns and VoIP keep separate records; VoIP is skipped on a new document too", async () => {
    const apns: DeviceRegisterIdentity = { ...voip, pushProvider: "apns", pushToken: "apns-token-1234567" };
    const doc1 = await freshDocument();
    doc1.prepareDeviceRegisterAfterLogin(apns.userId);
    await doc1.registerDeviceOnce(apns, "doc1", okPost());
    doc1.prepareDeviceRegisterAfterLogin(voip.userId); // retryVoipTokenRegistration 과 같은 순서
    const voipPost1 = okPost();
    await doc1.registerDeviceOnce(voip, "doc1", voipPost1);
    expect(voipPost1).toHaveBeenCalledTimes(1);

    const doc2 = await freshDocument();
    doc2.prepareDeviceRegisterAfterLogin(apns.userId);
    const apnsPost = okPost();
    await doc2.registerDeviceOnce(apns, "doc2", apnsPost);
    doc2.prepareDeviceRegisterAfterLogin(voip.userId);
    const voipPost2 = okPost();
    await doc2.registerDeviceOnce(voip, "doc2", voipPost2);
    expect(apnsPost).not.toHaveBeenCalled();
    expect(voipPost2).not.toHaveBeenCalled();
  });

  it("VoIP token invalidated: only the VoIP record is cleared, same token registers again on a new document", async () => {
    const apns: DeviceRegisterIdentity = { ...voip, pushProvider: "apns", pushToken: "apns-token-1234567" };
    const doc1 = await freshDocument();
    await doc1.registerDeviceOnce(apns, "doc1", okPost());
    await doc1.registerDeviceOnce(voip, "doc1", okPost());
    doc1.clearDeviceRegisterSuccessForProvider("voip_apns");

    // 같은 문서에서도 바로 다시 등록
    const sameDocPost = okPost();
    await doc1.registerDeviceOnce(voip, "doc1", sameDocPost);
    expect(sameDocPost).toHaveBeenCalledTimes(1);
    doc1.clearDeviceRegisterSuccessForProvider("voip_apns");

    const doc2 = await freshDocument();
    const voipPost = okPost();
    const apnsPost = okPost();
    await doc2.registerDeviceOnce(voip, "doc2", voipPost);
    await doc2.registerDeviceOnce(apns, "doc2", apnsPost);
    expect(voipPost).toHaveBeenCalledTimes(1);
    expect(apnsPost).not.toHaveBeenCalled();
  });

  it("Android native precheck sees the stored record on a new document", async () => {
    const doc1 = await freshDocument();
    doc1.markDeviceRegisterNativeSuccess(fcm, "native");
    const doc2 = await freshDocument();
    expect(doc2.shouldSkipDeviceRegisterPost(fcm, "precheck")).toBe(true);
  });

  it("unreadable storage behaves like today (always registers)", async () => {
    vi.stubGlobal("window", {
      get localStorage(): Storage {
        throw new Error("denied");
      },
    });
    const doc1 = await freshDocument();
    await doc1.registerDeviceOnce(fcm, "doc1", okPost());
    const doc2 = await freshDocument();
    doc2.prepareDeviceRegisterAfterLogin(fcm.userId);
    const post = okPost();
    await doc2.registerDeviceOnce(fcm, "doc2", post);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
