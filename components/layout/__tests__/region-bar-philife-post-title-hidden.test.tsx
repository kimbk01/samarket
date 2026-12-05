// @vitest-environment jsdom
/**
 * 라운지 글 주소의 기본 머리줄을 실제로 그려 본다 — 제목 글자는 화면 읽기 전용(`sr-only`)으로만 있어야 한다.
 * 실기 2026-12-06 Samsung: 기본 머리줄이 「‹ 정보 공유」 를 보이게 그렸다가, 글이 붙으면 실제 머리줄(제목 숨김)로 바뀌어 「‹」 만 남았다.
 * 오른쪽 칸도 실제 글 머리줄과 같은 [공유] + 라운지 알림이어야 한다 — 예전에는 알림만 있어 글이 붙을 때 공유 아이콘이 새로 나타났다.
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
  DetailHeader: ({ title, rightSlot }: { title: React.ReactNode; rightSlot?: React.ReactNode }) => (
    <>
      <div data-testid="title">{title}</div>
      <div data-testid="right">{rightSlot}</div>
    </>
  ),
}));
vi.mock("@/components/notifications/Tier1NotificationAnchor", () => ({
  Tier1NotificationAnchor: ({ surface }: { surface: string }) => <span data-testid="bell" data-surface={surface} />,
}));

import { RegionBar } from "@/components/layout/RegionBar";
import { MainTier1ExtrasProvider } from "@/contexts/MainTier1ExtrasContext";
import { CommunityPostAccessScreen } from "@/components/community/share/CommunityPostAccessScreen";
import AppError from "@/app/(main)/error";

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
    expect(host.querySelector("[data-dibay-header-share-pending]")).toBeNull();
  });

  it("/philife/:id 오른쪽 칸 = 누를 수 없는 공유 그림 + 라운지 알림 (실제 글 머리줄과 같은 순서·같은 틀)", () => {
    nav.pathname = "/philife/9efdc0d9-1a7a-44d3-b78b-66025208d9f3";
    act(() => root.render(<RegionBar />));
    const right = host.querySelector('[data-testid="right"]') as HTMLElement;
    const pending = right.querySelector("[data-dibay-header-share-pending]");
    expect(pending).not.toBeNull();
    expect(pending?.getAttribute("aria-hidden")).toBe("true");
    expect(pending?.querySelector("svg")).not.toBeNull();
    expect(right.querySelector("button")).toBeNull();
    expect(pending?.className).toContain("pointer-events-none");
    const bell = right.querySelector('[data-testid="bell"]');
    expect(bell?.getAttribute("data-surface")).toBe("bottom_nav_community");
    expect(pending!.compareDocumentPosition(bell!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("/community/posts/:id 도 같은 오른쪽 칸", () => {
    nav.pathname = "/community/posts/9efdc0d9-1a7a-44d3-b78b-66025208d9f3";
    act(() => root.render(<RegionBar />));
    const right = host.querySelector('[data-testid="right"]') as HTMLElement;
    expect(right.querySelector("[data-dibay-header-share-pending]")).not.toBeNull();
  });

  it("글을 볼 수 없는 화면(삭제·로그인 필요 등)은 제목을 보이게 하고 공유 그림 없이 알림만", () => {
    nav.pathname = "/community/posts/9efdc0d9-1a7a-44d3-b78b-66025208d9f3";
    for (const reason of ["deleted", "login_required", "not_found"] as const) {
      act(() =>
        root.render(
          <MainTier1ExtrasProvider>
            <RegionBar />
            <CommunityPostAccessScreen reason={reason} canonicalPath={nav.pathname} />
          </MainTier1ExtrasProvider>
        )
      );
      const box = host.querySelector('[data-testid="title"]') as HTMLElement;
      expect(box.querySelector(".sr-only")).toBeNull();
      expect(box.textContent).toBe("tier1_community");
      const right = host.querySelector('[data-testid="right"]') as HTMLElement;
      expect(right.querySelector("[data-dibay-header-share-pending]")).toBeNull();
      expect(right.querySelector('[data-testid="bell"]')?.getAttribute("data-surface")).toBe("bottom_nav_community");
    }
  });

  it("라운지 글 주소에서 오류 화면이 뜨면 제목을 보이게·공유 그림 없이 (다른 주소 오류 화면은 그대로)", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const path of ["/philife/9efdc0d9-1a7a-44d3-b78b-66025208d9f3", "/community/posts/9efdc0d9-1a7a-44d3-b78b-66025208d9f3"]) {
      nav.pathname = path;
      act(() =>
        root.render(
          <MainTier1ExtrasProvider>
            <RegionBar />
            <AppError error={new Error("x")} reset={() => {}} />
          </MainTier1ExtrasProvider>
        )
      );
      const box = host.querySelector('[data-testid="title"]') as HTMLElement;
      expect(box.querySelector(".sr-only")).toBeNull();
      expect(box.textContent).toBe("tier1_community");
      expect(host.querySelector("[data-dibay-header-share-pending]")).toBeNull();
      act(() => root.render(null));
    }
    nav.pathname = "/post/9efdc0d9-1a7a-44d3-b78b-66025208d9f3";
    act(() =>
      root.render(
        <MainTier1ExtrasProvider>
          <RegionBar />
          <AppError error={new Error("x")} reset={() => {}} />
        </MainTier1ExtrasProvider>
      )
    );
    expect((host.querySelector('[data-testid="title"]') as HTMLElement).textContent).toBe("tier1_trade");
  });
});
