/**
 * 재감사 v2 §4-5 — 권한 판정이 없던 쓰기 버튼 (보고서 지목 3곳 · 래칫이 못 잡는 형태).
 * - `AdminPointAdjustPanel`: 지급·회수 POST `points/adjust` = 돈 처리(재무 키). 부르는 화면이 `actionAllowed` 를 넘기지 않으면(커뮤니티 시트)
 *   판정이 없었다 → 패널 안에서 돈 처리 판정(`ADMIN_MONEY_ACTION_ROUTE`)으로 버튼을 끄고 이유를 보인다. 부르는 쪽 속성은 없앤다(단일 판정).
 * - `AdminBusinessCcManageEditors`: 매장 PATCH(business) 저장 버튼마다 판정.
 * - `AdminSupportPage`: 우선순위 선택(PATCH `support/cases/[id]` = support)에 판정.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

describe("포인트 지급·회수 패널 = 돈 처리 판정", () => {
  const src = read("components/admin/points/AdminPointAdjustPanel.tsx");
  it("지급·회수 버튼이 돈 처리 경로로 판정된 막힘 버튼이다", () => {
    expect(src).toMatch(/useAdminWriteGuard\(ADMIN_MONEY_ACTION_ROUTE\)/);
    expect(src.match(/<AdminGuardedButton[\s\S]*?guardPath=\{ADMIN_MONEY_ACTION_ROUTE\}/g) ?? []).toHaveLength(2);
    expect(src).not.toMatch(/actionAllowed/);
  });
  it("부르는 화면은 판정 속성을 넘기지 않는다 (커뮤니티 시트·회원 상세·포인트 장부)", () => {
    for (const f of [
      "components/admin/points/AdminPointLedgerPage.tsx",
      "components/admin/community/points/AdminCommunityPointsPage.tsx",
      "components/admin/community/members/AdminCommunityMemberDetailPage.tsx",
    ]) {
      expect(read(f)).not.toMatch(/<AdminPointAdjustPanel[^>]*actionAllowed/);
    }
  });
});

describe("매장 관리 편집기 저장 버튼 = business 판정", () => {
  const src = read("components/admin/business/AdminBusinessCcManageEditors.tsx");
  it("매장 PATCH 를 부르는 편집기마다 막힘 버튼이 있다", () => {
    const editors = src.split(/\nexport function /).slice(1);
    for (const body of editors) {
      if (!/fetch\(`\/api\/admin\/stores\/\$\{encodeURIComponent\(\w+(?:\.id)?\)\}`,\s*\{\s*method: "PATCH"/.test(body)) continue;
      const name = body.slice(0, body.indexOf("("));
      expect({ name, guarded: /<AdminGuardedButton[\s\S]*?guardPath="\/admin\/business"/.test(body) }).toEqual({ name, guarded: true });
    }
  });
});

describe("고객지원 우선순위 선택 = support 판정", () => {
  it("선택 칸이 쓰기 판정으로 꺼지고 이유를 보인다", () => {
    const src = read("components/admin/support/AdminSupportPage.tsx");
    const sel = src.slice(src.lastIndexOf("<select", src.indexOf('data-admin-support-priority="1"')), src.indexOf('data-admin-support-priority="1"'));
    expect(sel).toContain("writeGuard.buttonProps.disabled");
    expect(sel).toContain("title={writeGuard.buttonProps.title}");
  });
});

/**
 * 병합 전 재감사 (2026-12-04 결함 1) — 충전 승인·반려 서버는 `requireAdminMoneyAction`(재무 키 · 범위 밖은 finance 만)을 거친다.
 * 화면이 충전 종류 경로(point·business)로만 판정하면 정보 공유 키만 가진 운영자에게 버튼이 켜지고 눌러서 403.
 * 승인·반려 = 돈 처리 판정을 반드시 함께 · 보류(포인트)는 point 범위 가드 그대로.
 */
describe("충전 승인·반려 버튼 = 돈 처리 판정 포함", () => {
  it("광고 콘솔 충전 표: 승인·반려 버튼은 돈 처리 경로를 함께 요구하고, 보류는 요구하지 않는다", () => {
    const src = read("components/admin/ads-console/charges/AdsConsoleChargesView.tsx");
    const buttons = src.match(/<AdminGuardedButton[\s\S]*?<\/AdminGuardedButton>/g) ?? [];
    const decide = buttons.filter((b) => /act\(r, "(approve|reject)"\)/.test(b));
    const hold = buttons.filter((b) => /act\(r, "hold"\)/.test(b));
    expect(decide.length).toBe(4);
    for (const b of decide) expect(b).toMatch(/requireAlso=\{ADMIN_WRITE_GUARD_PATHS\.moneyAction\}|guardPath=\{ADMIN_WRITE_GUARD_PATHS\.moneyAction\}/);
    expect(hold.length).toBe(1);
    for (const b of hold) expect(b).not.toMatch(/moneyAction/);
  });
  it("포인트 충전 처리 패널: 승인·반려는 돈 처리 판정까지 통과해야 켜진다", () => {
    const src = read("components/admin/points/AdminPointActionPanel.tsx");
    expect(src).toMatch(/useAdminRouteAction\(ADMIN_MONEY_ACTION_ROUTE\)/);
    const approve = src.slice(src.lastIndexOf("<AdminActionButton", src.indexOf('doAction("approve")')), src.indexOf('doAction("approve")'));
    const reject = src.slice(src.lastIndexOf("<AdminActionButton", src.indexOf('doAction("reject")')), src.indexOf('doAction("reject")'));
    expect(approve).toMatch(/decideDisabled/);
    expect(reject).toMatch(/decideDisabled/);
    expect(src).toMatch(/decideDisabled\s*=\s*actDisabled\s*\|\|\s*!moneyAction\.allowed/);
  });
  it("막힘 버튼 감싸개는 두 번째 판정(requireAlso)을 지원한다 — 둘 다 허용일 때만 켜짐", () => {
    const src = read("components/admin/ui/AdminGuardedButton.tsx");
    expect(src).toMatch(/requireAlso\?: string/);
    expect(src).toMatch(/useAdminWriteGuard\(requireAlso \?\? guardPath\)/);
    expect(src).toMatch(/writeGuard\.guard\(\)\s*\|\|\s*!alsoGuard\.guard\(\)|!writeGuard\.guard\(\)\s*\|\|\s*!alsoGuard\.guard\(\)/);
  });
});
