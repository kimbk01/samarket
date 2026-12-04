/**
 * 재감사 v2 §4-1·4-2 · 결정 1 — 돈 처리는 `requireAdminMoneyAction` 하나(재무 키 + 사유 2자 + 감사)로만.
 * 돈 DB 함수 이름이나 그 함수를 부르는 서버 함수를 쓰는 관리자 route·관리자 lib 가 이 가드를 쓰지 않으면 실패한다.
 */
import { describe, expect, it } from "vitest";
import { ADMIN_MONEY_ACTIONS, ADMIN_MONEY_RPC_NAMES } from "@/lib/admin/access/admin-money-action-list";
import {
  adminRouteFiles,
  isPendingDeletionRouteFile,
  readRepo,
  stripComments,
  walkFiles,
} from "@/lib/admin/__tests__/admin-route-static-scan";

/** 돈이 움직이는 서버 함수(돈 DB 함수를 부르는 층). 이 함수를 부르는 관리자 코드는 가드가 있어야 한다. */
const MONEY_WRITER_FUNCTIONS = [
  "rejectCoinWithdrawal",
  "markCoinWithdrawalPaid",
  "approveBusinessCashTopUpRequest",
  "rejectBusinessCashTopUpRequest",
  "payGiftRailToStore",
  "adminEndDeliveryAdWithRefund",
  "adminEndOwnerPopupWithRefund",
  "adminTransitionDeliveryAdCampaign",
  "runTradePromotionAction",
  "runCommunityPromotionOrderAction",
  "runFeedAdAdminAction",
  "updatePointReclaimPolicyDb",
  "adjustAdminUserPoints",
  // 병합 전 재감사 3: 정보 공유 글 숨김·삭제가 운영 귀책이면 상위노출 환급 (admin_community_post_moderate → admin_promotion_end)
  "moderateCommunityPostWithPromotions",
  "callAdminPromotionEnd",
] as const;

/** 돈 함수를 정의하는 층(가드는 부르는 쪽 책임) — 정의 파일만. */
const WRITER_DEFINITION_FILES = new Set([
  "lib/admin/advertising-workspace/feed-ad-admin-actions.ts",
  "lib/admin/trade-admin/trade-promotion-admin.ts",
  "lib/admin/community-admin/community-promotion-order-action.ts",
  "lib/admin/points/admin-user-points-adjust.ts",
  "lib/admin/community-admin/community-post-moderate-rpc.ts",
  "lib/admin/community-admin/community-promotion-admin.ts",
]);

/**
 * 가드 없이 돈 함수를 부르지만 돈 결정이 아닌 곳 — 이유를 적는다.
 * (관리자가 금액을 정하지 않는 연쇄 처리: 글 제재로 상위노출이 함께 끝날 때 DB 가 정한 환급)
 */
const EXEMPT: Record<string, string> = {};

function callsName(code: string, name: string): boolean {
  return new RegExp(`\\b${name}\\s*\\(`).test(code);
}

function mentionsRpc(code: string, rpc: string): boolean {
  return new RegExp(`["'\`]${rpc}["'\`]`).test(code);
}

const scanFiles = [
  ...adminRouteFiles().filter((f) => !isPendingDeletionRouteFile(f)),
  ...walkFiles("lib/admin", (rel) => /\.tsx?$/.test(rel)),
];

describe("돈 처리 단일 가드", () => {
  it("목록의 돈 처리마다 감사 동작 이름이 있다", () => {
    for (const [k, v] of Object.entries(ADMIN_MONEY_ACTIONS)) expect(v.auditAction, k).toMatch(/\S/);
    expect(ADMIN_MONEY_RPC_NAMES).toContain("coin_withdrawal_mark_paid");
    expect(ADMIN_MONEY_RPC_NAMES).toContain("admin_adjust_user_points");
  });

  it("가드는 재무 키 하나 + 사유 + 감사 — 다른 키로 열지 않는다", () => {
    const src = stripComments(readRepo("lib/admin/access/admin-money-actions.ts"));
    expect(src).toContain('requireAdminPermission("finance")');
    expect(src).toContain("parseAdminReason");
    expect(src).toContain("appendAdminRouteAudit");
    expect(src).not.toMatch(/requireAdminPermissionInScope|"business"|"ads"|"point"|"community"/);
  });

  it("돈 DB 함수·돈 서버 함수를 부르는 관리자 코드는 requireAdminMoneyAction 을 부른다", () => {
    const missing: string[] = [];
    for (const f of scanFiles) {
      if (f === "lib/admin/access/admin-money-action-list.ts" || f === "lib/admin/access/admin-money-actions.ts") continue;
      if (f.includes("/__tests__/")) continue;
      const code = stripComments(readRepo(f));
      const hasGuard = /\brequireAdminMoneyAction\s*\(/.test(code);
      if (hasGuard) continue;
      const hits: string[] = [];
      for (const rpc of ADMIN_MONEY_RPC_NAMES) if (mentionsRpc(code, rpc)) hits.push(rpc);
      for (const fn of MONEY_WRITER_FUNCTIONS) {
        if (!callsName(code, fn)) continue;
        if (WRITER_DEFINITION_FILES.has(f) && new RegExp(`function\\s+${fn}\\b`).test(code)) continue;
        if (EXEMPT[`${f}.${fn}`]) continue;
        hits.push(fn);
      }
      if (/GIFT_RPCS\.instance(Suspend|Resume|AdjustValidity)/.test(code)) hits.push("GIFT_RPCS.instance*");
      if (hits.length && !EXEMPT[f]) missing.push(`${f}: ${hits.join(", ")}`);
    }
    expect(missing).toEqual([]);
  });

  it("가드를 쓰는 곳은 감사도 남긴다 (`.audit(` · 또는 같은 처리 안 감사 이름 `auditedBy:`)", () => {
    const noAudit: string[] = [];
    for (const f of scanFiles) {
      if (f.startsWith("lib/admin/access/admin-money-action")) continue;
      const code = stripComments(readRepo(f));
      if (!/\brequireAdminMoneyAction\s*\(/.test(code)) continue;
      if (!/\.audit\s*\(/.test(code) && !/\bauditedBy\s*:\s*["'`]\S/.test(code)) noAudit.push(f);
    }
    expect(noAudit).toEqual([]);
  });

  it("포인트 지급·회수는 한 처리기 — 회원 상세·중앙·마켓이 같은 lib 를 쓴다 (§7 2벌 통합)", () => {
    for (const f of [
      "app/api/admin/points/adjust/route.ts",
      "app/api/admin/trade/points/adjust/route.ts",
      "app/api/admin/users/[id]/points/route.ts",
    ]) {
      const code = stripComments(readRepo(f));
      expect(code, f).toMatch(/adjustAdminUserPoints|handleAdminUserPointsAdjust/);
      expect(code, f).not.toContain('"admin_adjust_user_points"');
    }
    const callers = scanFiles.filter(
      (f) => !f.startsWith("lib/admin/access/admin-money-action") && mentionsRpc(stripComments(readRepo(f)), "admin_adjust_user_points")
    );
    expect(callers).toEqual(["lib/admin/points/admin-user-points-adjust.ts"]);
  });
});
