// @vitest-environment jsdom
/**
 * 전체 결함 감사 2026-12-04 F2 — 전체 마켓 뼈대에는 실제 화면에 없는 주제 칩 줄을 그리지 않는다
 * (칩 줄 → 내용으로 바뀔 때 카드가 약 56px 뜨던 것). 1차 카테고리 피드(칩 줄 있음)는 그대로.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BottomNavHubSkeleton } from "@/components/layout/BottomNavHubSkeleton";

function marketListPrev(targetPath: string): Element | null {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<BottomNavHubSkeleton hub="community" targetPath={targetPath} />);
  const ul = host.querySelector('[data-bottom-nav-hub-skeleton-market="1"]');
  expect(ul).not.toBeNull();
  return ul!.previousElementSibling;
}

describe("마켓 뼈대 칩 줄", () => {
  it("/market — 목록이 맨 위(칩 줄 없음)", () => {
    expect(marketListPrev("/market")).toBeNull();
  });
  it("/market?sort=near — 칩 줄 없음", () => {
    expect(marketListPrev("/market?sort=near")).toBeNull();
  });
  it("/market?category=… — 칩 줄 있음(실제 화면에 주제 칩 줄)", () => {
    expect(marketListPrev("/market?category=abc")).not.toBeNull();
  });
});
