// @vitest-environment jsdom
/**
 * 라운지 글 주소의 기본 머리줄을 실제로 그려 본다 — 제목 글자는 화면 읽기 전용(`sr-only`)으로만 있어야 한다.
 * 실기 2026-12-06 Samsung: 기본 머리줄이 「‹ 정보 공유」 를 보이게 그렸다가, 글이 붙으면 실제 머리줄(제목 숨김)로 바뀌어 「‹」 만 남았다.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/philife/9efdc0d9-1a7a-44d3-b78b-66025208d9f3" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ language: "ko", t: (k: string) => k, tt: (k: string) => k, safeT: (k: string) => k }),
}));
vi.mock("@/hooks/use-is-messenger-split-viewport", () => ({ useIsMessengerSplitViewport: () => false }));
vi.mock("@/components/my/MyHubHeaderActions", () => ({ MyHubHeaderActions: () => null }));
vi.mock("@/components/layout/sector-header", () => ({
  DetailHeader: ({ title }: { title: React.ReactNode }) => <div data-testid="title">{title}</div>,
}));

import { RegionBar } from "@/components/layout/RegionBar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function titleBox(): HTMLElement {
  act(() => root.render(<RegionBar />));
  return host.querySelector('[data-testid="title"]') as HTMLElement;
}

describe("라운지 글 기본 머리줄 — 제목은 화면 읽기 전용", () => {
  it("/philife/:id 는 제목 글자가 sr-only 안에만 있다", () => {
    nav.pathname = "/philife/9efdc0d9-1a7a-44d3-b78b-66025208d9f3";
    const box = titleBox();
    const sr = box.querySelector(".sr-only");
    expect(sr?.textContent).toBe("tier1_community");
    expect(box.textContent).toBe("tier1_community");
    expect(box.firstElementChild).toBe(sr);
  });

  it("다른 글 상세(/post/:id 거래 글)는 제목을 보이게 그린다", () => {
    nav.pathname = "/post/9efdc0d9-1a7a-44d3-b78b-66025208d9f3";
    const box = titleBox();
    expect(box.querySelector(".sr-only")).toBeNull();
    expect(box.textContent).toBe("tier1_trade");
  });
});
