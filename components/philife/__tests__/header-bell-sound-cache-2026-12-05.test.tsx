// @vitest-environment jsdom
/**
 * 허브 종 소리 끔 그림 첫 값 = 기기 캐시 (남은 위험 설계 `docs/audit/hub-entry-remaining-risks-design-2026-12-05.md`
 * 판 2 §2-A-4 · §7-3-11). 예전: 소리 값은 받기 작업이 끝나야 정해졌고, 20초 안 같은 작업 id 는 건너뛰어져
 * 다시 붙은 종(telRING 목록 등록 때)은 끝까지 소리 끔 그림이 없었다. 종 부품이 모든 허브 공용이라 HOME·LOUNGE·MY·telRING 모두 본다.
 * 요청 추가 없음 — 첫 그림까지 설정 API 를 부르지 않는다.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pathname = { current: "/home" };
vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (key: string) => key, tt: (s: string) => s, safeT: (key: string) => key, language: "ko" }),
}));

import { PhilifeHeaderNotificationInbox } from "@/components/philife/PhilifeHeaderNotificationInbox";
import type { Tier1BellBadgeSurface } from "@/lib/notifications/resolve-tier1-bell-surface";

/** 소리 끔 그림만 가진 사선 */
const MUTED_SLASH = 'd="M4 4l16 16"';
const SESSION_KEY = "sam:me:notification-settings:v1";

/** 각 허브 머리글이 종을 그리는 방식 그대로(주소 + surface) */
const SURFACES: Array<{ name: string; path: string; surface?: Tier1BellBadgeSurface }> = [
  { name: "HOME", path: "/home" },
  { name: "LOUNGE", path: "/philife", surface: "bottom_nav_community" },
  { name: "MY", path: "/mypage", surface: "bottom_nav_my" },
  { name: "telRING", path: "/community-messenger", surface: "tier1_inbox_bell" },
];

function seedSound(enabled: boolean) {
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ ok: true, status: 200, table_missing: false, settings: { sound_enabled: enabled } })
  );
}

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn((_input?: unknown, _init?: unknown) => Promise.reject(new Error("offline")));

beforeEach(() => {
  sessionStorage.clear();
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function bellButton(): HTMLButtonElement {
  const btn = container.querySelector('button[aria-label="common_notifications"]');
  expect(btn).not.toBeNull();
  return btn as HTMLButtonElement;
}

describe("종 소리 끔 그림 — 첫 그림부터 캐시 값", () => {
  for (const s of SURFACES) {
    it(`${s.name}: 캐시가 소리 끔이면 첫 그림에 끔 그림 · 설정 요청 없음`, () => {
      pathname.current = s.path;
      seedSound(false);
      act(() => root.render(<PhilifeHeaderNotificationInbox surface={s.surface} />));
      expect(bellButton().innerHTML).toContain(MUTED_SLASH);
      const settingsCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes("notification-settings"));
      expect(settingsCalls.length).toBe(0);
    });

    it(`${s.name}: 다시 붙은 종(두 번째 마운트)도 끔 그림 유지`, () => {
      pathname.current = s.path;
      seedSound(false);
      act(() => root.render(<PhilifeHeaderNotificationInbox key="a" surface={s.surface} />));
      act(() => root.render(<PhilifeHeaderNotificationInbox key="b" surface={s.surface} />));
      expect(bellButton().innerHTML).toContain(MUTED_SLASH);
    });

    it(`${s.name}: 캐시가 소리 켬·캐시 없음이면 기본 종`, () => {
      pathname.current = s.path;
      seedSound(true);
      act(() => root.render(<PhilifeHeaderNotificationInbox surface={s.surface} />));
      expect(bellButton().innerHTML).not.toContain(MUTED_SLASH);
      sessionStorage.clear();
      act(() => root.render(<PhilifeHeaderNotificationInbox key="fresh" surface={s.surface} />));
      expect(bellButton().innerHTML).not.toContain(MUTED_SLASH);
    });
  }

  it("서버 그림(문서 첫 그림)은 캐시를 읽지 않는다 — 서버값 null(기본 종)", () => {
    seedSound(false);
    const html = renderToStaticMarkup(<PhilifeHeaderNotificationInbox surface="tier1_inbox_bell" />);
    expect(html).not.toContain(MUTED_SLASH);
  });
});
