// @vitest-environment jsdom
/**
 * 네트워크 오류 안내 단일 정의 — 화면마다 직접 만든 실패 상자를 공통 부품으로 바꿈 (2026-12-06).
 * - 내용 없이 실패한 화면 = `LoadFailureState`(그려지고 · 「다시 시도」가 그 화면의 다시 읽기를 부르고 · 연결 복귀 작업 등록)
 * - 목록 끝 다음 쪽 실패 = `LoadMoreFailedRow` + 연결 복귀 때 다음 쪽 1번 자동 다시 받기(`MyListPager`)
 * 예전 코드(직접 만든 상자)는 `data-load-failure`·`data-load-more-failed` 가 없고 복귀 작업도 등록하지 않아 실패한다.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResumeTask } from "@/lib/app-resume/app-resume-coordinator";

const tasks: AppResumeTask[] = [];
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: AppResumeTask) => {
    tasks.push(task);
    return () => {
      const i = tasks.indexOf(task);
      if (i >= 0) tasks.splice(i, 1);
    };
  },
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = { language: "ko", t: (k: string) => k, safeT: (k: string) => k, tt: (k: string) => k };
  return { useI18n: () => value };
});
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children?: unknown }) => (
    <a href={href} {...(rest as Record<string, unknown>)}>
      {children as never}
    </a>
  ),
}));

import { MyListPager } from "@/components/mypage/ds/MyListPager";
import { MessengerPrivacyPeopleList } from "@/components/community-messenger/MessengerPrivacyPeopleList";
import { StoreCommerceCartEntryFallback } from "@/components/stores/StoreCommerceCartEntryFallback";
import { MoimManageError } from "@/components/moim/manage/moim-manage-shared";
import { __resetConnectivityRestoredForTest } from "@/lib/net/connectivity-restored-event";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const reconnectCtx = (epoch: number) => ({
  epoch,
  hiddenMs: null,
  signal: new AbortController().signal,
  source: "health_ok",
  session: "fresh" as const,
  trigger: "reconnect" as const,
});
const q = (sel: string) => host.querySelector(sel);
const click = (el: Element | null) => {
  expect(el).not.toBeNull();
  act(() => {
    (el as HTMLElement).click();
  });
};

beforeEach(() => {
  tasks.length = 0;
  __resetConnectivityRestoredForTest();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("목록 끝 다음 쪽 실패 — MyListPager", () => {
  it("실패하면 공통 실패 줄을 그리고, 「다시 시도」는 다음 쪽을 부른다", async () => {
    const onLoadMore = vi.fn(async () => undefined);
    act(() => root.render(<MyListPager hasMore loading={false} error onLoadMore={onLoadMore} />));
    const row = q('[data-testid="my-list-pager-error"]');
    expect(row?.hasAttribute("data-load-more-failed")).toBe(true);
    expect(row?.textContent).toContain("load_fail_generic_title");
    await act(async () => {
      (row!.querySelector("button") as HTMLButtonElement).click();
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it("실패 중에만 연결 복귀 작업을 1개 등록하고(앱 복귀 아님), 실행하면 다음 쪽을 1번 부른다", async () => {
    const onLoadMore = vi.fn(async () => undefined);
    act(() => root.render(<MyListPager hasMore loading={false} onLoadMore={onLoadMore} />));
    expect(tasks).toHaveLength(0);
    act(() => root.render(<MyListPager hasMore loading={false} error onLoadMore={onLoadMore} />));
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.triggers).toEqual(["reconnect"]);
    await act(async () => {
      await tasks[0]!.run(reconnectCtx(1));
    });
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    act(() => root.render(<MyListPager hasMore loading={false} onLoadMore={onLoadMore} />));
    expect(tasks).toHaveLength(0);
  });
});

describe("내용 없이 실패한 화면 — 공통 실패 화면(LoadFailureState)", () => {
  it("숨김친구 목록: 목록 없이 실패하면 공통 실패 화면 · 다시 시도 = onRetry · 연결 복귀 작업 등록", async () => {
    const onRetry = vi.fn();
    act(() =>
      root.render(
        <MessengerPrivacyPeopleList kind="hidden" people={[]} status="error" busyId={null} onRelease={() => {}} onRetry={onRetry} />
      )
    );
    const box = q('[data-testid="messenger-privacy-hidden-load-failure"]');
    expect(box?.getAttribute("data-load-failure")).toBeTruthy();
    expect(host.textContent).not.toContain("cm_ui_privacy_list_load_failed");
    click(box!.querySelector("button"));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(tasks.map((t) => t.triggers)).toEqual([["resume", "reconnect"]]);
  });

  it("장바구니 진입 연결 실패: 공통 실패 화면 · 앱 복귀는 화면이 스스로 다시 확인하므로 연결 복귀만 등록", async () => {
    const onRetry = vi.fn();
    act(() => root.render(<StoreCommerceCartEntryFallback hint="network" onRetry={onRetry} />));
    const box = q('[data-testid="store-cart-entry-load-failure"]');
    expect(box?.getAttribute("data-load-failure")).toBeTruthy();
    expect(host.textContent).not.toContain("store_cart_entry_title_network");
    click(box!.querySelector("button"));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(tasks.map((t) => t.triggers)).toEqual([["reconnect"]]);
  });

  it("장바구니 진입 「매장 없음」은 연결 실패가 아니다 — 공통 실패 화면을 쓰지 않는다", () => {
    act(() => root.render(<StoreCommerceCartEntryFallback hint="missing" />));
    expect(q("[data-load-failure]")).toBeNull();
    expect(host.textContent).toContain("store_cart_entry_title_not_found");
  });

  it("모임 운영 화면 불러오기 실패: 공통 실패 화면 · 서버 이유는 연결 정상일 때 설명 줄 · 다시 시도 = onRetry", () => {
    const onRetry = vi.fn();
    act(() => root.render(<MoimManageError errorKey={"moim_manage_loading" as never} onRetry={onRetry} />));
    const box = q('[data-testid="moim-manage-load-failure"]');
    expect(box?.getAttribute("data-load-failure")).toBeTruthy();
    expect(box?.querySelector("[data-load-failure-detail]")?.textContent).toBe("moim_manage_loading");
    expect(host.textContent).not.toContain("moim_manage_retry_btn");
    click(box!.querySelector("button"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
