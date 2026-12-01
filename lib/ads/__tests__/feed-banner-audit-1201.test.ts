/**
 * 광고 감사 2026-12-01 피드 배너 (Owner 「피드 배너 진행」) — 실패 상황 재현 시험.
 * - 등록: 그림 저장 실패 시 「진행 중」 빈 캠페인이 남던 결함 · 그림 0장 바로 진행 · 마켓 카테고리 없이 저장
 * - 공개 풀: 서버 공유 캐시 · 다음 시작 시각 · 쓰기 경로가 캐시를 만료
 * - 정보공유 배너 제목: 저장하지 않음
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeFakeSb } from "@/lib/ads/__tests__/helpers/fake-supabase-1104f";

const h = vi.hoisted(() => ({
  sb: null as unknown,
  revalidated: [] as string[],
  cacheCalls: 0,
}));

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...a: unknown[]) => unknown) => (...a: unknown[]) => {
    h.cacheCalls += 1;
    return fn(...a);
  },
  revalidateTag: (tag: string) => {
    h.revalidated.push(tag);
  },
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => h.sb }));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" } }),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: async () => undefined }));
vi.mock("@/lib/categories/trade-home-root-query", () => ({
  queryTradeHomeRootCategories: async () => ({ ok: true, categories: [{ id: "cat-1", name: "c", slug: "c" }] }),
}));
vi.mock("@/lib/ads/feed-ad-pool-capacity-server", () => ({
  assertFeedAdPoolCapacityAvailable: async () => ({ ok: true }),
}));
vi.mock("@/lib/ads/feed-ad-store-destination", () => ({
  withFeedAdStoreSlug: async (_sb: unknown, row: Record<string, unknown>) => ({ ok: true, row }),
}));

import { POST as adminPOST } from "@/app/api/admin/feed-ads/route";
import { listEligibleFeedAdCampaigns } from "@/lib/ads/feed-ad-campaigns-db";
import {
  FEED_AD_PUBLIC_POOL_CACHE_TAG,
  feedAdPoolNextStartAt,
  invalidateFeedAdPublicPool,
} from "@/lib/ads/feed-ad-public-pool-server";

const IMG = "https://cdn.example.com/a.png";

function req(body: Record<string, unknown>) {
  return new Request("http://x/api/admin/feed-ads", { method: "POST", body: JSON.stringify(body) }) as never;
}

const tradeBase = {
  name: "광고",
  domain: "trade",
  placement: "TRADE_HOME",
  status: "active",
  destinationType: "external_url",
  destinationUrl: "https://example.com/x",
  slides: [{ imageUrl: IMG, headline: "h" }],
};

beforeEach(() => {
  h.revalidated = [];
  h.cacheCalls = 0;
});

describe("등록 — 그림이 저장된 뒤에만 진행 중", () => {
  it("그림 저장이 실패하면 캠페인을 남기지 않는다(예전: 그림 없는 진행 중이 남아 자리 차지)", async () => {
    const fake = makeFakeSb({ feed_ad_campaigns: [] });
    const origFrom = (fake.sb as unknown as { from: (t: string) => Record<string, unknown> }).from;
    (fake.sb as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = origFrom(t);
      if (t === "feed_ad_creatives") {
        return { ...q, insert: () => Promise.resolve({ data: null, error: { message: "boom" } }) };
      }
      return q;
    };
    h.sb = fake.sb;
    const res = await adminPOST(req(tradeBase));
    expect(res.status).toBe(500);
    expect(fake.tables.feed_ad_campaigns ?? []).toHaveLength(0);
    expect(fake.calls.some((c) => c.table === "feed_ad_campaigns" && c.mode === "insert" && (c.payload as { status?: string }).status === "draft")).toBe(true);
  });

  it("정상: 초안으로 넣고 그림 저장 뒤 진행으로 바꾼다", async () => {
    const fake = makeFakeSb({ feed_ad_campaigns: [] });
    h.sb = fake.sb;
    const res = await adminPOST(req(tradeBase));
    expect(res.status).toBe(200);
    expect(fake.tables.feed_ad_campaigns).toHaveLength(1);
    expect(fake.tables.feed_ad_campaigns![0]).toMatchObject({ status: "active" });
    expect(fake.tables.feed_ad_creatives).toHaveLength(1);
    expect(h.revalidated).toContain(FEED_AD_PUBLIC_POOL_CACHE_TAG);
  });

  it("그림 0장으로 바로 진행은 400 creative_required", async () => {
    h.sb = makeFakeSb({ feed_ad_campaigns: [] }).sb;
    const res = await adminPOST(req({ ...tradeBase, slides: [] }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toBe("creative_required");
  });

  it("마켓 카테고리 광고: 카테고리 없으면 400 · 목록에 없는 카테고리 400 · 있는 카테고리 200", async () => {
    h.sb = makeFakeSb({ feed_ad_campaigns: [] }).sb;
    const r1 = await adminPOST(req({ ...tradeBase, placement: "TRADE_CATEGORY", targetCategoryId: "" }));
    expect(((await r1.json()) as { error?: string }).error).toBe("category_required");
    const r2 = await adminPOST(req({ ...tradeBase, placement: "TRADE_CATEGORY", targetCategoryId: "nope" }));
    expect(((await r2.json()) as { error?: string }).error).toBe("category_not_targetable");
    const fake = makeFakeSb({ feed_ad_campaigns: [] });
    h.sb = fake.sb;
    const r3 = await adminPOST(req({ ...tradeBase, placement: "TRADE_CATEGORY", targetCategoryId: "cat-1" }));
    expect(r3.status).toBe(200);
  });
});

describe("공개 풀 공유 캐시", () => {
  it("관리자 등록 라우트는 성공 응답 직전에 만료한다(구조 확인)", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("app/api/admin/feed-ads/route.ts", "utf8")).toMatch(
      /invalidateFeedAdPublicPool\(\);\s*return NextResponse\.json\(\{ ok: true, campaignId \}\);/
    );
  });

  it("다음 시작 시각 = 시작 전 후보 중 가장 이른 것", () => {
    const now = Date.parse("2026-12-02T00:00:00Z");
    expect(
      feedAdPoolNextStartAt(
        [{ startAt: null }, { startAt: "2026-12-01T00:00:00Z" }, { startAt: "2026-12-03T00:00:00Z" }, { startAt: "2026-12-02T05:00:00Z" }],
        now
      )
    ).toBe("2026-12-02T05:00:00.000Z");
    expect(feedAdPoolNextStartAt([{ startAt: "2026-12-01T00:00:00Z" }], now)).toBeNull();
  });

  it("만료 함수는 공개 풀 태그를 만료한다", () => {
    invalidateFeedAdPublicPool();
    expect(h.revalidated).toEqual([FEED_AD_PUBLIC_POOL_CACHE_TAG]);
  });
});

describe("쓰기 경로 — 성공·실패와 상관없이 공개 풀을 만료한다(구조 확인)", () => {
  it("피드 배너를 바꾸는 서버 함수 전부", async () => {
    const { readFileSync } = await import("node:fs");
    const files = [
      "lib/ads/update-feed-ad-campaign.ts",
      "lib/ads/admin-feed-ad-lifecycle.ts",
      "lib/admin/advertising-workspace/feed-ad-admin-actions.ts",
      "lib/admin/ads-console/server/start-operator-feed-ad.ts",
      "lib/ads/approve-feed-ad-request.ts",
      "lib/admin/ads-delete/admin-ad-delete-server.ts",
      "lib/admin/ads-console/server/extra-delete.ts",
      "lib/ads/sanctions/pause-advertiser-ads.ts",
      "lib/ads/sanctions/sanction-end.ts",
      "lib/ads/renew-feed-ad-campaign.ts",
      "lib/ads/admin-compensate-extend-feed-ad-campaign.ts",
      "lib/platform-promotion-distribution/save-event-distribution.ts",
    ];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toMatch(/finally \{\s*invalidateFeedAdPublicPool\(\);/);
    }
  });
});

describe("공유 캐시용 읽기 — 실패를 빈 목록으로 저장하지 않는다(재감사)", () => {
  const camp = {
    id: "c1",
    name: "n",
    domain: "trade",
    placement: "TRADE_HOME",
    status: "active",
    priority: 100,
    start_at: null,
    end_at: null,
    destination_type: "external_url",
    destination_id: "",
    destination_url: "https://example.com",
    source: "ADMIN_DIRECT",
    request_id: null,
  };
  function sbWithCreativesError() {
    const fake = makeFakeSb({ feed_ad_campaigns: [camp], platform_promotion_distributions: [] });
    const origFrom = (fake.sb as unknown as { from: (t: string) => Record<string, unknown> }).from;
    (fake.sb as unknown as { from: (t: string) => unknown }).from = (t: string) => {
      const q = origFrom(t);
      if (t !== "feed_ad_creatives") return q;
      const err = { data: null, error: { message: "boom" } };
      const chain: Record<string, unknown> = {};
      for (const k of ["select", "in", "eq", "order"]) chain[k] = () => chain;
      (chain as { then: unknown }).then = (res: (v: unknown) => unknown) => Promise.resolve(err).then(res);
      return chain;
    };
    return fake.sb;
  }
  it("그림 읽기 실패: 공유 캐시용(throwOnError)은 던지고, 예전 호출은 빈 목록", async () => {
    await expect(
      listEligibleFeedAdCampaigns(sbWithCreativesError() as never, "trade", { includeUpcoming: true, throwOnError: true })
    ).rejects.toThrow(/feed_ad_creatives_read_failed/);
    await expect(listEligibleFeedAdCampaigns(sbWithCreativesError() as never, "trade")).resolves.toEqual([]);
  });
});
