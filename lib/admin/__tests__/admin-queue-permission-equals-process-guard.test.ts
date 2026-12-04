/**
 * 병합 전 재감사 5 — 처리 대기 칸의 권한(숫자·종·소리를 받는 사람) = 그 칸을 처리하는 API 가드의 키.
 * 예전: 돈 처리(승인·지급)는 재무 키(`requireAdminMoneyAction`)로 바뀌었는데 칸 권한은 business·point 로 남아,
 * business 만 있는 운영자는 숫자를 보고 처리하면 403, 재무만 있는 운영자는 숫자·소리를 못 받았다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_ACTION_QUEUE_REGISTRY, adminQueueCategoryPermitted } from "@/lib/admin/admin-action-queue-registry";
import { ADMIN_MONEY_PERMISSION_KEY } from "@/lib/admin/access/admin-money-action-list";

/** 칸 → 처리(승인·지급·반려) 코드 파일. 이 파일이 돈 가드를 쓰면 칸 권한은 재무 키여야 한다. */
const PROCESS_FILE: Record<string, string> = {
  cash_charges: "app/api/admin/business-cash-charges/route.ts",
  user_charges: "lib/admin/shared-handlers/admin-point-charge-item.ts",
  coin_withdrawals: "app/api/admin/coin-withdrawals/route.ts",
  gift_payout_pending: "app/api/admin/gift-certificates/payouts/route.ts",
};

describe("처리 대기 칸 권한 = 처리 API 가드 키 (재감사 5)", () => {
  for (const [key, file] of Object.entries(PROCESS_FILE)) {
    it(`${key} — 처리 = 돈 가드 → 칸 처리 키 = ${ADMIN_MONEY_PERMISSION_KEY} (화면 열람 키는 그대로)`, () => {
      const code = readFileSync(join(process.cwd(), file), "utf8");
      expect(code).toMatch(/\brequireAdminMoneyAction\s*\(/);
      const def = ADMIN_ACTION_QUEUE_REGISTRY.find((d) => d.key === key);
      expect(def?.processPermission).toBe(ADMIN_MONEY_PERMISSION_KEY);
    });
  }

  it("숫자·소리 판정 = 화면 키 + 처리 키 둘 다 (business 만 = 안 받음 · finance 만 = 화면을 못 여니 안 받음 · 둘 다 = 받음)", () => {
    const def = ADMIN_ACTION_QUEUE_REGISTRY.find((d) => d.key === "cash_charges")!;
    const has = (keys: string[]) => (k: string) => keys.includes(k);
    expect(adminQueueCategoryPermitted(def, has(["business"]))).toBe(false);
    expect(adminQueueCategoryPermitted(def, has(["finance"]))).toBe(false);
    expect(adminQueueCategoryPermitted(def, has(["business", "finance"]))).toBe(true);
  });

  it("종 숫자·실시간 소리·대시보드가 같은 판정 함수를 쓴다 (칸 권한을 따로 해석하지 않음)", () => {
    for (const f of ["lib/admin/admin-action-queue.ts", "lib/admin/sound/admin-ops-sound-permission.ts"]) {
      const code = readFileSync(join(process.cwd(), f), "utf8");
      expect(code).toMatch(/adminQueueCategoryPermitted\(/);
      expect(code).not.toMatch(/def\.requiredPermission\s*==\s*null|d\.requiredPermission\s*==\s*null/);
    }
  });
});
