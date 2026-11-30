// @vitest-environment jsdom
/**
 * 디픽 인트로 결함 1·2 (2026-11-30 · Owner 「계획안대로 진행」 · docs/audit/dipick-intro-defects-apply-plan-2026-11-30.md)
 * - 결함 1: 고친 앱 빌드(Android 91 · iOS 70) 미만은 빈 목록 · 네이티브 상한·보인 시간(구조 확인)
 * - 결함 2: 소재 언어 — 앱 화면 언어와 맞는 소재만 기기에 넘김 · 언어가 바뀌면 다시 맞춤 · 열 없는 DB 에서도 동작
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const cap = vi.hoisted(() => ({
  platform: "android",
  build: "91" as string | null,
  sync: vi.fn(async (_p: unknown) => ({ ok: true })),
  state: { active: false, revision: "" } as { active: boolean; revision: string },
}));

vi.mock("@capacitor/app", () => ({
  App: {
    getInfo: async () => {
      if (cap.build == null) throw new Error("no_app_info");
      return { build: cap.build, version: "1.2.8" };
    },
  },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => true,
    isPluginAvailable: () => true,
    getPlatform: () => cap.platform,
  },
  registerPlugin: () => ({
    sync: cap.sync,
    getState: async () => cap.state,
    addListener: async () => ({ remove: async () => {} }),
  }),
}));

import {
  LAUNCH_INTRO_NATIVE_FIXED_BUILD,
  launchIntroNativeBuildSupported,
  launchIntroPoolForDevice,
  normalizeLaunchIntroPoolLocale,
  validateLaunchIntroPoolInput,
  type LaunchIntroPoolEntry,
  type LaunchIntroPoolPayload,
} from "@/lib/launch-intro/pool";
import {
  LAUNCH_INTRO_POOL_LIVE_COLS,
  buildLaunchIntroPoolPayload,
  __resetLaunchIntroPoolServerForTests,
  normalizeLaunchIntroPoolRow,
  writeLaunchIntroPoolWithKindTolerance,
} from "@/lib/launch-intro/pool-server";
import { __resetNativeIntroClientForTests, syncNativeIntroPool } from "@/lib/launch-intro/native-intro-client";
import { APP_LANGUAGE_CHANGED_EVENT } from "@/lib/i18n/config";
import { setRuntimeAppLanguage } from "@/lib/i18n/runtime-app-language";

const SHA = "a".repeat(64);

function entry(id: string, locale: LaunchIntroPoolEntry["locale"]): LaunchIntroPoolEntry {
  return {
    id,
    url: `https://x/${id}.png`,
    sha256: SHA,
    mime: "image/png",
    bgColor: "#0B421A",
    durationMs: 2000,
    ctaHref: "/delivery",
    showAdLabel: true,
    startAtMs: 0,
    endAtMs: 0,
    sortOrder: 10,
    locale,
  };
}

const POOL: LaunchIntroPoolPayload = {
  enabled: true,
  showOnOsRestore: true,
  revision: "rev1",
  entries: [entry("all", "all"), entry("ko", "ko"), entry("en", "en")],
};

describe("결함 2 — 소재 언어 입력 검사", () => {
  it("all·ko·en 만 받는다 · 모르는 값은 거절 · 열 없는 행은 all", () => {
    expect(validateLaunchIntroPoolInput({ locale: "ko" }, { partial: true })).toEqual({ ok: true, row: { locale: "ko" } });
    expect(validateLaunchIntroPoolInput({ locale: "ja" }, { partial: true })).toEqual({ ok: false, error: "locale_invalid" });
    expect(normalizeLaunchIntroPoolLocale(undefined)).toBe("all");
    expect(normalizeLaunchIntroPoolRow({ id: "x", kind: "event" }).locale).toBe("all");
    expect(normalizeLaunchIntroPoolRow({ id: "x", locale: "en" }).locale).toBe("en");
  });
});

describe("기기에 넘길 묶음 (결함 1·2)", () => {
  it("고친 빌드 이상만 소재를 받는다 — 미만·못 읽음·웹은 빈 목록(인트로 꺼짐)", () => {
    expect(LAUNCH_INTRO_NATIVE_FIXED_BUILD).toEqual({ android: 91, ios: 72 });
    expect(launchIntroNativeBuildSupported("android", "90")).toBe(false);
    expect(launchIntroNativeBuildSupported("android", "91")).toBe(true);
    // iOS 70·71 은 장면 기반 앱에서 인트로를 고르지 못한다(2026-11-30 iOS 인트로 결함) — 고친 72 부터
    expect(launchIntroNativeBuildSupported("ios", "71")).toBe(false);
    expect(launchIntroNativeBuildSupported("ios", 72)).toBe(true);
    expect(launchIntroNativeBuildSupported("android", null)).toBe(false);
    expect(launchIntroNativeBuildSupported("web", "999")).toBe(false);
    const old = launchIntroPoolForDevice(POOL, { platform: "android", build: "90", language: "ko" });
    expect(old).toEqual({ enabled: false, showOnOsRestore: true, revision: "rev1:old", entries: [] });
  });

  it("한국어 앱 = 모든 언어 + 한국어 소재 · 영어 앱 = 모든 언어 + 영어 소재 · 판에 언어가 붙는다", () => {
    const ko = launchIntroPoolForDevice(POOL, { platform: "android", build: "91", language: "ko" });
    expect(ko.entries.map((e) => e.id)).toEqual(["all", "ko"]);
    expect(ko.revision).toBe("rev1:ko");
    const en = launchIntroPoolForDevice(POOL, { platform: "ios", build: "72", language: "en" });
    expect(en.entries.map((e) => e.id)).toEqual(["all", "en"]);
    expect(en.revision).toBe("rev1:en");
  });

  it("한국어 소재만 있으면 영어 앱은 인트로 꺼짐", () => {
    const onlyKo = { ...POOL, entries: [entry("ko", "ko")] };
    const en = launchIntroPoolForDevice(onlyKo, { platform: "android", build: "91", language: "en" });
    expect(en.enabled).toBe(false);
    expect(en.entries).toEqual([]);
  });
});

describe("결함 2 — 언어 열이 없는 운영 DB(마이그레이션 전)에서도 동작", () => {
  it("쓰기: 'all' 은 locale 을 빼고 다시 저장 · 'ko' 는 locale_column_missing", async () => {
    const missing = { code: "PGRST204", message: "Could not find the 'locale' column" };
    const write = vi.fn(async (r: Record<string, unknown>) =>
      "locale" in r ? { data: null, error: missing } : { data: { id: "x" }, error: null }
    );
    const all = await writeLaunchIntroPoolWithKindTolerance({ name: "a", locale: "all" }, write);
    expect(all.data).toEqual({ id: "x" });
    expect(write).toHaveBeenLastCalledWith({ name: "a" });
    write.mockClear();
    const ko = await writeLaunchIntroPoolWithKindTolerance({ name: "a", locale: "ko" }, write);
    expect(ko.missingColumn).toBe("locale");
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("쓰기: kind·locale 둘 다 없으면 둘 다 기본값일 때 둘 다 빼고 저장", async () => {
    const write = vi.fn(async (r: Record<string, unknown>) => {
      if ("kind" in r) return { data: null, error: { code: "PGRST204", message: "Could not find the 'kind' column" } };
      if ("locale" in r) return { data: null, error: { code: "42703", message: 'column "locale" does not exist' } };
      return { data: { id: "y" }, error: null };
    });
    const res = await writeLaunchIntroPoolWithKindTolerance({ name: "a", kind: "ad", locale: "all" }, write);
    expect(res.data).toEqual({ id: "y" });
    expect(write).toHaveBeenLastCalledWith({ name: "a" });
  });

  it("발견 응답: 언어 열이 없으면 예전 열로 다시 읽고 모든 소재 = all · 다음 요청부터는 한 번만 읽는다", async () => {
    __resetLaunchIntroPoolServerForTests();
    const selects: string[] = [];
    const row = {
      id: "c1",
      status: "active",
      sort_order: 10,
      start_at: null,
      end_at: null,
      image_path: "pool/c1.png",
      image_sha256: SHA,
      image_mime: "image/png",
      background_color: "#0B421A",
      duration_ms: 2000,
      cta_href: "/delivery",
      show_ad_label: true,
      created_at: "2026-11-30T00:00:00Z",
    };
    const creatives = (cols: string) => {
      selects.push(cols);
      const result = cols.includes("locale")
        ? { data: null, error: { code: "42703", message: 'column launch_intro_creatives.locale does not exist' } }
        : { data: [row], error: null };
      const q = {
        eq: () => q,
        order: () => q,
        limit: () => Promise.resolve(result),
      };
      return q;
    };
    const sb = {
      from: (table: string) =>
        table === "launch_intro_creatives"
          ? { select: creatives }
          : {
              select: () => ({
                eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
              }),
            },
      storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${p}` } }) }) },
    };
    const payload = await buildLaunchIntroPoolPayload(sb as never);
    expect(selects).toEqual([`${LAUNCH_INTRO_POOL_LIVE_COLS}, locale`, LAUNCH_INTRO_POOL_LIVE_COLS]);
    expect(payload?.entries.map((e) => [e.id, e.locale])).toEqual([["c1", "all"]]);
    selects.length = 0;
    await buildLaunchIntroPoolPayload(sb as never);
    expect(selects).toEqual([LAUNCH_INTRO_POOL_LIVE_COLS]);
  });
});

describe("웹 → 네이티브 맞추기 (결함 1·2)", () => {
  beforeEach(() => {
    __resetNativeIntroClientForTests();
    cap.sync.mockClear();
    cap.platform = "android";
    cap.build = "91";
    cap.state = { active: false, revision: "" };
    setRuntimeAppLanguage("ko");
  });

  it("고친 앱 + 한국어: 모든 언어·한국어 소재만 넘긴다", async () => {
    await syncNativeIntroPool(POOL);
    expect(cap.sync).toHaveBeenCalledTimes(1);
    const sent = cap.sync.mock.calls[0][0] as LaunchIntroPoolPayload;
    expect(sent.entries.map((e) => e.id)).toEqual(["all", "ko"]);
    expect(sent.revision).toBe("rev1:ko");
  });

  it("구 앱(90)·빌드 못 읽음: 빈 목록을 넘겨 저장된 인트로를 지운다", async () => {
    cap.build = "90";
    await syncNativeIntroPool(POOL);
    expect((cap.sync.mock.calls[0][0] as LaunchIntroPoolPayload).entries).toEqual([]);
    __resetNativeIntroClientForTests();
    cap.sync.mockClear();
    cap.build = null;
    await syncNativeIntroPool(POOL);
    expect((cap.sync.mock.calls[0][0] as LaunchIntroPoolPayload).enabled).toBe(false);
  });

  it("앱 언어가 바뀌면 서버 요청 없이 그 언어 소재로 다시 맞춘다", async () => {
    await syncNativeIntroPool(POOL);
    cap.state = { active: false, revision: "rev1:ko" };
    setRuntimeAppLanguage("en");
    window.dispatchEvent(new CustomEvent(APP_LANGUAGE_CHANGED_EVENT, { detail: "en" }));
    await vi.waitFor(() => expect(cap.sync).toHaveBeenCalledTimes(2));
    const sent = cap.sync.mock.calls[1][0] as LaunchIntroPoolPayload;
    expect(sent.entries.map((e) => e.id)).toEqual(["all", "en"]);
    expect(sent.revision).toBe("rev1:en");
  });
});

describe("구조 확인 — 네이티브 결함 1 (실기 확인은 별도)", () => {
  const root = resolve(__dirname, "../../..");
  const java = readFileSync(resolve(root, "android/app/src/main/java/com/dibay/app/DibayNativeIntro.java"), "utf8");
  const cover = readFileSync(resolve(root, "android/app/src/main/java/com/dibay/app/DibaySplashCover.java"), "utf8");
  const swift = readFileSync(resolve(root, "ios/App/App/Plugins/DibayNativeIntroPlugin.swift"), "utf8");

  it("Android: 상한에 홈 준비 전이면 인트로를 걷은 뒤 같은 덮개를 다시 깐다", () => {
    const cap = java.slice(java.indexOf("private static void onHardCap()"), java.indexOf("private static void finish("));
    expect(cap).toContain("boolean coverNeeded = !homeReady && !faultSignaled;");
    expect(cap.indexOf("finish(\"timeout\", null)")).toBeLessThan(cap.indexOf("DibaySplashCover.coverAfterIntro("));
    expect(cover).toContain("static void coverAfterIntro(Activity act)");
  });

  it("Android·iOS: 표시 시간은 보인 시간으로 판정", () => {
    expect(java).toContain("boolean elapsed = visibleElapsedMs() >= e.durationMs;");
    expect(java).toContain("Lifecycle.Event.ON_PAUSE");
    expect(swift).toContain("let elapsed = visibleElapsed() * 1000 >= Double(e.durationMs)");
    expect(swift).toContain("UIApplication.willResignActiveNotification");
  });

  it("iOS (2026-11-30 iOS 인트로 결함): 고르기에서 앱 상태값을 보지 않고, 장면이 처음 앞으로 나올 때 통화·특수 실행·홈 준비를 보고 보인다", () => {
    const select = swift.slice(swift.indexOf("func selectForLaunch"), swift.indexOf("var documentStartValue"));
    expect(select).not.toContain("applicationState == .background");
    expect(swift).toContain("static func shouldReveal(specialLaunch: Bool, callActive: Bool, homeReady: Bool) -> Bool");
    expect(swift).toContain("!specialLaunch && !callActive && !homeReady");
    // 재감사: 고른 뒤 앞으로 나오기 전까지 통화가 한 번이라도 있었으면(이미 끝났어도) 안 보인다
    expect(swift).toContain("let callActive = callWatcher.sawCall || !CXCallObserver().calls.isEmpty");
    expect(swift).toContain("func callObserver(_ callObserver: CXCallObserver, callChanged call: CXCall)");
    const attach = swift.slice(swift.indexOf("func attach(to host: UIView)"), swift.indexOf("static func shouldReveal"));
    expect(attach).toContain("root.isHidden = true");
    expect(attach).not.toContain("onHardCap()");
    const scene = readFileSync(resolve(root, "ios/App/App/SceneDelegate.swift"), "utf8");
    const fg = scene.slice(scene.indexOf("func sceneWillEnterForeground"), scene.indexOf("func sceneDidBecomeActive"));
    expect(fg.indexOf("DibayNativeIntro.shared.revealOnFirstForeground()")).toBeLessThan(fg.indexOf("AppDelegate.handleWillEnterForeground()"));
    expect(scene).toContain("connectionOptions.shortcutItem != nil");
  });
});
