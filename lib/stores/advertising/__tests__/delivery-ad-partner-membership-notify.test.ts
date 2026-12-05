/**
 * 어드민 Partner 멤버십 결정 — P17(종료 조건부 UPDATE·409) · P4(승인·반려·종료·만료 알림).
 * 설계: docs/audit/dipick-audit-2026-12-05/design-partner.md P4·P17
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;

/** 관리자가 읽을 때의 상태 */
let readStatus: string;
/** UPDATE 순간의 실제 상태 (그 사이 만료·해지가 끼면 readStatus 와 다름) */
let dbStatus: string;
let decideResult: Row;
let auditRows: Row[];
/** 이미 저장된 알림 (notification_events) */
let sentEvents: Row[];
let membershipsById: Record<string, Row>;
const tableReads: string[] = [];
const notifications: Row[] = [];
const overrides: Row[] = [];
const routeAudits: Row[] = [];

function membershipRow(id: string, status: string, storeId = "s1"): Row {
  return {
    id,
    store_id: storeId,
    status,
    period_start: "2026-11-01T00:00:00Z",
    period_end: "2026-12-01T00:00:00Z",
    fee_snapshot_minor: 12000,
    currency: "PHP",
    benefit_snapshot: {},
    advertising_discount_percent_snapshot: 10,
    created_at: "2026-11-01T00:00:00Z",
    updated_at: "2026-11-01T00:00:00Z",
  };
}

function makeSb() {
  return {
    rpc: async (name: string) => {
      if (name === "admin_partner_membership_decide") return { data: decideResult, error: null };
      return { data: null, error: { message: `no rpc ${name}` } };
    },
    from(table: string) {
      tableReads.push(table);
      const filters: Array<[string, unknown]> = [];
      let update: Row | null = null;
      const b: Record<string, unknown> = {};
      for (const k of ["select", "order", "limit", "neq", "is", "gt"]) b[k] = () => b;
      b.update = (v: Row) => {
        update = v;
        return b;
      };
      b.eq = (k: string, v: unknown) => {
        filters.push([k, v]);
        return b;
      };
      b.in = (k: string, v: unknown[]) => {
        filters.push([k, v]);
        return b;
      };
      b.gte = (k: string, v: unknown) => {
        filters.push([`gte:${k}`, v]);
        return b;
      };
      const get = (k: string) => filters.find(([fk]) => fk === k)?.[1];
      b.maybeSingle = async () => {
        if (table === "stores") {
          return { data: { id: get("id"), owner_user_id: "owner-1", store_name: "Kim Grill", updated_at: "2026-12-01T00:00:00Z" }, error: null };
        }
        if (table === "profiles" || table === "user_settings") return { data: null, error: null };
        if (update) {
          const want = get("status");
          if (want !== undefined && want !== dbStatus) return { data: null, error: null };
          return { data: { ...membershipRow(String(get("id")), String(update.status)) }, error: null };
        }
        const id = String(get("id") ?? "");
        if (membershipsById[id]) return { data: membershipsById[id], error: null };
        return { data: membershipRow(id, readStatus), error: null };
      };
      b.then = (resolve: (v: unknown) => void) => {
        const since = get("gte:created_at") as string | undefined;
        const inWindow = (r: Row) => !since || String(r.created_at ?? "") >= since;
        if (table === "delivery_ad_commercial_override_audit") {
          return resolve({ data: auditRows.filter(inWindow), error: null });
        }
        if (table === "notification_events") {
          const keys = (get("dedupe_key") as string[] | undefined) ?? [];
          return resolve({ data: sentEvents.filter((r) => keys.includes(String(r.dedupe_key)) && inWindow(r)), error: null });
        }
        if (table === "stores") {
          const ids = (get("id") as string[] | undefined) ?? [];
          return resolve({
            data: ids.map((id) => ({ id, owner_user_id: `owner-${id}`, store_name: `Store ${id}` })),
            error: null,
          });
        }
        const storeIds = get("store_id") as string[] | undefined;
        if (storeIds) {
          // D8 — 매장별 열린 멤버십 조회 (store_id IN · status IN)
          const statuses = (get("status") as string[] | undefined) ?? [];
          return resolve({
            data: Object.values(membershipsById).filter(
              (r) => storeIds.includes(String(r.store_id)) && statuses.includes(String(r.status))
            ),
            error: null,
          });
        }
        const ids = (get("id") as string[] | undefined) ?? [];
        return resolve({ data: ids.map((id) => membershipsById[id]).filter(Boolean), error: null });
      };
      return b;
    },
  };
}

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" } }),
}));
vi.mock("@/lib/admin/require-admin-api", () => ({ requireAdminApiUser: async () => ({ ok: true }) }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => makeSb() }));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({
  appendAdminRouteAudit: async (_sb: unknown, _req: unknown, row: Row) => {
    routeAudits.push(row);
  },
}));
vi.mock("@/lib/stores/advertising/delivery-ad-commercial-admin-writer", () => ({
  recordDeliveryAdCommercialOverride: async (_sb: unknown, row: Row) => {
    overrides.push(row);
  },
}));
vi.mock("@/lib/notifications/append-user-notification", () => ({
  appendUserNotification: async (_sb: unknown, row: Row) => {
    notifications.push(row);
    return true;
  },
}));
vi.mock("@/lib/notifications/notification-user-language", () => ({
  loadNotificationUserLanguage: async () => "ko",
}));

import { POST } from "@/app/api/admin/delivery-ads/partner/memberships/route";
import {
  notifyExpiredPartnerMemberships,
  PARTNER_EXPIRED_NOTICE_LOOKBACK_MS,
} from "@/lib/stores/advertising/delivery-ad-partner-membership-notify.server";
import { NextRequest } from "next/server";

const postReq = (body: Row) =>
  new NextRequest("http://localhost/api/admin/delivery-ads/partner/memberships", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  readStatus = "ACTIVE";
  dbStatus = "ACTIVE";
  decideResult = { ok: true, membership: membershipRow("m1", "ACTIVE") };
  auditRows = [];
  sentEvents = [];
  membershipsById = {};
  tableReads.length = 0;
  notifications.length = 0;
  overrides.length = 0;
  routeAudits.length = 0;
});

describe("P17 — 어드민 종료는 읽은 상태일 때만 (조건부 UPDATE)", () => {
  it("읽은 뒤 그 사이 만료(ENDED)되면 409 status_changed · 감사·알림 0", async () => {
    readStatus = "ACTIVE";
    dbStatus = "ENDED";
    const res = await POST(postReq({ op: "end", membershipId: "m1", reason: "policy" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("status_changed");
    expect(overrides).toHaveLength(0);
    expect(routeAudits).toHaveLength(0);
    expect(notifications).toHaveLength(0);
  });

  it("상태가 그대로면 종료되고 감사 before 는 실제 직전 상태", async () => {
    readStatus = "CANCEL_PENDING";
    dbStatus = "CANCEL_PENDING";
    const res = await POST(postReq({ op: "end", membershipId: "m1", reason: "policy" }));
    expect(res.status).toBe(200);
    expect(overrides).toHaveLength(1);
    expect(overrides[0].before).toEqual({ status: "CANCEL_PENDING" });
  });

  it("승인 결정이 illegal_transition 이면 409", async () => {
    decideResult = { ok: false, error: "illegal_transition" };
    const res = await POST(postReq({ op: "approve", membershipId: "m1" }));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("status_changed");
  });

  it("writer 에 상태 조건이 있고 화면은 409 뒤 다시 불러온다 (구조 확인)", () => {
    const writer = readFileSync(
      join(process.cwd(), "lib/stores/advertising/delivery-ad-partner-membership-writer.ts"),
      "utf8"
    );
    expect(writer).toContain('.eq("status", row.status)');
    const view = readFileSync(
      join(process.cwd(), "components/admin/stores/AdminDeliveryAdPartnerMembershipsView.tsx"),
      "utf8"
    );
    expect(view).toContain("res.status === 409");
  });
});

describe("P4 — Partner 결정 알림 (입점 결정과 같은 경로)", () => {
  for (const [op, action] of [
    ["approve", "partner_membership_approve"],
    ["reject", "partner_membership_reject"],
    ["end", "partner_membership_end"],
  ] as const) {
    it(`${op} 성공 → 사장님 알림 1건 · kind admin_store_decision · 키에 멤버십 id · Partner 화면 링크`, async () => {
      decideResult = { ok: true, membership: membershipRow("m1", op === "reject" ? "REJECTED" : "ACTIVE") };
      const res = await POST(postReq({ op, membershipId: "m1", reason: "사유" }));
      expect(res.status).toBe(200);
      expect(notifications).toHaveLength(1);
      const n = notifications[0];
      expect(n.user_id).toBe("owner-1");
      expect((n.meta as Row).kind).toBe("admin_store_decision");
      expect((n.meta as Row).action).toBe(action);
      expect((n.meta as Row).membership_id).toBe("m1");
      expect(String(n.dedupe_key)).toBe(`admin_store_decision:s1:${action}:m1`);
      expect(n.link_url).toBe("/stores/owner/ads/partner?storeId=s1");
      expect(String(n.title)).not.toMatch(/notify_store_decision/);
    });
  }

  it("결정 실패(400)면 알림 0건", async () => {
    decideResult = { ok: false, error: "funding_missing" };
    const res = await POST(postReq({ op: "approve", membershipId: "m1" }));
    expect(res.status).toBe(400);
    expect(notifications).toHaveLength(0);
  });

  it("만료 감사 행 → 멤버십마다 알림 1건 (같은 멤버십 중복 행은 1건)", async () => {
    auditRows = [
      { entity_id: "m1", created_at: "2026-12-05T10:05:00Z" },
      { entity_id: "m1", created_at: "2026-12-05T10:06:00Z" },
      { entity_id: "m2", created_at: "2026-12-05T10:07:00Z" },
    ];
    membershipsById = { m1: membershipRow("m1", "ENDED", "s1"), m2: membershipRow("m2", "ENDED", "s2") };
    const out = await notifyExpiredPartnerMemberships(makeSb() as never, { sinceIso: "2026-12-05T10:00:00Z" });
    expect(out).toEqual({ ok: true, notified: 2 });
    expect(notifications.map((n) => n.dedupe_key).sort()).toEqual([
      "admin_store_decision:s1:partner_membership_expire:m1",
      "admin_store_decision:s2:partner_membership_expire:m2",
    ]);
    expect(String(notifications[0].body)).toContain("30");
  });

  it("만료 감사 행 0건 → 조회 1회로 끝 (매장·멤버십 조회 없음)", async () => {
    auditRows = [];
    const out = await notifyExpiredPartnerMemberships(makeSb() as never, { sinceIso: "2026-12-05T10:00:00Z" });
    expect(out).toEqual({ ok: true, notified: 0 });
    expect(tableReads).toEqual(["delivery_ad_commercial_override_audit"]);
    expect(notifications).toHaveLength(0);
  });

  it("cron 라우트가 만료 알림을 부른다 (구조 확인)", () => {
    const cron = readFileSync(
      join(process.cwd(), "app/api/cron/delivery-ads-schedule-transitions/route.ts"),
      "utf8"
    );
    expect(cron).toContain("notifyExpiredPartnerMemberships(sb");
  });
});

describe("P4 보완 — 만료 알림 요청 예산 (6시간 창 · 이미 알린 멤버십 건너뜀)", () => {
  it("D7 조회 창은 6시간 (cron 이 30분 넘게 멈춰도 누락 없음)", () => {
    expect(PARTNER_EXPIRED_NOTICE_LOOKBACK_MS).toBe(6 * 60 * 60 * 1000);
  });

  it("D7 — 5시간 전 만료 감사 행도 6시간 창이면 1회 알림", async () => {
    const now = Date.parse("2026-12-05T16:00:00Z");
    auditRows = [{ entity_id: "m1", created_at: "2026-12-05T11:00:00Z" }];
    membershipsById = { m1: membershipRow("m1", "ENDED", "s1") };
    const out = await notifyExpiredPartnerMemberships(makeSb() as never, {
      sinceIso: new Date(now - PARTNER_EXPIRED_NOTICE_LOOKBACK_MS).toISOString(),
    });
    expect(out).toEqual({ ok: true, notified: 1 });
  });

  it("창 밖 감사 행은 무시 — 매장·멤버십 조회·알림 0", async () => {
    auditRows = [{ entity_id: "m1", created_at: "2026-12-05T09:00:00Z" }];
    membershipsById = { m1: membershipRow("m1", "ENDED", "s1") };
    const out = await notifyExpiredPartnerMemberships(makeSb() as never, { sinceIso: "2026-12-05T10:00:00Z" });
    expect(out).toEqual({ ok: true, notified: 0 });
    expect(tableReads).toEqual(["delivery_ad_commercial_override_audit"]);
    expect(notifications).toHaveLength(0);
  });

  it("이미 알린 멤버십은 매장·언어 조회 없이 건너뛴다", async () => {
    auditRows = [
      { entity_id: "m1", created_at: "2026-12-05T10:05:00Z" },
      { entity_id: "m2", created_at: "2026-12-05T10:06:00Z" },
    ];
    membershipsById = { m1: membershipRow("m1", "ENDED", "s1"), m2: membershipRow("m2", "ENDED", "s2") };
    sentEvents = [
      { dedupe_key: "admin_store_decision:s1:partner_membership_expire:m1", created_at: "2026-12-05T10:10:00Z" },
    ];
    const out = await notifyExpiredPartnerMemberships(makeSb() as never, { sinceIso: "2026-12-05T10:00:00Z" });
    expect(out).toEqual({ ok: true, notified: 1 });
    expect(notifications.map((n) => n.dedupe_key)).toEqual(["admin_store_decision:s2:partner_membership_expire:m2"]);
    // 매장 조회는 아직 안 알린 m2 의 1회뿐
    expect(tableReads.filter((t) => t === "stores")).toHaveLength(1);
  });

  it("전부 이미 알렸으면 매장 조회 0 · 알림 0", async () => {
    auditRows = [{ entity_id: "m1", created_at: "2026-12-05T10:05:00Z" }];
    membershipsById = { m1: membershipRow("m1", "ENDED", "s1") };
    sentEvents = [
      { dedupe_key: "admin_store_decision:s1:partner_membership_expire:m1", created_at: "2026-12-05T10:10:00Z" },
    ];
    const out = await notifyExpiredPartnerMemberships(makeSb() as never, { sinceIso: "2026-12-05T10:00:00Z" });
    expect(out).toEqual({ ok: true, notified: 0 });
    expect(tableReads.filter((t) => t === "stores")).toHaveLength(0);
    expect(notifications).toHaveLength(0);
  });
});

describe("D8 — 다시 가입 신청한 매장에는 만료 알림을 보내지 않는다", () => {
  it("만료 매장에 가입 대기(PENDING_REVIEW)가 있으면 건너뜀 · 다른 매장은 알림", async () => {
    auditRows = [
      { entity_id: "m1", created_at: "2026-12-05T10:05:00Z" },
      { entity_id: "m2", created_at: "2026-12-05T10:06:00Z" },
    ];
    membershipsById = {
      m1: membershipRow("m1", "ENDED", "s1"),
      m2: membershipRow("m2", "ENDED", "s2"),
      m1b: { ...membershipRow("m1b", "PENDING_REVIEW", "s1"), period_start: null, period_end: null },
    };
    const out = await notifyExpiredPartnerMemberships(makeSb() as never, { sinceIso: "2026-12-05T10:00:00Z" });
    expect(out).toEqual({ ok: true, notified: 1 });
    expect(notifications.map((n) => n.dedupe_key)).toEqual(["admin_store_decision:s2:partner_membership_expire:m2"]);
    // 열린 멤버십 조회는 대상 매장 전체 1회 (N+1 없음)
    expect(tableReads.filter((t) => t === "delivery_ad_partner_memberships")).toHaveLength(2);
  });

  it("기간 남은 ACTIVE 가 있으면 건너뜀 · 기간 지난 ACTIVE 는 열린 것으로 보지 않음", async () => {
    auditRows = [{ entity_id: "m1", created_at: "2026-12-05T10:05:00Z" }];
    membershipsById = {
      m1: membershipRow("m1", "ENDED", "s1"),
      m1b: { ...membershipRow("m1b", "ACTIVE", "s1"), period_end: "2099-01-01T00:00:00Z" },
    };
    expect(await notifyExpiredPartnerMemberships(makeSb() as never, { sinceIso: "2026-12-05T10:00:00Z" })).toEqual({
      ok: true,
      notified: 0,
    });
    membershipsById.m1b = { ...membershipRow("m1b", "ACTIVE", "s1"), period_end: "2020-01-01T00:00:00Z" };
    expect(await notifyExpiredPartnerMemberships(makeSb() as never, { sinceIso: "2026-12-05T10:00:00Z" })).toEqual({
      ok: true,
      notified: 1,
    });
  });
});
