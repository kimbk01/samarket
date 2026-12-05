/**
 * 디픽 S13(2026-12-05) — 옛 배달 검색 `/stores/search` 는 전체 검색 `/search?domain=delivery&q=…` 로 보낸다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const redirectMock = vi.fn((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});
vi.mock("next/navigation", () => ({ redirect: (url: string) => redirectMock(url) }));

import StoresSearchPage from "../page";

async function run(sp: Record<string, string | string[] | undefined>): Promise<string> {
  try {
    await StoresSearchPage({ searchParams: Promise.resolve(sp) });
  } catch (e) {
    const m = /^REDIRECT:(.*)$/.exec((e as Error).message);
    if (m) return m[1]!;
    throw e;
  }
  return "NO_REDIRECT";
}

describe("/stores/search 옛 주소 redirect", () => {
  beforeEach(() => {
    redirectMock.mockClear();
  });

  it("검색어를 정리해 전체 검색으로", async () => {
    expect(await run({ q: "  치킨   피자 " })).toBe(`/search?domain=delivery&q=${encodeURIComponent("치킨 피자")}`);
  });

  it("검색어 없으면 전체 검색 첫 화면", async () => {
    expect(await run({})).toBe("/search?domain=delivery");
    expect(await run({ q: ["pizza", "x"] })).toBe("/search?domain=delivery&q=pizza");
  });
});
