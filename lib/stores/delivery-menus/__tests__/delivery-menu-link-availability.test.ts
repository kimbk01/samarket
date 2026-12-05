/**
 * S24 (2026-12-05) — 메뉴 연결 대상 데이터 유무 서버 판정.
 * 상품 0·이벤트 0 → false, 조회 오류 → 값 없음(= 보임) + failed.
 * D16 (2026-12-06) — 상품권은 범위(PLATFORM·STORE)별로 따로 존재 확인 → 최신 100개 밖 매장 상품권도 「있음」.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

let eventsResult: unknown = { ok: true, rows: [] };
vi.mock("@/lib/platform-events/load-event", () => ({
  listPlatformEventBoardCandidates: async () => eventsResult,
}));

import {
  DELIVERY_MENU_GIFT_SCOPE_PROBE_LIMIT,
  loadDeliveryMenuLinkAvailability,
} from "@/lib/stores/delivery-menus/load-delivery-menus.server";

type GiftRow = {
  gift_scope: "PLATFORM" | "STORE";
  active?: boolean;
  mall_visible?: boolean;
  archived_at?: string | null;
  sales_starts_at?: string;
  sales_ends_at?: string | null;
  max_issuance?: number | null;
  issued_count?: number;
  created_at?: string;
};

/** 최소 PostgREST 흉내 — eq·is·lte·order(nullsFirst)·limit 만 적용, or(판매 종료) 는 JS 로 */
function fakeSb(rows: GiftRow[], opts: { error?: boolean } = {}) {
  const calls: { scope: string | null; limit: number | null }[] = [];
  const sb = {
    from() {
      const filters: Array<(r: GiftRow) => boolean> = [];
      let scope: string | null = null;
      let limit: number | null = null;
      let orderNullsFirst = false;
      let nowIso = "";
      const q = {
        select: () => q,
        eq: (col: keyof GiftRow, v: unknown) => {
          if (col === "gift_scope") scope = String(v);
          filters.push((r) => (r[col] ?? (col === "mall_visible" || col === "active" ? true : null)) === v);
          return q;
        },
        is: (col: keyof GiftRow, v: null) => {
          filters.push((r) => (r[col] ?? null) === v);
          return q;
        },
        lte: (_col: string, v: string) => {
          nowIso = v;
          filters.push((r) => (r.sales_starts_at ?? "2000-01-01T00:00:00Z") <= v);
          return q;
        },
        or: () => {
          filters.push((r) => r.sales_ends_at == null || r.sales_ends_at > nowIso);
          return q;
        },
        order: (_col: string, o: { nullsFirst?: boolean }) => {
          orderNullsFirst = o.nullsFirst === true;
          return q;
        },
        limit: (n: number) => {
          limit = n;
          return q;
        },
        then: (resolve: (v: unknown) => void) => {
          calls.push({ scope, limit });
          if (opts.error) return resolve({ data: null, error: { message: "boom" } });
          let out = rows.filter((r) => filters.every((f) => f(r)));
          if (orderNullsFirst) {
            out = [...out].sort((a, b) => (a.max_issuance == null ? -1 : 0) - (b.max_issuance == null ? -1 : 0));
          }
          resolve({ data: out.slice(0, limit ?? out.length), error: null });
        },
      };
      return q;
    },
  };
  return { sb: sb as never, calls };
}

beforeEach(() => {
  eventsResult = { ok: true, rows: [] };
});

describe("loadDeliveryMenuLinkAvailability", () => {
  it("판매 상품권 0 · 진행 이벤트 0 → 모두 false", async () => {
    const { sb } = fakeSb([]);
    const r = await loadDeliveryMenuLinkAvailability(sb, Date.parse("2026-12-05T00:00:00Z"));
    expect(r.failed).toBe(false);
    expect(r.availability).toEqual({ gift_mall: false, gift_platform: false, gift_store: false, events: false });
  });

  it("매장 상품권만 있음 → 상품권몰·매장 true, DIBAY false", async () => {
    const { sb, calls } = fakeSb([{ gift_scope: "STORE", active: true }]);
    const r = await loadDeliveryMenuLinkAvailability(sb);
    expect(r.availability).toMatchObject({ gift_mall: true, gift_store: true, gift_platform: false });
    expect(calls.map((c) => c.scope).sort()).toEqual(["PLATFORM", "STORE"]);
  });

  it("D16 — DIBAY 상품권 150개(최신)·매장 상품권 1개(오래됨) → 매장 상품권 메뉴 숨기지 않음", async () => {
    const rows: GiftRow[] = [
      ...Array.from({ length: 150 }, () => ({ gift_scope: "PLATFORM" as const, active: true })),
      { gift_scope: "STORE", active: true },
    ];
    const r = await loadDeliveryMenuLinkAvailability(fakeSb(rows).sb);
    expect(r.availability).toMatchObject({ gift_mall: true, gift_platform: true, gift_store: true });
  });

  it("D16 — 발급 상한 다 찬 상품만(50개 미만) 있으면 없음, 50개 이상이면 모름=보임, 상한 없는 상품이 있으면 있음 (상품권몰 판정과 같음)", async () => {
    const full: GiftRow[] = Array.from({ length: DELIVERY_MENU_GIFT_SCOPE_PROBE_LIMIT + 10 }, () => ({
      gift_scope: "STORE" as const,
      active: true,
      max_issuance: 5,
      issued_count: 5,
    }));
    // 꽉 찬 결과(50행)에서 못 찾으면 51번째 이후를 모른다 → 숨기지 않음 (재감사 2026-12-06)
    expect((await loadDeliveryMenuLinkAvailability(fakeSb(full).sb)).availability.gift_store).toBe(true);
    const fewSoldOut = full.slice(0, 3);
    expect((await loadDeliveryMenuLinkAvailability(fakeSb(fewSoldOut).sb)).availability.gift_store).toBe(false);
    const withOpen = [...full, { gift_scope: "STORE" as const, active: true, max_issuance: null }];
    expect((await loadDeliveryMenuLinkAvailability(fakeSb(withOpen).sb)).availability.gift_store).toBe(true);
  });

  it("판매 기간 끝남·몰 숨김 → 없음", async () => {
    const rows: GiftRow[] = [
      { gift_scope: "STORE", active: true, sales_ends_at: "2000-01-02T00:00:00Z" },
      { gift_scope: "PLATFORM", active: true, mall_visible: false },
    ];
    const r = await loadDeliveryMenuLinkAvailability(fakeSb(rows).sb);
    expect(r.availability).toMatchObject({ gift_mall: false, gift_platform: false, gift_store: false });
  });

  it("조회 오류 → 그 대상 값 없음 + failed (짧게만 캐시)", async () => {
    eventsResult = { ok: false, error: "boom" };
    const r = await loadDeliveryMenuLinkAvailability(fakeSb([], { error: true }).sb);
    expect(r.failed).toBe(true);
    expect(r.availability).toEqual({});
  });
});
