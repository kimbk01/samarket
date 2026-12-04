/**
 * 정보 공유 어드민 5단계 D1 — 조치 API 밖 쓰기 경로 범위 검사 (설계 §4-4 D1).
 * 범위판이 scope 를 보내면 서버가 대상 도메인을 다시 읽어 범위 밖이면 403 out_of_scope:
 * 광고 수정(원장 행) · 광고 등록(자리) · 자리 순서(자리) · 상품 가격·기간(상품 domain 칸) · 이벤트(목록 범위판 판정).
 * 범위 밖이면 쓰기 함수는 부르지 않는다. scope 없으면 예전 그대로(검사 없음).
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const ADMIN = "11111111-1111-4111-8111-111111111111";
const AD = "22222222-2222-4222-8222-222222222222";
const EVENT_IN = "33333333-3333-4333-8333-333333333333";
const EVENT_OUT = "44444444-4444-4444-8444-444444444444";

/** 표마다 `select(domain).eq(id).maybeSingle()` 결과 — 테스트가 바꾼다 */
const productDomain: Record<string, string> = {};
const writes: string[] = [];

function fakeSb() {
  const from = (table: string) => {
    const chain: Record<string, unknown> = {};
    let id = "";
    chain.select = () => chain;
    chain.eq = (_c: string, v: string) => {
      id = v;
      return chain;
    };
    chain.maybeSingle = async () => {
      if (table === "platform_events") return { data: { id, title: "e", status: "draft" }, error: null };
      const d = productDomain[`${table}:${id}`];
      return { data: d ? { domain: d } : null, error: null };
    };
    chain.update = () => {
      writes.push(`update:${table}`);
      return chain;
    };
    // D7 재감사: 신호 없는 초안은 범위판에서 만든 것(만들기 감사 줄 표시)만 범위 안 — 이 시험의 초안은 범위판에서 만든 것으로 둔다
    chain.limit = async () => ({ data: table === "audit_logs" ? [{ id: "audit-1" }] : [], error: null });
    return chain;
  };
  return {
    from,
    rpc: (fn: string) => {
      writes.push(`rpc:${fn}`);
      return Promise.resolve({ data: null, error: { message: "stop" } });
    },
  };
}

vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => fakeSb() }));
vi.mock("@/lib/admin/require-admin-api", () => ({ requireAdminApiUser: async () => ({ ok: true, userId: ADMIN }) }));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: ADMIN, isSuperAdmin: true, permissions: [] } }),
  requireAdminApiActor: async () => ({ ok: true, actor: { userId: ADMIN, isSuperAdmin: true, permissions: [] } }),
  gateAdminActorPermission: async () => ({ ok: true, actor: { userId: ADMIN, isSuperAdmin: true, permissions: [] } }),
}));
vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({ requireTradeAdmin: async () => ({ ok: true, userId: ADMIN }) }));
vi.mock("@/lib/admin/community-admin/community-admin-guards", async (orig) => ({
  ...(await orig<object>()),
  requireCommunityAdmin: async () => ({ ok: true }),
}));
vi.mock("@/lib/platform-events/admin-event-domain-scope", () => ({
  loadPlatformEventIdsForDomainScope: async () => ({ ok: true, ids: [EVENT_IN] }),
}));

const rowDomain = { value: "trade" };
vi.mock("@/lib/admin/ads-console/server/load-ads-console", async (orig) => ({
  ...(await orig<object>()),
  loadAdsConsoleRow: async () => ({ kind: "feed_admin", id: AD, domain: rowDomain.value, status: "live" }),
}));
const createMock = vi.fn(async () => ({ ok: true, kind: "feed_admin", id: AD }));
vi.mock("@/lib/admin/ads-console/server/update-dispatch", () => ({
  dispatchAdsFormCreate: (...a: unknown[]) => createMock(...(a as [])),
  dispatchAdsFormEdit: vi.fn(async () => ({ ok: true })),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: vi.fn(async () => undefined) }));

const post = (url: string, body: unknown, method = "POST") =>
  new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

async function expectOutOfScope(res: Response) {
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ ok: false, error: "out_of_scope" });
}

beforeEach(() => {
  writes.length = 0;
  createMock.mockClear();
  for (const k of Object.keys(productDomain)) delete productDomain[k];
});

describe("광고 등록·수정 (/api/admin/ads-console/update)", () => {
  it("수정: 원장 행 도메인 trade + scope community → 403 · 모르는 scope → 400", async () => {
    const { POST } = await import("@/app/api/admin/ads-console/update/route");
    rowDomain.value = "trade";
    await expectOutOfScope(
      await POST(post("/api/admin/ads-console/update", { mode: "edit", kind: "feed_admin", id: AD, values: {}, revision: "r", scope: "community" }))
    );
    // 어드민 감사 6단계: trade·delivery 는 이제 범위 값 — 모르는 값은 그 밖 문자열로 확인
    const bad = await POST(post("/api/admin/ads-console/update", { mode: "edit", kind: "feed_admin", id: AD, values: {}, scope: "common" }));
    expect(bad.status).toBe(400);
  });

  it("등록: 마켓 자리 + scope community → 403 · 만들기 함수 안 부름 / 정보 공유 자리 → 만들기 함수로", async () => {
    const { POST } = await import("@/app/api/admin/ads-console/update/route");
    await expectOutOfScope(
      await POST(post("/api/admin/ads-console/update", { mode: "create", spot: "trade_feed_home", intent: "draft", values: {}, scope: "community" }))
    );
    await expectOutOfScope(
      await POST(post("/api/admin/ads-console/update", { mode: "create", spot: "app_popup", intent: "draft", values: {}, scope: "community" }))
    );
    expect(createMock).not.toHaveBeenCalled();
    const ok = await POST(
      post("/api/admin/ads-console/update", { mode: "create", spot: "community_feed_all", intent: "draft", values: {}, scope: "community" })
    );
    expect(ok.status).toBe(200);
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it("등록: scope 없음 = 예전 그대로 (마켓 자리도 만들기 함수로)", async () => {
    const { POST } = await import("@/app/api/admin/ads-console/update/route");
    const ok = await POST(post("/api/admin/ads-console/update", { mode: "create", spot: "trade_feed_home", intent: "draft", values: {} }));
    expect(ok.status).toBe(200);
    expect(createMock).toHaveBeenCalledTimes(1);
  });
});

describe("자리 순서 (/api/admin/ads-console/placements/order)", () => {
  it("팝업 자리(앱 공통) + scope community → 403 · 쓰기 없음", async () => {
    const { POST } = await import("@/app/api/admin/ads-console/placements/order/route");
    await expectOutOfScope(
      await POST(post("/api/admin/ads-console/placements/order", { spot: "app_popup", target: "COMMUNITY", items: [{ id: AD, expected: 1 }], scope: "community" }))
    );
    expect(writes).toEqual([]);
  });
});

describe("상품·가격 (상품 domain 칸)", () => {
  it("상위노출 상품 domain trade + scope community → 403 (가격 함수 안 부름)", async () => {
    const { PATCH } = await import("@/app/api/admin/member-promotion-products/route");
    productDomain[`member_promotion_products:${AD}`] = "trade";
    await expectOutOfScope(
      await PATCH(post("/api/admin/member-promotion-products", { id: AD, pointCost: 100, durationDays: 7, scope: "community" }, "PATCH"))
    );
    expect(writes).toEqual([]);
  });

  it("피드 배너 상품 domain trade + scope community → 403", async () => {
    const { PATCH } = await import("@/app/api/admin/feed-ad-products/route");
    productDomain[`feed_ad_products:${AD}`] = "trade";
    await expectOutOfScope(
      await PATCH(post("/api/admin/feed-ad-products", { id: AD, pointCost: 100, reason: "가격 조정", scope: "community" }, "PATCH"))
    );
    expect(writes).toEqual([]);
  });

  it("기간 추가: 팝업 상품·마켓 피드 상품 + scope community → 403 / 기간 빼기: 마켓 피드 상품 → 403", async () => {
    const { POST, DELETE } = await import("@/app/api/admin/ads-console/products/route");
    await expectOutOfScope(
      await POST(post("/api/admin/ads-console/products", { source: "popup_package", durationDays: 7, priceMinor: 1, reason: "기간 정리 사유", scope: "community" }))
    );
    await expectOutOfScope(
      await POST(post("/api/admin/ads-console/products", { source: "feed", domain: "trade", durationDays: 7, pointCost: 1, reason: "기간 정리 사유", scope: "community" }))
    );
    productDomain[`feed_ad_products:${AD}`] = "trade";
    await expectOutOfScope(
      await DELETE(post("/api/admin/ads-console/products", { source: "feed", id: AD, expectedUpdatedAt: "x", reason: "기간 정리 사유", scope: "community" }, "DELETE"))
    );
    await expectOutOfScope(
      await DELETE(post("/api/admin/ads-console/products", { source: "popup_package", id: AD, expectedUpdatedAt: "x", reason: "기간 정리 사유", scope: "community" }, "DELETE"))
    );
    expect(writes).toEqual([]);
  });
});

describe("이벤트 (목록 범위판과 같은 판정)", () => {
  const ctx = (eventId: string) => ({ params: Promise.resolve({ eventId }) });

  it("수정·삭제: 범위 밖 이벤트 + scope community → 403 · 쓰기 없음", async () => {
    const { PATCH, DELETE } = await import("@/app/api/admin/platform-events/[eventId]/route");
    await expectOutOfScope(await PATCH(post(`/api/admin/platform-events/${EVENT_OUT}`, { title: "x", scope: "community" }, "PATCH"), ctx(EVENT_OUT)));
    await expectOutOfScope(await DELETE(post(`/api/admin/platform-events/${EVENT_OUT}`, { reason: "정리", scope: "community" }, "DELETE"), ctx(EVENT_OUT)));
    expect(writes).toEqual([]);
  });

  it("노출 설정: 범위 밖 이벤트 → 403 · 범위 안 이벤트라도 배너가 마켓 위치면 → 403", async () => {
    const { PUT } = await import("@/app/api/admin/platform-events/[eventId]/distribution/route");
    const body = (banner: Record<string, unknown>) => ({
      toggles: { banner: true },
      banner,
      onlyChannels: ["banner", "push", "bell"],
      scope: "community",
    });
    await expectOutOfScope(
      await PUT(post(`/api/admin/platform-events/${EVENT_OUT}/distribution`, body({ placement: "COMMUNITY_HOME" }), "PUT"), ctx(EVENT_OUT))
    );
    await expectOutOfScope(
      await PUT(post(`/api/admin/platform-events/${EVENT_IN}/distribution`, body({ placement: "TRADE_HOME" }), "PUT"), ctx(EVENT_IN))
    );
    expect(writes).toEqual([]);
  });

  it("Push 보내기: 주소 ?scope=community + 범위 밖 이벤트 → 403", async () => {
    const { POST } = await import("@/app/api/admin/platform-events/[eventId]/distribution/push/send/route");
    const req = new NextRequest(`http://localhost/api/admin/platform-events/${EVENT_OUT}/distribution/push/send?scope=community`, { method: "POST" });
    await expectOutOfScope(await POST(req, ctx(EVENT_OUT)));
  });
});

describe("배너 도메인 규칙 = 어댑터와 같다", () => {
  it("config.domain community 또는 COMMUNITY 위치 = community · 기본(TRADE_HOME) = trade", async () => {
    const { eventBannerDomainOf } = await import("@/lib/admin/ads-console/server/ads-scope-guard");
    expect(eventBannerDomainOf({ placement: "COMMUNITY_TOPIC" })).toBe("community");
    expect(eventBannerDomainOf({ domain: "community" })).toBe("community");
    expect(eventBannerDomainOf({})).toBe("trade");
    expect(eventBannerDomainOf(null)).toBe("trade");
    const adapter = readFileSync(path.join(process.cwd(), "lib/platform-promotion-distribution/adapters.ts"), "utf8");
    expect(adapter).toContain('cfg.domain === "community" || placement.startsWith("COMMUNITY")');
    expect(adapter).toContain('String(cfg.placement ?? "TRADE_HOME")');
  });
});

describe("범위판 화면이 scope 를 보낸다 (구조 확인)", () => {
  const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");
  it("수정·등록·순서·상품·이벤트", () => {
    expect(read("components/admin/ads-console/AdsConsoleDetailPage.tsx")).toContain("scope={lockedDomain}");
    expect(read("components/admin/ads-console/form/AdsConsoleEditPanel.tsx")).toContain("withAdsConsoleActionScope(");
    expect(read("components/admin/ads-console/new/AdsConsoleNewHub.tsx")).toContain("withAdsConsoleActionScope(");
    expect(read("components/admin/ads-console/placements/AdsConsolePlacementsView.tsx")).toContain("scope: lockedScope");
    expect(read("components/admin/ads-console/products/AdsConsoleProductsView.tsx")).toContain("withAdsConsoleActionScope(req.body, lockedDomain)");
    expect(read("components/admin/platform-events/AdminPlatformEventsListClient.tsx")).toContain("scope: lockedDomain");
    expect(read("components/admin/platform-events/AdminPlatformEventEditorClient.tsx").match(/scope: lockedDomain/g)?.length).toBe(2);
    const dist = read("components/admin/platform-events/AdminPlatformEventDistributionPanel.tsx");
    expect(dist).toContain("scope: lockedDomain");
    expect(dist).toContain("?scope=${lockedDomain}");
  });
});
