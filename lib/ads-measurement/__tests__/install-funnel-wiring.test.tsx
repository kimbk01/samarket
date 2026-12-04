// @vitest-environment jsdom
/**
 * 설치 단계 측정 — 화면 연결 지점 (docs/marketing/install-funnel-measurement-design-2026-12-04.md M3)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";

const report = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/ads-measurement/install-referral.client", () => ({ reportInstallStepOnce: report, installInstallReferral: vi.fn(), linkInstallReferralIfDue: vi.fn(), reportInstallReferralIfDue: vi.fn() }));
const nav = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

import { InstallFunnelNavProbe } from "@/components/app/InstallFunnelNavProbe";
import { openLoginRequiredSheet } from "@/lib/auth/require-auth-action";
import { reportAuthLoginFailure } from "@/lib/telemetry/auth-failure-telemetry.client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  report.mockClear();
  nav.pathname = "/";
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  vi.unstubAllGlobals();
});

function render() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<InstallFunnelNavProbe />));
}
function rerenderAt(path: string) {
  nav.pathname = path;
  act(() => root!.render(<InstallFunnelNavProbe />));
}

describe("둘러봄 — 누른 뒤 주소가 처음 바뀔 때 1번", () => {
  it("누르기 전 주소 변화(앱이 스스로 이동)는 세지 않는다", () => {
    render();
    rerenderAt("/home");
    expect(report).not.toHaveBeenCalled();
  });

  it("누른 뒤 다른 주소 → 1번, 이후 이동은 무시", () => {
    render();
    window.dispatchEvent(new Event("pointerdown"));
    rerenderAt("/market");
    rerenderAt("/philife");
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith("first_nav", null, { guestOnly: true });
  });
});

describe("로그인 창 · 실패 연결", () => {
  it("로그인 창을 열면 회원 기능 종류를 이유로 (비회원만)", () => {
    openLoginRequiredSheet({ actionType: "trade_chat", next: "/market" });
    expect(report).toHaveBeenCalledWith("login_prompt", "trade_chat", { guestOnly: true });
  });

  it("로그인 취소·실패 보고 때 같이 (흐름당 1번)", () => {
    const base = { provider: "google", platform: "android", flowKind: null, errorCode: null, reason: null, lastStage: null, elapsedMs: 1, nativeErrorCode: null };
    reportAuthLoginFailure({ ...base, authFlowId: "f1", result: "cancel" });
    reportAuthLoginFailure({ ...base, authFlowId: "f1", result: "cancel" });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith("login_fail", "cancel");
  });
});

describe("로그인 시작 연결 (구조 확인)", () => {
  it("OAuth 시작·아이디 로그인 제출·로그인 화면·내정보 비회원 칸에 연결", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (p: string) => readFileSync(`${process.cwd()}/${p}`, "utf8");
    expect(read("lib/auth/oauth/use-oauth-login.ts")).toContain('reportInstallStepOnce("login_start", provider)');
    expect(read("components/auth/usePasswordLogin.ts")).toContain('reportInstallStepOnce("login_start", "password")');
    expect(read("app/login/LoginPageClient.tsx")).toContain('reportInstallStepOnce("login_prompt", "login_page", { guestOnly: true })');
    expect(read("components/auth/AuthLoginPanel.tsx")).toContain('reportInstallStepOnce("login_prompt", "mypage_guest", { guestOnly: true })');
  });
});
