// @vitest-environment jsdom
/** 재감사 v2 §6-13 (감사 E1) — 어드민 화면 API 실패 시 오류 코드 원문을 보이지 않는다 (거래 신고 처리 패널) */
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

vi.mock("next/link", () => ({ default: ({ children, href }: { children: unknown; href: string }) => <a href={href}>{children as never}</a> }));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => translate("ko", k as never), safeT: (k: string) => translate("ko", k as never), tt: (s: string) => s, language: "ko" }),
}));
/** 실패 안내 = 공용 토스트 (재감사 v2 §6-12 S5) — 토스트로 나간 문구를 모은다 */
const toastErrors: string[] = [];
vi.mock("@/components/admin/ui/AdminToastHost", () => ({
  useAdminToast: () => ({ error: (m: string) => toastErrors.push(m), success: () => {}, info: () => {} }),
}));
vi.mock("@/lib/admin/operator-ux/admin-confirm-action", () => ({ confirmAdminAction: vi.fn(async () => ({ ok: true, reason: "사유 입력" })) }));

import { AdminSanctionPanel } from "@/components/admin/reports/AdminSanctionPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null; let host: HTMLDivElement | null = null;
beforeEach(() => { toastErrors.length = 0; host = document.createElement("div"); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root!.unmount()); host!.remove(); });

async function clickReject() {
  await act(async () => root!.render(<AdminSanctionPanel reportId="r1" targetUserId="00000000-0000-0000-0000-000000000001" targetType="product" />));
  const label = translate("ko", "admin_report_action_reject" as never);
  const btn = [...host!.querySelectorAll("button")].find((b) => b.textContent?.includes(label));
  expect(btn, "반려 버튼").toBeTruthy();
  await act(async () => { btn!.click(); });
  await act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
}
const errText = () => toastErrors[toastErrors.length - 1] ?? "";

describe("거래 신고 처리 패널 — 실패 안내", () => {
  it("서버 403 {error:'forbidden'} → 권한 문구 (코드 원문 아님)", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 403, json: async () => ({ ok: false, error: "forbidden" }) })) as never;
    await clickReject();
    expect(errText()).not.toBe("forbidden");
    expect(errText()).toBe(translate("ko", "admin_api_err_forbidden" as never));
  });
  it("서버 500 본문 없음 → 일시 오류 문구 ('request_failed_500' 아님)", async () => {
    globalThis.fetch = vi.fn(async () => ({ ok: false, status: 500, json: async () => { throw new Error("not json"); } })) as never;
    await clickReject();
    expect(errText()).not.toMatch(/^request_failed_/);
    expect(errText()).toBe(translate("ko", "net_dibay_error" as never));
  });
  it("네트워크 끊김 → 네트워크 문구 ('network_error' 아님)", async () => {
    globalThis.fetch = vi.fn(async () => { throw new TypeError("Failed to fetch"); }) as never;
    await clickReject();
    expect(errText()).not.toBe("network_error");
    expect(errText()).toBe(translate("ko", "admin_network_error_please_try_again" as never));
  });
});
