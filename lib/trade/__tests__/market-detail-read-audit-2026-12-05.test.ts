/**
 * 마켓 글 읽기 화면 감사 2026-12-05 — 결함 1~9 회귀 시험.
 * 동작 시험: 제목 머리말·정보 칸 제목·정보 칸에서 빠지는 줄(실제 조합 함수로 줄 목록을 만들어 확인).
 * 구조 확인: 사진 칸 클래스·칸 구분·칩 위치 (화면 계산은 브라우저에서 실측).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripUsedCarTradeDirectionPrefix } from "@/lib/trade/used-car-title-direction";
import {
  detailSpecSectionTitleKey,
  resolveTradeDetailSpecSkipFieldIds,
} from "@/lib/trade/category-form/detail-spec-route";
import { resolveTradeComposition } from "@/lib/trade/category-form/resolve-composition";
import { buildCompositionDetailAttributes } from "@/lib/trade/category-form/detail-attributes";

const src = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

function detailRowIds(profile: "used-car" | "general", meta: Record<string, unknown>, price: number) {
  const composition = resolveTradeComposition({ icon_key: profile, slug: profile, fieldComposition: null });
  const skip = resolveTradeDetailSpecSkipFieldIds({ profileId: profile, heroShowsPrice: true, meta });
  return buildCompositionDetailAttributes({
    composition,
    meta,
    post: { price },
    lang: "ko",
    skipFieldIds: skip ? [...skip] : undefined,
  }).map((a) => a.fieldId);
}

describe("결함 8 — 중고차 제목 머리말", () => {
  it("영어로 쓴 글의 「Selling · 」「Buying · 」도 뺀다 (운영 「Selling · Toyota Vios」)", () => {
    expect(stripUsedCarTradeDirectionPrefix("Selling · Toyota Vios")).toBe("Toyota Vios");
    expect(stripUsedCarTradeDirectionPrefix("Buying · Honda City")).toBe("Honda City");
    expect(stripUsedCarTradeDirectionPrefix("팝니다 · 아반떼")).toBe("아반떼");
  });
  it("머리말만 있는 제목·머리말이 아닌 단어는 그대로", () => {
    expect(stripUsedCarTradeDirectionPrefix("Selling")).toBe("Selling");
    expect(stripUsedCarTradeDirectionPrefix("Selling my Vios")).toBe("Selling my Vios");
  });
});

describe("결함 6 — 정보 칸 제목", () => {
  it("일반 상품은 분류 이름(「일반」)·「상품 설명」이 아니라 「상품 정보」", () => {
    expect(detailSpecSectionTitleKey("general")).toBe("trade_detail_item_info_section");
    expect(detailSpecSectionTitleKey("general")).not.toBe("ui_post_product_description_heading");
    expect(detailSpecSectionTitleKey("used-car")).toBe("trade_112");
  });
});

describe("결함 5·8 — 정보 칸 중복 줄", () => {
  it("중고차 팝니다: 「가격」·「삽니다/팝니다」 줄이 빠지고 차량 줄은 남는다", () => {
    const ids = detailRowIds("used-car", { car_trade: "sell", make: "Toyota", model: "Vios", year: "2016", mileage: "10000", car_model: "Vios", car_year: "2016" }, 280000);
    expect(ids).not.toContain("price");
    expect(ids).not.toContain("car_trade");
    expect(ids.length).toBeGreaterThan(0);
  });
  it("중고차 삽니다: 「예산(이하)」 뜻의 가격 줄은 남는다 (감사 C5)", () => {
    const skip = resolveTradeDetailSpecSkipFieldIds({ profileId: "used-car", heroShowsPrice: true, meta: { car_trade: "buy" } });
    expect(skip).not.toContain("price");
    expect(skip).toContain("car_trade");
  });
  it("일반 상품: 가격만 있던 정보 칸은 줄이 0개 → 칸이 숨는다", () => {
    expect(detailRowIds("general", { direct_deal: true }, 19500)).toEqual([]);
  });
  it("렌터카 일 요금·환전 금액도 위 금액 줄과 같은 값 → 정보 칸에서 빠진다 (재감사 결함 3)", () => {
    const rent = resolveTradeDetailSpecSkipFieldIds({ profileId: "rent-car", heroShowsPrice: true, meta: {} });
    expect(rent).toEqual(expect.arrayContaining(["price", "daily_price"]));
    const composition = resolveTradeComposition({ icon_key: "rent-car", slug: "rent-car", fieldComposition: null });
    const ids = buildCompositionDetailAttributes({
      composition,
      meta: { make: "Toyota", model: "Vios", daily_price: "1500", pickup_location: "Cebu" },
      post: { price: 1500 },
      lang: "ko",
      skipFieldIds: [...(rent ?? [])],
    }).map((a) => a.fieldId);
    expect(ids).not.toContain("daily_price");
    expect(ids).toContain("pickup_location");
    expect(resolveTradeDetailSpecSkipFieldIds({ profileId: "exchange", heroShowsPrice: true, meta: {} })).toEqual(
      expect.arrayContaining(["price", "amount"])
    );
    expect(resolveTradeDetailSpecSkipFieldIds({ profileId: "rent-car", heroShowsPrice: false, meta: {} })).toEqual([]);
  });
  it("위 금액 줄이 안 보이면 가격 줄은 남긴다 · 부동산/구인은 기존 규칙", () => {
    expect(resolveTradeDetailSpecSkipFieldIds({ profileId: "general", heroShowsPrice: false, meta: {} })).toEqual([]);
    expect(resolveTradeDetailSpecSkipFieldIds({ profileId: "real-estate", heroShowsPrice: true, meta: {} })).toContain("price");
    expect(resolveTradeDetailSpecSkipFieldIds({ profileId: "jobs", heroShowsPrice: true, meta: {} })).toBeUndefined();
  });
});

describe("구조 확인 — 사진 칸 (결함 1~4 · 틀 비율)", () => {
  const gallery = src("components/product/detail/ProductImageGallery.tsx");
  it("사진 img 는 전역 img{height:auto} 를 이기는 !h-full", () => {
    expect(gallery).toContain('className="relative block !h-full !w-full object-contain object-center"');
    expect(gallery).not.toContain('className="block h-full w-full object-contain');
  });
  it("빈 곳 = 같은 사진 흐린 바탕(칸마다 잘라 옆 사진을 덮지 않음), 크림색 배경 없음", () => {
    expect(gallery).toContain("snap-start snap-always items-center justify-center overflow-hidden");
    expect(gallery).toContain("data-trade-detail-gallery-backdrop");
    expect(gallery).not.toContain("bg-sam-surface-muted\">");
  });
  it("틀 바탕은 불러오는 중 색(검정 아님) — 사진 칸이 그려지기 전 까맣게 비어 보이지 않음 (운영 2026-12-05)", () => {
    expect(gallery).toContain("overflow-hidden bg-sam-surface-muted md:aspect-[4/3]");
    expect(gallery).not.toContain("overflow-hidden bg-black md:aspect-[4/3]");
    expect(gallery).toContain("el.decode().then(mark, mark)");
  });
  it("흐린 바탕 150% — blur(40px) 가장자리 옅은 띠가 칸 밖이라 틀 바탕색이 비치지 않음", () => {
    expect(gallery).toContain("max-w-none scale-150 object-cover blur-2xl brightness-50");
    expect(gallery).not.toContain("scale-110 object-cover blur-2xl");
  });
  it("넘기기 = 점 + n / N, 화살표는 마우스 화면에서만", () => {
    expect(gallery).toContain("data-trade-detail-gallery-dots");
    expect(gallery).toContain("data-trade-detail-gallery-counter");
    expect(gallery).toContain("[@media(hover:hover)_and_(pointer:fine)]:flex");
  });
  it("사진 틀 비율 고정 — 휴대폰 1:1, 태블릿·맥·윈도우 4:3, 높이 따라 납작해지는 옛 규칙 없음 (Owner 2026-12-05)", () => {
    expect(gallery).toContain("aspect-square w-full");
    expect(gallery).toContain("md:aspect-[4/3] md:w-[min(100%,720px,calc(70vh*4/3))]");
    expect(gallery).not.toContain("h-[min(100vw,70vh,520px)]");
    // 전환 움직임은 칸이 아니라 사진 틀을 잰다
    expect(src("lib/trade/marketplace/trade-market-product-composition.ts")).toContain(
      `'[data-ui5-slot="photos"] [data-trade-detail-gallery]'`
    );
  });
  it("사진 칸은 상세 좌우 여백(pl-[10px] pr-2)을 같은 값으로 되돌린다", () => {
    expect(src("lib/philife/philife-flat-ui-classes.ts")).toContain('PHILIFE_FEED_INSET_X_CLASS = "pl-[10px] pr-2"');
    expect(src("lib/ui/trade-write-fb-ui.ts")).toMatch(/TRADE_FB_DETAIL_IMAGE_SECTION =\s*"-ml-\[10px\] -mr-2 /);
  });
});

describe("구조 확인 — 칸 구분·칩 위치 (결함 7·9)", () => {
  const view = src("components/post/PostDetailView.tsx");
  it("상세 칸은 읽기 전용 칸·제목 클래스 (글쓰기 칸 클래스 안 씀)", () => {
    expect(view).not.toContain("TRADE_WRITE_FB_SECTION");
    expect(view).not.toContain("TRADE_WRITE_FB_FIELD_HEAD");
    expect(view).toContain("<h3 className={TRADE_FB_DETAIL_SECTION_HEAD}>{descriptionHeading}</h3>");
    expect(src("components/post/TradeCompositionDetailSection.tsx")).toContain("TRADE_FB_DETAIL_SECTION_HEAD");
  });
  it("상태 칩은 금액 위, 정보 칸은 비면 숨김", () => {
    const chips = view.indexOf("data-trade-detail-status-chips");
    const firstPrice = view.indexOf('data-ui5-slot="price"', chips);
    expect(chips).toBeGreaterThan(-1);
    expect(firstPrice).toBeGreaterThan(chips);
    expect(view).toContain("`${TRADE_FB_DETAIL_SECTION} empty:hidden`");
  });
});
