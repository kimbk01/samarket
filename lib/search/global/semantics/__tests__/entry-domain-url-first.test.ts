import { afterEach, describe, expect, it } from "vitest";
import {
  GLOBAL_SEARCH_ENTRY_DOMAIN_STORAGE_KEY,
  resolveGlobalSearchEntryDomain,
} from "@/lib/search/global/semantics/entry-domain";

/** 디픽 재감사 2026-12-05 — 옛 `/stores/search` 는 `/search?domain=delivery` 로 이동, 배달 결과가 먼저 */
describe("전체 검색 진입 도메인 — 주소 값 우선", () => {
  const store = new Map<string, string>();
  const g = globalThis as unknown as { window?: unknown; sessionStorage?: Storage };
  g.window = g.window ?? {};
  g.sessionStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as Storage;
  afterEach(() => store.clear());

  it("주소에 domain=delivery 가 있으면 세션 기억보다 먼저", () => {
    store.set(GLOBAL_SEARCH_ENTRY_DOMAIN_STORAGE_KEY, "trade");
    expect(resolveGlobalSearchEntryDomain("delivery")).toBe("delivery");
  });
  it("주소 값이 없거나 틀리면 세션 기억", () => {
    store.set(GLOBAL_SEARCH_ENTRY_DOMAIN_STORAGE_KEY, "trade");
    expect(resolveGlobalSearchEntryDomain(null)).toBe("trade");
    expect(resolveGlobalSearchEntryDomain("xx")).toBe("trade");
  });
});
