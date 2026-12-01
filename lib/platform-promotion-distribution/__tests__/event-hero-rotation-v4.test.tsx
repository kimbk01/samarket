// @vitest-environment jsdom
/**
 * 광고 설계 v4 결정 10-4 · 결함 7-10 — 이벤트 배너를 여러 개 켜면 최대 3개를 4초마다 넘긴다.
 * 전에는 첫 1개만 보이고 나머지는 노출 0. 1개면 예전과 같은 한 장 그림(넘김·점 없음).
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/stores/advertising/DeliveryAdBanner", () => ({
  DeliveryAdBanner: (p: { campaignId: string; creative: { assetUrl: string } }) => (
    <div data-test-banner={p.campaignId} data-src={p.creative.assetUrl} />
  ),
}));
vi.mock("@/lib/http/hub-data-freshness", () => {
  const gate = { isFresh: () => false, markLoaded: () => undefined };
  return { useHubDataRevisitGate: () => gate };
});
vi.mock("@/lib/platform-promotion-lifecycle/client-record-content-visit", () => ({
  recordPromotionContentVisitClient: () => undefined,
}));

import { EventPromotionHeroBanner } from "@/components/platform-events/EventPromotionHeroBanner";
import {
  EVENT_HERO_BANNER_MAX,
  EVENT_HERO_BANNER_ROTATE_MS,
  loadActiveEventHeroBanners,
} from "@/lib/platform-promotion-distribution/load-active-event-hero-banners";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const item = (n: number) => ({
  distributionId: `d${n}`,
  eventId: `e${n}`,
  placement: "TRADE_HOME",
  domain: "trade",
  imageUrl: `https://x/${n}.png`,
  headline: `h${n}`,
  href: `/events/e${n}`,
});

let root: Root;
let host: HTMLDivElement;
const fetchMock = vi.fn();
const flush = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => Promise.resolve());
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false, toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout"] });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const shownIds = () => [...host.querySelectorAll("[data-test-banner]")].map((e) => e.getAttribute("data-test-banner"));

describe("이벤트 배너 넘김 (화면)", () => {
  it("1개면 한 장 그대로 — 점·넘김 없음", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, items: [item(1)] }) });
    await act(async () => root.render(<EventPromotionHeroBanner placement="TRADE_HOME" />));
    await flush();
    expect(shownIds()).toEqual(["d1"]);
    expect(host.querySelector("[data-event-hero-dots]")).toBeNull();
    expect(host.querySelector("[data-event-promotion-hero-banner]")?.getAttribute("data-event-hero-count")).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(EVENT_HERO_BANNER_ROTATE_MS * 3);
    });
    expect(shownIds()).toEqual(["d1"]);
  });

  it("4개를 받아도 3개만 · 4초마다 다음 배너 · 3번째 뒤 처음으로", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, items: [item(1), item(2), item(3), item(4)] }) });
    await act(async () => root.render(<EventPromotionHeroBanner placement="TRADE_HOME" />));
    await flush();
    expect(shownIds()).toEqual(["d1"]);
    expect(host.querySelectorAll("[data-event-hero-dots] span")).toHaveLength(EVENT_HERO_BANNER_MAX);
    const seen: (string | null)[] = [];
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        vi.advanceTimersByTime(EVENT_HERO_BANNER_ROTATE_MS);
      });
      seen.push(shownIds()[0] ?? null);
    }
    expect(seen).toEqual(["d2", "d3", "d1"]);
  });

  it("0개면 아무것도 그리지 않는다", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true, items: [] }) });
    await act(async () => root.render(<EventPromotionHeroBanner placement="COMMUNITY_HOME" />));
    await flush();
    expect(host.innerHTML).toBe("");
  });
});

describe("이벤트 배너 읽기 (서버)", () => {
  type Row = Record<string, unknown>;
  function sbWith(distributions: Row[], events: Row[]) {
    const from = (table: string) => {
      if (table === "platform_promotion_distributions") {
        const chain = { select: () => chain, eq: () => chain, in: async () => ({ data: distributions, error: null }) };
        return chain;
      }
      if (table === "platform_events") return { select: () => ({ in: async () => ({ data: events, error: null }) }) };
      throw new Error(table);
    };
    return { from } as never;
  }
  const dist = (id: string, updated_at: string, eventId = "e1") => ({
    id,
    content_type: "platform_event",
    content_id: eventId,
    channel: "banner",
    enabled: true,
    status: "active",
    channel_ref_type: null,
    channel_ref_id: null,
    created_at: "",
    updated_at,
    config: { presentation: "HERO_BANNER", placement: "TRADE_HOME", imageUrl: `https://x/${id}.png`, headline: "" },
  });
  const day = 86_400_000;
  const iso = (ms: number) => new Date(Date.now() + ms).toISOString();
  const ev = (id: string) => ({ id, title: "t", status: "published", starts_at: iso(-day), ends_at: iso(day) });

  it("켜진 배너 4개 → 최근 수정 3개만 (최근 것 먼저)", async () => {
    const items = await loadActiveEventHeroBanners(
      sbWith(
        [dist("d1", iso(-4000)), dist("d2", iso(-3000)), dist("d3", iso(-2000)), dist("d4", iso(-1000))],
        [ev("e1")]
      ),
      { placement: "TRADE_HOME" }
    );
    expect(items.map((i) => i.distributionId)).toEqual(["d4", "d3", "d2"]);
  });

  it("기간 밖 이벤트는 3개 자리를 차지하지 않는다 (거른 뒤 자름)", async () => {
    const ended = { id: "e0", title: "t", status: "published", starts_at: iso(-2 * day), ends_at: iso(-day) };
    const items = await loadActiveEventHeroBanners(
      sbWith(
        [dist("x1", iso(-100), "e0"), dist("x2", iso(-200), "e0"), dist("d1", iso(-4000)), dist("d2", iso(-3000)), dist("d3", iso(-2000))],
        [ev("e1"), ended]
      ),
      { placement: "TRADE_HOME" }
    );
    expect(items.map((i) => i.distributionId)).toEqual(["d3", "d2", "d1"]);
  });
});
