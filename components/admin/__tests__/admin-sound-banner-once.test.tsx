// @vitest-environment jsdom
/**
 * 어드민 알림음 막힘 띠 — 한 번 허용한 브라우저는 새로고침마다 띠를 다시 보이지 않는다 (Owner 2026-12-04 「허용했는데 새로고침하면 계속 뜬다」).
 * - 허용 기억(`admin-sound-allowed-once`)이 있으면 새 마운트 뒤 띠 없음 · 헤더 스피커에 「막힘」 점 · 첫 클릭 뒤 점 사라짐
 * - 기억이 없으면 띠
 * - 잠긴 채 운영 알림이 와서 소리를 못 내면 띠 + 탭 제목 깜빡임 · 잠금이 풀리거나 탭에 포커스가 오면 멈춤
 * - 헤더로 끈 상태면 띠·점·깜빡임 모두 없음
 */
import "@/lib/i18n/admin-catalog";
import type React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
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
vi.mock("@/lib/admin/sound/admin-sound-player", () => ({
  getAdminSoundStatus: () => sound.status,
  prewarmAdminOpsSound: vi.fn(async () => {}),
  probeAdminSoundStatus: vi.fn(),
  playAdminOpsSound: vi.fn(async () => "blocked"),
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
  isAdminOpsLeaderNow: () => true,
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
import { __resetAdminOpsSoundRuntimeForTests, ingestAdminOpsSound } from "@/lib/admin/sound/admin-ops-sound-runtime";
import { __resetAdminOpsSoundMissedForTests } from "@/lib/admin/sound/admin-ops-sound-missed";
import { ADMIN_SOUND_ALLOWED_ONCE_KEY, writeAlarmMuted } from "@/lib/admin-ui-prefs";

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
async function unmount() {
  if (root) await act(async () => root!.unmount());
  host?.remove();
  root = null;
  host = null;
}

const shell = () => (
  <>
    <AdminShellToolbar sidebarExpanded onSidebarExpandedChange={() => {}} />
    <AdminOpsSoundBanner />
  </>
);
const banner = () => host!.querySelector("[data-admin-sound-banner]");
const dot = () => host!.querySelector("[data-admin-sound-blocked-dot]");
const speaker = () => host!.querySelector<HTMLButtonElement>("[data-admin-alarm-toggle]")!;
const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};
const missedTitle = translate("ko", "admin_sound_missed_tab_title" as never);

beforeEach(() => {
  localStorage.clear();
  sound.set("blocked");
  sound.unlock.mockClear();
  __resetAdminOpsSoundMissedForTests();
  __resetAdminOpsSoundRuntimeForTests({ play: async () => "blocked" });
  document.title = "DIBAY 관리자";
});
afterEach(async () => {
  vi.useRealTimers();
  await unmount();
});

describe("한 번 허용한 브라우저 — 새로고침마다 띠 없음", () => {
  it("허용 기억이 있으면 새로고침(새 마운트) 뒤 띠 없음 · 헤더 스피커에 막힘 점과 안내 title", async () => {
    localStorage.setItem(ADMIN_SOUND_ALLOWED_ONCE_KEY, "1");
    await render(shell());
    expect(banner()).toBeNull();
    expect(dot()).toBeTruthy();
    expect(speaker().getAttribute("title")).toBe(translate("ko", "admin_sound_blocked_dot_title" as never));
    expect(translate("en", "admin_sound_blocked_dot_title" as never)).toMatch(/browser/i);
  });

  it("첫 클릭 뒤 점이 사라진다 (소리 없는 잠금 해제)", async () => {
    localStorage.setItem(ADMIN_SOUND_ALLOWED_ONCE_KEY, "1");
    await render(shell());
    /** 재감사 v2 §1-3 — 클릭 전에 점이 실제로 있었는지 먼저 확인(예전 시험은 이 확인이 없어 옛 코드에서도 통과했다) */
    expect(dot()).toBeTruthy();
    expect(speaker().getAttribute("title")).toBe(translate("ko", "admin_sound_blocked_dot_title" as never));
    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    expect(sound.unlock).toHaveBeenCalledTimes(1);
    expect(dot()).toBeNull();
    expect(banner()).toBeNull();
    expect(speaker().getAttribute("title")).toBe(translate("ko", "admin_shell_alarm_mute" as never));
  });

  it("기억이 없으면 띠가 보인다 · 띠 「소리 허용」을 누르면 기억하고 새로고침 뒤 띠 없음", async () => {
    await render(shell());
    expect(banner()).toBeTruthy();
    await act(async () => host!.querySelector<HTMLButtonElement>("[data-admin-sound-banner] button")!.click());
    expect(localStorage.getItem(ADMIN_SOUND_ALLOWED_ONCE_KEY)).toBe("1");
    await unmount();
    sound.set("blocked");
    await render(shell());
    expect(banner()).toBeNull();
    expect(dot()).toBeTruthy();
  });

  it("화면을 눌러 잠금이 실제로 풀려도(running) 기억한다", async () => {
    await render(shell());
    await act(async () => {
      window.dispatchEvent(new Event("keydown"));
    });
    expect(localStorage.getItem(ADMIN_SOUND_ALLOWED_ONCE_KEY)).toBe("1");
  });

  it("localStorage 를 쓸 수 없으면 예전처럼 띠를 보인다", async () => {
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    try {
      await render(shell());
      expect(banner()).toBeTruthy();
    } finally {
      spy.mockRestore();
    }
  });
});

describe("잠긴 채 운영 알림이 와서 소리를 못 냄 — 띠 + 탭 제목 깜빡임", () => {
  it("띠가 다시 보이고 제목이 1초 간격으로 번갈아 바뀐다 · 잠금이 풀리면 멈추고 원래 제목", async () => {
    localStorage.setItem(ADMIN_SOUND_ALLOWED_ONCE_KEY, "1");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await render(shell());
    expect(banner()).toBeNull();
    await act(async () => {
      ingestAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "miss-1" });
      await flush();
    });
    expect(banner()).toBeTruthy();
    expect(document.title).toBe(missedTitle);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(document.title).toBe("DIBAY 관리자");
    await act(async () => vi.advanceTimersByTime(1000));
    expect(document.title).toBe(missedTitle);
    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    expect(banner()).toBeNull();
    expect(document.title).toBe("DIBAY 관리자");
    await act(async () => vi.advanceTimersByTime(3000));
    expect(document.title).toBe("DIBAY 관리자");
  });

  it("탭에 포커스가 오면 깜빡임이 멈춘다 (아직 잠겨 있으면 띠는 남음)", async () => {
    localStorage.setItem(ADMIN_SOUND_ALLOWED_ONCE_KEY, "1");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await render(shell());
    await act(async () => {
      ingestAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "miss-2" });
      await flush();
    });
    expect(document.title).toBe(missedTitle);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(document.title).toBe("DIBAY 관리자");
    await act(async () => vi.advanceTimersByTime(3000));
    expect(document.title).toBe("DIBAY 관리자");
    expect(banner()).toBeTruthy();
  });

  it("소리가 실제로 났으면(played) 띠·깜빡임 없음", async () => {
    localStorage.setItem(ADMIN_SOUND_ALLOWED_ONCE_KEY, "1");
    __resetAdminOpsSoundRuntimeForTests({ play: async () => "played" });
    await render(shell());
    await act(async () => {
      ingestAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "ok-1" });
      await flush();
    });
    expect(banner()).toBeNull();
    expect(document.title).toBe("DIBAY 관리자");
  });
});

describe("재감사 v2 §1-3 — 놓침은 모든 관리자 탭에 전해진다", () => {
  /** 같은 이름 채널끼리 주고받는 가짜 BroadcastChannel */
  function bus() {
    const chans = new Set<{ name: string; ls: Set<(ev: MessageEvent) => void> }>();
    const create = (name: string) => {
      const me = { name, ls: new Set<(ev: MessageEvent) => void>() };
      chans.add(me);
      return {
        postMessage: (data: unknown) => {
          for (const c of chans) if (c !== me && c.name === name) c.ls.forEach((l) => l({ data } as MessageEvent));
        },
        addEventListener: (_t: string, l: (ev: MessageEvent) => void) => me.ls.add(l),
        removeEventListener: (_t: string, l: (ev: MessageEvent) => void) => me.ls.delete(l),
        close: () => chans.delete(me),
      } as unknown as BroadcastChannel;
    };
    return create;
  }

  it("다른 탭(담당)에서 잠긴 채 놓치면 이 탭에도 띠 + 제목 깜빡임 · 이 탭에서 잠금이 풀리면 다른 탭의 놓침도 지운다", async () => {
    const create = bus();
    __resetAdminOpsSoundMissedForTests({ createChannel: create });
    /** 다른 탭(담당) — 같은 채널 이름으로 연 다른 채널 */
    const otherTab = create("samarket:admin-ops-leader-state");
    const otherTabGot: unknown[] = [];
    otherTab.addEventListener("message", (ev) => otherTabGot.push((ev as MessageEvent).data));
    localStorage.setItem(ADMIN_SOUND_ALLOWED_ONCE_KEY, "1");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    await render(shell());
    expect(banner()).toBeNull();
    await act(async () => {
      otherTab.postMessage({ v: 1, type: "sound-missed" });
      await flush();
    });
    expect(banner()).toBeTruthy();
    expect(document.title).toBe(missedTitle);
    await act(async () => vi.advanceTimersByTime(1000));
    expect(document.title).toBe("DIBAY 관리자");
    await act(async () => {
      window.dispatchEvent(new Event("pointerdown"));
    });
    expect(banner()).toBeNull();
    expect(document.title).toBe("DIBAY 관리자");
    expect(otherTabGot).toContainEqual({ v: 1, type: "sound-missed-clear" });
  });

  it("이 탭(담당)에서 놓치면 다른 탭에 알린다", async () => {
    const create = bus();
    __resetAdminOpsSoundMissedForTests({ createChannel: create });
    const otherTab = create("samarket:admin-ops-leader-state");
    const otherTabGot: unknown[] = [];
    otherTab.addEventListener("message", (ev) => otherTabGot.push((ev as MessageEvent).data));
    localStorage.setItem(ADMIN_SOUND_ALLOWED_ONCE_KEY, "1");
    await render(shell());
    await act(async () => {
      ingestAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "miss-x" });
      await flush();
    });
    expect(otherTabGot).toContainEqual({ v: 1, type: "sound-missed" });
  });
});

describe("헤더로 알림음을 끈 상태", () => {
  it("기억이 없어도·있어도 띠·점·깜빡임 모두 없음", async () => {
    writeAlarmMuted(true);
    await render(shell());
    expect(banner()).toBeNull();
    expect(dot()).toBeNull();
    await unmount();
    localStorage.setItem(ADMIN_SOUND_ALLOWED_ONCE_KEY, "1");
    await render(shell());
    expect(banner()).toBeNull();
    expect(dot()).toBeNull();
    await act(async () => {
      ingestAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "muted-1" });
      await flush();
    });
    expect(banner()).toBeNull();
    expect(document.title).toBe("DIBAY 관리자");
  });
});
