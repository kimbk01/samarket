/**
 * 재감사 v2 §4-5 — 쓰기 버튼 판정 경로(`ADMIN_WRITE_GUARD_PATHS`)가 그 버튼이 부르는 API 의 서버 가드와 **같은 권한 키**인지 대조.
 * 경로 → 접근표 `action` 요구 권한 → API route 의 가드 호출을 함께 본다. 하나라도 어긋나면 버튼은 켜졌는데 서버가 403 을 내거나,
 * 권한이 있는데 버튼이 꺼진다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_WRITE_GUARD_PATHS, type AdminWriteGuardPathId } from "@/lib/admin/access/admin-write-guard-paths";
import { resolveAdminRouteAccess, type AdminRouteRequirement } from "@/lib/admin/access/admin-route-access";

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

const EXPECT: Record<AdminWriteGuardPathId, { requirement: AdminRouteRequirement; api: { file: string; guard: RegExp }[] }> = {
  notificationSend: {
    requirement: { kind: "permission", key: "manage" },
    api: [
      { file: "app/api/admin/notification-campaigns/[campaignId]/send/route.ts", guard: /requireAdminPermissionInScope\("manage"/ },
      { file: "app/api/admin/notification-campaigns/[campaignId]/resend/route.ts", guard: /requireAdminPermissionInScope\("manage"/ },
      { file: "app/api/admin/notification-campaigns/[campaignId]/recurrence/route.ts", guard: /requireAdminPermissionInScope\("manage"/ },
      { file: "app/api/admin/notification-campaigns/test-send/route.ts", guard: /requireAdminPermission\("manage"\)/ },
    ],
  },
  memberNoticeWrite: {
    requirement: { kind: "permission", key: "settings" },
    api: [{ file: "app/api/admin/app-notices/route.ts", guard: /requireAdminPermission\("settings"\)/ }],
  },
  notificationSoundWrite: {
    requirement: { kind: "permission", key: "manage" },
    api: [{ file: "app/api/admin/notification-sound-ssot/route.ts", guard: /requireAdminPermissionForApiUser\(admin, "manage"\)/ }],
  },
  platformEventWrite: {
    requirement: { kind: "permission", key: "ads" },
    api: [
      { file: "app/api/admin/platform-events/[eventId]/route.ts", guard: /gateAdminActorPermissionInScope\(adminBase, "ads"/ },
      { file: "app/api/admin/platform-events/[eventId]/distribution/route.ts", guard: /gateAdminActorPermissionInScope\(adminBase, "ads"/ },
      { file: "app/api/admin/platform-events/upload-image/route.ts", guard: /requireAdminPermissionInScope\("ads"/ },
    ],
  },
  launchIntroWrite: {
    requirement: { kind: "permission", key: "ads" },
    api: [{ file: "app/api/admin/launch-intro/upload/route.ts", guard: /requireAdminPermission\("ads"\)/ }],
  },
  loungeSlotsWrite: {
    requirement: { kind: "permission", key: "ads" },
    api: [{ file: "app/api/admin/feed-ads/lounge-slots/route.ts", guard: /requireAdminPermission\("ads"\)/ }],
  },
  tradeMenuWrite: {
    requirement: { kind: "any_admin" },
    api: [{ file: "app/api/admin/main-bottom-nav/prune-orphan-market/route.ts", guard: /PRUNE_CALLER_SCREEN = "\/admin\/menus\/trade"/ }],
  },
  messengerContactsWrite: {
    requirement: { kind: "super_admin" },
    api: [
      { file: "app/api/admin/messenger/contacts-settings/route.ts", guard: /requireSuperAdmin\(\)/ },
      { file: "app/api/admin/messenger/contacts-recover/route.ts", guard: /requireSuperAdmin\(\)/ },
    ],
  },
  pointChargeDecide: {
    requirement: { kind: "permission", key: "point" },
    api: [{ file: "app/api/admin/point-charges/[id]/route.ts", guard: /requireAdminPermissionInScope\("point"/ }],
  },
  businessCashChargeDecide: {
    requirement: { kind: "permission", key: "finance" },
    api: [{ file: "app/api/admin/business-cash-charges/route.ts", guard: /requireAdminMoneyAction\(/ }],
  },
  moneyAction: {
    requirement: { kind: "permission", key: "finance" },
    api: [{ file: "app/api/admin/points/adjust/route.ts", guard: /handleAdminUserPointsAdjust/ }],
  },
};

describe("쓰기 버튼 판정 경로 = 서버 가드와 같은 권한 키", () => {
  for (const [id, guardPath] of Object.entries(ADMIN_WRITE_GUARD_PATHS) as [AdminWriteGuardPathId, string][]) {
    it(`${id} (${guardPath})`, () => {
      const exp = EXPECT[id];
      expect(resolveAdminRouteAccess(guardPath).actionRequirement).toEqual(exp.requirement);
      for (const a of exp.api) expect(read(a.file)).toMatch(a.guard);
    });
  }
});
