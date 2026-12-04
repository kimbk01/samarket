/** @vitest-environment jsdom */
/**
 * 마무리 R1 보완 — 헤더 「알림음 끄기」(저장값 `admin-alarm-muted`)가 관리자 운영 소리를 실제로 끈다.
 * 고치기 전: 저장값을 읽는 재생 경로가 없어 꺼도 울렸다(2026-11-12 정리 d2e7e6fb6 에서 연결 끊김).
 * 결정(1단계 설계 §5-1·§11 에 「긴급은 끌 수 없음」 규칙 없음 → 「관리자 설정만 따름」): 끄기 = 긴급 배달 경고도 끔 + 헤더 버튼 꺼짐 표시.
 */
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => translate("ko", k as never), language: "ko" }),
}));
vi.mock("@/lib/notifications/notification-sound-ssot-client-hydrate", () => ({
  isNotificationSoundSsotClientReady: () => true,
  waitForNotificationSoundSsotClientReady: async () => true,
}));
vi.mock("@/lib/notifications/notification-sound-resolver", () => ({
  resolveNotificationSound: () => ({
    eventKey: "admin_ops_received",
    enabled: true,
    kind: "file",
    webUrl: "/sounds/admin.mp3",
    volume: 0.6,
    repeatCount: 1,
  }),
}));

import { ADMIN_ALARM_MUTED_KEY } from "@/lib/admin-ui-prefs";
import { __resetAdminOpsSoundRuntimeForTests, ingestAdminOpsSound } from "@/lib/admin/sound/admin-ops-sound-runtime";
import { __setAdminOpsLeaderForTests } from "@/lib/admin/sound/admin-ops-sound-leader";
import { __resetAdminSoundPlayerForTests, playAdminOpsSound } from "@/lib/admin/sound/admin-sound-player";
import { AdminShellToolbar } from "@/components/admin/AdminShellToolbar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const play = vi.fn();

beforeEach(() => {
  localStorage.clear();
  play.mockClear();
  __resetAdminOpsSoundRuntimeForTests({ play });
  __setAdminOpsLeaderForTests(true);
});

describe("관리자 운영 소리 판정 — 알림음 끄기 존중", () => {
  it("켜짐이면 울린다", () => {
    expect(ingestAdminOpsSound({ sourceTable: "point_charge_requests", canonicalEventId: "on1" }).action).toBe("PLAY");
    expect(play).toHaveBeenCalledTimes(1);
  });

  it("꺼짐이면 일반 운영 소리 재생 0", () => {
    localStorage.setItem(ADMIN_ALARM_MUTED_KEY, "1");
    const d = ingestAdminOpsSound({ sourceTable: "point_charge_requests", canonicalEventId: "m1" });
    expect(d).toMatchObject({ action: "SKIP", reason: "SKIP_MUTED_BY_ADMIN" });
    expect(play).not.toHaveBeenCalled();
  });

  it("꺼짐이면 긴급 배달 경고(CRITICAL)도 재생 0", () => {
    localStorage.setItem(ADMIN_ALARM_MUTED_KEY, "1");
    const d = ingestAdminOpsSound({ sourceTable: "delivery_operation_alert_events", canonicalEventId: "c1" });
    expect(d.reason).toBe("SKIP_MUTED_BY_ADMIN");
    expect(play).not.toHaveBeenCalled();
  });

  it("다른 탭에서 바꾼 값(같은 localStorage)을 바로 따른다 — 담당 탭이 바뀌어도 같은 저장값", () => {
    localStorage.setItem(ADMIN_ALARM_MUTED_KEY, "1");
    expect(ingestAdminOpsSound({ sourceTable: "reports", canonicalEventId: "x1" }).action).toBe("SKIP");
    localStorage.setItem(ADMIN_ALARM_MUTED_KEY, "0");
    expect(ingestAdminOpsSound({ sourceTable: "reports", canonicalEventId: "x2" }).action).toBe("PLAY");
  });
});

describe("재생기 — 알림음 끄기 존중", () => {
  beforeEach(() => __resetAdminSoundPlayerForTests());
  it("꺼짐이면 재생기도 소리를 내지 않는다", async () => {
    localStorage.setItem(ADMIN_ALARM_MUTED_KEY, "1");
    const audioSpy = vi.fn();
    vi.stubGlobal(
      "Audio",
      class {
        volume = 1;
        constructor() {
          audioSpy();
        }
        play() {
          return Promise.resolve();
        }
      }
    );
    expect(await playAdminOpsSound("admin_ops_received")).toBe("skipped");
    expect(audioSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("헤더 버튼 — 꺼짐 표시 · 다른 탭 변경 반영", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    host?.remove();
    root = null;
    host = null;
  });

  it("꺼진 동안 꺼짐 표시(긴급도 울리지 않음) · 다른 탭에서 바꾸면(storage 이벤트) 반영", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root!.render(<AdminShellToolbar sidebarExpanded onSidebarExpandedChange={() => {}} />));
    const btn = () => host!.querySelector<HTMLButtonElement>("[data-admin-alarm-toggle]")!;
    expect(btn().getAttribute("data-admin-alarm-muted")).toBe("0");

    await act(async () => {
      localStorage.setItem(ADMIN_ALARM_MUTED_KEY, "1");
      window.dispatchEvent(new StorageEvent("storage", { key: ADMIN_ALARM_MUTED_KEY, newValue: "1" }));
    });
    expect(btn().getAttribute("data-admin-alarm-muted")).toBe("1");
    expect(btn().getAttribute("aria-label")).toBe("알림음 켜기");
    expect(btn().getAttribute("title")).toContain("긴급");
    expect(btn().className).toMatch(/text-sam-warning/);
  });
});
