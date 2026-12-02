/**
 * 정보 공유 어드민 5단계 D7 — 커뮤니티 범위 권한 (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-4 D7 · §5-1 원칙 2 · §6 5번).
 * 권한 키 `community`(정보 공유 운영)만 가진 관리자:
 * - 정보 공유(`/admin/community/**`) 화면·쓰기·영역 판정 = 열림 · 공통 화면(정보 공유 밖) = 닫힘
 * - 서버 공통 API 는 범위(scope=community)를 보낼 때만 통과, 범위 없음·다른 범위 = 403 forbidden_permission
 * - 광고 조치는 범위 문맥 안에서만 안쪽 처리기의 `requireAdminPermission` 이 `community` 키를 인정
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";

// ── 관리자 actor 가짜 — 활성 운영자(admin · operator) · 권한 키는 테스트마다 바꾼다
const actorState = vi.hoisted(() => ({ permissions: [] as string[], role: "admin" }));

vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: async () => ({
    ok: true,
    userId: "11111111-1111-4111-8111-111111111111",
    profile: { id: "11111111-1111-4111-8111-111111111111", status: "verified_user" },
    membership: { role: actorState.role, admin_tier: "operator" },
  }),
}));
vi.mock("@/lib/env/runtime", () => ({
  requireSupabaseEnv: () => ({ ok: true, url: "http://localhost", serviceKey: "k" }),
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/admin/admin-user-server", async (orig) => {
  const real = await orig<typeof import("@/lib/admin/admin-user-server")>();
  return { ...real, loadEffectiveStaffPermissions: async () => [...actorState.permissions] };
});
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => ({}) }));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: async () => undefined }));

// ── 광고 조치: 실행 함수 가짜 — 받은 scope 와 실행 중 범위 문맥을 기록
const adsRun = vi.hoisted(() => ({ calls: [] as { scope: unknown; ctxScope: unknown }[] }));
vi.mock("@/lib/admin/ads-console/server/run-ads-console-action", async () => {
  const ctx = await import("@/lib/admin/access/admin-permission-scope-context");
  return {
    adsConsoleNeedsAdsGate: () => true,
    runAdsConsoleAction: async (_req: unknown, c: { scope?: unknown }) => {
      adsRun.calls.push({ scope: c.scope ?? null, ctxScope: ctx.currentAdminPermissionScope() });
      return NextResponse.json({ ok: true, status: "paused" });
    },
  };
});

// ── 고객지원: 문의 읽기·읽음 처리 가짜
const supportState = vi.hoisted(() => ({ domain: "community" as string | null, seenCalls: 0 }));
vi.mock("@/lib/support/support-case-service", async (orig) => {
  const real = await orig<typeof import("@/lib/support/support-case-service")>();
  return {
    ...real,
    getSupportCaseForAdmin: async (_sb: unknown, caseId: string) => ({
      ok: true,
      case: { id: caseId, service_domain: supportState.domain },
    }),
    adminSeenSupportCase: async () => {
      supportState.seenCalls += 1;
      return { ok: true, notificationsRead: 0 };
    },
  };
});

// ── 포인트 충전 처리: 공용 처리기 가짜 (범위 검사 자체는 5단계 B 테스트가 본다)
const chargeState = vi.hoisted(() => ({ patchCalls: 0, getCalls: 0 }));
vi.mock("@/lib/admin/shared-handlers/admin-point-charge-item", () => ({
  handleAdminPointChargeGet: async () => {
    chargeState.getCalls += 1;
    return NextResponse.json({ ok: true });
  },
  handleAdminPointChargePatch: async () => {
    chargeState.patchCalls += 1;
    return NextResponse.json({ ok: true });
  },
}));

// ── 알림 만들기: 입력 해석·만들기 가짜 (예약 발송 = manage 가드 경로)
const campaignState = vi.hoisted(() => ({ serviceDomain: "community" as string | null, created: 0 }));
vi.mock("@/lib/admin/notification-campaigns/campaign-input", () => ({
  parseCampaignWriteInput: () => ({
    ok: true,
    fields: { service_domain: campaignState.serviceDomain, target_type: "community_members", send_mode: "scheduled" },
  }),
}));
vi.mock("@/lib/admin/notification-campaigns/campaign-send-permission", () => ({
  isCampaignCreateSendCausing: () => true,
}));
vi.mock("@/lib/admin/notification-campaigns/campaign-create-service", () => ({
  createAdminNotificationCampaign: async () => {
    campaignState.created += 1;
    return { ok: false, status: 418, error: "stub_stop" };
  },
}));

// ── 이벤트: 범위 판정·쓰기 가짜 (만들기·게시 판정 확인)
const eventState = vi.hoisted(() => ({
  ids: [] as string[],
  matchedIds: [] as string[],
  writes: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/platform-events/admin-event-domain-scope", () => ({
  loadPlatformEventIdsForDomainScope: async () => ({ ok: true, ids: eventState.ids, matchedIds: eventState.matchedIds }),
}));
vi.mock("@/lib/platform-events/board-columns-fallback", async (orig) => {
  const real = await orig<typeof import("@/lib/platform-events/board-columns-fallback")>();
  return {
    ...real,
    writePlatformEventWithBoardFallback: async (payload: Record<string, unknown>) => {
      eventState.writes.push(payload);
      return { data: { id: "ev-1", title: payload.title ?? "t", status: payload.status ?? "draft" }, error: null, boardColumns: true };
    },
  };
});

// ── 알림 캠페인 범위(행 service_domain) 가짜
const campaignScopeState = vi.hoisted(() => ({ scope: null as "community" | null, reads: 0 }));
vi.mock("@/lib/admin/notification-campaigns/campaign-scope-permission", () => ({
  loadCampaignPermissionScope: async () => {
    campaignScopeState.reads += 1;
    return campaignScopeState.scope;
  },
}));

// ── 작성 창 시험 발송: 할당량·샌드박스·발송 가짜
const testSendState = vi.hoisted(() => ({ sent: 0 }));
vi.mock("@/lib/security/rate-limit-presets", () => ({ enforceAdminCampaignTestSendQuota: async () => ({ ok: true }) }));
vi.mock("@/lib/admin/notification-campaigns/campaign-test-send-service", () => ({
  upsertAdminTestSandboxCampaign: async () => ({ ok: true, campaignId: "sandbox-1" }),
  runAdminCampaignTestSend: async () => {
    testSendState.sent += 1;
    return { status: 200, body: { ok: true } };
  },
}));

import {
  parseAdminPermissionScope,
  isCommunityScopeAdminPath,
  scopedPermissionVerdict,
} from "@/lib/admin/access/admin-permission-scope";
import { runWithAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope-context";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { communityAreaAllowed, type CommunityAdminArea } from "@/lib/admin/community-admin/community-admin-permissions";
import { canAccessAdminRoute, canActOnAdminRoute } from "@/lib/admin/access/admin-route-access";
import { resolveAdminRouteActionState, decideAdminPageGate } from "@/lib/admin/access/admin-access-ui";
import { ADMIN_PERMISSION_KEYS, ADMIN_PERMISSION_KEY_SET } from "@/lib/types/admin-staff";
import { ADMIN_PERMISSION_GROUPS } from "@/lib/admin-users/admin-permissions";

const CASE_ID = "22222222-2222-4222-8222-222222222222";
const SHOWN = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  actorState.permissions = [];
  actorState.role = "admin";
  adsRun.calls = [];
  supportState.domain = "community";
  supportState.seenCalls = 0;
  chargeState.patchCalls = 0;
  chargeState.getCalls = 0;
  campaignState.serviceDomain = "community";
  campaignState.created = 0;
  eventState.ids = [];
  eventState.matchedIds = [];
  eventState.writes = [];
  testSendState.sent = 0;
  campaignScopeState.scope = null;
  campaignScopeState.reads = 0;
});

describe("D7 권한 키", () => {
  it("`community` 키가 정식 키 목록·관리자 권한 화면 그룹에 있다", () => {
    expect(ADMIN_PERMISSION_KEYS).toContain("community");
    expect(ADMIN_PERMISSION_KEY_SET.has("community")).toBe(true);
    expect(ADMIN_PERMISSION_GROUPS.flatMap((g) => g.keys)).toContain("community");
  });

  it("범위 읽기 · 정보 공유 경로 판정", () => {
    expect(parseAdminPermissionScope("community")).toBe("community");
    expect(parseAdminPermissionScope("trade")).toBeNull();
    expect(parseAdminPermissionScope(undefined)).toBeNull();
    expect(isCommunityScopeAdminPath("/admin/community")).toBe(true);
    expect(isCommunityScopeAdminPath("/admin/community/ads?x=1")).toBe(true);
    expect(isCommunityScopeAdminPath("/admin/community-reports")).toBe(false);
    expect(isCommunityScopeAdminPath("/admin/support")).toBe(false);
  });

  it("scopedPermissionVerdict — 원래 키 · community+범위 · 범위 없음 · 다른 범위", () => {
    expect(scopedPermissionVerdict({ isSuperAdmin: false, permissions: ["ads"] }, "ads", null)).toBe("key");
    expect(scopedPermissionVerdict({ isSuperAdmin: true, permissions: [] }, "ads", null)).toBe("key");
    expect(scopedPermissionVerdict({ isSuperAdmin: false, permissions: ["community"] }, "ads", "community")).toBe(
      "community_scope"
    );
    expect(scopedPermissionVerdict({ isSuperAdmin: false, permissions: ["community"] }, "ads", null)).toBeNull();
    expect(
      scopedPermissionVerdict({ isSuperAdmin: false, permissions: ["community"] }, "ads", parseAdminPermissionScope("trade"))
    ).toBeNull();
    expect(scopedPermissionVerdict({ isSuperAdmin: false, permissions: ["boards"] }, "ads", "community")).toBeNull();
  });
});

describe("D7 서버 판정 requireAdminPermissionInScope", () => {
  it("원래 키 → via key", async () => {
    actorState.permissions = ["support"];
    const r = await requireAdminPermissionInScope("support", null);
    expect(r.ok && r.via).toBe("key");
  });

  it("community 키 + 범위 community → via community_scope", async () => {
    actorState.permissions = ["community"];
    const r = await requireAdminPermissionInScope("support", "community");
    expect(r.ok && r.via).toBe("community_scope");
  });

  it("community 키 + 범위 없음 → 403 forbidden_permission", async () => {
    actorState.permissions = ["community"];
    const r = await requireAdminPermissionInScope("support", null);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.response.status).toBe(403);
      expect(await r.response.json()).toMatchObject({ error: "forbidden_permission", permission: "support" });
    }
  });

  it("community 키 + 다른 범위 → 403", async () => {
    actorState.permissions = ["community"];
    const r = await requireAdminPermissionInScope("point", parseAdminPermissionScope("trade"));
    expect(r.ok).toBe(false);
  });

  it("requireAdminPermission — 범위 문맥 안에서만 community 키 인정", async () => {
    actorState.permissions = ["community"];
    expect((await requireAdminPermission("ads")).ok).toBe(false);
    const inside = await runWithAdminPermissionScope("community", () => requireAdminPermission("ads"));
    expect(inside.ok).toBe(true);
    const noScope = await runWithAdminPermissionScope(null, () => requireAdminPermission("ads"));
    expect(noScope.ok).toBe(false);
    // 문맥이 끝나면 다시 닫힌다
    expect((await requireAdminPermission("ads")).ok).toBe(false);
  });
});

describe("D7 정보 공유 영역 판정", () => {
  const AREAS: CommunityAdminArea[] = ["content", "moderation", "promotion", "points", "read", "moim"];
  it("community 키는 모든 영역을 연다", () => {
    for (const a of AREAS) expect(communityAreaAllowed(["community"], a)).toBe(true);
  });
  it("키 없음은 닫힘 · 기존 키 매핑 유지", () => {
    for (const a of AREAS) expect(communityAreaAllowed([], a)).toBe(false);
    expect(communityAreaAllowed(["boards"], "content")).toBe(true);
    expect(communityAreaAllowed(["boards"], "moderation")).toBe(false);
  });
});

describe("D7 접근표 — community 키만 가진 관리자", () => {
  const actor = { role: "admin", permissions: ["community"], accountSuspended: false };
  it("정보 공유 화면은 열림", () => {
    for (const href of [
      "/admin/community",
      "/admin/community/posts",
      "/admin/community/reports",
      "/admin/community/support",
      "/admin/community/appeals",
      "/admin/community/point-charges",
      "/admin/community/point-policies",
      "/admin/community/points",
      "/admin/community/ads",
      "/admin/community/events",
      "/admin/community/notifications",
      "/admin/community/moims",
      "/admin/community/members",
    ]) {
      expect(canAccessAdminRoute(href, actor), href).toBe(true);
      expect(decideAdminPageGate({ href, actor, actorLoading: false }), href).toBe("allow");
    }
    expect(canActOnAdminRoute("/admin/community/points", actor)).toBe(true);
    expect(canActOnAdminRoute("/admin/community/promotions", actor)).toBe(true);
  });

  it("공통 화면(정보 공유 밖)은 닫힘 — 열람 키 화면은 열람, 조회 전원 화면은 쓰기", () => {
    for (const href of ["/admin/support", "/admin/point-charges", "/admin/point-policies", "/admin/users", "/admin/trade/support"]) {
      expect(canAccessAdminRoute(href, actor), href).toBe(false);
    }
    for (const href of ["/admin/advertising/ads", "/admin/platform-events", "/admin/notifications", "/admin/trade/points"]) {
      expect(canActOnAdminRoute(href, actor), href).toBe(false);
    }
    expect(isCommunityScopeAdminPath("/admin/community-reports")).toBe(false);
  });

  it("정보 공유 화면 안 공통 부품(원본 주소 판정) — 범위가 있을 때만 쓰기 허용", () => {
    expect(canActOnAdminRoute("/admin/platform-events", actor)).toBe(false);
    expect(canActOnAdminRoute("/admin/platform-events", actor, "community")).toBe(true);
    expect(resolveAdminRouteActionState({ href: "/admin/notifications", actor, actorLoading: false }).allowed).toBe(false);
    expect(
      resolveAdminRouteActionState({ href: "/admin/notifications", actor, actorLoading: false, scope: "community" }).allowed
    ).toBe(true);
    expect(
      resolveAdminRouteActionState({ href: "/admin/advertising/ads", actor, actorLoading: false, scope: "community" }).allowed
    ).toBe(true);
  });

  it("정지된 운영자 · 키 없는 운영자는 범위로도 열리지 않는다", () => {
    expect(canAccessAdminRoute("/admin/community/support", { ...actor, accountSuspended: true })).toBe(false);
    expect(canAccessAdminRoute("/admin/community/support", { role: "admin", permissions: [] })).toBe(false);
    expect(canActOnAdminRoute("/admin/platform-events", { role: "admin", permissions: [] }, "community")).toBe(false);
  });
});

describe("D7 공통 API — community 키 관리자는 범위에서만 통과", () => {
  const post = (url: string, body: unknown, method = "POST") =>
    new NextRequest(url, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

  it("광고 조치: scope=community 면 통과(범위 문맥 안에서 실행) · 범위 없으면 403", async () => {
    actorState.permissions = ["community"];
    const { POST } = await import("@/app/api/admin/ads-console/action/route");
    const ok = await POST(
      post("http://localhost/api/admin/ads-console/action", {
        kind: "feed_admin",
        id: "abc",
        action: "pause",
        payload: {},
        scope: "community",
      })
    );
    expect(ok.status).toBe(200);
    expect(adsRun.calls).toEqual([{ scope: "community", ctxScope: "community" }]);

    const denied = await POST(
      post("http://localhost/api/admin/ads-console/action", { kind: "feed_admin", id: "abc", action: "pause", payload: {} })
    );
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: "forbidden_permission" });
    expect(adsRun.calls).toHaveLength(1);
  });

  it("광고 조치: ads 키 관리자는 범위 없이도 예전처럼 통과(문맥 없음)", async () => {
    actorState.permissions = ["ads"];
    const { POST } = await import("@/app/api/admin/ads-console/action/route");
    const ok = await POST(
      post("http://localhost/api/admin/ads-console/action", { kind: "feed_admin", id: "abc", action: "pause", payload: {} })
    );
    expect(ok.status).toBe(200);
    expect(adsRun.calls).toEqual([{ scope: null, ctxScope: null }]);
  });

  it("고객지원 처리(PATCH): scope=community + 정보 공유 문의 = 통과 · 범위 밖 문의 = 403 out_of_scope · 범위 없음 = 403", async () => {
    actorState.permissions = ["community"];
    const { PATCH } = await import("@/app/api/admin/support/cases/[caseId]/route");
    const ctx = { params: Promise.resolve({ caseId: CASE_ID }) };
    const body = { action: "seen", shownMessageIds: [SHOWN] };

    const ok = await PATCH(post(`http://localhost/api/admin/support/cases/${CASE_ID}?scope=community`, body, "PATCH"), ctx);
    expect(ok.status).toBe(200);
    expect(supportState.seenCalls).toBe(1);

    supportState.domain = "trade";
    const out = await PATCH(post(`http://localhost/api/admin/support/cases/${CASE_ID}?scope=community`, body, "PATCH"), ctx);
    expect(out.status).toBe(403);
    expect(await out.json()).toMatchObject({ error: "out_of_scope" });

    supportState.domain = "community";
    const noScope = await PATCH(post(`http://localhost/api/admin/support/cases/${CASE_ID}`, body, "PATCH"), ctx);
    expect(noScope.status).toBe(403);
    expect(await noScope.json()).toMatchObject({ error: "forbidden_permission" });
    expect(supportState.seenCalls).toBe(1);
  });

  it("고객지원 조회(GET): community 키로 통과하면 범위 밖 문의는 403", async () => {
    actorState.permissions = ["community"];
    const { GET } = await import("@/app/api/admin/support/cases/[caseId]/route");
    const ctx = { params: Promise.resolve({ caseId: CASE_ID }) };
    supportState.domain = "trade";
    const out = await GET(new NextRequest(`http://localhost/api/admin/support/cases/${CASE_ID}?scope=community`), ctx);
    expect(out.status).toBe(403);
    expect(await out.json()).toMatchObject({ error: "out_of_scope" });
    const noScope = await GET(new NextRequest(`http://localhost/api/admin/support/cases/${CASE_ID}`), ctx);
    expect(noScope.status).toBe(403);
    expect(await noScope.json()).toMatchObject({ error: "forbidden_permission" });
  });

  it("포인트 충전 한 건: ?scope=community 또는 몸통 scope 면 통과 · 범위 없으면 403", async () => {
    actorState.permissions = ["community"];
    const { GET, PATCH } = await import("@/app/api/admin/point-charges/[id]/route");
    const ctx = { params: Promise.resolve({ id: "req-1" }) };

    expect((await GET(new NextRequest("http://localhost/api/admin/point-charges/req-1?scope=community"), ctx)).status).toBe(200);
    expect((await GET(new NextRequest("http://localhost/api/admin/point-charges/req-1"), ctx)).status).toBe(403);
    expect(
      (await PATCH(post("http://localhost/api/admin/point-charges/req-1", { action: "approve", scope: "community" }, "PATCH"), ctx))
        .status
    ).toBe(200);
    const denied = await PATCH(post("http://localhost/api/admin/point-charges/req-1", { action: "approve" }, "PATCH"), ctx);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: "forbidden_permission", permission: "point" });
    expect(chargeState).toMatchObject({ getCalls: 1, patchCalls: 1 });
  });

  it("알림 만들기(예약 발송): 정보 공유 알림이면 통과 · 공통 알림이면 403 manage", async () => {
    actorState.permissions = ["community"];
    const { POST } = await import("@/app/api/admin/notification-campaigns/route");
    const ok = await POST(post("http://localhost/api/admin/notification-campaigns", { title: "t" }));
    // 권한을 통과해 만들기까지 갔다(만들기 가짜가 418 로 멈춤)
    expect(ok.status).toBe(418);
    expect(campaignState.created).toBe(1);

    campaignState.serviceDomain = null;
    const denied = await POST(post("http://localhost/api/admin/notification-campaigns", { title: "t" }));
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: "forbidden_permission", permission: "manage" });
    expect(campaignState.created).toBe(1);
  });
});

describe("D7 정리 — 이벤트 만들기·게시 · 작성 창 시험 발송", () => {
  const post = (url: string, body: unknown, method = "POST") =>
    new NextRequest(url, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

  it("이벤트 만들기: community 키 + scope=community = 초안으로만 만든다(게시 요청이어도) · 범위 없으면 403", async () => {
    actorState.permissions = ["community"];
    const { POST } = await import("@/app/api/admin/platform-events/route");
    const ok = await POST(post("http://localhost/api/admin/platform-events", { title: "행사", status: "published", scope: "community" }));
    expect(ok.status).toBe(200);
    expect(eventState.writes).toHaveLength(1);
    expect(eventState.writes[0]).toMatchObject({ status: "draft", published_at: null });

    const denied = await POST(post("http://localhost/api/admin/platform-events", { title: "행사" }));
    expect(denied.status).toBe(403);
    expect(eventState.writes).toHaveLength(1);
  });

  it("이벤트 만들기: ads 키는 예전처럼 게시 상태로 만들 수 있다", async () => {
    actorState.permissions = ["ads"];
    const { POST } = await import("@/app/api/admin/platform-events/route");
    const ok = await POST(post("http://localhost/api/admin/platform-events", { title: "행사", status: "published" }));
    expect(ok.status).toBe(200);
    expect(eventState.writes[0]).toMatchObject({ status: "published" });
  });

  it("이벤트 게시: community 키는 정보 공유 노출 신호가 있어야 한다 (전체 노출 = 403 scope_distribution_required)", async () => {
    actorState.permissions = ["community"];
    const { PATCH } = await import("@/app/api/admin/platform-events/[eventId]/route");
    const ctx = { params: Promise.resolve({ eventId: "ev-1" }) };
    eventState.ids = ["ev-1"]; // 신호 없음 = 전체 노출 → 범위판 목록에는 보임
    const blocked = await PATCH(
      post("http://localhost/api/admin/platform-events/ev-1", { action: "publish", reason: "시작", scope: "community" }, "PATCH"),
      ctx
    );
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ error: "scope_distribution_required" });
    expect(eventState.writes).toHaveLength(0);

    eventState.matchedIds = ["ev-1"]; // 정보 공유 배너 저장 뒤
    const ok = await PATCH(
      post("http://localhost/api/admin/platform-events/ev-1", { action: "publish", reason: "시작", scope: "community" }, "PATCH"),
      ctx
    );
    expect(ok.status).toBe(200);
    expect(eventState.writes[0]).toMatchObject({ status: "published" });

    // 제목만 고치는 수정은 신호 없이도 된다 (게시 아님)
    eventState.matchedIds = [];
    const edit = await PATCH(post("http://localhost/api/admin/platform-events/ev-1", { title: "새 제목", scope: "community" }, "PATCH"), ctx);
    expect(edit.status).toBe(200);
  });

  it("이벤트 사진 올리기: community 키는 ?scope=community 일 때만", async () => {
    actorState.permissions = ["community"];
    const { POST } = await import("@/app/api/admin/platform-events/upload-image/route");
    const noScope = await POST(new NextRequest("http://localhost/api/admin/platform-events/upload-image", { method: "POST" }));
    expect(noScope.status).toBe(403);
    const scoped = await POST(new NextRequest("http://localhost/api/admin/platform-events/upload-image?scope=community", { method: "POST" }));
    // 권한은 통과 — 몸통(파일)이 없어 그 뒤 검사에서 멈춘다
    expect(scoped.status).not.toBe(403);
  });

  it("작성 창 시험 발송: community 키는 본인에게만 · 다른 회원 포함이면 403 manage", async () => {
    actorState.permissions = ["community"];
    campaignState.serviceDomain = "community";
    const { POST } = await import("@/app/api/admin/notification-campaigns/test-send/route");
    const self = await POST(
      post("http://localhost/api/admin/notification-campaigns/test-send", { title: "t", user_ids: ["11111111-1111-4111-8111-111111111111"] })
    );
    expect(self.status).toBe(200);
    const others = await POST(
      post("http://localhost/api/admin/notification-campaigns/test-send", {
        title: "t",
        user_ids: ["11111111-1111-4111-8111-111111111111", "44444444-4444-4444-8444-444444444444"],
      })
    );
    expect(others.status).toBe(403);
    expect(await others.json()).toMatchObject({ error: "forbidden_permission", permission: "manage" });
    expect(testSendState.sent).toBe(1);
  });

  it("다시 보내기: 정보 공유 알림이면 community 키 통과 · 공통 알림이면 403 manage · 원래 키는 범위 조회 없음", async () => {
    const { POST } = await import("@/app/api/admin/notification-campaigns/[campaignId]/resend/route");
    const ctx = { params: Promise.resolve({ campaignId: "c-1" }) };
    actorState.permissions = ["community"];
    campaignScopeState.scope = null;
    const denied = await POST(post("http://localhost/api/admin/notification-campaigns/c-1/resend", {}), ctx);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: "forbidden_permission", permission: "manage" });

    campaignScopeState.scope = "community";
    // 권한 통과 — 그 뒤 가짜 DB(빈 객체)에서 멈춘다(= 403 이 아님)
    await expect(POST(post("http://localhost/api/admin/notification-campaigns/c-1/resend", {}), ctx)).rejects.toThrow();

    actorState.permissions = ["manage"];
    campaignScopeState.reads = 0;
    await expect(POST(post("http://localhost/api/admin/notification-campaigns/c-1/resend", {}), ctx)).rejects.toThrow();
    expect(campaignScopeState.reads).toBe(0);
  });
});
