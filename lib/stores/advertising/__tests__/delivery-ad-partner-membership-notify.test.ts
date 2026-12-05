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
        if (table === "delivery_ad_commercial_override_audit") return resolve({ data: auditRows, error: null });
        if (table === "stores") {
          const ids = (get("id") as string[] | undefined) ?? [];
          return resolve({
            data: ids.map((id) => ({ id, owner_user_id: `owner-${id}`, store_name: `Store ${id}` })),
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
