/**
 * 어드민 감사 5단계 C 묶음 — 자료 보관·이벤트·공지·약관·포인트·알림 회수
 * (SY6·SY7·PR2·PR4·PR5·PR6·PR8·PT3·NS4 · docs/audit/admin-full-audit-2026-12-03.md §3-4·§3-5·§5-5 · 결정 8).
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { makeStage5cFakeSb, type Row } from "@/lib/admin/__tests__/helpers/stage5c-fake-sb";

const state = vi.hoisted(() => ({ sb: null as unknown, revalidated: [] as unknown[][], audits: [] as Row[] }));

vi.mock("next/cache", async (orig) => ({
  ...(await orig<object>()),
  revalidateTag: (...a: unknown[]) => {
    state.revalidated.push(a);
  },
}));
vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: async () => ({ ok: true, userId: "admin-1" }),
}));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb }),
  requireSuperAdmin: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb }),
  requireAdminApiActor: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb }),
  gateAdminActorPermission: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb }),
}));
vi.mock("@/lib/admin/require-admin-permission-in-scope", () => ({
  requireAdminPermissionInScope: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb, via: "key" }),
  gateAdminActorPermissionInScope: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb, via: "key" }),
}));
vi.mock("@/lib/admin/ads-console/server/ads-scope-guard", () => ({
  readAdsScopeFromRequest: () => ({ ok: true, scope: null }),
  guardPlatformEventScope: async () => null,
  platformEventHasScopeSignal: async () => true,
  PLATFORM_EVENT_SCOPE_DISTRIBUTION_REQUIRED: "scope_distribution_required",
}));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => state.sb }));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({
  appendAdminRouteAudit: async (_sb: unknown, _req: unknown, input: Row) => {
    state.audits.push(input);
  },
}));
vi.mock("@/lib/audit/append-audit-log", () => ({
  appendAuditLog: async (_sb: unknown, input: Row) => {
    state.audits.push(input);
  },
}));

function req(url: string, method: string, body?: unknown) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

beforeEach(() => {
  state.revalidated = [];
  state.audits = [];
});

describe("SY6 — 자료 보관 기한", () => {
  it("묶음 기한 = 항목 중 가장 이른 기한 · 남은 날 · 기한 지남 · 기한 순 정렬", async () => {
    const m = await import("@/lib/finance/archive/archive-retention-view");
    const now = Date.parse("2026-12-03T04:00:00.000Z"); // 12-03 12:00 PHT
    const base = { source_schema: "public", reason: "r", created_at: "", original_created_on: "", stored_bytes: 1, raw_bytes: 1, row_count: 1 };
    const items = [
      { ...base, id: "a1", label: "B-묶음", source_table: "t1", keep_original_until: "2026-12-30", keep_archive_until: "2027-06-30", original_dropped_at: null },
      { ...base, id: "a2", label: "B-묶음", source_table: "t2", keep_original_until: "2026-12-10", keep_archive_until: "2027-03-01", original_dropped_at: null },
      { ...base, id: "b1", label: "A-묶음", source_table: "t3", keep_original_until: "2026-11-01", keep_archive_until: "2026-12-01", original_dropped_at: "2026-11-02T00:00:00Z" },
    ];
    const groups = m.buildArchiveGroups(items, now);
    expect(groups.map((g) => g.label)).toEqual(["A-묶음", "B-묶음"]);
    const b = groups[1]!;
    expect(b.keepOriginalUntil).toBe("2026-12-10");
    expect(b.keepArchiveUntil).toBe("2027-03-01");
    expect(b.daysLeft).toBe(7);
    expect(b.expired).toBe(false);
    const a = groups[0]!;
    expect(a.deadline).toBe("2026-12-01");
    expect(a.expired).toBe(true);
    expect(m.archiveDaysLeft("2026-12-03", now)).toBe(0);
  });

  it("화면이 첫 항목 값(items[0]) 대신 묶음 계산을 쓴다 (구조 확인)", () => {
    const src = read("components/finance/AdminFinanceArchiveView.tsx");
    expect(src).not.toContain("g.items[0]?.keep_original_until");
    expect(src).toContain("buildArchiveGroups");
  });
});

describe("SY7 — 보관본 CSV 내려받기 감사 기록", () => {
  it("CSV 전체 내려받기에 감사 기록을 남긴다", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const fake = makeStage5cFakeSb(
      {},
      {
        rpc: () => ({
          data: { ok: true, id, label: "L", source_table: "tbl", row_count: 1, columns: ["a"], rows: [{ a: 1 }] },
          error: null,
        }),
      }
    );
    state.sb = fake.sb;
    const { GET } = await import("@/app/api/admin/finance/archive/[id]/route");
    const res = await GET(req(`/api/admin/finance/archive/${id}?format=csv`, "GET"), params({ id }));
    expect(res.status).toBe(200);
    expect(state.audits.some((a) => a.action === "finance_archive.csv_download" && a.targetId === id)).toBe(true);
  });
});

describe("PR2 — 이벤트 PATCH", () => {
  const T0 = "2026-12-03T01:00:00.000Z";
  let fake: ReturnType<typeof makeStage5cFakeSb>;
  beforeEach(() => {
    fake = makeStage5cFakeSb({
      platform_events: [
        { id: "ev-1", title: "이벤트", status: "unpublished", published_at: "2026-11-01T00:00:00Z", archived_at: "2026-11-20T00:00:00Z", updated_at: T0 },
        { id: "ev-2", title: "게시중", status: "published", published_at: "2026-11-01T00:00:00Z", archived_at: null, updated_at: T0 },
      ],
    });
    state.sb = fake.sb;
  });

  it("status 로 게시 상태로 바꾸는 것은 400 — 보관 이벤트가 사유 없이 재게시되지 않는다", async () => {
    const { PATCH } = await import("@/app/api/admin/platform-events/[eventId]/route");
    const res = await PATCH(req("/api/admin/platform-events/ev-1", "PATCH", { title: "이벤트", status: "published" }), params({ eventId: "ev-1" }));
    expect(res.status).toBe(400);
    expect(fake.tables.platform_events[0].status).toBe("unpublished");
    expect(fake.tables.platform_events[0].archived_at).not.toBeNull();
  });

  it("상태가 그대로면 published_at·archived_at 를 바꾸지 않는다", async () => {
    const { PATCH } = await import("@/app/api/admin/platform-events/[eventId]/route");
    const res = await PATCH(
      req("/api/admin/platform-events/ev-2", "PATCH", { title: "새 제목", status: "published", expectedUpdatedAt: T0 }),
      params({ eventId: "ev-2" })
    );
    expect(res.status).toBe(200);
    const ev = fake.tables.platform_events[1];
    expect(ev.title).toBe("새 제목");
    expect(ev.published_at).toBe("2026-11-01T00:00:00Z");
  });

  it("expectedUpdatedAt 이 다르면 409 — 덮어쓰지 않는다", async () => {
    const { PATCH } = await import("@/app/api/admin/platform-events/[eventId]/route");
    const res = await PATCH(
      req("/api/admin/platform-events/ev-2", "PATCH", { title: "덮어쓰기", expectedUpdatedAt: "2026-12-01T00:00:00.000Z" }),
      params({ eventId: "ev-2" })
    );
    expect(res.status).toBe(409);
    expect(fake.tables.platform_events[1].title).toBe("게시중");
  });

  it("편집 화면은 status 대신 lifecycle action 을 보내고 판을 보낸다 (구조 확인)", () => {
    const src = read("components/admin/platform-events/AdminPlatformEventEditorClient.tsx");
    expect(src).not.toContain("status: nextStatus ?? draft.status");
    expect(src).toContain("expectedUpdatedAt");
    expect(src).toContain('save("unpublish")');
  });
});

describe("PR4 — 사장님 이벤트 신청 승인·반려 이전 상태 조건", () => {
  it("반려 직전에 다른 관리자가 상태를 바꿨으면 409 — 덮어쓰지 않는다", async () => {
    const fake = makeStage5cFakeSb(
      { platform_event_owner_requests: [{ id: "req-1", store_id: "s1", request_status: "submitted", title: "t" }] },
      {
        beforeWrite: (table, mode, tables) => {
          if (table === "platform_event_owner_requests" && mode === "update") tables[table][0].request_status = "approved";
        },
      }
    );
    const { adminActOnOwnerEventPromoRequest } = await import("@/lib/platform-event-owner-requests/admin-review");
    const r = await adminActOnOwnerEventPromoRequest(fake.sb, { adminUserId: "a", requestId: "req-1", action: "reject", reason: "사유" });
    expect(r.ok).toBe(false);
    expect((r as { httpStatus?: number }).httpStatus).toBe(409);
    expect(fake.tables.platform_event_owner_requests[0].request_status).toBe("approved");
    const upd = fake.calls.find((c) => c.mode === "update");
    expect(upd?.filters).toContain("eq:request_status=submitted");
  });

  it("승인 직전에 반려됐으면 409 · 만든 초안 이벤트를 지운다", async () => {
    const fake = makeStage5cFakeSb(
      { platform_event_owner_requests: [{ id: "req-2", store_id: "s1", request_status: "submitted", title: "t" }], platform_events: [] },
      {
        beforeWrite: (table, mode, tables) => {
          if (table === "platform_event_owner_requests" && mode === "update") tables[table][0].request_status = "rejected";
        },
      }
    );
    const { adminApproveOwnerEventPromoRequest } = await import("@/lib/platform-event-owner-requests/admin-review");
    const r = await adminApproveOwnerEventPromoRequest(fake.sb, { adminUserId: "a", requestId: "req-2" });
    expect(r.ok).toBe(false);
    expect((r as { httpStatus?: number }).httpStatus).toBe(409);
    expect(fake.tables.platform_events).toHaveLength(0);
  });
});

describe("PR5 — 공지 저장·숨김·삭제 뒤 홈 캐시 즉시 만료", () => {
  it("PATCH(숨김) 뒤 revalidateTag(home-layout)", async () => {
    const fake = makeStage5cFakeSb({ app_notices: [{ id: "n1", title: "공지", body: "b", audience: "member", content_type: "notice" }] });
    state.sb = fake.sb;
    const { PATCH } = await import("@/app/api/admin/app-notices/[id]/route");
    const res = await PATCH(req("/api/admin/app-notices/n1", "PATCH", { is_active: false }), params({ id: "n1" }));
    expect(res.status).toBe(200);
    expect(state.revalidated.some((a) => a[0] === "home-layout")).toBe(true);
  });

  it("새 공지 만들기(POST) 뒤에도 만료 (구조 확인)", () => {
    expect(read("app/api/admin/app-notices/route.ts")).toContain("revalidateTag(HOME_LAYOUT_SERVER_CACHE_TAG");
  });
});

describe("PR6 — 동의 정책 화면은 실제 선택값(게시 때 고른 개정 유형)을 보인다", () => {
  it("현재 게시 이용약관·개인정보의 판(언어 무관 버전 번호)과 개정 유형을 고른다", async () => {
    const m = await import("@/lib/legal/consent-policy-current");
    const now = Date.parse("2026-12-03T00:00:00Z");
    const doc = (o: Row) => ({ id: String(o.id), kind: "terms", locale: "ko", title: "", body: "", status: "published", effective_at: null, published_at: null, created_at: "", updated_at: "", ...o });
    const rows = m.resolveCurrentConsentRequirements(
      [
        doc({ id: "1", version: "v1", consent_requirement: "reconsent", effective_at: "2026-10-01T00:00:00Z" }),
        doc({ id: "2", version: "v2", consent_requirement: "notice", effective_at: "2026-11-01T00:00:00Z" }),
        doc({ id: "3", version: "v3", consent_requirement: "reconsent", effective_at: "2027-01-01T00:00:00Z" }),
        doc({ id: "4", kind: "privacy", version: "p1", consent_requirement: "reconsent" }),
        doc({ id: "5", kind: "terms", locale: "en", version: "e9", consent_requirement: "reconsent", effective_at: "2026-11-30T00:00:00Z" }),
      ] as never,
      now
    );
    // 마무리 R3 — 판정은 언어 무관 버전 번호: 시행 지난 en e9(재동의)가 지금 판이자 다시 동의 기준
    expect(rows.terms).toEqual({ version: "e9", consentRequirement: "reconsent", reconsentVersion: "e9" });
    expect(rows.privacy).toEqual({ version: "p1", consentRequirement: "reconsent", reconsentVersion: "p1" });
  });

  it("화면이 고정 문구 대신 위 값을 그린다 (구조 확인)", () => {
    const src = read("components/admin/app/AdminConsentPolicyPage.tsx");
    expect(src).toContain("resolveCurrentConsentRequirements");
    expect(src).not.toContain('reconsent: "admin_consent_v3_reconsent_new_version"');
  });
});

describe("PR8 — 이벤트 목록 ?domain → 새로 만들기 · 편집 기본값", () => {
  it("새로 만들기 주소에 domain 을 붙이고, 편집 기본값을 정한다", async () => {
    const m = await import("@/lib/platform-events/admin-event-domain-default");
    expect(m.platformEventNewHref("trade")).toBe("/admin/platform-events/new?domain=trade");
    expect(m.platformEventNewHref("")).toBe("/admin/platform-events/new");
    expect(m.platformEventDomainDefaults("community").bannerPlacement).toBe("COMMUNITY_HOME");
    expect(m.platformEventDomainDefaults("trade").bannerPlacement).toBe("TRADE_HOME");
    expect(m.platformEventDomainDefaults("delivery").ctaType).toBe("store");
  });
  it("목록·새 화면·편집 화면 연결 (구조 확인)", () => {
    expect(read("components/admin/platform-events/AdminPlatformEventsListClient.tsx")).toContain("platformEventNewHref");
    expect(read("app/admin/platform-events/new/page.tsx")).toContain("defaultDomain");
    expect(read("components/admin/platform-events/AdminPlatformEventEditorClient.tsx")).toContain("platformEventDomainDefaults");
  });
});

describe("PT3 — 확률 적립 규칙이 지급 금액에 쓰이지 않음을 표시 (설계 「수동 지급 전용」과 충돌 — 수동 지급도 계산에 안 씀)", () => {
  it("표에 수동 지급 전용 안내 키가 있고 ko·en 문구가 있다", async () => {
    expect(read("components/admin/point-policies/PointProbabilityRuleTable.tsx")).toContain("admin_points_policy_prob_manual_only");
    const { translate } = await import("@/lib/i18n/messages");
    expect(translate("ko", "admin_points_policy_prob_manual_only" as never)).not.toBe("admin_points_policy_prob_manual_only");
    expect(translate("en", "admin_points_policy_prob_manual_only" as never)).not.toBe("admin_points_policy_prob_manual_only");
  });
});

describe("NS4 — 잘못 보낸 알림 회원 알림함에서 회수 (결정 8)", () => {
  const CAMPAIGN = "22222222-2222-4222-8222-222222222222";
  const seed = () => ({
    admin_notification_campaigns: [{ id: CAMPAIGN, title: "오발송", service_domain: null }],
    notification_campaign_deliveries: [
      { id: "d1", campaign_id: CAMPAIGN, user_id: "u1", channel: "in_app", status: "sent", notification_event_id: "e1" },
      { id: "d2", campaign_id: CAMPAIGN, user_id: "u2", channel: "in_app", status: "sent", notification_event_id: "e2" },
      { id: "d3", campaign_id: CAMPAIGN, user_id: "u3", channel: "push", status: "sent", notification_event_id: "e3" },
    ],
  });

  it("사유가 없으면 400", async () => {
    state.sb = makeStage5cFakeSb(seed()).sb;
    const { POST } = await import("@/app/api/admin/notification-campaigns/[campaignId]/recall-inbox/route");
    const res = await POST(req(`/x`, "POST", {}), params({ campaignId: CAMPAIGN }));
    expect(res.status).toBe(400);
  });

  it("DB 열·함수가 없는 예전 DB 면 503 — 아무것도 쓰지 않는다", async () => {
    const fake = makeStage5cFakeSb(seed());
    state.sb = fake.sb;
    const { POST } = await import("@/app/api/admin/notification-campaigns/[campaignId]/recall-inbox/route");
    const res = await POST(req(`/x`, "POST", { reason: "잘못 보냄" }), params({ campaignId: CAMPAIGN }));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error?: string }).error).toBe("notification_recall_unavailable");
    expect(state.audits).toHaveLength(0);
  });

  it("알림함으로 간 행(in_app)만 회수 함수에 넘기고 사유·건수를 감사 기록에 남긴다", async () => {
    const fake = makeStage5cFakeSb(seed(), {
      rpc: (fn, args) =>
        fn === "admin_recall_notification_events" ? { data: (args.p_ids as string[]).length, error: null } : undefined,
    });
    state.sb = fake.sb;
    const { POST } = await import("@/app/api/admin/notification-campaigns/[campaignId]/recall-inbox/route");
    const res = await POST(req(`/x`, "POST", { reason: "잘못 보냄" }), params({ campaignId: CAMPAIGN }));
    expect(res.status).toBe(200);
    const call = fake.rpcCalls.find((c) => c.fn === "admin_recall_notification_events");
    expect([...(call?.args.p_ids as string[])].sort()).toEqual(["e1", "e2"]);
    expect(call?.args.p_reason).toBe("잘못 보냄");
    const audit = state.audits.find((a) => a.action === "notification_campaign.recall_inbox");
    expect(audit?.targetId).toBe(CAMPAIGN);
    expect((audit?.after as Row).reason).toBe("잘못 보냄");
    expect((audit?.after as Row).recalled).toBe(2);
  });

  it("마이그레이션: 열 2개 + 회수 함수(숨김 + 회원 알림함 숨김 표시) · 이름이 마지막 번호보다 뒤", () => {
    const dir = join(process.cwd(), "supabase/migrations");
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const mine = files.find((f) => f.includes("notification_events_admin_recall"));
    expect(mine).toBeTruthy();
    expect(mine! > "20271203150000_admin_action_queue_counts_trade_report_scope.sql").toBe(true);
    const sql = readFileSync(join(dir, mine!), "utf8");
    expect(sql).toMatch(/add column if not exists hidden_at timestamptz/i);
    expect(sql).toMatch(/add column if not exists hidden_reason text/i);
    expect(sql).toContain("admin_recall_notification_events");
    expect(sql).toContain("inbox_dismissed_at");
    expect(sql).toContain("deleted_at");
  });

  it("회원 쪽: 회수 표시가 붙은 행은 알림함·배지 판정에서 빠진다 (기존 숨김 판정 재사용)", async () => {
    const { isInboxDismissedNotificationEvent } = await import("@/lib/notifications/inbox-events-merge");
    expect(
      isInboxDismissedNotificationEvent({
        display_payload: { deleted_at: "2026-12-03T00:00:00.000Z", inbox_dismissed_at: "2026-12-03T00:00:00.000Z", admin_recalled_at: "2026-12-03T00:00:00.000Z" },
      } as never)
    ).toBe(true);
  });

  it("예전 DB 호환: 회원 알림함 조회 코드는 새 열(hidden_at)을 직접 읽지 않는다 (구조 확인)", () => {
    for (const p of [
      "app/api/me/notifications/route.ts",
      "lib/me/fetch-me-notifications-deduped.ts",
      "lib/notifications/inbox-events-merge.ts",
      "lib/notifications/load-bell-explain-unread-events.ts",
    ]) {
      if (existsSync(join(process.cwd(), p))) expect(read(p)).not.toContain("hidden_at");
    }
  });

  it("어드민 화면: 회수 버튼은 쓰기 가드·L3(사유) 확인을 거친다 (구조 확인)", () => {
    const src = read("components/admin/notifications/AdminNotificationCampaignDetailPage.tsx");
    expect(src).toContain("recall-inbox");
    expect(src).toContain("useAdminWriteGuard");
  });
});
