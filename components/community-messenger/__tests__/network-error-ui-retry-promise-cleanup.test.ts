import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

/** 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7-20 · §7-24 (구조 확인) */
describe("실패 화면 「다시 시도」 = 다시 읽기 Promise 반환 (버튼 자리 스피너)", () => {
  it("메신저 홈 — refresh() 를 돌려준다", () => {
    const src = read("components/community-messenger/CommunityMessengerHome.tsx");
    expect(src).toContain("const onMessengerHomeRetryStable = useCallback(() => refresh(), [refresh]);");
    expect(src).not.toMatch(/onMessengerHomeRetryStable = useCallback\(\(\) => \{\s*void refresh\(\);/);
  });

  it("마켓 목록 — 실패 화면에 기다리는 다시 읽기(retryListAwaitable)", () => {
    const src = read("components/home/HomeProductList.tsx");
    expect(src).toContain("onRetry={showLocationHydrateError ? retryLocationHydrate : retryListAwaitable}");
    expect(src).not.toContain("handleRetry");
  });

  it("카테고리 목록 — return load(1)", () => {
    const src = read("components/post/PostListByCategory.tsx");
    expect(src).toMatch(/listFeedEpochRef\.current \+= 1;[\s\S]{0,80}return load\(1\);/);
  });
});

describe("정리 — 안 쓰는 속성·문구 키", () => {
  it("telRING 목록 retryText 속성 없음", () => {
    expect(read("components/community-messenger/CommunityMessengerHomeListPane.tsx")).not.toContain("retryText");
    expect(read("components/community-messenger/CommunityMessengerHome.tsx")).not.toContain("retryText");
  });

  it("안 쓰는 문구 키 6개는 ko·en 카탈로그에서 빠졌다", () => {
    const dir = "lib/i18n/catalog";
    const catalog = readdirSync(join(process.cwd(), dir))
      .filter((f) => f.endsWith(".ts"))
      .map((f) => read(`${dir}/${f}`))
      .join("\n");
    for (const key of [
      "trade_060",
      "home_load_failed",
      "home_retry",
      "cm_ui_failed_to_load_messenger",
      "cm_ui_reload",
      "community_feed_parse_failed",
    ]) {
      expect(catalog, key).not.toMatch(new RegExp(`\\b${key}:`));
    }
  });
});
