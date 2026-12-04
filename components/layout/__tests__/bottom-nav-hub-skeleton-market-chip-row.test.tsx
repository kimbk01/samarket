// @vitest-environment jsdom
/**
 * 마켓 뼈대 칩 줄 — 전체 감사 2026-12-05 §9-3-2 (Owner 「승인, 구현」).
 * 실제 카테고리 화면의 주제 칩 줄은 본문이 아니라 **머리글**(`useRegisterTradeSecondaryTabs`)에 붙고, 하위 주제가 있는 카테고리에만 있다.
 * - 본문에는 어떤 목적지든 칩 줄을 그리지 않는다(예전 56px 본문 칩 줄 → 카드가 뜨거나 밀림).
 * - 머리글 칩 줄 자리(46px)는 이 기기가 그 카테고리에서 칩 줄을 본 적이 있을 때만 올린다.
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BottomNavHubSkeleton } from "@/components/layout/BottomNavHubSkeleton";
import { CategoryListHeaderProvider, useTradeSecondaryTabs } from "@/contexts/CategoryListHeaderContext";
import { rememberMarketCategoryTopicRow } from "@/lib/lounge/lounge-first-fold-memory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function marketListPrev(targetPath: string): Element | null {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<BottomNavHubSkeleton hub="community" targetPath={targetPath} />);
  const ul = host.querySelector('[data-bottom-nav-hub-skeleton-market="1"]');
  expect(ul).not.toBeNull();
  return ul!.previousElementSibling;
}

function HeaderSlot() {
  const node = useTradeSecondaryTabs();
  return <div data-test-header-slot="">{node}</div>;
}

let container: HTMLDivElement;
let root: Root;

function mount(children: ReactNode) {
  act(() => {
    root.render(
      <CategoryListHeaderProvider>
        <HeaderSlot />
        {children}
      </CategoryListHeaderProvider>
    );
  });
}

function headerHasTopicRowPlaceholder(): boolean {
  const slot = container.querySelector("[data-test-header-slot]");
  return slot?.querySelector('[data-market-topic-row-placeholder]') != null;
}

beforeEach(() => {
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  localStorage.clear();
});

describe("마켓 뼈대 칩 줄", () => {
  it("/market — 본문 목록이 맨 위(칩 줄 없음)", () => {
    expect(marketListPrev("/market")).toBeNull();
  });
  it("/market?sort=near — 본문 칩 줄 없음", () => {
    expect(marketListPrev("/market?sort=near")).toBeNull();
  });
  it("/market?category=… — 본문 칩 줄 없음(칩 줄은 머리글에만)", () => {
    expect(marketListPrev("/market?category=abc")).toBeNull();
    rememberMarketCategoryTopicRow(["abc"], true);
    expect(marketListPrev("/market?category=abc")).toBeNull();
  });

  it("기억 없음 — 머리글 칩 줄 자리를 올리지 않는다", () => {
    mount(<BottomNavHubSkeleton hub="community" targetPath="/market?category=abc" />);
    expect(headerHasTopicRowPlaceholder()).toBe(false);
  });

  it("칩 줄 있던 카테고리 — 머리글에 같은 높이 자리를 올리고, 뼈대가 사라지면 내린다", () => {
    rememberMarketCategoryTopicRow(["abc"], true);
    mount(<BottomNavHubSkeleton hub="community" targetPath="/market?category=abc" />);
    expect(headerHasTopicRowPlaceholder()).toBe(true);
    mount(null);
    expect(headerHasTopicRowPlaceholder()).toBe(false);
  });

  it("칩 줄 없던 카테고리 · 전체 마켓 — 머리글 자리 없음", () => {
    rememberMarketCategoryTopicRow(["abc"], false);
    mount(<BottomNavHubSkeleton hub="community" targetPath="/market?category=abc" />);
    expect(headerHasTopicRowPlaceholder()).toBe(false);
    rememberMarketCategoryTopicRow(["abc"], true);
    mount(<BottomNavHubSkeleton hub="community" targetPath="/market" />);
    expect(headerHasTopicRowPlaceholder()).toBe(false);
  });
});
