/**
 * 조치 API 보내는 곳 (구현자 Y · 2026-12-01) — 실제 `dispatchAdsConsoleAction` 을 부르고, 기존 처리기(라우트)에 무엇이 가는지 본다.
 * - 수정 요청(피드 회원 신청·운영 팝업·당겨서 새로고침) = 반려 + 사유 앞 「수정 요청:」 (피드 = 회원 수정 요청 알림)
 * - 홈 배너 = 홈 구성 저장(읽은 판 번호) · 409 는 그대로 돌려줌(다시 덮어쓰지 않음)
 * - 이벤트 배너(상단) = 이벤트 배포 저장(배너 채널만) + 광고 이력
 * - 인트로 종료 = 소재 상태 ended
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const calls = vi.hoisted(() => ({
  workspace: [] as Record<string, unknown>[],
  popupTransition: [] as Record<string, unknown>[],
  homePut: [] as Record<string, unknown>[],
  distPut: [] as Array<{ eventId: string; body: Record<string, unknown> }>,
  intro: [] as Record<string, unknown>[],
  audits: [] as Record<string, unknown>[],
  homeStatus: 200,
}));

const json = async (r: Request) => (await r.json()) as Record<string, unknown>;

vi.mock("@/app/api/admin/advertising-workspace/action/route", () => ({
  POST: vi.fn(async (r: Request) => {
    calls.workspace.push(await json(r));
    return NextResponse.json({ ok: true });
  }),
}));
vi.mock("@/app/api/admin/platform-popup-campaigns/[campaignId]/transition/route", () => ({
  POST: vi.fn(async (r: Request) => {
    calls.popupTransition.push(await json(r));
    return NextResponse.json({ ok: true });
  }),
}));
vi.mock("@/app/api/admin/platform-popup-campaigns/[campaignId]/copy/route", () => ({ POST: vi.fn() }));
vi.mock("@/app/api/admin/banners/[id]/route", () => ({ PATCH: vi.fn() }));
vi.mock("@/app/api/admin/launch-intro/pool/[creativeId]/route", () => ({
  PATCH: vi.fn(async (r: Request) => {
    calls.intro.push(await json(r));
    return NextResponse.json({ ok: true });
  }),
}));
vi.mock("@/app/api/admin/home-layout/route", () => ({
  PUT: vi.fn(async (r: Request) => {
    calls.homePut.push(await json(r));
    return calls.homeStatus === 409
      ? NextResponse.json({ ok: false, error: "stale_revision" }, { status: 409 })
      : NextResponse.json({ ok: true });
  }),
}));
vi.mock("@/app/api/admin/platform-events/[eventId]/distribution/route", () => ({
  PUT: vi.fn(async (r: Request, ctx: { params: Promise<{ eventId: string }> }) => {
    calls.distPut.push({ eventId: (await ctx.params).eventId, body: await json(r) });
    return NextResponse.json({ ok: true });
  }),
}));
vi.mock("@/lib/admin/ads-delete/admin-ad-delete-server", () => ({ handleAdminAdDelete: vi.fn(), handleAdminAdUndelete: vi.fn() }));
vi.mock("@/lib/admin/ads-console/server/extra-delete", () => ({ handleAdsConsoleExtraDelete: vi.fn() }));
vi.mock("@/lib/admin/ads-console/server/start-operator-feed-ad", () => ({ startOperatorFeedAdCampaign: vi.fn() }));
vi.mock("@/lib/ads/sanctions/sanction-end", () => ({ sanctionEndAd: vi.fn() }));
vi.mock("@/lib/ads/sanctions/owner-popup-end", () => ({ adminEndOwnerPopupWithRefund: vi.fn() }));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: vi.fn(async () => ({ ok: true, actor: { userId: "admin-1" } })),
}));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({
  appendAdminRouteAudit: vi.fn(async (_sb: unknown, _req: unknown, input: Record<string, unknown>) => {
    calls.audits.push(input);
  }),
}));
vi.mock("@/lib/home/load-home-layout-server", async () => {
  const c = await import("@/lib/home/home-layout-contract");
  const cfg = c.cloneHomeLayout(c.DEFAULT_HOME_LAYOUT);
  const base = cfg.banners[0]!;
  cfg.banners = [
    { ...base, id: "hb-1", visible: true, startsAt: "", endsAt: "" },
    { ...base, id: "hb-2", visible: false, startsAt: "", endsAt: "" },
  ];
  return { loadHomeLayoutFromStore: vi.fn(async () => ({ source: "db", config: cfg, revision: "2026-12-01T00:00:00.000Z" })) };
});
vi.mock("@/lib/platform-promotion-distribution/repository", () => ({
  listDistributionsForEvent: vi.fn(async () => [
    { id: "d-popup", channel: "popup", enabled: true, config: { title: "p" } },
    { id: "d-banner", channel: "banner", enabled: true, config: { presentation: "HERO_BANNER", imageUrl: "x" } },
    { id: "d-push", channel: "push", enabled: false, config: { title: "push" } },
  ]),
  distributionsToToggles: vi.fn((rows: Array<{ channel: string; enabled: boolean }>) => {
    const t: Record<string, boolean> = { popup: false, banner: false, push: false, bell: false };
    for (const r of rows) if (r.enabled) t[r.channel] = true;
    return t;
  }),
}));

import { dispatchAdsConsoleAction } from "@/lib/admin/ads-console/server/dispatch-ads-console-action";

const EVENT = "22222222-2222-4222-8222-222222222222";
const DIST = "33333333-3333-4333-8333-333333333333";

function fakeSb() {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({
      data: {
        id: DIST,
        content_type: "platform_event",
        content_id: EVENT,
        channel: "banner",
        enabled: true,
        config: { presentation: "HERO_BANNER", imageUrl: "x" },
      },
      error: null,
    }),
  };
  return { from: () => chain } as never;
}

function row(kind: string, id: string, over: Record<string, unknown> = {}) {
  return {
    kind,
    id,
    family: null,
    status: "live",
    advertiserClass: kind === "feed_member" ? "member" : "operator",
    advertiserId: null,
    linkedCampaignId: null,
    linkedRequestId: null,
    at: "2026-12-01T00:00:00.000Z",
    ...over,
  } as never;
}

const req = () => new NextRequest("http://x/api/admin/ads-console/action", { method: "POST", body: "{}" });
const run = (r: never, action: string, payload: Record<string, unknown> = {}) =>
  dispatchAdsConsoleAction(req(), { sb: fakeSb(), adminUserId: "admin-1", row: r, action: action as never, payload });

beforeEach(() => {
  calls.workspace.length = 0;
  calls.popupTransition.length = 0;
  calls.homePut.length = 0;
  calls.distPut.length = 0;
  calls.intro.length = 0;
  calls.audits.length = 0;
  calls.homeStatus = 200;
});

describe("수정 요청 = 반려 + 「수정 요청:」", () => {
  it("피드 배너 회원 신청 → 공통 조치 반려 · 사유 앞 「수정 요청:」 · 알림 종류 changes_requested", async () => {
    const res = await run(row("feed_member", "req-1", { status: "pending" }), "request_changes", { reason: "그림을 바꿔 주세요", lang: "ko" });
    expect(res.status).toBe(200);
    expect(calls.workspace).toHaveLength(1);
    expect(calls.workspace[0]).toMatchObject({
      family: "feed_banner",
      entityId: "req-1",
      action: "reject",
      reason: "수정 요청: 그림을 바꿔 주세요",
      noticeKind: "changes_requested",
    });
  });

  it("운영 팝업·당겨서 새로고침 → 캠페인 반려 전환 · 사유 앞 「수정 요청:」", async () => {
    for (const kind of ["popup_admin", "ptr"]) {
      calls.popupTransition.length = 0;
      await run(row(kind, "pop-1", { status: "pending" }), "request_changes", { reason: "문구 수정", lang: "en" });
      expect(calls.popupTransition[0], kind).toEqual({
        action: "transition",
        nextStatus: "rejected",
        nextApproval: "rejected",
        reason: "Changes requested: 문구 수정",
      });
    }
  });

  it("사유가 없으면 400 · 처리기를 부르지 않음", async () => {
    const res = await run(row("feed_member", "req-1", { status: "pending" }), "request_changes", { reason: "" });
    expect(res.status).toBe(400);
    expect(calls.workspace).toHaveLength(0);
  });

  it("DIPICK 배너 수정 요청은 예전처럼 공통 조치의 진짜 수정 요청", async () => {
    await run(row("delivery_banner", "c-1", { status: "pending", advertiserClass: "store" }), "request_changes", { reason: "그림 교체" });
    expect(calls.workspace[0]).toMatchObject({ family: "delivery_banner", action: "request_changes", reason: "그림 교체" });
    expect(calls.workspace[0]).not.toHaveProperty("noticeKind");
  });
});

describe("홈 배너 — 홈 구성 저장(읽은 판 번호로만)", () => {
  it("일시중지 = 그 배너만 숨김 · expectedRevision = 읽은 판", async () => {
    const res = await run(row("home_banner", "hb-1"), "pause", { reason: "잠시 내림" });
    expect(res.status).toBe(200);
    const body = calls.homePut[0] as { config: { banners: Array<{ id: string; visible: boolean }> }; expectedRevision: string };
    expect(body.expectedRevision).toBe("2026-12-01T00:00:00.000Z");
    expect(body.config.banners.map((b) => [b.id, b.visible])).toEqual([
      ["hb-1", false],
      ["hb-2", false],
    ]);
  });
  it("재개 = 보임 · 종료 = 끝 시각 지금", async () => {
    await run(row("home_banner", "hb-2", { status: "paused" }), "resume", { reason: "다시 올림" });
    expect((calls.homePut[0] as { config: { banners: Array<{ visible: boolean }> } }).config.banners[1]!.visible).toBe(true);
    await run(row("home_banner", "hb-1"), "end", { reason: "끝냄" });
    const ended = (calls.homePut[1] as { config: { banners: Array<{ endsAt: string }> } }).config.banners[0]!;
    expect(Date.parse(ended.endsAt)).toBeGreaterThan(Date.now() - 60_000);
  });
  it("다른 사람이 먼저 저장(409) → 409 그대로 · 다시 저장하지 않음", async () => {
    calls.homeStatus = 409;
    const res = await run(row("home_banner", "hb-1"), "pause", { reason: "잠시 내림" });
    expect(res.status).toBe(409);
    expect(calls.homePut).toHaveLength(1);
  });
});

describe("이벤트 배너(상단) — 이벤트 배포 저장 (배너 채널만) + 광고 이력", () => {
  it("일시중지 = 배너 끄기 · 다른 채널 켜짐·설정 그대로 · onlyChannels banner · 이력 ad:event_hero", async () => {
    const res = await run(row("event_hero", DIST), "pause", { reason: "잠시 내림" });
    expect(res.status).toBe(200);
    expect(calls.distPut[0]!.eventId).toBe(EVENT);
    expect(calls.distPut[0]!.body).toMatchObject({
      toggles: { popup: true, banner: false, push: false, bell: false },
      popup: { title: "p" },
      push: { title: "push" },
      banner: { presentation: "HERO_BANNER", imageUrl: "x" },
      onlyChannels: ["banner"],
    });
    expect(calls.audits[0]).toMatchObject({ targetType: "ad:event_hero", targetId: DIST, action: "event_hero.pause" });
  });
  it("종료 = 끄기 + 끝 시각 기록", async () => {
    await run(row("event_hero", DIST), "end", { reason: "끝냄" });
    const b = calls.distPut[0]!.body as { toggles: { banner: boolean }; banner: { endAt: string } };
    expect(b.toggles.banner).toBe(false);
    expect(typeof b.banner.endAt).toBe("string");
  });
});

describe("인트로 종료 = 소재 상태 ended", () => {
  it("PATCH status ended · 판 번호 = 행 시각", async () => {
    await run(row("intro", "11111111-1111-4111-8111-111111111111"), "end", { reason: "끝냄" });
    expect(calls.intro[0]).toEqual({ status: "ended", expectedUpdatedAt: "2026-12-01T00:00:00.000Z" });
  });
});
