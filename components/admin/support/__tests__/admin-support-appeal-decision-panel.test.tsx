// @vitest-environment jsdom
/**
 * 어드민 감사 마무리 R2 (G7) — 고객센터 상세 「받아들임 / 거절」 화면.
 * 이의제기 참조만 보임 · 권한 없으면 꺼짐 · L3 확인(사유 + 문의 번호 재입력) → API → 토스트 → 다시 읽기 · 판정 뒤엔 결과만.
 */
import "@/lib/i18n/admin-catalog";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shell = vi.hoisted(() => ({
  adminMe: { role: "admin", permissions: ["support"] as string[] } as { role: string; permissions: string[] } | null,
}));
const confirmSpy = vi.hoisted(() => vi.fn());

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, tt: (s: string) => s, language: "ko" }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/support" }));
vi.mock("@/components/admin/AdminShellContext", () => ({
  useAdminShell: () => ({ adminMe: shell.adminMe, adminMeLoading: false }),
}));
vi.mock("@/lib/admin/operator-ux/admin-confirm-action", () => ({
  confirmAdminAction: (input: Record<string, unknown>) => confirmSpy(input),
}));

import { AdminToastHost, resetAdminToastsForTest } from "@/components/admin/ui/AdminToastHost";
import { AdminSupportAppealDecisionPanel } from "@/components/admin/support/AdminSupportAppealDecisionPanel";
import { adminActionLevel } from "@/lib/admin/operator-ux/admin-action-levels";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function render(node: ReactNode) {
  if (!host) {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  }
  await act(async () => root!.render(node));
}
const q = (sel: string) => host!.querySelector<HTMLElement>(sel);
const qa = (sel: string) => [...host!.querySelectorAll<HTMLElement>(sel)];

const fetchSpy = vi.fn();
const onDecided = vi.fn(async () => undefined);

function panel(over: Partial<Parameters<typeof AdminSupportAppealDecisionPanel>[0]> = {}) {
  return (
    <>
      <AdminSupportAppealDecisionPanel
        caseId="case-1"
        publicCaseNo="CS-0001"
        referenceType="TRADE_SANCTION"
        decision={null}
        onDecided={onDecided}
        {...over}
      />
      <AdminToastHost />
    </>
  );
}

beforeEach(() => {
  resetAdminToastsForTest();
  shell.adminMe = { role: "admin", permissions: ["support"] };
  confirmSpy.mockReset();
  confirmSpy.mockResolvedValue({ ok: true, reason: "근거 확인" });
  fetchSpy.mockReset();
  onDecided.mockClear();
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
});

describe("고객센터 이의제기 판정 화면", () => {
  it("이의제기 참조가 아닌 문의에는 보이지 않는다", async () => {
    await render(panel({ referenceType: "STORE_ORDER" }));
    expect(q("[data-admin-support-appeal-decision]")).toBeNull();
  });

  it("거래·계정·모임 이의제기 문의에는 「받아들임 / 거절」 버튼 2개", async () => {
    for (const ref of ["TRADE_SANCTION", "ACCOUNT_MODERATION", "MOIM_SANCTION"]) {
      await render(panel({ referenceType: ref }));
      expect(qa("[data-admin-support-appeal-action]").map((b) => b.getAttribute("data-admin-support-appeal-action"))).toEqual([
        "accept",
        "reject",
      ]);
    }
  });

  it("고객센터 권한이 없으면 버튼이 꺼진다", async () => {
    shell.adminMe = { role: "admin", permissions: [] };
    await render(panel());
    for (const b of qa("[data-admin-support-appeal-action]")) expect((b as HTMLButtonElement).disabled).toBe(true);
  });

  it("받아들임 → L3 확인(문의 번호 재입력) → POST(사유) → 성공 토스트 → 다시 읽기", async () => {
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, id: "d1", decision: "accept", referenceType: "TRADE_SANCTION", released: true, caseClosed: true }), {
        status: 200,
      })
    );
    await render(panel());
    await act(async () => q('[data-admin-support-appeal-action="accept"]')!.click());
    expect(adminActionLevel("supportAppealDecide")).toBe("L3");
    expect(confirmSpy).toHaveBeenCalledWith(expect.objectContaining({ action: "supportAppealDecide", retypeValue: "CS-0001" }));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/admin/support/cases/case-1/appeal-decision");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ decision: "accept", reason: "근거 확인" });
    const toast = q("[data-admin-toast]");
    expect(toast?.getAttribute("data-admin-toast")).toBe("success");
    expect(toast?.textContent).toContain("admin_support_appeal_done_accept_released");
    expect(onDecided).toHaveBeenCalledWith("case-1");
  });

  it("거절 → 거절 토스트", async () => {
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, id: "d1", decision: "reject", referenceType: "MOIM_SANCTION", released: false, caseClosed: true }), {
        status: 200,
      })
    );
    await render(panel({ referenceType: "MOIM_SANCTION" }));
    await act(async () => q('[data-admin-support-appeal-action="reject"]')!.click());
    expect(JSON.parse(String((fetchSpy.mock.calls[0] as [string, RequestInit])[1].body))).toMatchObject({ decision: "reject" });
    expect(q("[data-admin-toast]")?.textContent).toContain("admin_support_appeal_done_reject");
  });

  it("확인창 취소 → 요청 없음", async () => {
    confirmSpy.mockResolvedValue({ ok: false });
    await render(panel());
    await act(async () => q('[data-admin-support-appeal-action="accept"]')!.click());
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("이미 판정됨(409) → 오류 토스트 + 다시 읽기 · 예전 DB(503) → 준비 안 됨 토스트", async () => {
    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "conflict" }), { status: 409 }));
    await render(panel());
    await act(async () => q('[data-admin-support-appeal-action="accept"]')!.click());
    expect(q("[data-admin-toast]")?.getAttribute("data-admin-toast")).toBe("error");
    expect(q("[data-admin-toast]")?.textContent).toContain("admin_support_appeal_error_conflict");
    expect(onDecided).toHaveBeenCalledTimes(1);

    fetchSpy.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: "appeal_decision_unavailable" }), { status: 503 }));
    await act(async () => q('[data-admin-support-appeal-action="reject"]')!.click());
    expect(qa("[data-admin-toast]").map((x) => x.textContent ?? "").join("|")).toContain("admin_support_appeal_error_unavailable");
    expect(onDecided).toHaveBeenCalledTimes(1);
  });

  it("판정이 있으면 버튼 대신 결과(받아들였음·사유)만", async () => {
    await render(
      panel({ decision: { decision: "accept", reason: "증빙 확인", decided_by: "admin-1", decided_at: "2026-12-04T01:00:00Z" } })
    );
    expect(qa("[data-admin-support-appeal-action]")).toHaveLength(0);
    const box = q('[data-admin-support-appeal-decided="accept"]');
    expect(box?.textContent).toContain("admin_support_appeal_accepted");
    expect(box?.textContent).toContain("증빙 확인");
  });

  it("이미 풀렸거나 끝난 제재(already_lifted) 받아들임 → 「바뀐 것 없음」 성공 토스트", async () => {
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({ ok: true, id: "d1", decision: "accept", referenceType: "TRADE_SANCTION", released: false, caseClosed: true, notReleasedReason: "already_lifted" }),
        { status: 200 }
      )
    );
    await render(panel());
    await act(async () => q('[data-admin-support-appeal-action="accept"]')!.click());
    expect(q("[data-admin-toast]")?.getAttribute("data-admin-toast")).toBe("success");
    expect(q("[data-admin-toast]")?.textContent).toContain("admin_support_appeal_done_accept_not_active");
  });

  const REASON_KEYS: Record<string, string> = {
    not_requester_target: "admin_support_appeal_not_releasable_not_requester_target",
    superseded_by_later_action: "admin_support_appeal_not_releasable_superseded",
    level_not_releasable: "admin_support_appeal_not_releasable_level",
    unlinked: "admin_support_appeal_not_releasable_unlinked",
  };
  for (const [reason, key] of Object.entries(REASON_KEYS)) {
    it(`제재가 아직 걸려 있음(409 ${reason}) → 이유별 오류 토스트 · 버튼 유지(판정 없음)`, async () => {
      fetchSpy.mockResolvedValue(new Response(JSON.stringify({ ok: false, error: "not_releasable", notReleasedReason: reason }), { status: 409 }));
      await render(panel());
      await act(async () => q('[data-admin-support-appeal-action="accept"]')!.click());
      expect(q("[data-admin-toast]")?.getAttribute("data-admin-toast")).toBe("error");
      expect(q("[data-admin-toast]")?.textContent).toContain(key);
      expect(qa("[data-admin-support-appeal-action]")).toHaveLength(2);
    });
  }
});
