import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 2026-12-05 재감사 D4·D8 — 이벤트 히어로 배너 공유 기억 · 허브 묶음 겹친 기억 제거.
 * - 두 위치를 배포 표 1번 + 이벤트 표 1번으로 읽고, 다음 바뀌는 시각(게시 이벤트의 앞으로 올 시작·종료)을 함께 돌려준다
 * - 공유 값: 같은 서버 두 번째는 DB 0 · 시작/종료 시각이 지났거나 받은 지 300초 넘은 값은 쓰지 않고 다시 읽음 · 실패는 기억 안 함
 * - 허브 묶음은 이미 공유 기억이 있는 항목을 바깥 기억으로 감싸지 않는다(Next 가 안쪽 기억을 건너뜀)
 * - 저장 지점이 기억을 지운다(소스 검사)
 */
const h = vi.hoisted(() => ({
  broken: false,
  store: new Map<string, unknown>(),
  revalidated: [] as string[],
  dist: [] as Record<string, unknown>[],
  events: [] as Record<string, unknown>[],
  distCalls: 0,
  eventCalls: 0,
  distError: false,
}));

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  unstable_cache: (fn: () => Promise<unknown>, keyParts: string[]) => async () => {
    if (h.broken) throw new Error("Invariant: incrementalCache missing in unstable_cache");
    const key = keyParts.join("|");
    if (h.store.has(key)) return h.store.get(key);
    const v = await fn();
    h.store.set(key, v);
    return v;
  },
  revalidateTag: (tag: string) => {
    h.revalidated.push(tag);
    h.store.clear();
  },
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({
  tryCreateSupabaseServiceClient: () => ({
    from: (table: string) => {
      if (table === "platform_promotion_distributions") {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: async () => {
            h.distCalls += 1;
            return h.distError ? { data: null, error: { message: "boom" } } : { data: h.dist, error: null };
          },
        };
        return chain;
      }
      if (table === "platform_events") {
        return {
          select: () => ({
            in: async () => {
              h.eventCalls += 1;
              return { data: h.events, error: null };
            },
          }),
        };
      }
      throw new Error(table);
    },
  }),
}));

import {
  EVENT_HERO_BANNERS_SHARED_TAG,
  loadActiveEventHeroBannersShared,
  resetEventHeroBannersSharedCacheForTests,
} from "@/lib/platform-promotion-distribution/event-hero-banners-shared-cache.server";

const NOW = Date.parse("2026-12-05T12:00:00Z");
const MIN = 60_000;
const iso = (ms: number) => new Date(NOW + ms).toISOString();
const dist = (id: string, placement: string, eventId: string) => ({
  id,
  content_type: "platform_event",
  content_id: eventId,
  channel: "banner",
  enabled: true,
  status: "active",
  channel_ref_type: null,
  channel_ref_id: null,
  created_at: "",
  updated_at: iso(-MIN),
  config: { presentation: "HERO_BANNER", placement, imageUrl: `https://x/${id}.png`, headline: "" },
});

describe("이벤트 히어로 배너 공유 기억", () => {
  beforeEach(() => {
    resetEventHeroBannersSharedCacheForTests();
    h.broken = false;
    h.store.clear();
    h.revalidated = [];
    h.distCalls = 0;
    h.eventCalls = 0;
    h.distError = false;
    h.dist = [dist("t1", "TRADE_HOME", "e1"), dist("c1", "COMMUNITY_HOME", "e2")];
    h.events = [
      { id: "e1", title: "거래", status: "published", starts_at: iso(-60 * MIN), ends_at: iso(30 * MIN) },
      { id: "e2", title: "라운지", status: "published", starts_at: iso(-60 * MIN), ends_at: iso(90 * MIN) },
    ];
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("두 위치를 배포 표 1번 + 이벤트 표 1번으로 · 다음 바뀌는 시각 = 가장 이른 종료", async () => {
    const r = await loadActiveEventHeroBannersShared(NOW);
    expect(r.byPlacement.TRADE_HOME.map((x) => x.distributionId)).toEqual(["t1"]);
    expect(r.byPlacement.COMMUNITY_HOME.map((x) => x.distributionId)).toEqual(["c1"]);
    expect(r.nextChangeAt).toBe(iso(30 * MIN));
    expect([h.distCalls, h.eventCalls]).toEqual([1, 1]);
  });

  it("같은 서버 두 번째(4분 뒤)는 DB 0", async () => {
    await loadActiveEventHeroBannersShared(NOW);
    await loadActiveEventHeroBannersShared(NOW + 4 * MIN);
    expect([h.distCalls, h.eventCalls]).toEqual([1, 1]);
  });

  it("시작 예정 이벤트: 시작 시각이 지나면 옛 값(배너 없음)을 쓰지 않고 다시 읽어 배너가 나온다", async () => {
    h.events[0] = { id: "e1", title: "거래", status: "published", starts_at: iso(2 * MIN), ends_at: iso(60 * MIN) };
    const before = await loadActiveEventHeroBannersShared(NOW);
    expect(before.byPlacement.TRADE_HOME).toEqual([]);
    expect(before.nextChangeAt).toBe(iso(2 * MIN));
    vi.setSystemTime(NOW + 3 * MIN);
    const after = await loadActiveEventHeroBannersShared(NOW + 3 * MIN);
    expect(after.byPlacement.TRADE_HOME.map((x) => x.distributionId)).toEqual(["t1"]);
    expect(h.revalidated).toContain(EVENT_HERO_BANNERS_SHARED_TAG);
  });

  it("받은 지 300초 넘은 공유 값은 쓰지 않는다 (예전 값 계속 주기 막기)", async () => {
    await loadActiveEventHeroBannersShared(NOW);
    h.dist = [];
    const r = await loadActiveEventHeroBannersShared(NOW + 301_000);
    expect(r.byPlacement.TRADE_HOME).toEqual([]);
    expect(h.distCalls).toBe(2);
  });

  it("공유 기억 실패 → 직접 읽음", async () => {
    h.broken = true;
    const r = await loadActiveEventHeroBannersShared(NOW);
    expect(r.byPlacement.TRADE_HOME).toHaveLength(1);
    expect(h.distCalls).toBe(1);
  });

  it("읽기 오류 → 던지고 기억하지 않음 · 다음 요청은 다시 읽음", async () => {
    h.distError = true;
    await expect(loadActiveEventHeroBannersShared(NOW)).rejects.toThrow();
    expect(h.store.size).toBe(0);
    h.distError = false;
    const r = await loadActiveEventHeroBannersShared(NOW);
    expect(r.byPlacement.TRADE_HOME).toHaveLength(1);
  });

  it("초안·비게시 이벤트의 시각은 다음 바뀌는 시각에 넣지 않는다", async () => {
    h.events = [
      { id: "e1", title: "거래", status: "draft", starts_at: iso(5 * MIN), ends_at: iso(10 * MIN) },
      { id: "e2", title: "라운지", status: "published", starts_at: iso(-60 * MIN), ends_at: null },
    ];
    const r = await loadActiveEventHeroBannersShared(NOW);
    expect(r.nextChangeAt).toBeNull();
    expect(r.byPlacement.TRADE_HOME).toEqual([]);
  });
});

describe("소스 검사 — 겹친 기억 없음 · 저장 지점이 지움", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  it("허브 묶음: 동네 소식 설정·배너는 바깥 기억 없이 바로 · 기억은 로그인 방법 1개(태그)", () => {
    const src = read("lib/hub/load-hub-public-config.server.ts");
    expect(src.match(/unstable_cache\(/g)?.length).toBe(1);
    expect(src).toContain("tags: [HUB_LOGIN_METHODS_TAG]");
    expect(src).toContain("settle(getPhilifeShowNeighborOnlyFilterServer())");
    expect(src).toContain("loadActiveEventHeroBannersShared()");
  });
  it("배너 API = 공유 기억", () => {
    expect(read("app/api/platform-events/hero-banners/route.ts")).toContain("loadActiveEventHeroBannersShared()");
  });
  it("저장 지점: 배너 저장 2갈래·이벤트 수정 → 배너 지움 · 소셜 로그인·로그인 설정 → 로그인 방법 지움", () => {
    expect(read("lib/platform-promotion-distribution/repository.ts").match(/invalidateEventHeroBannersSharedCache\(\)/g)?.length).toBe(2);
    expect(read("app/api/admin/platform-events/[eventId]/route.ts")).toContain("invalidateEventHeroBannersSharedCache()");
    expect(read("app/api/admin/auth-providers/route.ts")).toContain("invalidateHubLoginMethodsCache()");
    expect(read("app/api/admin/auth-settings/route.ts")).toContain("invalidateHubLoginMethodsCache()");
  });
  it("DB 함수로 배포 표를 바꾸는 광고 삭제·삭제 취소도 배너 기억을 지운다", () => {
    expect(read("lib/admin/ads-delete/admin-ad-delete-server.ts").match(/invalidateEventHeroBannersSharedCache\(\)/g)?.length).toBe(2);
  });
  it("배포 표·로그인 설정 표에 쓰는 TS 파일 = 위 목록뿐 (새 저장 지점이 생기면 실패 · DB 함수 경로는 위 시험)", () => {
    const out = execSync(
      `grep -rlE 'from\\("(platform_promotion_distributions|auth_providers|auth_login_settings)"\\)' app lib --include=*.ts --include=*.tsx || true`,
      { cwd: process.cwd(), encoding: "utf8" }
    );
    const writers = out
      .split("\n")
      .filter(Boolean)
      .filter((f) => !f.includes("__tests__"))
      .filter((f) => /\.(insert|update|upsert|delete)\(/.test(read(f).replace(/\s+/g, " ").match(/from\("(platform_promotion_distributions|auth_providers|auth_login_settings)"\)[^;]{0,200}/g)?.join(" ") ?? ""));
    expect(writers.sort()).toEqual(
      ["app/api/admin/auth-providers/route.ts", "app/api/admin/auth-settings/route.ts", "lib/platform-promotion-distribution/repository.ts"].sort()
    );
  });
});
