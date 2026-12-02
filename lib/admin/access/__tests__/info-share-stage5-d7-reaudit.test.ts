/**
 * 정보 공유 어드민 5단계 D7 — 독립 재감사 결함 (2026-12-02):
 * 1) 광고 수정: 범위판 저장이 팝업·당겨서 새로고침 노출 위치를 범위 밖으로 바꾸지 못함
 * 2) 이벤트: 쓰기 범위 = 켜진 정보 공유 노출 신호(+ 신호 없는 미게시 초안) — 신호 없는 게시 이벤트(모든 화면)는 범위 밖,
 *    게시 중 이벤트는 노출 설정 저장 뒤에도 정보 공유 신호가 남아야 함
 * 3) 회원 대상: `community` 키로만 통과하면 대상이 정보 공유 회원이어야 함 (관리자 대상 거부)
 * 9) 알림 「이 글 작성자」 전용 조회 API (가드 · 검색 · 한 글)
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const UID = "11111111-1111-4111-8111-111111111111";
const MEMBER = "22222222-2222-4222-8222-222222222222";
const ADMIN_TARGET = "33333333-3333-4333-8333-333333333333";
const POST_ID = "44444444-4444-4444-8444-444444444444";

const actorState = vi.hoisted(() => ({ permissions: [] as string[], notAdmin: false }));
const auditState = vi.hoisted(() => ({ scoped: true }));

// ── 가짜 DB — 표마다 행 · 조건(eq/in/or)은 모아 두고 결과는 표 함수가 정한다
type Q = { table: string; eqs: [string, unknown][]; ins: [string, unknown[]][]; ors: string[]; head: boolean };
const db = vi.hoisted(() => ({
  handlers: {} as Record<string, (q: Q) => { data?: unknown; count?: number; error?: unknown }>,
  queries: [] as Q[],
  rpcCalls: [] as string[],
}));
function makeSb() {
  return {
    rpc: async (fn: string) => {
      db.rpcCalls.push(fn);
      return { data: { ok: true }, error: null };
    },
    from(table: string) {
      const q: Q = { table, eqs: [], ins: [], ors: [], head: false };
      db.queries.push(q);
      const run = () => Promise.resolve((db.handlers[table] ?? (() => ({ data: [] })))(q));
      const chain: Record<string, unknown> = {
        select: (_c: string, o?: { head?: boolean }) => ((q.head = Boolean(o?.head)), chain),
        eq: (k: string, v: unknown) => (q.eqs.push([k, v]), chain),
        in: (k: string, v: unknown[]) => (q.ins.push([k, v]), chain),
        or: (f: string) => (q.ors.push(f), chain),
        neq: () => chain,
        not: () => chain,
        order: () => chain,
        limit: () => chain,
        ilike: () => chain,
        maybeSingle: () =>
          run().then((r) => ({ ...r, data: Array.isArray(r.data) ? (r.data[0] ?? null) : (r.data ?? null) })),
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => run().then(res, rej),
      };
      return chain;
    },
  };
}
const eqOf = (q: Q, k: string) => q.eqs.find(([key]) => key === k)?.[1];

vi.mock("@/lib/admin/require-admin-api", async () => {
  const { NextResponse: R } = await import("next/server");
  return {
    requireAdminApiUser: async () =>
      actorState.notAdmin
        ? { ok: false, response: R.json({ ok: false, error: "admin_only" }, { status: 403 }) }
        : {
            ok: true,
            userId: UID,
            profile: { id: UID, status: "verified_user" },
            membership: { role: "admin", admin_tier: "operator" },
          },
  };
});
vi.mock("@/lib/env/runtime", () => ({
  requireSupabaseEnv: () => ({ ok: true, url: "http://localhost", serviceKey: "k" }),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => makeSb() }));
vi.mock("@/lib/admin/admin-user-server", async (orig) => {
  const real = await orig<typeof import("@/lib/admin/admin-user-server")>();
  return { ...real, loadEffectiveStaffPermissions: async () => [...actorState.permissions] };
});
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => makeSb() }));
const routeAudits = vi.hoisted(() => ({ rows: [] as { action: string; after?: Record<string, unknown> | null }[] }));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({
  appendAdminRouteAudit: async (_sb: unknown, _req: unknown, input: { action: string; after?: Record<string, unknown> | null }) => {
    routeAudits.rows.push(input);
  },
}));

// 이벤트 목록 판정(신호 없음 = 전체 노출 포함) — 초안 예외 후보 판정에만 쓰인다
const listState = vi.hoisted(() => ({ ids: [] as string[] }));
vi.mock("@/lib/platform-events/admin-event-domain-scope", () => ({
  loadPlatformEventIdsForDomainScope: async () => ({ ok: true, ids: listState.ids, matchedIds: [] }),
}));
const eventWrites = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], distSaves: 0 }));
vi.mock("@/lib/platform-events/board-columns-fallback", async (orig) => {
  const real = await orig<typeof import("@/lib/platform-events/board-columns-fallback")>();
  return {
    ...real,
    writePlatformEventWithBoardFallback: async (payload: Record<string, unknown>) => {
      eventWrites.rows.push(payload);
      return { data: { id: "ev-1", title: "t", status: payload.status ?? "draft" }, error: null, boardColumns: true };
    },
  };
});
vi.mock("@/lib/platform-promotion-distribution/save-event-distribution", async (orig) => {
  const real = await orig<typeof import("@/lib/platform-promotion-distribution/save-event-distribution")>();
  return {
    ...real,
    saveEventDistribution: async () => {
      eventWrites.distSaves += 1;
      return { ok: true, channels: {}, rows: [], pushDispatchCount: 0, bellRecordCount: 0 };
    },
  };
});

// 광고 수정: 원장 행·폼 원본·저장 가짜
const adsEdit = vi.hoisted(() => ({ dispatched: 0, before: ["COMMUNITY"] as string[] }));
vi.mock("@/lib/admin/ads-console/server/load-ads-console", () => ({
  loadAdsConsoleRow: async () => ({ kind: "popup_admin", id: "p1", domain: "community" }),
}));
vi.mock("@/lib/admin/ads-console/action-matrix", async (orig) => {
  const real = await orig<typeof import("@/lib/admin/ads-console/action-matrix")>();
  return { ...real, adsConsoleEditAllowed: () => ({ ok: true }), adsConsoleMatrixInputOf: () => ({}) };
});
vi.mock("@/lib/admin/ads-console/server/update-load", async () => {
  const nk = await import("@/lib/admin/ads-console/new-kinds");
  return {
    loadAdsFormSource: async () => ({
      ok: true,
      source: {
        formKind: "popup",
        preset: nk.adsFormSpotPreset("app_popup"),
        values: { ...nk.emptyAdsFormValues(), name: "팝업", surfaces: adsEdit.before },
      },
    }),
  };
});
vi.mock("@/lib/admin/ads-console/server/update-writers", () => ({ createAdsFormWriters: () => ({}) }));
vi.mock("@/lib/admin/ads-console/server/update-dispatch", () => ({
  dispatchAdsFormCreate: async () => ({ ok: true, id: "x", kind: "popup_admin" }),
  dispatchAdsFormEdit: async () => {
    adsEdit.dispatched += 1;
    return { ok: true };
  },
}));

// 회원 계정 조치·포인트 처리기 가짜 (권한·대상 검사만 본다)
const handlerCalls = vi.hoisted(() => ({ moderation: 0, adjust: 0, balance: 0 }));
vi.mock("@/lib/admin/shared-handlers/admin-member-moderation", () => ({
  handleAdminMemberModerationGet: async () => NextResponse.json({ ok: true }),
  handleAdminMemberModerationPost: async () => {
    handlerCalls.moderation += 1;
    return NextResponse.json({ ok: true });
  },
}));
vi.mock("@/lib/admin/shared-handlers/admin-points-adjust", async (orig) => {
  const real = await orig<typeof import("@/lib/admin/shared-handlers/admin-points-adjust")>();
  return {
    ...real,
    handleAdminPointsAdjustPost: async () => {
      handlerCalls.adjust += 1;
      return NextResponse.json({ ok: true });
    },
    handleAdminPointsBalanceGet: async () => {
      handlerCalls.balance += 1;
      return NextResponse.json({ ok: true, balance: 0 });
    },
  };
});

import { adsPopupSurfacesInScope } from "@/lib/admin/ads-console/action-scope";
import { isCommunityScopeMember } from "@/lib/admin/community-admin/community-scope-member.server";

/** 기본 표 동작: 관리자 멤버십 = ADMIN_TARGET 만 · 정보 공유 흔적 = MEMBER 의 글 1개 */
function baseHandlers() {
  db.handlers = {
    admin_memberships: (q) => ({ data: eqOf(q, "user_id") === ADMIN_TARGET ? [{ id: "m", role: "admin", status: "active" }] : [] }),
    community_posts: (q) => (q.head ? { count: eqOf(q, "user_id") === MEMBER ? 1 : 0 } : { data: [] }),
    community_comments: () => ({ count: 0 }),
    community_reports: () => ({ count: 0 }),
    // 범위판에서 만든 이벤트 표시(만들기 감사 줄) — 기본 있음
    audit_logs: (q) => ({ data: eqOf(q, "after_json->>created_scope") === "community" && auditState.scoped ? [{ id: "a1" }] : [] }),
  };
}

beforeEach(() => {
  actorState.permissions = [];
  actorState.notAdmin = false;
  db.queries = [];
  db.rpcCalls = [];
  auditState.scoped = true;
  routeAudits.rows = [];
  baseHandlers();
  listState.ids = [];
  eventWrites.rows = [];
  eventWrites.distSaves = 0;
  adsEdit.dispatched = 0;
  adsEdit.before = ["COMMUNITY"];
  handlerCalls.moderation = 0;
  handlerCalls.adjust = 0;
  handlerCalls.balance = 0;
});

const json = (url: string, body: unknown, method = "POST") =>
  new NextRequest(url, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

describe("재감사 1 — 광고 수정: 범위판 저장 뒤 노출 위치도 정보 공유여야", () => {
  it("규칙: 비어 있지 않고 전부 COMMUNITY·MOIM", () => {
    expect(adsPopupSurfacesInScope(["COMMUNITY", "moim"], "community")).toBe(true);
    expect(adsPopupSurfacesInScope(["COMMUNITY", "GLOBAL"], "community")).toBe(false);
    expect(adsPopupSurfacesInScope([], "community")).toBe(false);
    expect(adsPopupSurfacesInScope(["GLOBAL"], null)).toBe(true);
  });

  it("정보 공유 팝업을 GLOBAL 로 바꿔 저장 → 403 out_of_scope · 저장 안 함 / MOIM 추가는 저장", async () => {
    actorState.permissions = ["community"];
    const { POST } = await import("@/app/api/admin/ads-console/update/route");
    const nk = await import("@/lib/admin/ads-console/new-kinds");
    const body = (surfaces: string[]) => ({
      mode: "edit",
      kind: "popup_admin",
      id: "p1",
      revision: "r1",
      reason: "수정",
      scope: "community",
      values: { ...nk.emptyAdsFormValues(), name: "팝업", surfaces },
    });
    const out = await POST(json("http://localhost/api/admin/ads-console/update", body(["GLOBAL"])));
    expect(out.status).toBe(403);
    expect(await out.json()).toMatchObject({ error: "out_of_scope" });
    expect(adsEdit.dispatched).toBe(0);

    const ok = await POST(json("http://localhost/api/admin/ads-console/update", body(["COMMUNITY", "MOIM"])));
    expect(ok.status).toBe(200);
    expect(adsEdit.dispatched).toBe(1);
  });
});

describe("재감사 2 — 이벤트 쓰기 범위 = 켜진 정보 공유 신호", () => {
  const eventRow = (status: string, published_at: string | null) => ({
    data: [{ id: "ev-1", title: "t", status, published_at, starts_at: null, ends_at: null }],
  });

  it("우회 1: 신호 없는 게시 이벤트(모든 화면)는 범위판 수정 403 out_of_scope", async () => {
    actorState.permissions = ["community"];
    listState.ids = ["ev-1"]; // 목록 판정에서는 전체 노출로 보인다
    db.handlers.platform_promotion_distributions = () => ({ data: [] });
    db.handlers.platform_events = () => eventRow("published", "2026-12-01T00:00:00Z");
    const { PATCH } = await import("@/app/api/admin/platform-events/[eventId]/route");
    const res = await PATCH(json("http://localhost/api/admin/platform-events/ev-1", { title: "바꿈", scope: "community" }, "PATCH"), {
      params: Promise.resolve({ eventId: "ev-1" }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "out_of_scope" });
    expect(eventWrites.rows).toHaveLength(0);
  });

  it("범위판 만들기는 만들기 감사 줄에 created_scope=community 표시를 남긴다 · 공통 만들기는 표시 없음", async () => {
    actorState.permissions = ["community"];
    const { POST } = await import("@/app/api/admin/platform-events/route");
    expect((await POST(json("http://localhost/api/admin/platform-events", { title: "행사", scope: "community" }))).status).toBe(200);
    actorState.permissions = ["ads"];
    expect((await POST(json("http://localhost/api/admin/platform-events", { title: "공통 행사" }))).status).toBe(200);
    const creates = routeAudits.rows.filter((r) => r.action === "platform_event.create");
    expect(creates[0]?.after).toMatchObject({ created_scope: "community", status: "draft" });
    expect(creates[1]?.after?.created_scope).toBeUndefined();
  });

  it("다른 관리자가 공통 화면에서 만든 신호 없는 초안 → 범위판 수정·노출 설정 403 out_of_scope", async () => {
    actorState.permissions = ["community"];
    auditState.scoped = false;
    listState.ids = ["ev-1"];
    db.handlers.platform_events = () => eventRow("draft", null);
    db.handlers.platform_promotion_distributions = () => ({ data: [] });
    const { PATCH } = await import("@/app/api/admin/platform-events/[eventId]/route");
    const ctx = { params: Promise.resolve({ eventId: "ev-1" }) };
    const res = await PATCH(json("http://localhost/api/admin/platform-events/ev-1", { title: "가져감", scope: "community" }, "PATCH"), ctx);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "out_of_scope" });
    const { PUT } = await import("@/app/api/admin/platform-events/[eventId]/distribution/route");
    const put = await PUT(
      json("http://localhost/api/admin/platform-events/ev-1/distribution", { onlyChannels: ["push"], toggles: { push: true }, scope: "community" }, "PUT"),
      ctx
    );
    expect(put.status).toBe(403);
    expect(eventWrites.rows).toHaveLength(0);
    expect(eventWrites.distSaves).toBe(0);
  });

  it("범위판에서 만든 신호 없는 미게시 초안은 수정 가능 · 게시는 켜진 정보 공유 배너가 있어야", async () => {
    actorState.permissions = ["community"];
    listState.ids = ["ev-1"];
    db.handlers.platform_events = () => eventRow("draft", null);
    db.handlers.platform_promotion_distributions = () => ({ data: [] });
    const { PATCH } = await import("@/app/api/admin/platform-events/[eventId]/route");
    const ctx = { params: Promise.resolve({ eventId: "ev-1" }) };
    const edit = await PATCH(json("http://localhost/api/admin/platform-events/ev-1", { title: "새 제목", scope: "community" }, "PATCH"), ctx);
    expect(edit.status).toBe(200);
    const blocked = await PATCH(
      json("http://localhost/api/admin/platform-events/ev-1", { action: "publish", reason: "시작", scope: "community" }, "PATCH"),
      ctx
    );
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ error: "scope_distribution_required" });

    // 꺼진 정보 공유 배너는 신호가 아니다
    db.handlers.platform_promotion_distributions = () => ({
      data: [{ channel: "banner", enabled: false, config: { domain: "community" } }],
    });
    expect(
      (await PATCH(json("http://localhost/api/admin/platform-events/ev-1", { action: "publish", reason: "시작", scope: "community" }, "PATCH"), ctx))
        .status
    ).toBe(403);

    db.handlers.platform_promotion_distributions = () => ({
      data: [{ channel: "banner", enabled: true, config: { domain: "community" } }],
    });
    const ok = await PATCH(
      json("http://localhost/api/admin/platform-events/ev-1", { action: "publish", reason: "시작", scope: "community" }, "PATCH"),
      ctx
    );
    expect(ok.status).toBe(200);
  });

  it("GLOBAL 이 섞인 팝업 연결은 정보 공유 신호가 아니다 · COMMUNITY·MOIM 팝업은 신호", async () => {
    actorState.permissions = ["community"];
    db.handlers.platform_events = () => eventRow("published", "2026-12-01T00:00:00Z");
    db.handlers.platform_promotion_distributions = () => ({
      data: [{ channel: "popup", enabled: true, channel_ref_type: "platform_popup_campaign", channel_ref_id: "pc-1" }],
    });
    db.handlers.platform_popup_campaign_surfaces = () => ({
      data: [
        { campaign_id: "pc-1", surface: "COMMUNITY" },
        { campaign_id: "pc-1", surface: "GLOBAL" },
      ],
    });
    const { PATCH } = await import("@/app/api/admin/platform-events/[eventId]/route");
    const ctx = { params: Promise.resolve({ eventId: "ev-1" }) };
    expect(
      (await PATCH(json("http://localhost/api/admin/platform-events/ev-1", { title: "x", scope: "community" }, "PATCH"), ctx)).status
    ).toBe(403);
    db.handlers.platform_popup_campaign_surfaces = () => ({
      data: [
        { campaign_id: "pc-1", surface: "COMMUNITY" },
        { campaign_id: "pc-1", surface: "MOIM" },
      ],
    });
    expect(
      (await PATCH(json("http://localhost/api/admin/platform-events/ev-1", { title: "x", scope: "community" }, "PATCH"), ctx)).status
    ).toBe(200);
  });

  it("우회 2: 게시 중 이벤트의 정보 공유 배너를 끄는 노출 설정 저장 → 403 scope_distribution_required · 저장 안 함", async () => {
    actorState.permissions = ["community"];
    db.handlers.platform_events = () => eventRow("published", "2026-12-01T00:00:00Z");
    db.handlers.platform_promotion_distributions = () => ({
      data: [{ channel: "banner", enabled: true, config: { domain: "community" } }],
    });
    const { PUT } = await import("@/app/api/admin/platform-events/[eventId]/distribution/route");
    const ctx = { params: Promise.resolve({ eventId: "ev-1" }) };
    const off = await PUT(
      json(
        "http://localhost/api/admin/platform-events/ev-1/distribution",
        { onlyChannels: ["banner"], toggles: { banner: false }, banner: { domain: "community" }, scope: "community" },
        "PUT"
      ),
      ctx
    );
    expect(off.status).toBe(403);
    expect(await off.json()).toMatchObject({ error: "scope_distribution_required" });
    expect(eventWrites.distSaves).toBe(0);

    const keep = await PUT(
      json(
        "http://localhost/api/admin/platform-events/ev-1/distribution",
        {
          onlyChannels: ["banner"],
          toggles: { banner: true },
          banner: { domain: "community", placement: "COMMUNITY_HOME" },
          scope: "community",
        },
        "PUT"
      ),
      ctx
    );
    expect(keep.status).not.toBe(403);
    expect(eventWrites.distSaves).toBe(1);
  });

  it("Push 발송은 초안 예외 없이 켜진 정보 공유 신호가 있어야", async () => {
    actorState.permissions = ["community"];
    listState.ids = ["ev-1"];
    db.handlers.platform_events = () => eventRow("draft", null);
    db.handlers.platform_promotion_distributions = () => ({ data: [] });
    const { POST } = await import("@/app/api/admin/platform-events/[eventId]/distribution/push/send/route");
    const res = await POST(new NextRequest("http://localhost/api/admin/platform-events/ev-1/distribution/push/send?scope=community", { method: "POST" }), {
      params: Promise.resolve({ eventId: "ev-1" }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "out_of_scope" });
  });
});

describe("재감사 3 — community 키 회원 대상 = 정보 공유 회원만", () => {
  it("판정: 글·댓글·신고를 낸 회원만 — 제재·경고·신고당함은 회원 자격이 아니다 (관리자가 만들 수 있어서)", async () => {
    const sb = (await import("@/lib/supabase/try-supabase-server")).tryCreateSupabaseServiceClient() as never;
    const OTHER = "55555555-5555-4555-8555-555555555555";
    expect(await isCommunityScopeMember(sb, MEMBER)).toBe(true);
    expect(await isCommunityScopeMember(sb, OTHER)).toBe(false);
    db.handlers.community_reports = (q) => ({ count: eqOf(q, "reporter_id") === OTHER ? 1 : 0 });
    expect(await isCommunityScopeMember(sb, OTHER)).toBe(true);
    expect(db.queries.some((q) => q.table === "sanctions")).toBe(false);
    db.handlers.community_comments = () => ({ error: { message: "boom" } });
    expect(await isCommunityScopeMember(sb, MEMBER)).toBeNull();
  });

  it("외부 글 가져오기 시스템 계정은 글이 있어도 대상이 아니다 — 403 forbidden_system_target · 확인 실패 503", async () => {
    const sb = (await import("@/lib/supabase/try-supabase-server")).tryCreateSupabaseServiceClient() as never;
    const { guardCommunityScopeMemberTarget } = await import("@/lib/admin/community-admin/community-scope-member.server");
    db.handlers.community_import_principal = (q) => ({ count: eqOf(q, "user_id") === MEMBER ? 1 : 0 });
    const blocked = await guardCommunityScopeMemberTarget(sb, MEMBER);
    expect(blocked?.status).toBe(403);
    expect(await blocked?.json()).toMatchObject({ error: "forbidden_system_target" });
    db.handlers.community_import_principal = () => ({ count: 0 });
    expect(await guardCommunityScopeMemberTarget(sb, MEMBER)).toBeNull();
    db.handlers.community_import_principal = () => ({ error: { message: "boom" } });
    expect((await guardCommunityScopeMemberTarget(sb, MEMBER))?.status).toBe(503);
  });

  it("공격 재현: 비회원에게 경고를 걸어 회원 자격을 만들고 탈퇴 → 경고 단계에서 403 out_of_scope · 탈퇴도 403", async () => {
    actorState.permissions = ["community"];
    const STRANGER = "55555555-5555-4555-8555-555555555555";
    const { POST: warn } = await import("@/app/api/admin/community/restrictions/route");
    const warned = await warn(json("http://localhost/api/admin/community/restrictions", { userId: STRANGER, kind: "warning", reason: "경고 사유" }));
    expect(warned.status).toBe(403);
    expect(await warned.json()).toMatchObject({ error: "out_of_scope", failedUserIds: [STRANGER] });
    expect(db.rpcCalls).toEqual([]);

    const { POST: withdraw } = await import("@/app/api/admin/users/[id]/delete/route");
    const res = await withdraw(json(`http://localhost/api/admin/users/${STRANGER}/delete`, { mode: "withdraw", reason: "탈퇴 사유", scope: "community" }), {
      params: Promise.resolve({ id: STRANGER }),
    });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "out_of_scope" });
  });

  it("여러 명 제재: 비회원 행만 out_of_scope 실패(기존 묶음 결과 모양) · 제재 함수 호출 없음", async () => {
    actorState.permissions = ["community"];
    const A = "55555555-5555-4555-8555-555555555555";
    const B = "66666666-6666-4666-8666-666666666666";
    const { POST } = await import("@/app/api/admin/community/restrictions/route");
    const res = await POST(json("http://localhost/api/admin/community/restrictions", { userIds: [A, B], kind: "warning", reason: "경고 사유" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      bulk: true,
      applied: 0,
      failed: 2,
      results: [
        { userId: A, ok: false, error: "out_of_scope" },
        { userId: B, ok: false, error: "out_of_scope" },
      ],
    });
    expect(db.rpcCalls).toEqual([]);
  });

  it("신고 처리 + 제재 함께: 회원 신고 대상이 비회원이면 403 · reports 키는 검사 없음", async () => {
    const STRANGER = "55555555-5555-4555-8555-555555555555";
    db.handlers.community_reports = (q) =>
      q.head ? { count: 0 } : { data: [{ target_type: "user", target_id: STRANGER }] };
    const { POST } = await import("@/app/api/admin/community-reports/[id]/decision/route");
    const body = { expectedStatus: "open", decision: "resolved", reason: "처리 사유", sanction: { kind: "warning" } };
    actorState.permissions = ["community"];
    const res = await POST(json("http://localhost/api/admin/community-reports/r1/decision", body), { params: Promise.resolve({ id: "r1" }) });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "out_of_scope", failedUserIds: [STRANGER] });
    expect(db.rpcCalls).toEqual([]);

    actorState.permissions = ["reports"];
    await POST(json("http://localhost/api/admin/community-reports/r1/decision", body), { params: Promise.resolve({ id: "r1" }) }).catch(() => null);
    expect(db.rpcCalls).toContain("admin_community_report_decide");
  });

  it("계정 조치: 정보 공유 회원 = 통과 · 아닌 회원 = 403 out_of_scope · 관리자 = 403 · users 키는 검사 없음", async () => {
    actorState.permissions = ["community"];
    const { POST } = await import("@/app/api/admin/users/[id]/moderation/route");
    const call = (id: string) =>
      POST(json(`http://localhost/api/admin/users/${id}/moderation`, { action: "suspend", reason: "r", scope: "community" }), {
        params: Promise.resolve({ id }),
      });
    expect((await call(MEMBER)).status).toBe(200);
    const stranger = await call("55555555-5555-4555-8555-555555555555");
    expect(stranger.status).toBe(403);
    expect(await stranger.json()).toMatchObject({ error: "out_of_scope" });
    const admin = await call(ADMIN_TARGET);
    expect(admin.status).toBe(403);
    expect(await admin.json()).toMatchObject({ error: "forbidden_admin_target" });
    expect(handlerCalls.moderation).toBe(1);

    actorState.permissions = ["users"];
    expect((await call("55555555-5555-4555-8555-555555555555")).status).toBe(200);
  });

  it("포인트 지급·회수·잔액: 정보 공유 회원만", async () => {
    actorState.permissions = ["community"];
    const { POST, GET } = await import("@/app/api/admin/points/adjust/route");
    const stranger = await POST(
      json("http://localhost/api/admin/points/adjust", { op: "credit", userId: "55555555-5555-4555-8555-555555555555", amount: 10, serviceDomain: "community" })
    );
    expect(stranger.status).toBe(403);
    expect((await POST(json("http://localhost/api/admin/points/adjust", { op: "credit", userId: MEMBER, amount: 10, serviceDomain: "community" }))).status).toBe(200);
    expect(
      (await GET(new NextRequest(`http://localhost/api/admin/points/adjust?userId=55555555-5555-4555-8555-555555555555&serviceDomain=community`))).status
    ).toBe(403);
    expect((await GET(new NextRequest(`http://localhost/api/admin/points/adjust?userId=${MEMBER}&serviceDomain=community`))).status).toBe(200);
    expect(handlerCalls).toMatchObject({ adjust: 1, balance: 1 });
  });

  it("기기·알림 이력: 정보 공유 회원만", async () => {
    actorState.permissions = ["community"];
    db.handlers.user_devices = () => ({ data: [] });
    db.handlers.notification_deliveries = () => ({ data: [] });
    const { GET } = await import("@/app/api/admin/push/devices/route");
    expect((await GET(new NextRequest("http://localhost/api/admin/push/devices?userId=55555555-5555-4555-8555-555555555555&scope=community"))).status).toBe(403);
    expect((await GET(new NextRequest(`http://localhost/api/admin/push/devices?userId=${ADMIN_TARGET}&scope=community`))).status).toBe(403);
    expect((await GET(new NextRequest(`http://localhost/api/admin/push/devices?userId=${MEMBER}&scope=community`))).status).toBe(200);
  });
});

describe("재감사 9 — GET /api/admin/notification-campaigns/author-posts", () => {
  it("관리자 아님 → 가드 응답 그대로", async () => {
    actorState.notAdmin = true;
    const { GET } = await import("@/app/api/admin/notification-campaigns/author-posts/route");
    expect((await GET(new NextRequest("http://localhost/api/admin/notification-campaigns/author-posts?q=a"))).status).toBe(403);
  });

  it("?q= → 회원 글 제목 검색 결과 + 작성자 이름 (본문 없음)", async () => {
    db.handlers.community_posts = () => ({ data: [{ id: POST_ID, title: "공지 아님", user_id: MEMBER }] });
    db.handlers.profiles = () => ({ data: [{ id: MEMBER, nickname: "회원A", username: "a" }] });
    const { GET } = await import("@/app/api/admin/notification-campaigns/author-posts/route");
    const res = await GET(new NextRequest("http://localhost/api/admin/notification-campaigns/author-posts?q=공지&limit=5"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      posts: [{ id: POST_ID, title: "공지 아님", user_id: MEMBER, origin_kind: "member", author_label: "회원A" }],
    });
    const postQuery = db.queries.find((q) => q.table === "community_posts");
    expect(postQuery && eqOf(postQuery, "origin_kind")).toBe("member");
  });

  it("?postId= → 회원 글이면 그 글 · 운영 글이면 400 author_post_no_member_author", async () => {
    db.handlers.community_posts = () => ({ data: [{ id: POST_ID, user_id: MEMBER, origin_kind: "member", status: "active", title: "글" }] });
    db.handlers.profiles = () => ({ data: [{ id: MEMBER, nickname: null, username: "user-a" }] });
    const { GET } = await import("@/app/api/admin/notification-campaigns/author-posts/route");
    const ok = await GET(new NextRequest(`http://localhost/api/admin/notification-campaigns/author-posts?postId=${POST_ID}`));
    expect(await ok.json()).toEqual({
      ok: true,
      post: { id: POST_ID, title: "글", user_id: MEMBER, origin_kind: "member", author_label: "user-a" },
    });
    db.handlers.community_posts = () => ({ data: [{ id: POST_ID, user_id: UID, origin_kind: "admin", status: "active", title: "공지" }] });
    const bad = await GET(new NextRequest(`http://localhost/api/admin/notification-campaigns/author-posts?postId=${POST_ID}`));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: "author_post_no_member_author" });
  });
});
