// @vitest-environment jsdom
import "@/lib/i18n/admin-catalog";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "@/lib/i18n/messages";

/**
 * 정보 공유 단독 운영 4단계 화면 — C12 모임 상세 「모임 종료」(위험 L2) · C15 포인트 지급 시트 회원 미리 채움.
 */

const adminMeState = { loading: false, moim: true };
vi.mock("@/hooks/useAdminMe", () => ({
  useAdminMe: () => ({
    loading: adminMeState.loading,
    hasPermission: (k: string) => k === "moim" && adminMeState.moim,
    isSuperAdmin: false,
    permissions: adminMeState.moim ? ["moim"] : [],
    snapshot: null,
    refresh: async () => null,
    uiRole: "operator",
  }),
}));
vi.mock("@/components/admin/AdminShellContext", () => ({ useAdminShell: () => ({ adminMe: null, adminMeLoading: false }) }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/admin/community/moims/x",
}));

import { MoimLifecycleButtons } from "@/components/admin/moim/AdminMoimDetailPage";
import { AdminPointAdjustPanel } from "@/components/admin/points/AdminPointAdjustPanel";

let host: HTMLDivElement;
let root: Root;
const both = (key: string) => [translate("ko", key as never), translate("en", key as never)];
const button = (key: string) => [...document.querySelectorAll("button")].find((b) => both(key).includes(b.textContent ?? ""));

function typeInto(el: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  adminMeState.loading = false;
  adminMeState.moim = true;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const MOIM = "11111111-1111-4111-8111-111111111111";
const UPDATED = "2026-12-02T03:04:05.123456+00:00";

describe("C12 모임 상세 「모임 종료」", () => {
  const render = (status: string, onSettled = vi.fn()) =>
    act(() => root.render(createElement(MoimLifecycleButtons, { moimId: MOIM, status, name: "볼링 모임", updatedAt: UPDATED, onSettled })));

  it("운영 중 모임 · moim 권한 → 버튼(위험) 켜짐 · 권한 로딩 중엔 꺼짐 · 종료·삭제 모임엔 없음 (최고관리자 아님)", () => {
    render("active");
    expect(button("admin_moim_close_group")?.disabled).toBe(false);
    expect(button("admin_moim_delete")).toBeUndefined();
    adminMeState.loading = true;
    render("active");
    expect(button("admin_moim_close_group")?.disabled).toBe(true);
    adminMeState.loading = false;
    render("closed");
    expect(button("admin_moim_close_group")).toBeUndefined();
    render("deleted");
    expect(button("admin_moim_close_group")).toBeUndefined();
  });

  it("시트: 안내 → 사유 입력 → 확인 → POST {action:close, reason, expectedUpdatedAt} · 완료", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const onSettled = vi.fn();
    render("active", onSettled);
    act(() => button("admin_moim_close_group")!.click());
    expect(both("admin_moim_close_group_notice").some((s) => document.body.textContent?.includes(s))).toBe(true);
    const textarea = document.querySelector("textarea") as HTMLTextAreaElement;
    act(() => typeInto(textarea, "운영 정책 위반"));
    const next = () => [...document.querySelectorAll("button")].at(-1)!;
    act(() => next().click());
    await act(async () => {
      next().click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/admin/moim/moims/${MOIM}/lifecycle`);
    expect(JSON.parse(String(init?.body))).toEqual({ action: "close", reason: "운영 정책 위반", expectedUpdatedAt: UPDATED });
    expect(onSettled).toHaveBeenCalledWith("done");
  });

  it("다른 관리자가 먼저 바꿨으면(409) stale 로 끝난다(새로 불러오기)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: false, error: "moim_conflict" }), { status: 409 })));
    const onSettled = vi.fn();
    render("active", onSettled);
    act(() => button("admin_moim_close_group")!.click());
    act(() => typeInto(document.querySelector("textarea") as HTMLTextAreaElement, "운영 정책 위반"));
    const next = () => [...document.querySelectorAll("button")].at(-1)!;
    act(() => next().click());
    await act(async () => {
      next().click();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(onSettled).toHaveBeenCalledWith("stale");
  });
});

describe("C15 포인트 지급 시트 — 회원 미리 채움", () => {
  const userInput = () => document.querySelector("input[data-point-adjust-user-id]") as HTMLInputElement;
  const inputs = () => [...document.querySelectorAll("input")] as HTMLInputElement[];

  it("initialUserId·initialMemberLabel 이 있으면 회원 칸을 채운다 · 값이 늦게 와도 다시 채운다", () => {
    act(() => root.render(createElement(AdminPointAdjustPanel, { initialUserId: "user-1", initialMemberLabel: "홍길동" })));
    expect(userInput().value).toBe("user-1");
    expect(inputs()[1]!.value).toBe("홍길동");
    act(() => root.render(createElement(AdminPointAdjustPanel, { initialUserId: "user-2", initialMemberLabel: "김철수" })));
    expect(userInput().value).toBe("user-2");
    expect(inputs()[1]!.value).toBe("김철수");
  });

  it("prop 이 없으면(재무 화면) 빈 칸 그대로", () => {
    act(() => root.render(createElement(AdminPointAdjustPanel, {})));
    expect(userInput().value).toBe("");
    expect(inputs()[1]!.value).toBe("");
  });
});
