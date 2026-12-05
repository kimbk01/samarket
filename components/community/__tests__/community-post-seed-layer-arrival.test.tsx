// @vitest-environment jsdom
/**
 * 읽기 첫 화면 층 — 대상 글 주소 도착 뒤 걷는 때 (라운지 목록 카드 SSOT 재감사 2026-12-06).
 * 주소가 먼저 바뀌고 로딩 뼈대가 아직 안 붙은 틈에는 걷지 않는다. 뼈대가 붙었다 내려가거나 없는 글·오류 화면이 붙으면 걷는다.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/philife", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ language: "ko", t: (k: string) => k }),
}));

import { CommunityPostEntrySeedLayerView } from "@/components/community/CommunityPostEntrySeedLayer";
import {
  getCommunityPostSeedLayerState,
  markCommunityPostSeedLayerViewReady,
  openCommunityPost,
  resetCommunityPostSeedsForTest,
} from "@/lib/community/open-community-post";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");
const POST_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const HREF = `/philife/${POST_ID}`;

let host: HTMLDivElement;
let root: Root;

function renderLayer() {
  const state = getCommunityPostSeedLayerState();
  if (!state) throw new Error("layer not shown");
  act(() => root.render(<CommunityPostEntrySeedLayerView state={state} />));
}

async function flushObservers() {
  await act(async () => {
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  resetCommunityPostSeedsForTest();
  markCommunityPostSeedLayerViewReady();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/philife");
  nav.pathname = "/philife";
  nav.search = "";
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  openCommunityPost({ href: HREF, router: { push: vi.fn() }, seed: { title: "제목", authorName: "작성자" } });
  renderLayer();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.querySelectorAll("[data-community-post-detail-loading],[data-app-terminal-screen]").forEach((n) => n.remove());
  resetCommunityPostSeedsForTest();
});

function arrive() {
  nav.pathname = HREF;
  renderLayer();
}

describe("첫 화면 층 도착 뒤 걷는 때", () => {
  it("주소만 먼저 바뀌고 뼈대가 아직 없는 틈에는 유지 (예전: 다음 프레임에 걷혀 빈 화면)", async () => {
    arrive();
    await flushObservers();
    await new Promise((r) => setTimeout(r, 50));
    expect(getCommunityPostSeedLayerState()?.postId).toBe(POST_ID);
  });

  it("뼈대가 붙었다가 실제 화면 없이 내려가면(없는 글·오류) 걷는다", async () => {
    arrive();
    const marker = document.createElement("span");
    marker.setAttribute("data-community-post-detail-loading", "");
    host.appendChild(marker);
    await flushObservers();
    expect(getCommunityPostSeedLayerState()?.postId).toBe(POST_ID);
    marker.remove();
    await flushObservers();
    expect(getCommunityPostSeedLayerState()).toBeNull();
  });

  it("없는 글·오류 화면이 바로 붙으면 걷는다", async () => {
    arrive();
    const nf = document.createElement("div");
    nf.setAttribute("data-app-terminal-screen", "");
    host.appendChild(nf);
    await flushObservers();
    expect(getCommunityPostSeedLayerState()).toBeNull();
  });

  it("숨긴 허브 화면(display:none) 안의 오류 화면은 무시 — 층 유지 (D1 P3)", async () => {
    arrive();
    const hub = document.createElement("div");
    hub.style.display = "none";
    const nf = document.createElement("div");
    nf.setAttribute("data-app-terminal-screen", "");
    hub.appendChild(nf);
    host.appendChild(hub);
    await flushObservers();
    expect(getCommunityPostSeedLayerState()?.postId).toBe(POST_ID);
    hub.remove();
  });

  it("누른 화면에서 검색어가 바뀌면 걷는다 · 다른 주소로 가면 걷는다", async () => {
    nav.search = "q=x";
    renderLayer();
    await flushObservers();
    expect(getCommunityPostSeedLayerState()).toBeNull();
  });
});

describe("첫 화면 층 모양 = 실제 읽기 화면", () => {
  it("시간·지역이 없어도 작성자 줄 둘째 줄을 세운다 (예전: 줄이 빠져 교체 때 제목 약 4px 이동)", () => {
    const meta = host.querySelectorAll("p");
    /** 이름 줄 + 둘째 줄(보이지 않는 글자) */
    const texts = Array.from(meta).map((p) => p.textContent);
    expect(texts).toContain("​");
  });

  it("목록 요약은 그리지 않는다 (실제 본문과 글자·자리가 다를 수 있음)", () => {
    expect(host.textContent).not.toContain("요약");
    expect(read("lib/community/open-community-post.ts")).not.toMatch(/^\s+summary\?: string;$/m);
  });
});

/** 층 타이머가 가짜 시계로 잡히도록 시계를 바꾼 뒤 다시 연다 */
function reopenWithFakeTimers() {
  vi.useFakeTimers();
  act(() => root.unmount());
  root = createRoot(host);
  resetCommunityPostSeedsForTest();
  markCommunityPostSeedLayerViewReady();
  window.history.replaceState(null, "", "/philife");
  nav.pathname = "/philife";
  openCommunityPost({ href: HREF, router: { push: vi.fn() }, seed: { title: "제목", authorName: "작성자" } });
  renderLayer();
}

describe("안전 장치 10초", () => {
  it("글 주소에 도착해 뼈대가 떠 있으면 10초가 지나도 유지 · 뼈대가 내려가면 그때 걷음 (예전: 느린 서버에서 층 → 뼈대 → 실제 화면)", async () => {
    reopenWithFakeTimers();
    try {
      window.history.replaceState(null, "", HREF);
      arrive();
      const marker = document.createElement("span");
      marker.setAttribute("data-community-post-detail-loading", "");
      host.appendChild(marker);
      await act(async () => {
        vi.advanceTimersByTime(15_000);
      });
      expect(getCommunityPostSeedLayerState()?.postId).toBe(POST_ID);
      marker.remove();
      await act(async () => {
        await Promise.resolve();
        vi.advanceTimersByTime(10);
      });
      expect(getCommunityPostSeedLayerState()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("이동이 끝나지 않으면(주소 그대로) 10초에 걷음", async () => {
    reopenWithFakeTimers();
    try {
      await act(async () => {
        vi.advanceTimersByTime(9_000);
      });
      expect(getCommunityPostSeedLayerState()?.postId).toBe(POST_ID);
      await act(async () => {
        vi.advanceTimersByTime(1_500);
      });
      expect(getCommunityPostSeedLayerState()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("홈에서 연 글 — 움직임은 바탕까지 함께 (실기 2026-12-06 Samsung: 바탕만 먼저 덮어 빈 화면 0.17초)", () => {
  it("밀기 움직임은 회색 바탕(`sam-domain-shell`)에 걸리고, 안쪽 내용에는 따로 걸리지 않는다", () => {
    act(() => root.unmount());
    resetCommunityPostSeedsForTest();
    markCommunityPostSeedLayerViewReady();
    window.history.replaceState(null, "", "/home");
    nav.pathname = "/home";
    root = createRoot(host);
    openCommunityPost({ href: HREF, router: { push: vi.fn() }, seed: { title: "제목", authorName: "작성자" } });
    renderLayer();
    const layer = host.querySelector("[data-community-post-seed-layer]") as HTMLElement;
    const shell = layer.querySelector(".sam-domain-shell") as HTMLElement;
    expect(layer.className).not.toMatch(/route-enter/);
    expect(shell.className).toMatch(/main-shell-route-enter-/);
    expect(shell.querySelectorAll("[class*='route-enter']").length).toBe(0);
  });
});

describe("작성자 이름이 없는 첫 화면 (글 안 인기글 — 서버가 이름을 싣지 않음)", () => {
  it("이름 줄에 다듬기로 지워지지 않는 자리 글자가 남는다 (공백은 지워져 줄 높이 0 → 제목 3.6px 위)", () => {
    act(() => root.unmount());
    resetCommunityPostSeedsForTest();
    markCommunityPostSeedLayerViewReady();
    root = createRoot(host);
    openCommunityPost({ href: HREF, router: { push: vi.fn() }, seed: { title: "제목", regionLabel: "Caloocan City" } });
    renderLayer();
    const layer = host.querySelector("[data-community-post-seed-layer]") as HTMLElement;
    const h1 = layer.querySelector("h1") as HTMLElement;
    const authorBlock = h1.parentElement?.previousElementSibling as HTMLElement;
    const nameLine = authorBlock.querySelector("p") as HTMLElement;
    expect(nameLine.textContent?.length ?? 0).toBeGreaterThan(0);
    expect(nameLine.textContent).toBe("​");
  });
});
