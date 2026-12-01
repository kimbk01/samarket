/**
 * 광고 설계 v4 (작업자 C) — 자리 정의 · 순서 방향 변환 · 화면 합계 · 순서 저장 동작 시험.
 * 문자열 포함 검사가 아니라 실제 함수(고객 정렬 함수 포함)를 돌려 확인한다.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  PLACEMENT_SPOTS,
  placementSpot,
  placementSpotOfLedgerLocation,
  placementSpotsOfKind,
  HOME_BANNER_ROTATE_MS_EXPECTED,
} from "@/lib/admin/ads-console/placements/placement-registry";
import {
  dragPlacementItem,
  movePlacementItem,
  placementOrderValues,
  reorderSubsetInPlace,
  sortTopFirstByValue,
} from "@/lib/admin/ads-console/placements/placement-order";
import {
  placementCombinedCount,
  placementRandomPreview,
  placementSellableWithoutPrice,
  projectPlacements,
  type PlacementLedgerRow,
  type PlacementsInput,
} from "@/lib/admin/ads-console/placements/placement-model";
import { BANNER_PLACEMENT_CAPACITY_SSOT } from "@/lib/ads/banner-placement-capacity-ssot";
import { FEED_AD_LOUNGE_CAPACITY_DEFAULTS, feedAdPoolCapacity } from "@/lib/ads/feed-ad-pool-capacity";
import { planFeedAdRandomSlots } from "@/lib/ads/feed-ad-random-slots";
import {
  STAGE2_BROWSE_TOP_GEOMETRY,
  STAGE2_HOME_BEFORE_REST_GEOMETRY,
  STAGE2_HOME_HERO_GEOMETRY,
} from "@/lib/stores/advertising/delivery-ad-stage2-surface-contract";
import { LAUNCH_INTRO_POOL_MAX_ACTIVE, selectLiveLaunchIntroPoolRows } from "@/lib/launch-intro/pool";
import { HOME_BANNERS_MAX } from "@/lib/home/home-layout-contract";
import { EVENT_HERO_BANNER_MAX } from "@/lib/platform-promotion-distribution/load-active-event-hero-banners";
import { compareMyPageBannersForCustomer } from "@/lib/my/mypage-tables-select";
import { compareStoreBannerAdCampaigns } from "@/lib/stores/store-banner-ad-campaign-authority";
import { comparePopupCandidatesForRotation } from "@/lib/platform-popup/popup-rotation";
import type { PlatformPopupCandidate } from "@/lib/platform-popup/resolve-popup-ad";
import { ADS_CONSOLE_KINDS } from "@/lib/admin/ads-console/types";
import { LEDGER_SURFACE_BASE } from "@/lib/admin/ads-exposure/placement-inventory";

describe("1. 자리 정의 = 기존 상한·규격 정의와 같은 값", () => {
  it("자리 키가 겹치지 않고 v4 §2 표의 17자리가 모두 있다", () => {
    const keys = PLACEMENT_SPOTS.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(17);
  });
  it("정보공유 피드 최대 = 라운지 기본 상한(전체 9 · 주제 6) · 마켓 = 풀 상한 3", () => {
    expect(placementSpot("community_feed_all").max.value).toBe(FEED_AD_LOUNGE_CAPACITY_DEFAULTS.COMMUNITY_HOME);
    expect(placementSpot("community_feed_topic").max.value).toBe(FEED_AD_LOUNGE_CAPACITY_DEFAULTS.COMMUNITY_TOPIC);
    expect(placementSpot("community_feed_all").max.value).toBe(9);
    expect(placementSpot("community_feed_topic").max.value).toBe(6);
    expect(placementSpot("trade_feed_home").max.value).toBe(feedAdPoolCapacity("TRADE_HOME"));
    expect(placementSpot("trade_feed_category").max.value).toBe(feedAdPoolCapacity("TRADE_CATEGORY"));
    expect(placementSpot("community_feed_topic").max.per).toBe("target");
  });
  it("DIPICK 4자리 최대·넘김 = 배너 수용량 정의 · 그림 최소 = 2단계 규격", () => {
    expect(placementSpot("dipick_home_hero").max.value).toBe(BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_HERO.max);
    expect(placementSpot("dipick_home_middle").max.value).toBe(BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_INLINE_1.max);
    expect(placementSpot("dipick_category_top").max.value).toBe(BANNER_PLACEMENT_CAPACITY_SSOT.STORES_CATEGORY_TOP.max);
    expect(placementSpot("dipick_search_top").max.value).toBe(BANNER_PLACEMENT_CAPACITY_SSOT.STORES_SEARCH_TOP.max);
    expect(placementSpot("dipick_home_hero").perView.rotateMs).toBe(BANNER_PLACEMENT_CAPACITY_SSOT.STORES_HOME_HERO.rotationIntervalMs);
    const img = (k: Parameters<typeof placementSpot>[0]) => placementSpot(k).image as { minWidth: number; minHeight: number };
    expect([img("dipick_home_hero").minWidth, img("dipick_home_hero").minHeight]).toEqual([
      STAGE2_HOME_HERO_GEOMETRY.minimumWidth,
      STAGE2_HOME_HERO_GEOMETRY.minimumHeight,
    ]);
    expect(img("dipick_home_middle").minWidth).toBe(STAGE2_HOME_BEFORE_REST_GEOMETRY.minimumWidth);
    expect(img("dipick_category_top").minWidth).toBe(STAGE2_BROWSE_TOP_GEOMETRY.minimumWidth);
    expect(placementSpot("dipick_search_top").notSold).toBe(true);
  });
  it("인트로 20 · 홈 배너 10 · 이벤트 배너 화면마다 3", () => {
    expect(placementSpot("app_intro").max.value).toBe(LAUNCH_INTRO_POOL_MAX_ACTIVE);
    expect(placementSpot("app_home_banner").max.value).toBe(HOME_BANNERS_MAX);
    expect(placementSpot("app_event_banner").max.value).toBe(EVENT_HERO_BANNER_MAX);
    expect(placementSpot("app_event_banner").max.value).toBe(3);
  });
  it("홈 배너 넘김 = 실제 홈 배너 부품 값", async () => {
    const { HOME_BANNER_AUTO_MS } = await import("@/components/home-hub/HomeBanner");
    expect(HOME_BANNER_ROTATE_MS_EXPECTED).toBe(HOME_BANNER_AUTO_MS);
  });
  it("광고 종류마다 들어갈 자리가 있다 (이벤트 인라인은 앱 미노출이라 제외 — 결함 7-11)", () => {
    for (const kind of ADS_CONSOLE_KINDS.filter((k) => k !== "feed_event")) {
      expect(placementSpotsOfKind(kind).length, kind).toBeGreaterThan(0);
    }
  });
  it("원장 위치 키는 기존 원장 지면 목록 안의 키만 쓴다", () => {
    const known = new Set(LEDGER_SURFACE_BASE.map((b) => b.locationKey));
    for (const s of PLACEMENT_SPOTS) for (const k of s.ledgerLocationKeys) expect(known.has(k), `${s.key}:${k}`).toBe(true);
    expect(placementSpotOfLedgerLocation("STORES_HOME_INLINE_1")?.key).toBe("dipick_home_middle");
    expect(placementSpotOfLedgerLocation("stores_category_feed")?.key).toBe("dipick_sponsored");
  });
  it("순서 방식 — 피드 무작위 · DIPICK 4자리 중 3·팝업·당김·인트로·홈·내정보 = 어드민 · 방향은 표마다", () => {
    const admin = PLACEMENT_SPOTS.filter((s) => s.orderMode === "admin").map((s) => s.key);
    expect(admin).toEqual([
      "dipick_home_hero",
      "dipick_home_middle",
      "dipick_category_top",
      "app_popup",
      "app_ptr",
      "app_intro",
      "app_home_banner",
      "app_my_banner",
    ]);
    expect(placementSpot("app_popup").orderStore?.direction).toBe("desc");
    expect(placementSpot("app_ptr").orderStore?.direction).toBe("desc");
    expect(placementSpot("app_my_banner").orderStore?.direction).toBe("asc");
    expect(placementSpot("dipick_home_hero").orderStore?.direction).toBe("asc");
    expect(placementSpot("app_intro").orderStore?.direction).toBe("asc");
    expect(placementSpot("app_home_banner").orderStore?.direction).toBe("array");
    expect(placementSpot("community_feed_all").orderMode).toBe("random");
  });
});

describe("2. 「위가 먼저」 → 표마다 숫자 — 고객 정렬 함수로 다시 정렬하면 어드민 순서와 같다 (결함 7-9)", () => {
  const wanted = ["c", "a", "b"];

  it("팝업·당김(priority 큰 것 먼저): 순서대로 1,2,3 을 넣으면 거꾸로 나온다(결함 재현) · 변환하면 그대로", () => {
    const cand = (id: string, priority: number) =>
      ({ id, priority, queueClass: "optional", surfaces: ["GLOBAL"], lastImpressionAt: null, startAt: null }) as unknown as PlatformPopupCandidate;
    const naive = wanted.map((id, i) => cand(id, i + 1)).sort(comparePopupCandidatesForRotation);
    expect(naive.map((c) => c.id)).not.toEqual(wanted);
    const values = placementOrderValues(
      wanted.map((id) => ({ id, value: 0 })),
      placementSpot("app_popup").orderStore!.direction
    );
    const sorted = wanted.map((id) => cand(id, values.get(id)!)).sort(comparePopupCandidatesForRotation);
    expect(sorted.map((c) => c.id)).toEqual(wanted);
  });

  it("팝업: 지금 값이 서로 다르면 그 값들을 다시 나눠 준다 (다른 화면 순서를 덜 흔듦)", () => {
    const values = placementOrderValues(
      [
        { id: "b", value: 3 },
        { id: "a", value: 7 },
      ],
      "desc"
    );
    expect(values.get("b")).toBe(7);
    expect(values.get("a")).toBe(3);
  });

  it("내정보 배너(priority 작은 것 먼저)", () => {
    const values = placementOrderValues(
      wanted.map((id) => ({ id, value: 5 })),
      placementSpot("app_my_banner").orderStore!.direction
    );
    const rows = wanted
      .slice()
      .reverse()
      .map((id) => ({ id, priority: values.get(id)!, sort_order: 0, created_at: "2026-12-01T00:00:00Z" }));
    expect(rows.sort(compareMyPageBannersForCustomer).map((r) => r.id)).toEqual(wanted);
  });

  it("DIPICK sort_order(작은 것 먼저) — 고객 비교 함수 그대로", () => {
    const values = placementOrderValues(
      wanted.map((id, i) => ({ id, value: [2, 0, 1][i]! })),
      placementSpot("dipick_category_top").orderStore!.direction
    );
    const rows = ["a", "b", "c"].map((id) => ({ id, sortOrder: values.get(id)!, startAt: "2026-12-01T00:00:00Z" }));
    expect(rows.sort(compareStoreBannerAdCampaigns).map((r) => r.id)).toEqual(wanted);
  });

  it("인트로 sort_order(작은 것 먼저) — 기기 목록 선택 함수 그대로", () => {
    const values = placementOrderValues(
      wanted.map((id) => ({ id, value: 10 })),
      placementSpot("app_intro").orderStore!.direction
    );
    const rows = ["a", "b", "c"].map((id) => ({ id, status: "active", start_at: null, end_at: null, sort_order: values.get(id)! }));
    expect(selectLiveLaunchIntroPoolRows(rows).map((r) => r.id)).toEqual(wanted);
  });

  it("홈 배너: 목록에 보인 것만 바꾸고 끝난 배너는 제자리", () => {
    const all = [{ id: "A" }, { id: "X-ended" }, { id: "B" }];
    expect(reorderSubsetInPlace(all, (b) => b.id, ["B", "A"])?.map((b) => b.id)).toEqual(["B", "X-ended", "A"]);
    expect(reorderSubsetInPlace(all, (b) => b.id, ["B", "nope"])).toBeNull();
  });

  it("표 값 → 위가 먼저 (같은 값은 원래 순서) · 위로/아래로 · 끌기", () => {
    const rows = [
      { id: "a", v: 1 },
      { id: "b", v: 9 },
      { id: "c", v: 9 },
    ];
    expect(sortTopFirstByValue(rows, (r) => r.v, "desc").map((r) => r.id)).toEqual(["b", "c", "a"]);
    expect(sortTopFirstByValue(rows, (r) => r.v, "asc").map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(movePlacementItem(rows, 2, -1).map((r) => r.id)).toEqual(["a", "c", "b"]);
    expect(movePlacementItem(rows, 0, -1).map((r) => r.id)).toEqual(["a", "b", "c"]);
    expect(dragPlacementItem(rows, 0, 2).map((r) => r.id)).toEqual(["b", "c", "a"]);
  });
});

const baseInput = (over: Partial<PlacementsInput> = {}): PlacementsInput => ({
  nowIso: "2026-12-01T06:00:00.000Z",
  ledger: [],
  lounge: null,
  trade: null,
  intro: [],
  homeBanners: [],
  homeRevision: null,
  homeMiddleOn: true,
  categoryTopOn: new Map(),
  sponsoredHomeMax: 5,
  sellableWithoutPrice: [],
  ...over,
});

const ledgerRow = (over: Partial<PlacementLedgerRow>): PlacementLedgerRow => ({
  kind: "delivery_banner",
  id: "x",
  status: "live",
  advertiserClass: "operator",
  advertiserName: null,
  title: "t",
  imageUrl: null,
  locationKey: "STORES_HOME_HERO",
  locationTarget: null,
  locationTargetName: null,
  startAt: null,
  endAt: null,
  priority: 0,
  at: null,
  ...over,
});

describe("3. 정보공유 주제 화면 = 주제 배너 + 전체 배너 합계 (결함 7-15)", () => {
  const ad = (id: string, kind: "all" | "topic") => ({
    id,
    name: id,
    kind,
    endAt: null,
    imageUrl: "",
    impressionsToday: 1,
    impressionsYesterday: 2,
    fairnessWarning: false,
  });

  it("주제 1 + 전체 2 = 3개 → 1자리 · 주제 최대 6 + 전체 최대 9 = 15", () => {
    const model = projectPlacements(
      baseInput({
        lounge: {
          allBase: 9,
          topicBase: 6,
          surfaces: [
            { key: "all", kind: "all", topicSlug: null, topicName: null, topicNameEn: null, used: 2, capacity: 9, ads: [ad("p", "all"), ad("s", "all")] },
            {
              key: "topic:food",
              kind: "topic",
              topicSlug: "food",
              topicName: "맛집",
              topicNameEn: null,
              used: 1,
              capacity: 6,
              ads: [ad("p", "all"), ad("s", "all"), ad("k", "topic")],
            },
          ],
        },
      })
    );
    const topic = model.spots.find((s) => s.key === "community_feed_topic")!;
    const t = topic.targets[0]!;
    expect(t.key).toBe("food");
    // 자리 사용 수는 주제 풀만(1) — 화면 합계는 따로 3
    expect(t.used).toBe(1);
    expect(t.combined).toEqual({ topic: 1, all: 2, total: 3, slots: 1, topicMax: 6, allMax: 9 });
    expect(t.capacitySetting).toEqual({ placement: "COMMUNITY_TOPIC", target: "food" });
    const all = model.spots.find((s) => s.key === "community_feed_all")!;
    expect(all.targets[0]!.combined).toMatchObject({ topic: 0, all: 2, total: 2, slots: 1 });
  });

  it("광고 4개면 2자리 · 0개면 자리 없음", () => {
    expect(placementCombinedCount([{ kind: "all" }, { kind: "all" }, { kind: "topic" }, { kind: "topic" }]).slots).toBe(2);
    expect(placementCombinedCount([]).slots).toBe(0);
  });

  it("다시 섞어 보기 = 고객 화면과 같은 함수 · 같은 씨앗이면 같은 결과 · 같은 광고는 한 자리에만", () => {
    const ads = ["a", "b", "c", "d"].map((id) => ({ id }));
    const one = placementRandomPreview(ads, "seed-1");
    expect(one).toEqual(planFeedAdRandomSlots(ads, "seed-1", 2));
    expect(placementRandomPreview(ads, "seed-1")).toEqual(one);
    const flat = one.flat().map((x) => x.id);
    expect(new Set(flat).size).toBe(4);
    expect(one).toHaveLength(2);
  });
});

describe("4. 자리 모델 — 순서·꺼짐·확인 필요", () => {
  it("DIPICK 홈 상단은 sort_order 작은 것이 위 · 초안은 맨 아래 · 사용 수는 초안 제외", () => {
    const model = projectPlacements(
      baseInput({
        ledger: [
          ledgerRow({ id: "b", priority: 2 }),
          ledgerRow({ id: "d", priority: 0, status: "draft" }),
          ledgerRow({ id: "a", priority: 1 }),
        ],
      })
    );
    const hero = model.spots.find((s) => s.key === "dipick_home_hero")!;
    expect(hero.targets[0]!.items.map((i) => i.id)).toEqual(["a", "b", "d"]);
    expect(hero.used).toBe(2);
  });

  it("팝업은 화면별로 나누고 큰 priority 가 위 · 「전체」 팝업은 6개 화면 모두에(모임 분리 2026-12-01)", () => {
    const model = projectPlacements(
      baseInput({
        ledger: [
          ledgerRow({ kind: "popup_admin", id: "g", locationKey: "POPUP", locationTarget: "GLOBAL", priority: 1 }),
          ledgerRow({ kind: "popup_admin", id: "t", locationKey: "POPUP", locationTarget: "TRADE", priority: 5 }),
        ],
      })
    );
    const popup = model.spots.find((s) => s.key === "app_popup")!;
    expect(popup.targets.map((t) => t.key)).toEqual(["HOME", "COMMUNITY", "MOIM", "TRADE", "DELIVERY", "MYPAGE"]);
    expect(popup.targets.find((t) => t.key === "TRADE")!.items.map((i) => i.id)).toEqual(["t", "g"]);
    expect(popup.targets.find((t) => t.key === "HOME")!.items.map((i) => i.id)).toEqual(["g"]);
    expect(popup.used).toBe(2);
  });

  it("홈 중간 자리 꺼짐 + 노출 중 광고 → 「자리 꺼짐」 · 확인 필요 1건", () => {
    const model = projectPlacements(
      baseInput({
        homeMiddleOn: false,
        ledger: [ledgerRow({ id: "m", locationKey: "STORES_HOME_INLINE_1" })],
      })
    );
    const mid = model.spots.find((s) => s.key === "dipick_home_middle")!;
    expect(mid.switchOff).toBe(true);
    expect(model.checks).toContainEqual({ kind: "switch_off_live", spot: "dipick_home_middle", target: "", n: 1 });
  });

  it("업종 상단: 정책에서 꺼진 업종은 광고가 없어도 줄이 생기고 「꺼짐」", () => {
    const model = projectPlacements(
      baseInput({
        categoryTopOn: new Map([
          ["korean", false],
          ["cafe", true],
        ]),
        ledger: [ledgerRow({ id: "k", locationKey: "STORES_CATEGORY_TOP", locationTarget: "cafe", locationTargetName: "카페" })],
      })
    );
    const top = model.spots.find((s) => s.key === "dipick_category_top")!;
    expect(top.targets.map((t) => [t.key, t.switchOff])).toEqual([
      ["cafe", false],
      ["korean", true],
    ]);
    expect(top.switchOffTargets).toBe(1);
  });

  it("최대보다 많이 들어가면 확인 필요", () => {
    const rows = ["1", "2", "3", "4"].map((id) => ledgerRow({ id, locationKey: "STORES_HOME_INLINE_1" }));
    const model = projectPlacements(baseInput({ ledger: rows }));
    expect(model.checks).toContainEqual({ kind: "over_max", spot: "dipick_home_middle", target: "", used: 4, max: 3 });
  });

  it("판매 표시는 켜졌는데 가격이 없는 자리 (검색 상단 결함 7-14)", () => {
    const keys = placementSellableWithoutPrice(
      [
        { productKind: "banner", inventoryKey: "STORES_SEARCH_TOP", sellable: true },
        { productKind: "banner", inventoryKey: "STORES_HOME_HERO", sellable: true },
        { productKind: "banner", inventoryKey: "STORES_HOME_INLINE_1", sellable: false },
      ],
      [
        { productKind: "banner", inventoryKey: "STORES_SEARCH_TOP", enabled: false, priceAmountMinor: 25000 },
        { productKind: "banner", inventoryKey: "STORES_HOME_HERO", enabled: true, priceAmountMinor: 35000 },
      ]
    );
    expect(keys).toEqual(["STORES_SEARCH_TOP"]);
    const model = projectPlacements(baseInput({ sellableWithoutPrice: keys }));
    expect(model.checks).toContainEqual({ kind: "sellable_no_price", spot: "dipick_search_top" });
  });

  it("인트로는 sort_order 순 · 끝난 소재 제외 · 판(updated_at)을 함께 준다", () => {
    const model = projectPlacements(
      baseInput({
        intro: [
          { id: "i2", name: "B", status: "active", sortOrder: 20, startAt: null, endAt: null, imageUrl: null, updatedAt: "u2" },
          { id: "i1", name: "A", status: "paused", sortOrder: 10, startAt: null, endAt: null, imageUrl: null, updatedAt: "u1" },
          { id: "i3", name: "C", status: "ended", sortOrder: 5, startAt: null, endAt: null, imageUrl: null, updatedAt: "u3" },
        ],
      })
    );
    const items = model.spots.find((s) => s.key === "app_intro")!.targets[0]!.items;
    expect(items.map((i) => [i.id, i.status, i.revision])).toEqual([
      ["i1", "paused", "u1"],
      ["i2", "live", "u2"],
    ]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. 순서 저장 API — 읽은 값과 다르면 409(쓰지 않음) · 맞으면 표 방향대로 씀
// ─────────────────────────────────────────────────────────────────────────────
const gateRef = { ok: true as boolean };
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: vi.fn(async () =>
    gateRef.ok
      ? { ok: true, actor: { userId: "admin-1" } }
      : { ok: false, response: new Response(JSON.stringify({ ok: false }), { status: 403 }) }
  ),
}));
const auditCalls: unknown[] = [];
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({
  appendAdminRouteAudit: vi.fn(async (_sb: unknown, _req: unknown, input: unknown) => {
    auditCalls.push(input);
  }),
}));

/**
 * 순서 저장 = DB 함수 `admin_ads_placement_reorder` 한 번 (20271201180000 · 독립 감사: 한 줄씩 갱신은 중간 409 에 앞 행만 바뀐 채 남았다).
 * 가짜 함수는 DB 함수와 같은 규칙 — 읽은 값을 전부 먼저 대조하고 하나라도 다르면 아무것도 안 쓴다.
 */
function fakePopupSb(rows: { id: string; priority: number }[]) {
  const updates: { id: string; value: number; was: number }[] = [];
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const sb = {
    from: (table: string) => {
      throw new Error(`unexpected table access ${table} — order save must be one DB function call`);
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      expect(fn).toBe("admin_ads_placement_reorder");
      expect(args.p_table).toBe("platform_popup_campaigns");
      const items = args.p_items as { id: string; expected: number | null; value: number }[];
      for (const it of items) {
        const row = rows.find((r) => r.id === it.id);
        if (!row) return { data: { ok: false, error: "not_found" }, error: null };
        if (row.priority !== it.expected) return { data: { ok: false, error: "stale_order" }, error: null };
      }
      const before: Record<string, number> = {};
      const after: Record<string, number> = {};
      for (const it of items) {
        const row = rows.find((r) => r.id === it.id)!;
        if (row.priority === it.value) continue;
        updates.push({ id: row.id, value: it.value, was: row.priority });
        before[row.id] = row.priority;
        after[row.id] = it.value;
        row.priority = it.value;
      }
      return { data: { ok: true, before, after }, error: null };
    },
  };
  return { sb: sb as never, updates, rpcCalls };
}

describe("5. 순서 저장 (POST /api/admin/ads-console/placements/order 처리부)", () => {
  beforeEach(() => {
    gateRef.ok = true;
    auditCalls.length = 0;
  });
  const req = () => new NextRequest("http://x/api/admin/ads-console/placements/order", { method: "POST" });

  it("본문 검사 — 무작위·규칙 자리는 순서 저장 불가 · 중복 id 거절", async () => {
    const { parsePlacementOrderBody } = await import("@/lib/admin/ads-console/placements/server/save-placement-order");
    expect(parsePlacementOrderBody({ spot: "community_feed_all", items: [{ id: "a", expected: 1 }] })).toEqual({
      ok: false,
      error: "order_not_admin",
    });
    expect(
      parsePlacementOrderBody({ spot: "app_popup", items: [{ id: "a", expected: 1 }, { id: "a", expected: 2 }] }).ok
    ).toBe(false);
    expect(parsePlacementOrderBody({ spot: "nope", items: [] }).ok).toBe(false);
  });

  it("팝업: 위가 먼저 → 큰 priority 먼저로 저장 · 감사 1행", async () => {
    const { savePlacementOrder } = await import("@/lib/admin/ads-console/placements/server/save-placement-order");
    const { sb, updates } = fakePopupSb([
      { id: "a", priority: 9 },
      { id: "b", priority: 4 },
    ]);
    const res = await savePlacementOrder(req(), sb, {
      spot: "app_popup",
      target: "HOME",
      revision: null,
      items: [
        { id: "b", expected: 4 },
        { id: "a", expected: 9 },
      ],
    });
    expect(res.status).toBe(200);
    expect(updates).toEqual([
      { id: "b", value: 9, was: 4 },
      { id: "a", value: 4, was: 9 },
    ]);
    expect(auditCalls).toHaveLength(1);
  });

  it("다른 관리자가 먼저 바꿨으면(읽은 값과 다름) 409 · 아무것도 쓰지 않음", async () => {
    const { savePlacementOrder } = await import("@/lib/admin/ads-console/placements/server/save-placement-order");
    const { sb, updates } = fakePopupSb([
      { id: "a", priority: 9 },
      { id: "b", priority: 5 },
    ]);
    const res = await savePlacementOrder(req(), sb, {
      spot: "app_popup",
      target: "HOME",
      revision: null,
      items: [
        { id: "b", expected: 4 },
        { id: "a", expected: 9 },
      ],
    });
    expect(res.status).toBe(409);
    expect(updates).toEqual([]);
    expect(auditCalls).toHaveLength(0);
  });

  it("권한이 없으면 그 표의 키 검사에서 막힌다 (DIPICK = business · 홈 배너 = settings)", async () => {
    const { savePlacementOrder, placementOrderPermission } = await import(
      "@/lib/admin/ads-console/placements/server/save-placement-order"
    );
    expect(placementOrderPermission("dipick_home_middle")).toBe("business");
    expect(placementOrderPermission("app_home_banner")).toBe("settings");
    expect(placementOrderPermission("app_ptr")).toBe("ads");
    gateRef.ok = false;
    const { sb, updates } = fakePopupSb([{ id: "a", priority: 1 }]);
    const res = await savePlacementOrder(req(), sb, {
      spot: "app_popup",
      target: "",
      revision: null,
      items: [{ id: "a", expected: 1 }],
    });
    expect(res.status).toBe(403);
    expect(updates).toEqual([]);
  });
});
