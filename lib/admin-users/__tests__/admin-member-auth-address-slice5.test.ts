import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { copyAdminL25JsxAMessages } from "@/lib/i18n/catalog/copy-admin-l25-jsx-a";
import { adminMemberSharedMessages } from "@/lib/i18n/catalog/admin-member-shared";

describe("admin member auth + address Slice 5", () => {
  it("auth route uses Auth admin getUserById and does not infer verified from email", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/users/[id]/auth/route.ts"), "utf8");
    expect(src).toMatch(/auth\.admin\.getUserById/);
    expect(src).toMatch(/emailConfirmedAt/);
    expect(src).not.toMatch(/Boolean\(.*email.*\) \?\? true/);
    expect(src).not.toMatch(/verified:\s*Boolean\(authUser\.email/);
  });

  it("address route is read-only and does not call listUserAddresses writer", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/users/[id]/addresses/route.ts"), "utf8");
    expect(src).toMatch(/from\("user_addresses"\)/);
    expect(src).not.toMatch(/listUserAddresses\(/);
    expect(src).not.toMatch(/export async function PATCH/);
    expect(src).not.toMatch(/export async function POST/);
  });

  it("detail does not treat email presence as verified", () => {
    const src = readFileSync(join(process.cwd(), "components/admin/users/AdminTestUserDetail.tsx"), "utf8");
    expect(src).not.toMatch(/Boolean\(user\.verified_member_at\) \|\| Boolean\(user\.email/);
    expect(src).toMatch(/const emailVerified = Boolean\(user\.verified_member_at\)/);
  });

  it("auth route exposes PATCH password", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/users/[id]/auth/route.ts"), "utf8");
    expect(src).toMatch(/export async function PATCH/);
  });

  it("master header demotes purge; Danger Zone owns destructive visibility (P3)", () => {
    const header = readFileSync(join(process.cwd(), "components/admin/users/AdminMemberMasterHeader.tsx"), "utf8");
    expect(header).not.toMatch(/mode:\s*"purge"/);
    expect(header).not.toMatch(/runPurge/);
    expect(header).not.toMatch(/PromoteMemberToAdminSheet/);
    expect(header).toMatch(/resolveMemberDetailActionPolicy/);
    const danger = readFileSync(join(process.cwd(), "components/admin/users/AdminMemberDangerZone.tsx"), "utf8");
    expect(danger).toMatch(/data-member-detail-danger-zone/);
    expect(danger).toMatch(/MEMBER_DETAIL_DANGER_ZONE_TITLE_KEY/);
    expect(readFileSync(join(process.cwd(), "lib/admin-users/member-detail-presentation.ts"), "utf8")).toMatch(/admin_member_detail_danger_zone_title/);
    expect(({ ...copyAdminL25JsxAMessages.ko, ...adminMemberSharedMessages.ko } as Record<string, string>).admin_member_detail_danger_zone_title).toBe("위험 작업");
  });

  it("create member form shows when requested without adminUserId gate", () => {
    const src = readFileSync(join(process.cwd(), "components/admin/users/AdminUserListPage.tsx"), "utf8");
    expect(src).toMatch(/showCreateMember \? \(/);
    expect(src).not.toMatch(/showCreateMember && adminUserId/);
  });

  it("delete API does not require nickname retype for purge (reason required — R2)", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/users/[id]/delete/route.ts"), "utf8");
    expect(src).not.toMatch(/confirm_nickname_required/);
    expect(src).toMatch(/parseAdminReason/);
  });

  it("staff API promotes existing members via userId", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/staff/route.ts"), "utf8");
    expect(src).toMatch(/existingUserId/);
    expect(src).toMatch(/promote_to_admin/);
  });

  it("ops history includes deletion requests and actor login fields", () => {
    const src = readFileSync(join(process.cwd(), "lib/admin-users/member-ops-history.ts"), "utf8");
    expect(src).toMatch(/account_deletion_requests/);
    expect(src).toMatch(/actorLoginId/);
    expect(src).toMatch(/actionLabel/);
  });

  it("admin deletion request queue API exists", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/account-deletion-requests/route.ts"), "utf8");
    expect(src).toMatch(/export async function GET/);
    expect(src).toMatch(/action !== "reject"/);
  });

  it("delete API purge uses users permission", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/users/[id]/delete/route.ts"), "utf8");
    // 정보 공유 5단계 D7: 같은 users 키의 범위 권한 가드 (정보 공유 탈퇴만 `community` 키 · purge 는 users 키만)
    expect(src).toMatch(/(?:requireAdminPermission(?:InScope)?\(|gateAdminActorPermission(?:InScope)?\(\w+,\s*)"users"/);
    expect(src).not.toMatch(/requireSuperAdmin\(\)/);
  });

  it("member PATCH syncs Auth password", () => {
    const src = readFileSync(join(process.cwd(), "app/api/admin/users/[id]/route.ts"), "utf8");
    expect(src).toMatch(/authPatch\.password/);
  });
});
