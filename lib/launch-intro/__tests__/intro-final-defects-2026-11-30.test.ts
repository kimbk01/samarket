// @vitest-environment jsdom
/**
 * 인트로 최종 점검 결함 3건 (2026-11-30 · Owner 「설계안대로 구현」 · docs/audit/intro-final-defects-fix-design-2026-11-30.md)
 * 각 시험은 고치기 전 코드에서 실패한다(실패 재현).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const cap = vi.hoisted(() => ({
  sync: vi.fn(async (_p: unknown) => ({ ok: true }) as { ok: boolean } | undefined),
  state: { active: false, revision: "" } as { active: boolean; revision: string },
  listener: null as null | ((e: Record<string, unknown>) => void),
}));

vi.mock("@capacitor/app", () => ({ App: { getInfo: async () => ({ build: "92", version: "1.2.8" }) } }));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true, getPlatform: () => "android" },
  registerPlugin: () => ({
    sync: cap.sync,
    getState: async () => cap.state,
    addListener: async (_: string, fn: (e: Record<string, unknown>) => void) => {
      cap.listener = fn;
      return { remove: async () => {} };
    },
  }),
}));

import type { LaunchIntroPoolPayload } from "@/lib/launch-intro/pool";
import { createLaunchIntroPoolCreative } from "@/lib/launch-intro/pool-server";
import {
  __resetNativeIntroClientForTests,
  startNativeIntroBridge,
  syncNativeIntroPool,
} from "@/lib/launch-intro/native-intro-client";
import { setRuntimeAppLanguage } from "@/lib/i18n/runtime-app-language";

const ID = "93009617-d797-4dea-b845-0b7ecd7e9c28";

function pool(revision: string): LaunchIntroPoolPayload {
  return {
    enabled: true,
    showOnOsRestore: true,
    revision,
    entries: [
      {
        id: ID,
        url: "https://x/pub/a.png",
        sha256: "a".repeat(64),
        mime: "image/png",
        bgColor: "#075740",
        durationMs: 2000,
        ctaHref: "/delivery",
        showAdLabel: true,
        startAtMs: 0,
        endAtMs: 0,
        sortOrder: 5,
        locale: "ko",
      },
    ],
  };
}

describe("결함 1 — 소재 저장 실패 때 초안 그림을 지운다", () => {
  it("DB 행 저장이 실패하면 save_failed 와 함께 초안 remove 가 불린다", async () => {
    // 1080×1680 PNG 머리(서버는 머리만 읽어 형식·크기를 판정)
    const png = new Uint8Array(64);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 1080);
    new DataView(png.buffer).setUint32(20, 1680);
    const draftRemove = vi.fn(async () => ({ data: null, error: null }));
    const publicRemove = vi.fn(async () => ({ data: null, error: null }));
    const sb = {
      storage: {
        from: (bucket: string) =>
          bucket === "launch-intro-drafts"
            ? { download: async () => ({ data: { arrayBuffer: async () => png.buffer }, error: null }), remove: draftRemove }
            : { upload: async () => ({ error: null }), remove: publicRemove },
      },
      from: (table: string) => {
        if (table === "launch_intro_creatives") {
          return {
            insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: "XX000", message: "boom" } }) }) }),
            select: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }),
          };
        }
        return { select: () => ({ contains: () => ({ limit: async () => ({ data: [], error: null }) }) }) };
      },
    };
    const draftPath = "draft/11111111-2222-4333-8444-555555555555.png";
    const res = await createLaunchIntroPoolCreative(
      sb as never,
      { name: "시험", kind: "event", locale: "ko", backgroundColor: "#075740", durationMs: 2000, showAdLabel: true, draftPath },
      null
    );
    expect(res).toEqual({ ok: false, error: "save_failed", status: 500 });
    expect(draftRemove).toHaveBeenCalledWith([draftPath]);
  });
});

describe("웹 → 네이티브 맞추기 결함 2 (결함 3 은 재감사로 철회 — 30분 대기 유지)", () => {
  beforeEach(() => {
    __resetNativeIntroClientForTests();
    cap.sync.mockReset();
    cap.sync.mockImplementation(async () => ({ ok: true }));
    cap.listener = null;
    cap.state = { active: false, revision: "" };
    setRuntimeAppLanguage("ko");
    Object.defineProperty(window, "__DIBAY_NATIVE_INTRO__", { value: ID, configurable: true });
    Object.defineProperty(window, "__DIBAY_LAUNCH_EPOCH__", { value: "epoch-1", configurable: true });
  });

  it("결함 2: 인트로가 떠 있는 동안 맞췄으면, 인트로가 끝난 뒤(done) 같은 묶음을 1번 더 보낸다", async () => {
    cap.state = { active: true, revision: "old:ko" };
    startNativeIntroBridge(vi.fn());
    await vi.waitFor(() => expect(cap.listener).not.toBeNull());
    await syncNativeIntroPool(pool("new"));
    expect(cap.sync).toHaveBeenCalledTimes(1);
    cap.listener!({ type: "done", creativeId: ID, exposureId: "exposure-1" });
    await vi.waitFor(() => expect(cap.sync).toHaveBeenCalledTimes(2));
    expect((cap.sync.mock.calls[1][0] as LaunchIntroPoolPayload).revision).toBe("new:ko");
    // 1번만 — 다시 done 이 와도 더 보내지 않는다
    cap.listener!({ type: "done", creativeId: ID, exposureId: "exposure-1" });
    await new Promise((r) => setTimeout(r, 0));
    expect(cap.sync).toHaveBeenCalledTimes(2);
  });

  it("결함 2: 인트로가 떠 있지 않을 때 맞췄으면 done 에 다시 보내지 않는다", async () => {
    cap.state = { active: false, revision: "old:ko" };
    startNativeIntroBridge(vi.fn());
    await vi.waitFor(() => expect(cap.listener).not.toBeNull());
    await syncNativeIntroPool(pool("new"));
    cap.listener!({ type: "done", creativeId: ID, exposureId: "exposure-1" });
    await new Promise((r) => setTimeout(r, 0));
    expect(cap.sync).toHaveBeenCalledTimes(1);
  });

  it("재감사: 인트로가 떠 있을 때 표시가 남았어도, 인트로 없이 다시 맞추면 표시를 비워 예전 묶음을 다시 보내지 않는다", async () => {
    cap.state = { active: true, revision: "old:ko" };
    await syncNativeIntroPool(pool("r1"));
    cap.state = { active: false, revision: "r1:ko" };
    startNativeIntroBridge(vi.fn());
    await vi.waitFor(() => expect(cap.listener).not.toBeNull());
    await syncNativeIntroPool(pool("r2"));
    cap.listener!({ type: "done", creativeId: ID, exposureId: "exposure-1" });
    await new Promise((r) => setTimeout(r, 0));
    expect((cap.sync.mock.calls as unknown as [LaunchIntroPoolPayload][]).map((c) => c[0].revision)).toEqual(["r1:ko", "r2:ko"]);
  });

  it("결함 2: done 이 맞추기 결과보다 먼저 와도 인트로가 끝난 뒤 1번 더 보낸다", async () => {
    cap.state = { active: true, revision: "old:ko" };
    startNativeIntroBridge(vi.fn());
    await vi.waitFor(() => expect(cap.listener).not.toBeNull());
    cap.sync.mockImplementationOnce(async () => {
      cap.listener!({ type: "done", creativeId: ID, exposureId: "exposure-1" });
      return { ok: true };
    });
    await syncNativeIntroPool(pool("new"));
    await vi.waitFor(() => expect(cap.sync).toHaveBeenCalledTimes(2));
  });
});
