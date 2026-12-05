/**
 * 디픽 S18(2026-12-05) — 업종 목록 페이지 제목(메타)을 요청 언어로. 영어 화면에 한국어 업종 이름 금지.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ lang: "en", cache: null as unknown }));

vi.mock("next/headers", () => ({
  headers: async () => ({ get: (k: string) => (k === "accept-language" ? (env.lang === "en" ? "en-US" : "ko-KR") : null) }),
  cookies: async () => ({ get: () => ({ value: env.lang }) }),
}));
vi.mock("@/lib/stores/store-taxonomy-public-server-cache", () => ({
  peekStoreTaxonomyPublicServerCache: () => env.cache,
}));
vi.mock("@/components/delivery/presentation/DeliveryBrowseRouteBridge", () => ({ DeliveryBrowseRouteBridge: () => null }));

import { generateMetadata } from "../page";

const CACHE = {
  ok: true,
  categories: [
    { id: "c1", name: "식당", name_en: "Restaurants", slug: "restaurant" },
    { id: "c2", name: "철물점", name_en: null, slug: "hardware" },
    { id: "c3", name: "꽃집", name_en: null, slug: "flower" },
  ],
  topics: [{ name: "치킨", name_en: "Chicken", slug: "chicken", store_category_id: "c1" }],
  deliveryMenus: [],
  browseScopeDisplayTitles: { restaurant: { ko: "맛집", en: "Eats" } },
};

async function title(primary: string, sub?: string): Promise<string> {
  const m = await generateMetadata({
    params: Promise.resolve({ primary }),
    searchParams: Promise.resolve(sub ? { sub } : {}),
  });
  return String(m.title ?? "");
}

describe("S18 browse 메타 제목 언어", () => {
  beforeEach(() => {
    env.cache = CACHE;
  });

  it("영어 — 표시 제목 en 우선, 2차는 영어 이름", async () => {
    env.lang = "en";
    const t = await title("restaurant", "chicken");
    expect(t).toContain("Eats");
    expect(t).toContain("Chicken");
    expect(t).not.toMatch(/[가-힣]/);
  });

  it("영어 — 영어 이름 없으면 slug 카탈로그 키, 키도 없으면 기본 제목 (한국어 0)", async () => {
    env.lang = "en";
    expect(await title("hardware")).not.toMatch(/[가-힣]/);
    const flower = await title("flower");
    expect(flower).not.toMatch(/[가-힣]/);
    expect(flower).not.toContain("flower");
  });

  it("한국어 — 표시 제목 ko 우선", async () => {
    env.lang = "ko";
    const t = await title("restaurant", "chicken");
    expect(t).toContain("맛집");
    expect(t).toContain("치킨");
  });
});
