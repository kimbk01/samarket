/**
 * 광고 전체 감사 2026-12-01 — DIPICK(배달 광고) 결함 실패 재현 시험.
 * 1) 매장 없는 운영 배너 클릭 기록 · 2) 끝난 이벤트 연결 배너 · 3) 어드민 노출 막힘 이유
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { issueEligibleDeliveryAdExposure } from "@/lib/stores/advertising/delivery-ad-exposure-token";
import { recordDeliveryAdClickFromToken } from "@/lib/stores/advertising/delivery-ad-event-writer";
import {
  deliveryBannerClickDestination,
  deliveryBannerEventIdOf,
  isDeliveryBannerEventBlocked,
  loadUnpromotableBannerEventIds,
} from "@/lib/stores/advertising/delivery-banner-serving";
import { deliveryServingBlockOf } from "@/lib/admin/ads-console/server/list-delivery-versions";

const EV_LIVE = "11111111-1111-4111-8111-111111111111";
const EV_ENDED = "22222222-2222-4222-8222-222222222222";
const EV_DRAFT = "33333333-3333-4333-8333-333333333333";
const EV_GONE = "44444444-4444-4444-8444-444444444444";
const NOW = Date.parse("2026-12-02T03:00:00.000Z");

function eventsSb(rows: Record<string, unknown>[] | null, error: { message: string } | null = null) {
  const inCalls: unknown[][] = [];
  const sb = {
    from: vi.fn(() => ({
      select: () => ({
        in: (_c: string, ids: unknown[]) => {
          inCalls.push(ids);
          return Promise.resolve({ data: rows, error });
        },
      }),
    })),
  };
  return { sb: sb as never, inCalls, from: sb.from };
}

describe("1) 매장 없는 운영 배너 클릭 기록", () => {
  it("목적지 = internal_path(id 없음) · 매장 배너는 store_detail 그대로", () => {
    expect(deliveryBannerClickDestination(null)).toEqual({ destinationType: "internal_path", destinationId: "" });
    expect(deliveryBannerClickDestination("s-1")).toEqual({ destinationType: "store_detail", destinationId: "s-1" });
  });

  it("디픽 감사 2026-12-05 A11 — 매장 배너 목적지 종류 = CTA 주소 (메뉴·혜택·상세)", () => {
    expect(deliveryBannerClickDestination("s-1", "/stores/a#menu")).toEqual({ destinationType: "store_menu", destinationId: "s-1" });
    expect(deliveryBannerClickDestination("s-1", "/stores/a?tab=promo")).toEqual({
      destinationType: "store_promotion",
      destinationId: "s-1",
    });
    expect(deliveryBannerClickDestination("s-1", "/stores/a")).toEqual({ destinationType: "store_detail", destinationId: "s-1" });
    expect(deliveryBannerClickDestination(null, `/events/${EV_LIVE}`)).toEqual({ destinationType: "internal_path", destinationId: "" });
  });

  it("디픽 감사 A11 — 메뉴 CTA 배너 클릭은 RPC 에 store_menu 로 기록", async () => {
    const storeId = "a0a0a0a0-0000-4000-8000-000000000001";
    const { token } = issueEligibleDeliveryAdExposure({
      campaignId: "c0c0c0c0-0000-4000-8000-000000000002",
      productKind: "banner",
      storeId,
      surface: "STORES_HOME_HERO",
      ...deliveryBannerClickDestination(storeId, "/stores/a#menu"),
    });
    const rpc = vi.fn(async () => ({ data: { ok: true, id: "x", deduped: false }, error: null }));
    const r = await recordDeliveryAdClickFromToken({ rpc } as never, {
      exposureToken: token,
      eventId: "e2",
      viewerSessionHash: "h2",
    });
    expect(r.ok).toBe(true);
    const args = (rpc.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
    expect(args.p_destination_type).toBe("store_menu");
    expect(args.p_destination_id).toBe(storeId);
  });

  it("클릭 함수에 목적지 id 를 null 로 보낸다 — 예전: 빈 문자열을 uuid 인자에 넣어 호출 실패", async () => {
    const { token } = issueEligibleDeliveryAdExposure({
      campaignId: "c0c0c0c0-0000-4000-8000-000000000001",
      productKind: "banner",
      storeId: null,
      surface: "STORES_HOME_HERO",
      ...deliveryBannerClickDestination(null),
    });
    const rpc = vi.fn(async () => ({ data: { ok: true, id: "x", deduped: false }, error: null }));
    const r = await recordDeliveryAdClickFromToken({ rpc } as never, {
      exposureToken: token,
      eventId: "e1",
      viewerSessionHash: "h1",
    });
    expect(r.ok).toBe(true);
    const args = (rpc.mock.calls[0] as unknown as [string, Record<string, unknown>])[1];
    expect(args.p_destination_type).toBe("internal_path");
    expect(args.p_destination_id).toBeNull();
    expect(args.p_store_id).toBeNull();
  });

  it("앱 로더 2곳·업종 상단 라우트가 공용 목적지 함수를 쓴다 (구조 확인)", () => {
    for (const f of ["lib/stores/load-store-banner-ad-campaigns.ts", "lib/stores/load-delivery-ad-physical-banners.ts"]) {
      const src = readFileSync(join(process.cwd(), f), "utf8");
      expect(src).toContain("...deliveryBannerClickDestination(storeId, String(raw.cta_href");
      expect(src).not.toContain('destinationId: storeId ?? ""');
      expect(src).toContain("isDeliveryBannerEventBlocked(");
    }
    // 업종 상단: 캐시 슬라이드에 토큰을 다시 발급하는 라우트도 같은 함수 (재감사 지적 — 예전 고정 store_detail + "")
    const route = readFileSync(join(process.cwd(), "app/api/stores/browse-top-banners/route.ts"), "utf8");
    expect(route).toContain("...deliveryBannerClickDestination(storeId, slide.ctaHref)");
    expect(route).not.toContain('destinationId: storeId ?? ""');
  });

  it("DB: internal_path 허용 + 목적지 id 없음, 매장 목적지는 id 필수 그대로 (구조 확인)", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/20271202140000_delivery_ad_click_internal_path.sql"), "utf8");
    expect(sql).toContain("ALTER COLUMN destination_id DROP NOT NULL");
    expect(sql).toContain("(destination_type = 'internal_path' AND destination_id IS NULL)");
    expect(sql).toContain("(p_destination_type <> 'internal_path' AND p_destination_id IS NULL)");
  });
});

describe("2) 끝난 이벤트로 연결된 배너", () => {
  it("이벤트 주소만 이벤트 id 로 읽는다", () => {
    expect(deliveryBannerEventIdOf(`/events/${EV_LIVE}`)).toBe(EV_LIVE);
    expect(deliveryBannerEventIdOf(`/events/${EV_LIVE}?from=banner`)).toBe(EV_LIVE);
    expect(deliveryBannerEventIdOf("/stores/abc")).toBeNull();
    expect(deliveryBannerEventIdOf("/events")).toBeNull();
  });

  it("끝남·비공개·없음 = 막음 · 진행 중 = 통과 — 예전: 「/ 로 시작」만 검사해 끝난 이벤트 배너가 계속 나옴", async () => {
    const { sb } = eventsSb([
      { id: EV_LIVE, status: "published", starts_at: "2026-11-01T00:00:00Z", ends_at: "2026-12-31T00:00:00Z", archived_at: null },
      { id: EV_ENDED, status: "published", starts_at: "2026-11-01T00:00:00Z", ends_at: "2026-12-01T00:00:00Z", archived_at: null },
      { id: EV_DRAFT, status: "draft", starts_at: null, ends_at: null, archived_at: null },
    ]);
    const hrefs = [`/events/${EV_LIVE}`, `/events/${EV_ENDED}`, `/events/${EV_DRAFT}`, `/events/${EV_GONE}`, "/stores/x"];
    const blocked = await loadUnpromotableBannerEventIds(sb, hrefs, NOW);
    expect([...blocked].sort()).toEqual([EV_ENDED, EV_DRAFT, EV_GONE].sort());
    expect(isDeliveryBannerEventBlocked(`/events/${EV_LIVE}`, blocked)).toBe(false);
    expect(isDeliveryBannerEventBlocked(`/events/${EV_ENDED}`, blocked)).toBe(true);
    expect(isDeliveryBannerEventBlocked("/stores/x", blocked)).toBe(false);
  });

  it("이벤트 연결이 없으면 조회하지 않는다 (요청 0) · 조회 실패 = 막음", async () => {
    const none = eventsSb([]);
    await loadUnpromotableBannerEventIds(none.sb, ["/stores/a", "/delivery"], NOW);
    expect(none.from).not.toHaveBeenCalled();
    const failing = eventsSb(null, { message: "boom" });
    const blocked = await loadUnpromotableBannerEventIds(failing.sb, [`/events/${EV_LIVE}`], NOW);
    expect(blocked.has(EV_LIVE)).toBe(true);
  });
});

describe("3) 어드민 노출 막힘 이유 (앱 로더와 같은 기준)", () => {
  const base = {
    kind: "delivery_banner",
    status: "live",
    storeId: "s1",
    ctaHref: "/stores/s1",
    startAt: "2026-11-30T00:00:00.000Z",
    eligibleStoreIds: new Set(["s1"]),
    events: { ids: [] as string[], rows: new Map(), failed: false },
    nowMs: NOW,
  };
  const evRow = (startsAt: string, endsAt: string) => ({ status: "published", startsAt, endsAt, archivedAt: null });
  it("매장이 비공개·승인 아님 → store_not_eligible — 예전: 「노출 중」만 보임", () => {
    expect(deliveryServingBlockOf({ ...base, eligibleStoreIds: new Set() })).toBe("store_not_eligible");
    expect(deliveryServingBlockOf({ ...base, kind: "delivery_sponsored", eligibleStoreIds: new Set() })).toBe("store_not_eligible");
  });
  it("연결 이벤트 끝남 → event_unavailable", () => {
    const events = { ids: [EV_ENDED], rows: new Map([[EV_ENDED, evRow("2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z")]]), failed: false };
    expect(deliveryServingBlockOf({ ...base, storeId: null, ctaHref: `/events/${EV_ENDED}`, events })).toBe("event_unavailable");
  });
  it("예약 배너는 배너 시작 시각으로 판정 — 같은 날 시작하는 이벤트를 오판하지 않는다 (재감사 지적)", () => {
    const events = { ids: [EV_LIVE], rows: new Map([[EV_LIVE, evRow("2026-12-10T00:00:00Z", "2026-12-20T00:00:00Z")]]), failed: false };
    const sched = { ...base, storeId: null, status: "scheduled", ctaHref: `/events/${EV_LIVE}`, events };
    expect(deliveryServingBlockOf({ ...sched, startAt: "2026-12-10T00:00:00Z" })).toBeNull();
    expect(deliveryServingBlockOf({ ...sched, startAt: "2026-12-21T00:00:00Z" })).toBe("event_unavailable"); // 배너 시작 때 이벤트 끝남
    expect(deliveryServingBlockOf({ ...sched, status: "live" })).toBe("event_unavailable"); // 지금 노출 중인데 이벤트 시작 전
  });
  it("정상 · 끝남·정지 상태 · 다른 종류 = 없음", () => {
    expect(deliveryServingBlockOf(base)).toBeNull();
    expect(deliveryServingBlockOf({ ...base, status: "ended", eligibleStoreIds: new Set() })).toBeNull();
    expect(deliveryServingBlockOf({ ...base, status: "paused", eligibleStoreIds: new Set() })).toBeNull();
    expect(deliveryServingBlockOf({ ...base, kind: "feed_admin", eligibleStoreIds: new Set() })).toBeNull();
    expect(deliveryServingBlockOf({ ...base, storeId: null })).toBeNull(); // 매장 없는 운영 배너는 매장 기준 없음
  });
});
