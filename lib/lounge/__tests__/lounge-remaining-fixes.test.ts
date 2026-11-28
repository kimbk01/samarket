import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isTradeNearSortSearch, isTradePopularSortSearch } from "@/lib/trade/tabs/trade-sort-tab-href";
import { resolveHubRetentionId } from "@/lib/layout/hub-retention-state";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

/** 라운지·telRING 통일 수정안 (Owner 「수정안대로 구현」 2026-11-28 · docs/audit/lounge-telring-unify-2026-11-28) */
describe("3-3 모임 하단 LOUNGE 즉시 교체 — 즉시 교체 장치가 모임을 안다", () => {
  it("보관 칸 판정이 모임 포함", () => {
    expect(resolveHubRetentionId("/moim")).toBe("moim");
  });
  it("셸·보관대·뼈대·미리 받기 4곳이 보관 칸 판정을 쓴다", () => {
    expect(read("components/layout/ConditionalAppShell.tsx")).toContain(
      "bottomNavShowing && resolveHubRetentionId(bottomNavShowing.path) != null ? bottomNavShowing.path : null"
    );
    expect(read("components/layout/HubRetentionStack.tsx")).toContain(
      "const showingHub = showingTarget ? resolveHubRetentionId(showingTarget.path) : null;"
    );
    expect(read("components/layout/BottomNavHubSkeleton.tsx")).toContain("{ hub }: { hub: HubRetentionId }");
    expect(read("lib/main-menu/bottom-nav-tap-prewarm-data.ts")).toContain("const retainedHub = resolveHubRetentionId(path);");
  });
});

describe("3-4 마켓 필터 시트 중복 정리", () => {
  it("인기순이면 3단 둘러보기·지역 둘 다 선택 아님", () => {
    expect(isTradePopularSortSearch("sort=popular&category=x")).toBe(true);
    expect(isTradeNearSortSearch("sort=popular")).toBe(false);
    const tabs = read("components/trade/TradePrimaryTabs.tsx");
    expect(tabs).toContain("const browseSortActive = !nearSortActive && !popularSortActive;");
    expect(tabs).toContain("aria-selected={browseSortActive}");
  });
  it("필터 시트: 카테고리 목록 없음 · 정렬 = 인기순 한 칸 · 카테고리 하나만", () => {
    const sheet = read("components/trade/MarketFilterSheet.tsx");
    expect(sheet).not.toContain("state.rootCategoryIds.includes(cat.id)");
    expect(sheet).not.toContain("const sortOptions = [");
    expect(sheet).toContain('checked={state.sort === "popular"}');
    expect(sheet).toContain("rootCategoryIds: state.rootCategoryId ? [state.rootCategoryId] : [],");
    /** 품목 옵션은 그대로 */
    expect(sheet).toContain("<CompositionAttributeFilterSelects");
  });
});
