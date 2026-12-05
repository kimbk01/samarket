// @vitest-environment jsdom
/**
 * 재감사 낮음 13 (a) — 내 판매글 목록 실패 화면: 이 화면은 보일 때·포커스 때 스스로 `refresh`(목록 다시 읽기)를 한다.
 * 실패 화면(`MyStateView` → `LoadFailureState`)이 기본 신호(앱 복귀 포함)로 `list.reload` 를 또 부르지 않게 연결 복귀만 듣는다.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppResumeTask } from "@/lib/app-resume/app-resume-coordinator";

const tasks = vi.hoisted(() => [] as AppResumeTask[]);
const listFetch = vi.hoisted(() => vi.fn());
vi.mock("@/components/i18n/AppLanguageProvider", () => {
  const value = { language: "ko", t: (k: string) => k, safeT: (k: string) => k, tt: (k: string) => k };
  return { useI18n: () => value };
});
vi.mock("@/lib/app-resume/app-resume-coordinator.client", () => ({
  registerAppResumeTask: (task: AppResumeTask) => {
    tasks.push(task);
    return () => {
      const i = tasks.indexOf(task);
      if (i >= 0) tasks.splice(i, 1);
    };
  },
}));
vi.mock("@/hooks/use-client-membership-state", () => ({ useClientMemberId: () => "u1" }));
vi.mock("@/contexts/TradeWriteSheetContext", () => ({ useTradeWriteSheet: () => ({ open: () => {} }) }));
vi.mock("@/contexts/WriteCategoryContext", () => ({ useWriteCategory: () => null }));
vi.mock("@/lib/navigation/use-inline-write-sheet-navigation-guard", () => ({
  useInlineWriteSheetNavigationGuard: () => ({ guardBeforeNavigate: () => true }),
}));
vi.mock("@/lib/mypage/trade-history-client", () => ({ fetchTradeHistorySalesBySession: async () => [] }));
vi.mock("@/components/mypage/products/MyProductCard", () => ({ MyProductCard: () => null }));
vi.mock("@/components/trade/TradeSellCta", () => ({ TradeSellCtaContent: () => null }));
vi.mock("@/lib/mypage/use-mypage-cursor-list", async (orig) => {
  const real = await orig<typeof import("@/lib/mypage/use-mypage-cursor-list")>();
  return { ...real, fetchMypageListJson: (...a: unknown[]) => listFetch(...a) };
});

import { MyProductsView } from "@/components/mypage/products/MyProductsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
/** 본문 목록 요청만 센다 — 숨김 글 개수 확인(`filter=hidden`)은 목록이 비고 차는 데 따라 따로 나간다 */
const listCalls = () => listFetch.mock.calls.filter((c) => String(c[0]).includes("filter=all")).length;
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await act(async () => Promise.resolve());
};

beforeEach(() => {
  tasks.length = 0;
  listFetch.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ ok: true, orders: [] }), { status: 200 }));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("내 판매글 목록 실패 화면 — 앱 복귀 다시 읽기 1갈래", () => {
  it("실패 화면은 연결 복귀만 등록(앱 복귀 신호 없음) · 앱 복귀 1번 = 목록 요청 1번", async () => {
    act(() =>
      root.render(<MyProductsView filter="all" onFilterChange={() => {}} promotedOnly={false} onPromotedOnlyChange={() => {}} />)
    );
    await flush();
    expect(host.querySelector('[data-testid="my-state-error"]')).not.toBeNull();
    const callsBefore = listCalls();
    // 고치기 전: 실패 화면이 앱 복귀(resume) 신호도 등록 → 화면 자체 보임 refresh 와 같은 복귀에 list.reload 2번
    expect(tasks.filter((t) => t.triggers?.includes("resume"))).toHaveLength(0);
    expect(tasks.filter((t) => t.triggers?.includes("reconnect"))).toHaveLength(1);
    // 숨김 → 보임: 화면 자체 refresh 1번 + 조정자 앱 복귀(앱 복귀 신호 작업만 실행)
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      for (const task of tasks.filter((t) => t.triggers?.includes("resume"))) {
        await task.run({ epoch: 1, hiddenMs: 5_000, signal: new AbortController().signal, source: "v", session: "fresh", trigger: "resume" } as never);
      }
    });
    await flush();
    expect(listCalls() - callsBefore).toBe(1);
  });
});
