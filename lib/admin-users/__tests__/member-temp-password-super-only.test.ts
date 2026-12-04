/**
 * 어드민 재감사 v2 §4-6 · 결정 3 — 회원 임시 비밀번호 = 최고관리자 전용 + 사유 필수 + 감사에 사유.
 * 비밀번호를 바꾸는 두 경로(auth PATCH · 회원 PATCH password)가 같은 게이트를 쓴다.
 */
import { describe, expect, it } from "vitest";
import { memberTempPasswordGate } from "@/lib/admin-users/member-temp-password-gate";
import { exportedHandlers, readRepo } from "@/lib/admin/__tests__/admin-route-static-scan";

describe("memberTempPasswordGate", () => {
  it("일반 관리자(users 키) = 403 super_admin_only — 사유가 있어도", async () => {
    const r = memberTempPasswordGate({ isSuperAdmin: false }, "본인 요청으로 재설정");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.response.status).toBe(403);
      expect(await r.response.json()).toEqual({ ok: false, error: "super_admin_only" });
    }
  });

  it("최고관리자도 사유 2자 미만이면 400 reason_required", async () => {
    for (const raw of [undefined, "", " a "]) {
      const r = memberTempPasswordGate({ isSuperAdmin: true }, raw);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.response.status).toBe(400);
    }
    expect(memberTempPasswordGate({ isSuperAdmin: true }, "  본인 요청  ")).toEqual({ ok: true, reason: "본인 요청" });
  });
});

describe("두 경로 모두 같은 게이트 · 감사에 사유", () => {
  const auth = exportedHandlers(readRepo("app/api/admin/users/[id]/auth/route.ts"));
  const patchAuth = auth.find((h) => h.method === "PATCH")!.body;
  const member = exportedHandlers(readRepo("app/api/admin/users/[id]/route.ts")).find((h) => h.method === "PATCH")!.body;

  it("auth PATCH = requireSuperAdmin + 게이트 + 성공·거절 감사 모두 reason", () => {
    expect(patchAuth).toContain("requireSuperAdmin()");
    expect(patchAuth).not.toContain('requireAdminPermission("users")');
    expect(patchAuth).toContain("memberTempPasswordGate(gate.actor, body.reason)");
    for (const action of ["PASSWORD_TEMP_SET_DENIED", "PASSWORD_TEMP_SET_REJECTED", "PASSWORD_TEMP_SET\""]) {
      const at = patchAuth.indexOf(action);
      expect(at, action).toBeGreaterThan(0);
      expect(patchAuth.slice(at, at + 400), action).toMatch(/\breason\b/);
    }
  });

  it("회원 PATCH 의 password 도 같은 게이트 · 감사 reason", () => {
    expect(member).toContain("memberTempPasswordGate(gate.actor, body.reason)");
    expect(member).toMatch(/action: "PASSWORD_TEMP_SET",\s*after_json: \{ via: "users_patch", reason: passwordReason \}/);
  });

  it("화면: 사유 칸 + 본문 reason · 버튼 = 최고관리자만", () => {
    const dialog = readRepo("components/admin/users/AdminMemberPasswordDialog.tsx");
    expect(dialog).toContain("JSON.stringify({ password, reason: reasonText })");
    expect(dialog).toContain('data-member-password-reason="1"');
    for (const f of [
      "components/admin/users/AdminMemberMasterHeader.tsx",
      "components/admin/users/AdminMemberControlCenter.tsx",
      "components/admin/community/members/community-member-account-actions.tsx",
    ]) {
      expect(readRepo(f), f).toMatch(/canResetPassword: (?:\/\*[^*]*\*\/ )?(?:isSuperAdmin|operatorRole === "super_admin")/);
    }
  });
});
