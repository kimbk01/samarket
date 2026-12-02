/**
 * R7 (재감사 2026-11-03) ratchet — 관리자 재무 화면의 Cash 금액은 소수점 2자리 고정
 * (`formatFinanceAmount({ wallet: "CASH" … })` / `formatCashPhp2`). `formatAdminPhp`(소수 0~2자리 → 「₱22.5」)·
 * `formatAdminPhpMinor`·`formatMoneyPhp`(정수 반올림)로 Cash·수수료·미납·잔액 값을 그리면 실패한다.
 * Point·Coin 은 정수 그대로. 판매(gross)·상품 소계·지급 의무(payable) 같은 비-Cash 페소 값은 허용.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MESSAGES } from "@/lib/i18n/messages";
import { formatOrderMoneyChainEventAmount } from "@/components/finance/OrderMoneyChainView";

const ROOT = process.cwd();

const CASH_SCREENS = [
  "components/finance/OrderMoneyChainView.tsx",
  "components/finance/AdminFinanceStoreViews.tsx",
  "components/finance/AdminFinanceOutstandingView.tsx",
  "components/admin/finance/settlement/AdminFinanceSettlementView.tsx",
  "components/admin/finance/settlement/SettlementStorePanel.tsx",
  "components/admin/finance/settlement/SettlementQueuePanel.tsx",
] as const;

/** Cash 성격 값 이름 — 이 이름이 인자에 들어가면 PHP 포맷터 금지. */
const CASH_ARG = /fee|cash|outstanding|minor|balance|topup|top_up|charge|due\b|paid|settlementFee|obligation/i;

function callArgs(src: string, openParen: number): string {
  let depth = 0;
  for (let i = openParen; i < src.length; i++) {
    const c = src[i];
    if (c === "(") depth++;
    else if (c === ")") {
      depth--;
      if (depth === 0) return src.slice(openParen + 1, i);
    }
  }
  return src.slice(openParen + 1);
}

function violations(rel: string): string[] {
  const src = readFileSync(path.join(ROOT, rel), "utf8");
  const out: string[] = [];
  if (/\bformatAdminPhpMinor\s*\(/.test(src)) out.push(`${rel}: formatAdminPhpMinor (Cash centavo → 2자리 아님)`);
  const re = /\b(formatAdminPhp|formatMoneyPhp|formatPrice)\s*\(/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const args = callArgs(src, m.index + m[0].length - 1);
    if (CASH_ARG.test(args)) out.push(`${rel}: ${m[1]}(${args.trim()})`);
  }
  return out;
}

describe("R7 — 관리자 재무 Cash 공용 표시 ratchet (12-02 정수 PHP)", () => {
  it("Cash·수수료·미납·잔액을 formatAdminPhp*/formatMoneyPhp 로 그리지 않는다", () => {
    const all = CASH_SCREENS.flatMap(violations);
    expect(all).toEqual([]);
  });

  it("주문 돈 흐름 타임라인 줄: Cash = 정수 PHP, Coin = 정수, 판매 줄 = 페소", () => {
    expect(formatOrderMoneyChainEventAmount({ wallet: "CASH", amount: 23, amountMinor: 2250 })).toBe("₱23");
    expect(formatOrderMoneyChainEventAmount({ wallet: "CASH", amount: 1234.5, amountMinor: null })).toBe("₱1,235");
    expect(formatOrderMoneyChainEventAmount({ wallet: "CASH", amount: null, amountMinor: null })).toBe("—");
    expect(formatOrderMoneyChainEventAmount({ wallet: "COIN", amount: 120, amountMinor: null })).toContain("120");
    expect(formatOrderMoneyChainEventAmount({ wallet: "COIN", amount: 120, amountMinor: null })).not.toContain(".");
    expect(formatOrderMoneyChainEventAmount({ wallet: "SETTLEMENT", amount: 500, amountMinor: null })).toBe("₱500");
  });

  it("주문 돈 흐름 시각은 UTC 원문이 아니라 PHT 관리자 포맷", () => {
    const src = readFileSync(path.join(ROOT, "components/finance/OrderMoneyChainView.tsx"), "utf8");
    expect(src).not.toMatch(/\{ev\.at\}/);
    expect(src).toMatch(/formatAdminManilaDateTime\(ev\.at\)/);
  });

  it("미납 목록: 회계 열 유지 — Outstanding Created/Collected 복원 (F-2 · Owner 관리자 회계 용어 변경 금지)", () => {
    const src = readFileSync(path.join(ROOT, "components/finance/AdminFinanceOutstandingView.tsx"), "utf8");
    /** 언어 SSOT B4: 열 이름은 카탈로그 키 — 코드 모양 + 카탈로그 값으로 확인 (화면 글자 그대로) */
    expect(src).toContain(`t("admin_finance_outstanding_created")`);
    expect(MESSAGES.ko.admin_finance_outstanding_created).toBe("Outstanding Created");
    expect(src).toContain(`t("admin_finance_collected")`);
    expect(MESSAGES.ko.admin_finance_collected).toBe("Outstanding Collected");
    expect(MESSAGES.en.admin_finance_collected).toBe("Collected");
    // 감면 작업 S1 (2026-11-30) — 「부과 수수료」(원래 부과) 열 1개 추가로 표 최소 폭 56 → 62rem
    expect(src).toMatch(/min-w-\[62rem\]/);
    // 남은 열의 회계 용어는 유지
    expect(src).toContain(`t("admin_finance_fee_due")`);
    expect(MESSAGES.ko.admin_finance_fee_due).toBe("Fee Due");
    expect(src).toContain(`t("admin_finance_cash_paid")`);
    expect(MESSAGES.ko.admin_finance_cash_paid).toBe("Cash Paid");
    expect(src).toContain(`t("admin_finance_remaining")`);
    expect(MESSAGES.ko.admin_finance_remaining).toBe("Remaining");
  });
});
