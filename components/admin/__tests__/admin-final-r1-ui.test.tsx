// @vitest-environment jsdom
/**
 * 어드민 감사 마무리 R1 — 화면 시험.
 * 1. 헤더 아이콘 셋(알림음·받은 알림·처리 대기)이 각각 다른 모양 · 알림음 = 스피커 · 뜻이 title 로 보임
 * 2. 알림음 막힘 띠 — 브라우저가 소리를 막고 있음(헤더 「알림음 꺼짐」과 다른 문구) · 낮은 띠 · 아무 곳이나 처음 누르면 소리 없이 풀리고 띠가 사라짐
 *    · 헤더로 끈 상태면 띠 없음 · 띠 버튼 = 브라우저 잠금 해제만(재감사)
 * 9. 공용 토스트 선택 링크 칸(`action: { label, href }`)
 */
import "@/lib/i18n/admin-catalog";
import type React from "react";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

const sound = vi.hoisted(() => {
  let status = "blocked";
  const listeners = new Set<(s: string) => void>();
  return {
    get status() {
      return status;
    },
    set(next: string) {
      status = next;
      for (const l of listeners) l(next);
    },
    listeners,
    unlock: vi.fn(async () => {}),
    enableWithTest: vi.fn(async () => true),
  };
});

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({
    t: (k: string) => translate("ko", k as never),
    safeT: (k: string) => translate("ko", k as never),
    tt: (s: string) => s,
    language: "ko",
  }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, prefetch, ...rest }: { href: string; children?: React.ReactNode; prefetch?: boolean }) => (
    <a href={href} data-prefetch={String(prefetch)} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/admin/sound/admin-sound-player", () => ({
  enableAdminSoundWithTest: sound.enableWithTest,
  getAdminSoundStatus: () => sound.status,
  prewarmAdminOpsSound: vi.fn(async () => {}),
  probeAdminSoundStatus: vi.fn(),
  subscribeAdminSoundStatus: (fn: (s: string) => void) => {
    sound.listeners.add(fn);
    fn(sound.status);
    return () => sound.listeners.delete(fn);
  },
  unlockAdminSound: () => {
    sound.unlock();
    sound.set("ready");
    return Promise.resolve(true);
  },
}));
vi.mock("@/lib/admin/sound/admin-ops-sound-leader", () => ({
  reportAdminOpsSelfAudioReady: vi.fn(),
  subscribeAdminOpsLeader: (fn: (v: boolean) => void) => {
    fn(true);
    return () => {};
  },
  subscribeAdminOpsLeaderInfo: (fn: (v: { audioReady: boolean | null }) => void) => {
    fn({ audioReady: null });
    return () => {};
  },
}));

import { AdminShellToolbar } from "@/components/admin/AdminShellToolbar";
import { AdminOpsSoundBanner } from "@/components/admin/shell/AdminOpsSoundBanner";
import { AdminToastHost, resetAdminToastsForTest, useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { Tier1HeaderBellGlyph, Tier1HeaderInboxGlyph } from "@/lib/ui/tier1-header-glyphs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function render(node: React.ReactNode) {
  if (!host) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(node));
}

beforeEach(() => {
  localStorage.clear();
  resetAdminToastsForTest();
  sound.set("blocked");
  sound.unlock.mockClear();
  sound.enableWithTest.mockClear();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

let api: ReturnType<typeof useAdminToast> | null = null;
function Probe() {
  const toast = useAdminToast();
  useEffect(() => {
    api = toast;
  }, [toast]);
  return null;
}

const pathsOf = (html: string) => [...html.matchAll(/<(?:path|polygon|line|polyline)\b[^>]*>/g)].map((m) => m[0].replace(/\s(?:stroke-linecap|stroke-linejoin)="[^"]*"/g, ""));

describe("1. 헤더 아이콘 — 알림음 = 스피커, 셋이 다른 모양", () => {
  it("알림음 버튼은 종 모양이 아니고 스피커(켜짐 = 음파 · 꺼짐 = X)", async () => {
    await render(<AdminShellToolbar sidebarExpanded onSidebarExpandedChange={() => {}} />);
    const btn = host!.querySelector<HTMLButtonElement>("[data-admin-alarm-toggle]")!;
    expect(btn).toBeTruthy();
    expect(btn.querySelector("[data-admin-sound-icon]")?.getAttribute("data-admin-sound-icon")).toBe("speaker-on");
    const bell = pathsOf(renderToStaticMarkup(<Tier1HeaderBellGlyph />));
    const inbox = pathsOf(renderToStaticMarkup(<Tier1HeaderInboxGlyph />));
    const onShape = pathsOf(btn.innerHTML);
    expect(onShape.some((p) => bell.includes(p))).toBe(false);
    expect(onShape.some((p) => inbox.includes(p))).toBe(false);

    await act(async () => btn.click());
    expect(btn.querySelector("[data-admin-sound-icon]")?.getAttribute("data-admin-sound-icon")).toBe("speaker-off");
    const offShape = pathsOf(btn.innerHTML);
    expect(offShape.some((p) => bell.includes(p))).toBe(false);
    expect(offShape.join()).not.toBe(onShape.join());
  });

  it("aria-label·title = 「알림음 끄기」/「알림음 켜기」", async () => {
    await render(<AdminShellToolbar sidebarExpanded onSidebarExpandedChange={() => {}} />);
    const btn = host!.querySelector<HTMLButtonElement>("[data-admin-alarm-toggle]")!;
    expect(btn.getAttribute("aria-label")).toBe("알림음 끄기");
    expect(btn.getAttribute("title")).toBe("알림음 끄기");
    await act(async () => btn.click());
    expect(btn.getAttribute("aria-label")).toBe("알림음 켜기");
    // 마무리 R1 보완: 꺼진 동안 title = 꺼짐 표시(긴급 배달 경고도 울리지 않음 · 누르면 켜짐)
    expect(btn.getAttribute("title")).toBe("알림음 꺼짐 — 긴급 배달 경고도 울리지 않습니다. 누르면 켜집니다.");
    expect(translate("en", "admin_shell_alarm_mute" as never)).toBe("Turn off alert sound");
    expect(translate("en", "admin_shell_alarm_unmute" as never)).toBe("Turn on alert sound");
  });
});

describe("2. 알림음 막힘 띠", () => {
  it("문구 = 브라우저가 소리를 막고 있음(헤더 「알림음 꺼짐」과 겹치지 않음) · 버튼 이름도 헤더와 다름 · 낮은 띠", async () => {
    await render(<AdminOpsSoundBanner />);
    const banner = host!.querySelector<HTMLElement>("[data-admin-sound-banner]")!;
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain("브라우저가 소리를 막고 있어요");
    expect(banner.textContent).not.toContain("알림음 꺼짐");
    const btnText = banner.querySelector("button")?.textContent ?? "";
    for (const k of ["admin_shell_alarm_unmute", "admin_shell_alarm_mute", "admin_shell_alarm_muted_title"]) {
      expect(btnText).not.toBe(translate("ko", k as never));
      expect(translate("en", "admin_sound_enable_cta" as never)).not.toBe(translate("en", k as never));
    }
    expect(translate("en", "admin_sound_blocked_banner" as never)).toMatch(/browser/i);
    expect(translate("en", "admin_sound_blocked_banner" as never)).not.toMatch(/sound off/i);
    expect(banner.className).not.toMatch(/\bpy-1\.5\b/);
    expect(banner.querySelector("button")?.className).toMatch(/\bh-6\b/);
  });

  it("화면 아무 곳이나 처음 누르면 소리 없이 풀리고 띠가 즉시 사라진다", async () => {
    await render(<AdminOpsSoundBanner />);
    expect(host!.querySelector("[data-admin-sound-banner]")).toBeTruthy();
    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    expect(sound.unlock).toHaveBeenCalledTimes(1);
    expect(sound.enableWithTest).not.toHaveBeenCalled();
    expect(host!.querySelector("[data-admin-sound-banner]")).toBeNull();
  });

  it("헤더로 소리를 끈 상태면 브라우저가 막고 있어도 띠를 보이지 않는다 · 켜면 다시 보인다", async () => {
    const { writeAlarmMuted } = await import("@/lib/admin-ui-prefs");
    writeAlarmMuted(true);
    await render(<AdminOpsSoundBanner />);
    expect(host!.querySelector("[data-admin-sound-banner]")).toBeNull();
    await act(async () => writeAlarmMuted(false));
    expect(host!.querySelector("[data-admin-sound-banner]")).toBeTruthy();
    await act(async () => writeAlarmMuted(true));
    expect(host!.querySelector("[data-admin-sound-banner]")).toBeNull();
  });

  it("띠 버튼 = 브라우저 잠금 해제만 — 시험 소리 없음 · 헤더 끄기 저장값을 바꾸지 않음", async () => {
    const { readAlarmMuted } = await import("@/lib/admin-ui-prefs");
    await render(<AdminOpsSoundBanner />);
    const btn = host!.querySelector<HTMLButtonElement>("[data-admin-sound-banner] button")!;
    const before = localStorage.getItem("admin-alarm-muted");
    await act(async () => btn.click());
    expect(sound.unlock).toHaveBeenCalledTimes(1);
    expect(sound.enableWithTest).not.toHaveBeenCalled();
    expect(localStorage.getItem("admin-alarm-muted")).toBe(before);
    expect(readAlarmMuted()).toBe(false);
  });
});

describe("9. 공용 토스트 링크 칸", () => {
  it("action 이 있으면 링크(미리읽기 끔)를 그리고, 누르면 토스트가 닫힌다", async () => {
    await render(
      <>
        <Probe />
        <AdminToastHost />
      </>
    );
    await act(async () => api!.info("새 충전 신청", { action: { label: "열기", href: "/admin/point-charges/1" } }));
    const link = host!.querySelector<HTMLAnchorElement>("[data-admin-toast-action]")!;
    expect(link.getAttribute("href")).toBe("/admin/point-charges/1");
    expect(link.getAttribute("data-prefetch")).toBe("false");
    expect(link.textContent).toBe("열기");
    await act(async () => link.click());
    expect(host!.querySelector("[data-admin-toast]")).toBeNull();
  });

  it("action 없는 토스트는 링크가 없다", async () => {
    await render(
      <>
        <Probe />
        <AdminToastHost />
      </>
    );
    await act(async () => api!.success("저장했습니다"));
    expect(host!.querySelector("[data-admin-toast]")).toBeTruthy();
    expect(host!.querySelector("[data-admin-toast-action]")).toBeNull();
  });
});
