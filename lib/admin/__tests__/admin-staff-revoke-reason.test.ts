/**
 * 어드민 재감사 v2 §4-7 — 운영자 해제(PATCH disabled)·권한 제거(DELETE) 사유 = 입력 필수.
 * 예전: 고정 문자열("staff_disabled"·"staff_privilege_removed")이 해제 사유·감사에 남았다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readRepo, stripComments } from "@/lib/admin/__tests__/admin-route-static-scan";

const revokeCalls = vi.hoisted(() => [] as { reason?: string }[]);
const audits = vi.hoisted(() => [] as { action: string; after_json?: Record<string, unknown> }[]);

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireSuperAdmin: async () => ({
    ok: true,
    actor: { userId: "super-1", isSuperAdmin: true },
    sb: {
      from: () => {
        const q: Record<string, unknown> = {};
        q.select = () => q;
        q.eq = () => q;
        q.maybeSingle = async () => ({ data: { id: "staff-1", role: "admin", nickname: "s" }, error: null });
        return q;
      },
    },
  }),
}));
vi.mock("@/lib/admin/admin-membership", () => ({
  resolveEffectiveAdminRole: async () => "admin",
  revokeActiveAdminMembership: async (_sb: unknown, input: { reason?: string }) => {
    revokeCalls.push(input);
    return { ok: true };
  },
  upsertActiveAdminMembership: async () => ({ ok: true }),
}));
vi.mock("@/lib/audit/append-audit-log", () => ({
  appendAuditLog: async (_sb: unknown, row: { action: string; after_json?: Record<string, unknown> }) => {
    audits.push(row);
  },
}));
vi.mock("@/lib/support/support-assignee-permission-sync", () => ({ releaseSupportAssignmentsIfNoSupportPermission: async () => undefined }));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateTradeSellerPublicSharedCache: () => undefined }));

import { DELETE, PATCH } from "@/app/api/admin/staff/[id]/route";

const ctx = { params: Promise.resolve({ id: "staff-1" }) };
const req = (method: string, body?: unknown) =>
  new NextRequest("http://x/api/admin/staff/staff-1", { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

beforeEach(() => {
  revokeCalls.length = 0;
  audits.length = 0;
});

describe("운영자 해제·권한 제거 사유", () => {
  it("PATCH disabled 사유 없음 → 400 reason_required · 해제 안 함", async () => {
    const res = await PATCH(req("PATCH", { disabled: true }), ctx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: "reason_required" });
    expect(revokeCalls).toHaveLength(0);
  });

  it("PATCH disabled 사유 → 해제 사유·감사에 그 사유", async () => {
    await PATCH(req("PATCH", { disabled: true, reason: "퇴사 처리" }), ctx);
    expect(revokeCalls[0]?.reason).toBe("퇴사 처리");
    expect(audits.find((a) => a.action === "revoke_admin_privilege")?.after_json).toMatchObject({ reason: "퇴사 처리" });
  });

  it("DELETE 사유 없음 → 400 · 사유 있으면 해제 사유·감사에 그 사유", async () => {
    expect((await DELETE(req("DELETE"), ctx)).status).toBe(400);
    expect(revokeCalls).toHaveLength(0);
    const ok = await DELETE(req("DELETE", { reason: "권한 정리" }), ctx);
    expect(ok.status).toBe(200);
    expect(revokeCalls[0]?.reason).toBe("권한 정리");
    expect(audits.find((a) => a.action === "revoke_admin_privilege")?.after_json).toMatchObject({ reason: "권한 정리" });
  });

  it("고정 사유 문자열이 남아 있지 않다", () => {
    const code = stripComments(readRepo("app/api/admin/staff/[id]/route.ts"));
    expect(code).not.toMatch(/reason:\s*"staff_(disabled|privilege_removed)"/);
  });
});
