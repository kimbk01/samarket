// @vitest-environment jsdom
/**
 * 감사 `lounge-entry-full-audit` §3 4단계 — 앱 시작 요청: 고객센터 문의 유형(닫힌 창).
 * 주제 목록 2번은 계약(`fetch-neighborhood-topic-options-cache-contract` CASE2: 두 번째도 네트워크 확인)상 의도 — 바꾸지 않음.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let calls = 0;
beforeEach(() => {
  calls = 0;
  vi.resetModules();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      calls++;
      return new Response(JSON.stringify({ ok: true, feedChips: [], writeTopics: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    })
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("고객센터 문의 유형 — 창이 열렸을 때만 읽음", () => {
  it("닫힌 창은 읽지 않는다 (구조 확인)", () => {
    const host = readFileSync("components/support/SupportModalHost.tsx", "utf8");
    expect(host).toContain("const labels = useSupportCategoryLabels(open);");
    const hook = readFileSync("lib/support/use-support-category-settings.ts", "utf8");
    expect(hook).toContain("if (!enabled) return;\n    void loadSupportCategorySettings();");
  });
});
