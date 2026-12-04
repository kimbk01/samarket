import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 정보 공유 단독 운영 4단계 (설계 docs/audit/info-share-admin-ssot-audit-2026-12-01.md §4-3 C12·C14·C15 · §5-4 「모임 목록·상세」)
 * - C12 모임 종료(위험 L2): 권한 키 `moim` · 사유 · 409 · 모임장 종료와 같은 `moim_closed` 알림 · 모임 신고 검색
 * - C14 운영 기록 대상: 모임 조치 · 포인트 정책
 * - C15 수동 지급·회수 회원 알림
 */

const { gates, rpc, notifyClosed, after, appendUserNotification } = vi.hoisted(() => ({
  gates: {
    permission: vi.fn(async (_key: string) => ({ ok: true as const, actor: { userId: "admin-1", isSuperAdmin: false }, sb: { tag: "sb" } as unknown })),
    superAdmin: vi.fn(async () => ({ ok: true as const, actor: { userId: "admin-1", isSuperAdmin: true }, sb: { tag: "sb" } as unknown })),
  },
  rpc: {
    moimAdminClose: vi.fn(),
    moimAdminDelete: vi.fn(),
    moimAdminRestore: vi.fn(),
  },
  notifyClosed: vi.fn(async () => undefined),
  after: [] as Promise<unknown>[],
  // 실제 appendUserNotification 반환 = boolean (행이 들어갔는지)
  appendUserNotification: vi.fn(async (): Promise<boolean> => true),
}));

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: (key: string) => gates.permission(key),
  requireSuperAdmin: () => gates.superAdmin(),
  // 정보 공유 5단계 D7: 범위 권한 가드가 원래 키 거부 뒤 `community` 키를 확인할 때 읽는 actor (이 시험 관리자는 `community` 키 없음)
  requireAdminApiActor: async () => ({ ok: true, actor: { userId: "admin-1", permissions: [], isSuperAdmin: false }, sb: {} }),
}));
vi.mock("@/lib/moim/server/moim-rpc.server", () => ({
  moimAdminClose: (...a: unknown[]) => rpc.moimAdminClose(...a),
  moimAdminDelete: (...a: unknown[]) => rpc.moimAdminDelete(...a),
  moimAdminRestore: (...a: unknown[]) => rpc.moimAdminRestore(...a),
}));
vi.mock("@/lib/moim/server/moim-notify.server", () => ({
  moimPaths: { home: (id: string) => `/moim/${id}`, list: () => "/moim" },
  notifyMoimAfterResponse: (work: () => Promise<unknown>) => after.push(work()),
  notifyMoimClosedOrDeleted: (...a: unknown[]) => (notifyClosed as (...x: unknown[]) => Promise<undefined>)(...a),
  notifyMoimMany: vi.fn(async () => ({ failed: 0 })),
}));
vi.mock("@/lib/notifications/append-user-notification", () => ({
  appendUserNotification: (...a: unknown[]) => (appendUserNotification as (...x: unknown[]) => Promise<unknown>)(...a),
}));
vi.mock("@/lib/notifications/notification-user-language", () => ({ loadNotificationUserLanguage: async () => "ko" }));
vi.mock("@/lib/points/user-point-ledger", () => ({ sumUserPointLedger: async () => ({ ok: true, sum: 1000 }) }));
vi.mock("@/lib/admin/community-admin/community-admin-audit", () => ({ appendCommunityAdminAudit: vi.fn(async () => ({ ok: true })) }));

import { POST as lifecyclePost } from "@/app/api/admin/moim/moims/[moimId]/lifecycle/route";
import { MOIM_ADMIN_HTTP_409_CODES, MOIM_ADMIN_HTTP_422_CODES, MOIM_EVENT_TYPES } from "@/lib/admin/moim/moim-admin-contract";
import {
  communityAuditTargetOrFilter,
  isCommunityAuditTargetType,
  isCommunityAuditViewAction,
} from "@/lib/admin/community-admin/community-admin-read-contract";
import {
  communityAuditActionLabel,
  communityAuditTargetHref,
  communityAuditTargetLabel,
} from "@/components/admin/community/audit/community-audit-labels";
import {
  listAdminMoimReports,
  moimReportSearchOrFilter,
  resolveAdminMoimReportSearch,
} from "@/lib/admin/moim/moim-admin-queries.server";
import { notifyUserPointAdminAdjusted } from "@/lib/notifications/notify-user-points";
import { adjustAdminUserPoints } from "@/lib/admin/points/admin-user-points-adjust";
import { resolveNotificationItem } from "@/lib/notifications/notification-item-registry";
import { translate } from "@/lib/i18n/messages";
import "@/lib/i18n/admin-catalog";

const MOIM = "11111111-1111-4111-8111-111111111111";
const UPDATED = "2026-12-02T03:04:05.123456+00:00";
const req = (body: unknown) =>
  new Request("https://x.test/api/admin/moim", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) as never;
const ctx = { params: Promise.resolve({ moimId: MOIM }) };
const flush = () => Promise.all(after.splice(0));

beforeEach(() => {
  vi.clearAllMocks();
  after.length = 0;
});

describe("C12 모임 종료 — 권한 · 사유 · 409 · 알림", () => {
  it("종료 = 권한 키 moim (최고관리자 가드 아님) · DB 함수에 화면이 읽은 updatedAt 을 넘긴다", async () => {
    rpc.moimAdminClose.mockResolvedValueOnce({ ok: true, name: "M", notify_user_ids: ["u1", "u2"], cancelled_schedules: [] });
    const res = await lifecyclePost(req({ action: "close", reason: "운영 정책 위반", expectedUpdatedAt: UPDATED }), ctx);
    expect(res.status).toBe(200);
    expect(gates.permission).toHaveBeenCalledWith("moim");
    expect(gates.superAdmin).not.toHaveBeenCalled();
    expect(rpc.moimAdminClose).toHaveBeenCalledWith("admin-1", MOIM, "운영 정책 위반", UPDATED, { tag: "sb" });
  });

  it("삭제·복구는 그대로 최고관리자 가드", async () => {
    rpc.moimAdminDelete.mockResolvedValueOnce({ ok: true, name: "M", notify_user_ids: [] });
    await lifecyclePost(req({ action: "delete", reason: "reason ok" }), ctx);
    expect(gates.superAdmin).toHaveBeenCalledTimes(1);
    expect(gates.permission).not.toHaveBeenCalled();
  });

  it("moim 권한이 없으면 가드 응답(403) 그대로 · DB 를 부르지 않는다", async () => {
    gates.permission.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 403 }) } as never);
    const res = await lifecyclePost(req({ action: "close", reason: "reason ok", expectedUpdatedAt: UPDATED }), ctx);
    expect(res.status).toBe(403);
    expect(rpc.moimAdminClose).not.toHaveBeenCalled();
  });

  it("사유 없음 → 400 moim_admin_reason_required · 화면 버전 없음 → 400", async () => {
    const a = await lifecyclePost(req({ action: "close", reason: " ", expectedUpdatedAt: UPDATED }), ctx);
    expect(a.status).toBe(400);
    expect(await a.json()).toMatchObject({ error: "moim_admin_reason_required" });
    const b = await lifecyclePost(req({ action: "close", reason: "reason ok" }), ctx);
    expect(b.status).toBe(400);
    expect(rpc.moimAdminClose).not.toHaveBeenCalled();
  });

  it("다른 관리자가 먼저 바꿈(moim_conflict) → 409 · 이미 종료(moim_closed)·삭제(moim_deleted) → 422 · 알림 없음", async () => {
    expect(MOIM_ADMIN_HTTP_409_CODES).toContain("moim_conflict");
    expect(MOIM_ADMIN_HTTP_422_CODES).toEqual(expect.arrayContaining(["moim_closed", "moim_deleted"]));
    rpc.moimAdminClose.mockResolvedValueOnce({ ok: false, error: "moim_conflict" });
    const a = await lifecyclePost(req({ action: "close", reason: "reason ok", expectedUpdatedAt: UPDATED }), ctx);
    expect(a.status).toBe(409);
    rpc.moimAdminClose.mockResolvedValueOnce({ ok: false, error: "moim_closed" });
    const b = await lifecyclePost(req({ action: "close", reason: "reason ok", expectedUpdatedAt: UPDATED }), ctx);
    expect(b.status).toBe(422);
    await flush();
    expect(notifyClosed).not.toHaveBeenCalled();
  });

  it("성공 → 모임장 종료와 같은 알림(kind closed = 기존 moim_closed 기본 문구) · 종료한 관리자 제외 · 응답 뒤", async () => {
    const r = { ok: true, name: "M", notify_user_ids: ["u1"], cancelled_schedules: [{ schedule_id: "s", title: "T", user_ids: ["u1"] }] };
    rpc.moimAdminClose.mockResolvedValueOnce(r);
    await lifecyclePost(req({ action: "close", reason: "reason ok", expectedUpdatedAt: UPDATED }), ctx);
    expect(after).toHaveLength(1);
    await flush();
    expect(notifyClosed).toHaveBeenCalledWith({ tag: "sb" }, MOIM, r, { kind: "closed", actorId: "admin-1" });
  });

  it("DB 함수: 모임장 종료와 같은 상태 전이 + 낙관적 잠금 + 어드민 기록 + service_role 전용 (구조 확인)", () => {
    const sql = readFileSync("supabase/migrations/20271202240100_moim_admin_close_audit_targets.sql", "utf8");
    const fn = sql.slice(sql.indexOf("create or replace function public.moim_admin_close"), sql.indexOf("revoke all on function public.moim_admin_close"));
    expect(fn).toMatch(/for update/);
    expect(fn).toMatch(/v_m\.updated_at <> p_expected_updated_at[\s\S]*moim_conflict/);
    expect(fn).toMatch(/status = 'deleted'[\s\S]*moim_deleted/);
    expect(fn).toMatch(/status = 'closed'[\s\S]*moim_closed/);
    expect(fn).toMatch(/set status = 'closed', closed_at = now\(\), updated_at = now\(\)/);
    expect(fn).toContain("moim__close_cleanup(p_moim)");
    expect(fn).toContain("moim__rooms_set_locked(p_moim, true)");
    expect(fn).toContain("moim__admin_log(p_moim, p_admin, 'admin_closed'");
    expect(fn).toContain("moim__active_member_ids(p_moim)");
    expect(sql).toContain("grant execute on function public.moim_admin_close(uuid, uuid, text, timestamptz) to service_role");
    expect(MOIM_EVENT_TYPES as readonly string[]).toContain("admin_closed");
    for (const lang of ["ko", "en"] as const) {
      expect(translate(lang, "admin_moim_event_admin_closed" as never)).not.toBe("admin_moim_event_admin_closed");
      expect(translate(lang, "admin_moim_close_group_notice" as never)).not.toBe("admin_moim_close_group_notice");
    }
  });
});

describe("C12 모임 신고 검색", () => {
  type Call = { table: string; ops: [string, unknown[]][] };
  function fakeSb(results: Record<string, { data: unknown[] }>) {
    const calls: Call[] = [];
    const sb = {
      from(table: string) {
        const call: Call = { table, ops: [] };
        calls.push(call);
        const chain: Record<string, unknown> = {};
        for (const op of ["select", "ilike", "or", "limit", "eq", "in"]) {
          chain[op] = (...args: unknown[]) => {
            call.ops.push([op, args]);
            return chain;
          };
        }
        chain.then = (res: (v: unknown) => unknown) => res(results[table] ?? { data: [] });
        return chain;
      },
    };
    return { sb: sb as never, calls };
  }

  it("검색어 → 모임 이름·신고자 후보(병렬 2회) → 신고 or() 식", async () => {
    const { sb, calls } = fakeSb({ moims: { data: [{ id: "m1" }] }, profiles: { data: [{ id: "p1" }, { id: "p2" }] } });
    const s = await resolveAdminMoimReportSearch(sb, "볼링");
    expect(calls.map((c) => c.table).sort()).toEqual(["moims", "profiles"]);
    expect(s).toMatchObject({ exactId: null, moimIds: ["m1"], reporterIds: ["p1", "p2"], empty: false });
    expect(moimReportSearchOrFilter(s!, { id: "id", moim: "moim_id", reporter: "reporter_id" })).toBe("moim_id.in.(m1),reporter_id.in.(p1,p2)");
  });

  it("uuid 검색 = 신고 ID·모임 ID·신고자 ID 정확히 (DB 후보 조회 없음) · 빈 검색어 = 조건 없음", async () => {
    const { sb, calls } = fakeSb({});
    const s = await resolveAdminMoimReportSearch(sb, MOIM);
    expect(calls).toHaveLength(0);
    expect(moimReportSearchOrFilter(s!, { id: "id", moim: "moim_id", reporter: "reporter_id" })).toBe(
      `id.eq.${MOIM},moim_id.in.(${MOIM}),reporter_id.in.(${MOIM})`
    );
    expect(await resolveAdminMoimReportSearch(sb, "   ")).toBeNull();
  });

  it("후보가 하나도 없으면 목록 0건 — 신고 표를 읽지 않는다", async () => {
    const { sb, calls } = fakeSb({});
    const s = await resolveAdminMoimReportSearch(sb, "없는이름");
    expect(s?.empty).toBe(true);
    const before = calls.length;
    const res = await listAdminMoimReports(sb, { statuses: null, targetType: null, moimId: null, limit: 50, offset: 0, search: s });
    expect(res).toEqual({ ok: true, total: 0, rows: [] });
    expect(calls.length).toBe(before);
  });

  it("라우트·화면이 검색을 넘긴다 (구조 확인)", () => {
    const route = readFileSync("app/api/admin/moim/reports/route.ts", "utf8");
    expect(route).toContain('resolveAdminMoimReportSearch(gate.sb, sp.get("q"), { view })');
    expect(route.match(/search,/g)?.length).toBeGreaterThanOrEqual(3);
    const page = readFileSync("components/admin/moim/AdminMoimReportsPage.tsx", "utf8");
    expect(page).not.toContain("showSearch={false}");
    expect(page).toContain("admin_moim_report_search_placeholder");
  });
});

describe("C14 운영 기록 — 모임 조치·포인트 정책", () => {
  it("대상 유형에 모임·포인트 정책 3종이 들어가고 API 거름 식에도 있다", () => {
    for (const t of ["moim", "community_point_policy", "point_event_policy", "point_probability_rule"]) {
      expect(isCommunityAuditTargetType(t), t).toBe(true);
      expect(communityAuditTargetOrFilter()).toContain(t);
    }
  });

  it("조치·대상 이름과 링크 — 모임은 after.moim_id 로 모임 상세 운영기록 탭", () => {
    expect(communityAuditActionLabel("moim.admin_closed")).toBe(translate("ko", "admin_community_audit_action_moim_closed" as never));
    expect(communityAuditActionLabel("moim.admin_post_hide")).toBe(translate("ko", "admin_community_audit_action_moim_content_changed" as never));
    expect(communityAuditActionLabel("community_point_policy.update")).toBe(translate("ko", "admin_community_audit_action_point_policy_changed" as never));
    expect(communityAuditTargetLabel("moim")).toBe(translate("ko", "admin_community_audit_target_moim" as never));
    expect(communityAuditTargetHref("moim", "report-id", { moim_id: MOIM })).toBe(`/admin/community/moims/${MOIM}?tab=events`);
    expect(communityAuditTargetHref("moim", "moim_list_csv", { moim_id: null })).toBe("/admin/community/moims");
    expect(communityAuditTargetHref("point_event_policy", "x")).toBe("/admin/community/point-policies");
  });

  it("기록을 실제로 남기는 경로 (구조 확인): 포인트 정책 저장 = appendCommunityAdminAudit · 모임 조치 = moim__admin_log → audit_logs", () => {
    const helper = readFileSync("lib/points/point-policy-admin-change.ts", "utf8");
    expect(helper).toContain("appendCommunityAdminAudit(sb, req, input)");
    for (const [f, t] of [
      ["app/api/admin/point-policies/board/route.ts", 'targetType: "community_point_policy"'],
      ["app/api/admin/point-policies/event/route.ts", 'targetType: "point_event_policy"'],
      ["app/api/admin/point-policies/probability/route.ts", 'targetType: "point_probability_rule"'],
    ] as const) {
      expect(readFileSync(f, "utf8"), f).toContain(t);
    }
    const sql = readFileSync("supabase/migrations/20271202240100_moim_admin_close_audit_targets.sql", "utf8");
    expect(sql).toContain("'moim', 'community_point_policy', 'point_event_policy', 'point_probability_rule'");
  });
});

describe("운영 통계 관리자 조치 수 — 조회성 기록 제외 (재감사 낮음 10)", () => {
  it("moim.csv_export 같은 조회 기록은 통계 함수 audit 에서 빠지고, 실제 조치는 그대로 센다 (SQL·TS 같은 규칙)", () => {
    expect(isCommunityAuditViewAction("moim.csv_export")).toBe(true);
    expect(isCommunityAuditViewAction("chat_room.content_view")).toBe(true);
    expect(isCommunityAuditViewAction("moim.admin_closed")).toBe(false);
    expect(isCommunityAuditViewAction("community_sanction.revoke")).toBe(false);
    const sql = readFileSync("supabase/migrations/20271202240100_moim_admin_close_audit_targets.sql", "utf8");
    expect(sql).toContain("select coalesce(p_action, '') ~ '\\.(csv_export|export|view|content_view)$';");
    const stats = sql.slice(sql.indexOf("create or replace function public.admin_community_period_stats"));
    const audit = stats.slice(stats.indexOf("audit as ("), stats.indexOf("ledger as ("));
    expect(audit).toContain("public.admin_community_is_audit_target(a.target_type)");
    expect(audit).toContain("and not public.admin_community_is_view_action(a.action)");
  });
});

describe("C15 수동 포인트 지급·회수 회원 알림", () => {
  it("알림 함수 — 지급/회수 문구 키 · 공개 사유 · 원장 id 1회(dedupe) · 내 포인트 화면", async () => {
    await notifyUserPointAdminAdjusted({} as never, { userId: "u1", op: "debit", amount: 300, reason: "이벤트 중복 지급 회수", balanceAfter: 700, ledgerId: "L1" });
    expect(appendUserNotification).toHaveBeenCalledTimes(1);
    const row = (appendUserNotification.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1];
    expect(row).toMatchObject({
      user_id: "u1",
      notification_type: "commerce",
      dedupe_key: "user_point_admin:L1",
      link_url: "/mypage/points",
      title: translate("ko", "notify_user_point_admin_debit_title" as never, { points: 300 }),
      meta: { kind: "user_point_admin_debit", titleKey: "notify_user_point_admin_debit_title", messageKey: "notify_user_point_admin_adjusted_body" },
    });
    expect(String(row.body)).toContain("이벤트 중복 지급 회수");
    expect(String(row.body)).toContain("700");
  });

  it("알림 항목 등록 — 두 kind 가 한 항목(자기 소리 키)으로 정해진다", () => {
    for (const kind of ["user_point_admin_credit", "user_point_admin_debit"]) {
      expect(resolveNotificationItem({ eventType: "order_status", kind })?.key).toBe("user_point_admin_adjusted");
    }
  });

  // 재감사 v2 §7: 지급·회수 = 한 처리기 `adjustAdminUserPoints` (돈 가드 통과 결과를 받는다)
  const adjust = (rpcResult: Record<string, unknown>, op = "credit") =>
    adjustAdminUserPoints(
      {
        ok: true,
        actor: { userId: "admin-1" } as never,
        sb: { rpc: vi.fn(async () => ({ data: rpcResult, error: null })) } as never,
        reason: "이벤트 보상",
        audit: vi.fn(async () => undefined),
      },
      {
        userId: "u1",
        delta: op === "credit" ? 500 : -500,
        reason: "이벤트 보상",
        memo: "내부 메모",
        idempotencyKey: "admin_point:abcdefgh",
        serviceDomain: null,
      }
    );

  it("처리기 — 새 원장 행이면 회원 알림 1건(내부 메모는 안 보냄) · 응답 notified=true", async () => {
    const res = await adjust({ ok: true, ledger_id: "L9", balance_after: 1500 });
    expect(await res.json()).toMatchObject({ ok: true, notified: true, ledgerId: "L9" });
    expect(appendUserNotification).toHaveBeenCalledTimes(1);
    const row = (appendUserNotification.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1];
    expect(row).toMatchObject({ user_id: "u1", dedupe_key: "user_point_admin:L9", meta: { kind: "user_point_admin_credit", point_amount: 500 } });
    expect(JSON.stringify(row)).not.toContain("내부 메모");
  });

  it("처리기 — 같은 키 재요청(duplicate)·실패는 알림 없음", async () => {
    const dup = await adjust({ ok: true, duplicate: true, ledger_id: "L9", balance_after: 1500 });
    expect(await dup.json()).toMatchObject({ ok: true, duplicate: true, notified: false });
    const fail = await adjust({ ok: false, error: "insufficient_balance" }, "debit");
    expect(fail.status).toBe(400);
    expect(appendUserNotification).not.toHaveBeenCalled();
  });

  it("처리기 — 알림 행이 안 들어가면(appendUserNotification false) notified=false (예전: 예외가 없으면 무조건 true)", async () => {
    appendUserNotification.mockResolvedValueOnce(false);
    const res = await adjust({ ok: true, ledger_id: "L11", balance_after: 1500 });
    expect(await res.json()).toMatchObject({ ok: true, notified: false, ledgerId: "L11" });
    expect(appendUserNotification).toHaveBeenCalledTimes(1);
  });

  it("처리기 — 알림이 실패해도 지급 결과는 성공 · notified=false", async () => {
    appendUserNotification.mockRejectedValueOnce(new Error("boom"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await adjust({ ok: true, ledger_id: "L10", balance_after: 1500 });
    expect(await res.json()).toMatchObject({ ok: true, notified: false, ledgerId: "L10" });
    spy.mockRestore();
  });
});
