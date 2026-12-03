// @vitest-environment jsdom
/**
 * 운영 확인 결함 (2026-12-03 15:03 PHT) — 충전 상세에서 다른 관리자가 먼저 처리한 건을 반려하면
 * 서버는 `not_found_or_already_processed` 로 막고 화면은 다시 읽지만, 다시 읽는 동안 화면 전체가 「불러오는 중」으로 바뀌어
 * 처리 패널이 빠졌다 다시 그려지면서 「다른 관리자가 먼저 변경」 안내가 사라졌다.
 * 동작 시험: 실제 상세 화면을 그려 처리 실패 → 다시 읽기 뒤에도 안내가 남는지 본다.
 */
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => "/admin/community/point-charges/x",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: unknown; href: string } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, safeT: (k: string) => k, tt: (k: string) => k, language: "ko" }),
}));
vi.mock("@/components/admin/access/use-admin-route-access", () => ({
  useAdminRouteAction: () => ({ allowed: true, reason: null }),
}));
const runAction = vi.fn();
vi.mock("@/components/admin/points/point-charge-action-client", () => ({
  runPointChargeAction: (...a: unknown[]) => runAction(...a),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = "6c19a4c1-5270-4c18-8337-c38d850ea2d9";

function req(status: string) {
  return {
    id: ID,
    userId: "u-1",
    userNickname: "회원",
    planId: "",
    planName: "시험",
    paymentMethod: "manual_confirm",
    paymentAmount: 100,
    pointAmount: 100,
    appliedRate: 1,
    rateVersion: 1,
    requestStatus: status,
    depositorName: "시험",
    receiptImageUrl: "",
    requestedAt: "2026-12-03T07:00:00.000Z",
    updatedAt: "2026-12-03T07:00:00.000Z",
  };
}

let root: Root;
let host: HTMLDivElement;
let getCount = 0;

beforeEach(() => {
  getCount = 0;
  runAction.mockReset();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (!init?.method || init.method === "GET") {
        getCount += 1;
        // 첫 읽기 = 대기 중, 다시 읽기 = 다른 관리자가 이미 반려
        const body = { ok: true, request: req(getCount === 1 ? "pending" : "rejected") };
        return new Response(JSON.stringify(body), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    })
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await act(async () => {});
};

describe("충전 상세 — 다른 관리자가 먼저 처리한 건", () => {
  it("반려 실패(이미 처리됨) → 다시 읽은 뒤에도 안내가 화면에 남고, 처리 버튼은 사라진다", async () => {
    runAction.mockResolvedValue({ ok: false, error: "not_found_or_already_processed" });
    const { AdminPointChargeDetailPage } = await import("@/components/admin/points/AdminPointChargeDetailPage");
    await act(async () => {
      root.render(<AdminPointChargeDetailPage requestId={ID} scope={{ backHref: "/admin/community/point-charges", ledgerHrefPrefix: "/admin/community/points", serviceScope: "community" }} />);
    });
    await flush();
    const reject = [...host.querySelectorAll("button")].find((b) => b.textContent === "admin_points_action_reject");
    expect(reject).toBeTruthy();
    await act(async () => {
      reject!.click();
    });
    await flush();
    expect(getCount).toBe(2);
    expect(host.textContent).toContain("admin_info_share_c_stale_reloaded");
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === "admin_points_action_reject")).toBe(false);
  });
});
