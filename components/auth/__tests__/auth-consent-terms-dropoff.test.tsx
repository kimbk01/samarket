// @vitest-environment jsdom
/**
 * 가입 약관 화면 이탈 수리 (docs/audit/signup-terms-dropoff-audit-design-2026-12-02.md · Owner 「네, 3개 구현」 2026-12-02)
 *  - S4: 신규 가입 화면에는 「회원탈퇴」 링크가 없다 (재동의 화면은 그대로)
 *  - S1: 화면 표시·저장 거절·화면 벗어남이 `/api/telemetry/signup-terms` 로 기록된다 (사용자 ID·생년월일 값 없음)
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/auth/onboarding/terms",
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, safeT: (k: string) => k, language: "en" }),
}));
vi.mock("@/components/my/settings/LogoutContent", () => ({
  LogoutActionTrigger: ({ label, onConfirmStart }: { label?: string; onConfirmStart?: () => void }) => (
    <button type="button" data-testid="registration-exit" onClick={() => onConfirmStart?.()}>
      {label}
    </button>
  ),
}));
vi.mock("@/components/legal/ConsentLegalDocSheet", () => ({ ConsentLegalDocSheet: () => null }));

import { AuthConsentForm } from "@/components/auth/AuthConsentForm";
import { MYPAGE_HOME_ACCOUNT_LEAVE_HREF } from "@/lib/mypage/mypage-home-hub-links";
import { SIGNUP_TERMS_TELEMETRY_ENDPOINT } from "@/lib/telemetry/signup-terms-telemetry-contract";

type Beacon = { url: string; body: Record<string, unknown> };
let beacons: Beacon[] = [];
let container: HTMLDivElement;
let root: Root;

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

beforeEach(() => {
  const local: Beacon[] = [];
  beacons = local;
  const pending: Promise<void>[] = [];
  Object.defineProperty(window.navigator, "sendBeacon", {
    configurable: true,
    value: (url: string, data: Blob) => {
      pending.push(readBlob(data).then((text) => void local.push({ url, body: JSON.parse(text) })));
      return true;
    },
  });
  (globalThis as { __beaconPending?: Promise<void>[] }).__beaconPending = pending;
  // jsdom 에는 scrollIntoView 가 없다 — 빠진 칸으로 이동하는 동작은 이 시험의 대상이 아님
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function flushBeacons() {
  await Promise.all((globalThis as { __beaconPending?: Promise<void>[] }).__beaconPending ?? []);
}

function render(props: Partial<Parameters<typeof AuthConsentForm>[0]> = {}) {
  act(() => {
    root.render(
      <AuthConsentForm
        requiredVersions={{ termsVersion: "t1", privacyVersion: "p1" }}
        {...(props as object)}
      />,
    );
  });
}

function leaveLink(): Element | null {
  return container.querySelector(`a[href="${MYPAGE_HOME_ACCOUNT_LEAVE_HREF}"]`);
}

describe("가입 약관 화면 — 신규 가입 탈퇴 링크 숨김 (S4)", () => {
  it("신규 가입: 「회원탈퇴」 링크가 없다 · 「고객센터」·「가입 취소」는 있다", () => {
    render();
    expect(leaveLink()).toBeNull();
    expect(container.textContent).toContain("auth_consent_escape_support");
    expect(container.querySelector('[data-testid="registration-exit"]')?.textContent).toBe("auth_reg_cancel");
  });

  it("재동의(이미 가입한 회원): 「회원탈퇴」 링크가 그대로 있다", () => {
    render({ priorConsent: true });
    expect(leaveLink()).not.toBeNull();
  });
});

describe("가입 약관 화면 — 흐름 기록 (S1)", () => {
  it("표시 → 빈 채로 저장 = shown·submit·rejected(both_required) — 모두 같은 화면 ID, 신규 가입", async () => {
    render();
    const submit = container.querySelector('[data-testid="auth-consent-submit"]') as HTMLButtonElement;
    await act(async () => {
      submit.click();
    });
    await flushBeacons();
    expect(beacons.every((b) => b.url === SIGNUP_TERMS_TELEMETRY_ENDPOINT)).toBe(true);
    const evs = beacons.map((b) => [b.body.ev, b.body.code]);
    expect(evs).toEqual([
      ["shown", null],
      ["submit", null],
      ["rejected", "both_required"],
    ]);
    const flowIds = new Set(beacons.map((b) => b.body.flowId));
    expect(flowIds.size).toBe(1);
    expect(beacons.every((b) => b.body.kind === "new")).toBe(true);
    expect(JSON.stringify(beacons)).not.toMatch(/user|email|dateOfBirth/i);
  });

  it("「가입 취소」 확인 = exit_cancel, 그 뒤 화면이 닫혀도 「떠남」은 보내지 않는다", async () => {
    render();
    const exit = container.querySelector('[data-testid="registration-exit"]') as HTMLButtonElement;
    await act(async () => {
      exit.click();
    });
    act(() => root.unmount());
    root = createRoot(container);
    await flushBeacons();
    expect(beacons.map((b) => b.body.ev)).toEqual(["shown", "exit_cancel"]);
  });

  it("저장 없이 다른 화면(예: 고객센터)으로 가면 leave(navigate)", async () => {
    render();
    act(() => root.unmount());
    root = createRoot(container);
    await flushBeacons();
    expect(beacons.map((b) => [b.body.ev, b.body.code])).toEqual([
      ["shown", null],
      ["leave", "navigate"],
    ]);
  });
});
