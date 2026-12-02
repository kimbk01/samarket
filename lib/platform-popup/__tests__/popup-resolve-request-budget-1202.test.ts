/**
 * 광고 감사 2026-12-01 후속 — 팝업 조회 요청 예산 초과(운영 12-02: 1회당 Supabase 5.8건 · 예산 2.4) 실패 재현.
 * ① 캠페인·소재·노출 위치 = 서버 공유 캐시(고객 경로만) ② 어드민 저장 경로가 캐시를 비운다
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { cacheStore, revalidateTag, serviceSb } = vi.hoisted(() => {
  const cacheStore = new Map<string, unknown>();
  const revalidateTag = vi.fn((_tag: string) => {
    cacheStore.clear();
  });
  const serviceSb = { current: null as unknown };
  return { cacheStore, revalidateTag, serviceSb };
});

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidateTag,
  // 같은 인자 = 같은 값(서버 공유 캐시 흉내) — revalidateTag 가 비운다
  unstable_cache: (fn: (...a: unknown[]) => Promise<unknown>) => async (...a: unknown[]) => {
    const k = JSON.stringify(a);
    if (cacheStore.has(k)) return cacheStore.get(k);
    const v = await fn(...a);
    cacheStore.set(k, v);
    return v;
  },
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => serviceSb.current }));

import { invalidatePlatformPopupCatalog, loadPlatformPopupCandidates } from "@/lib/platform-popup/load-popup-candidates";

function fakeSb(tables: Record<string, unknown[]>) {
  const calls: string[] = [];
  return {
    calls,
    rpc: () => Promise.resolve({ data: [], error: null }),
    from(table: string) {
      calls.push(table);
      const chain: object = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") return (res: (v: unknown) => unknown) => Promise.resolve({ data: tables[table] ?? [], error: null }).then(res);
            return () => chain;
          },
        }
      );
      return chain;
    },
  };
}

const TABLES = {
  platform_popup_campaigns: [
    { id: "a", status: "active", approval_status: "approved", priority: 2, start_at: null, end_at: null, cta_type: "internal_page", cta_target: "/market", presentation_type: "artwork_full" },
  ],
  platform_popup_creatives: [
    { id: "cr-a", campaign_id: "a", status: "ready", aspect_w: 9, aspect_h: 16, asset_path: "a", asset_url: "https://cdn.test/a.webp", alt_text: null, creative_mode: "card" },
  ],
  platform_popup_campaign_surfaces: [{ campaign_id: "a", surface: "HOME" }],
  platform_popup_user_suppressions: [],
};

describe("팝업 조회 — 캠페인 목록 공유 캐시", () => {
  beforeEach(() => {
    cacheStore.clear();
    revalidateTag.mockClear();
  });

  it("고객 조회 2번 → 캠페인·소재·노출 위치는 처음 1번만 읽는다 (예전: 조회마다 3번)", async () => {
    const service = fakeSb(TABLES);
    serviceSb.current = service;
    const req1 = fakeSb(TABLES);
    const req2 = fakeSb(TABLES);
    const out1 = await loadPlatformPopupCandidates(req1 as never, { userId: "u1", sharedCatalog: true });
    const out2 = await loadPlatformPopupCandidates(req2 as never, { userId: "u2", sharedCatalog: true });
    expect(out1.map((c) => c.id)).toEqual(["a"]);
    expect(out2[0]!.surfaces).toEqual(["HOME"]);
    expect(service.calls.sort()).toEqual(["platform_popup_campaign_surfaces", "platform_popup_campaigns", "platform_popup_creatives"]);
    // 요청마다 남는 읽기 = 보는 사람별 숨김만(+ 마지막 노출 DB 함수 1번)
    expect(req1.calls).toEqual(["platform_popup_user_suppressions"]);
    expect(req2.calls).toEqual(["platform_popup_user_suppressions"]);
  });

  it("어드민 저장 뒤(캐시 비움) 다음 조회는 새로 읽는다", async () => {
    const service = fakeSb(TABLES);
    serviceSb.current = service;
    await loadPlatformPopupCandidates(fakeSb(TABLES) as never, { userId: "u1", sharedCatalog: true });
    invalidatePlatformPopupCatalog();
    expect(revalidateTag).toHaveBeenCalledWith("platform-popup:catalog", { expire: 0 });
    await loadPlatformPopupCandidates(fakeSb(TABLES) as never, { userId: "u1", sharedCatalog: true });
    expect(service.calls.filter((t) => t === "platform_popup_campaigns")).toHaveLength(2);
  });

  it("어드민 화면(생략) = 늘 새로 읽는다", async () => {
    serviceSb.current = fakeSb(TABLES);
    const admin = fakeSb(TABLES);
    await loadPlatformPopupCandidates(admin as never, {});
    expect(admin.calls).toContain("platform_popup_campaigns");
  });

  it("캐시 읽기 실패 = 예전처럼 요청 쪽에서 직접 읽는다", async () => {
    serviceSb.current = null; // 서비스 키 없음 → 캐시 함수가 던짐(캐시 안 됨)
    const req = fakeSb(TABLES);
    const out = await loadPlatformPopupCandidates(req as never, { userId: "u1", sharedCatalog: true });
    expect(out.map((c) => c.id)).toEqual(["a"]);
    expect(req.calls).toContain("platform_popup_campaigns");
  });
});

describe("팝업 표를 바꾸는 경로가 모두 캐시를 비운다 (구조 확인)", () => {
  const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
  it.each([
    ["lib/platform-popup/admin-campaign-writer.ts", ["createPlatformPopupAdminCampaign", "updatePlatformPopupAdminCampaign", "replacePlatformPopupReadyCreative", "copyPlatformPopupAdminCampaign", "removePlatformPopupPtrBandVariant"]],
    ["lib/platform-popup/admin-transitions.ts", ["transitionPlatformPopupCampaign", "adminApprovePlatformPopupCampaign"]],
    // 초안·검토 대기 삭제(admin-campaign-delete-draft)는 캐시 대상(승인된 팝업)이 아니라 비울 필요 없음
    ["lib/platform-popup/owner-request-approve.ts", ["adminApprovePlatformPopupOwnerRequest", "adminActOnPlatformPopupOwnerRequest"]],
    ["lib/platform-popup/admin-direct-complete-create.ts", ["createAdminDirectPopupComplete"]],
    ["lib/ads/sanctions/owner-popup-end.ts", ["adminEndOwnerPopupWithRefund"]],
    ["lib/ads/sanctions/sanction-end.ts", ["sanctionEndAd"]],
    ["lib/admin/ads-delete/admin-ad-delete-server.ts", ["handleAdminAdDelete", "handleAdminAdUndelete"]],
    ["lib/admin/ads-console/placements/server/save-placement-order.ts", ["savePlacementOrder"]],
    ["lib/platform-promotion-distribution/save-event-distribution.ts", ["saveEventDistribution"]],
  ] as const)("%s", (file, fns) => {
    const src = read(file);
    for (const fn of fns) {
      expect(src).toContain(`export async function ${fn}(...args: Parameters<typeof ${fn}Impl>)`);
    }
    expect(src).toContain("invalidatePlatformPopupCatalog();");
  });
  it("고객 조회 경로 2곳만 공유 캐시를 쓴다", () => {
    expect(read("app/api/platform-popup/resolve/route.ts")).toContain("sharedCatalog: true");
    expect(read("app/api/platform-popup/ptr-reveal/route.ts")).toContain("sharedCatalog: true");
  });
});

describe("이번 실행에 본 이벤트 읽기 — 이벤트로 가는 팝업이 있을 때만", () => {
  it("판정 근거: 이벤트 연결이 아닌 팝업은 「본 이벤트」와 무관하다", async () => {
    const { extractEventIdFromPopupCta } = await import("@/lib/platform-promotion-lifecycle/content-visit-contract");
    const { isPopupCandidateCoordinatedAway } = await import("@/lib/platform-promotion-lifecycle/content-visit-eligibility");
    const ev = "11111111-1111-4111-8111-111111111111";
    expect(extractEventIdFromPopupCta({ ctaType: "internal_page", ctaTarget: "/market", href: "/market" })).toBeNull();
    expect(extractEventIdFromPopupCta({ ctaType: "internal_page", ctaTarget: `/events/${ev}`, href: `/events/${ev}` })).toBe(ev);
    expect(extractEventIdFromPopupCta({ ctaType: "event_detail", ctaTarget: ev, href: null })).toBe(ev);
    // 이벤트 연결이 아니면 본 이벤트가 있어도 걸러지지 않는다 → 읽지 않아도 결과 같음
    expect(isPopupCandidateCoordinatedAway({ ctaType: "internal_page", ctaTarget: "/market", href: "/market", coordinatedEventIds: new Set([ev]) })).toBe(false);
  });
  it("후보에 이벤트 연결이 있을 때만 읽는다 — 이동 대상·외부 주소 둘 다 본다 (재감사)", async () => {
    const { popupCandidatesNeedVisitedEvents } = await import("@/lib/platform-popup/visited-events-need");
    const ev = "11111111-1111-4111-8111-111111111111";
    expect(popupCandidatesNeedVisitedEvents([{ ctaType: "internal_page", ctaTarget: "/market", externalUrl: null }])).toBe(false);
    expect(popupCandidatesNeedVisitedEvents([{ ctaType: "internal_page", ctaTarget: `/events/${ev}`, externalUrl: null }])).toBe(true);
    expect(popupCandidatesNeedVisitedEvents([{ ctaType: "internal_page", ctaTarget: "", externalUrl: `/events/${ev}` }])).toBe(true);
    expect(popupCandidatesNeedVisitedEvents([{ ctaType: "event_detail", ctaTarget: ev, externalUrl: null }])).toBe(true);
  });
  it("팝업·PTR 라우트가 같은 판정을 쓴다 · 출시 전 초기화도 캐시를 비운다 (구조 확인)", () => {
    const read = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
    expect(read("app/api/platform-popup/resolve/route.ts")).toContain("popupCandidatesNeedVisitedEvents(candidates)");
    expect(read("app/api/platform-popup/ptr-reveal/route.ts")).toContain("popupCandidatesNeedVisitedEvents(candidates)");
    expect(read("lib/admin/prelaunch-reset/execute.ts")).toContain("invalidatePlatformPopupCatalog();");
  });
});
