/**
 * S24 (2026-12-05) — 메뉴 연결 대상 데이터 유무 서버 판정.
 * 상품 0·이벤트 0 → false, 조회 오류 → 값 없음(= 보임) + failed.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let giftResult: unknown = { ok: true, products: [] };
let eventsResult: unknown = { ok: true, rows: [] };
vi.mock("@/lib/gift-certificate/load-gift-mall-products", () => ({
  loadGiftMallProducts: async () => giftResult,
}));
vi.mock("@/lib/platform-events/load-event", () => ({
  listPlatformEventBoardCandidates: async () => eventsResult,
}));

import { loadDeliveryMenuLinkAvailability } from "@/lib/stores/delivery-menus/load-delivery-menus.server";

const sb = {} as never;

beforeEach(() => {
  giftResult = { ok: true, products: [] };
  eventsResult = { ok: true, rows: [] };
});

describe("loadDeliveryMenuLinkAvailability", () => {
  it("판매 상품권 0 · 진행 이벤트 0 → 모두 false", async () => {
    const r = await loadDeliveryMenuLinkAvailability(sb, Date.parse("2026-12-05T00:00:00Z"));
    expect(r.failed).toBe(false);
    expect(r.availability).toEqual({ gift_mall: false, gift_platform: false, gift_store: false, events: false });
  });

  it("매장 상품권만 있음 → 상품권몰·매장 true, DIBAY false", async () => {
    giftResult = { ok: true, products: [{ giftScope: "STORE" }] };
    const r = await loadDeliveryMenuLinkAvailability(sb);
    expect(r.availability).toMatchObject({ gift_mall: true, gift_store: true, gift_platform: false });
  });

  it("조회 오류 → 그 대상 값 없음 + failed (캐시 안 함)", async () => {
    giftResult = { ok: false, error: "boom" };
    eventsResult = { ok: false, error: "boom" };
    const r = await loadDeliveryMenuLinkAvailability(sb);
    expect(r.failed).toBe(true);
    expect(r.availability).toEqual({});
  });
});
