// @vitest-environment jsdom
/**
 * 광고 설계 v4 7-19 후속 (G2) — 인트로 전체 설정(인트로 켜기 · OS 종료 뒤 다시 켤 때도)이 갈 곳을 잃은 결함.
 * `/admin/platform-promotion/intro` 는 고급 탭 밖을 광고 콘솔 목록으로 넘긴다 → 설정 칸을 자리·순서 › 앱 인트로에 둔다.
 * 실제 부품(`IntroPolicyPanel`)을 그려 읽기 → 켜기/끄기 → 저장 요청(읽은 판) · 409 면 다시 읽기를 확인한다.
 */
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/i18n/AppLanguageProvider", async () => {
  const { translate } = await import("@/lib/i18n/messages");
  return {
    useI18n: () => ({
      t: (k: string, o?: Record<string, unknown>) => translate("ko", k as never, o as never),
      language: "ko",
    }),
  };
});
const access = { loading: false, allowed: true };
vi.mock("@/components/admin/access/use-admin-route-access", () => ({
  useAdminRouteAction: (path: string) => ({ ...access, path }),
}));
const confirmAdminAction = vi.fn();
vi.mock("@/lib/admin/operator-ux/admin-confirm-action", () => ({
  confirmAdminAction: (...a: unknown[]) => confirmAdminAction(...a),
}));

import { IntroPolicyPanel } from "@/components/admin/ads-console/placements/IntroPolicyPanel";

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let serverPolicy = { enabled: true, showOnOsRestore: true };
let serverRevision = "r1";
let putStatus = 200;
let root: Root | null = null;
let host: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  calls = [];
  serverPolicy = { enabled: true, showOnOsRestore: true };
  serverRevision = "r1";
  putStatus = 200;
  access.loading = false;
  access.allowed = true;
  confirmAdminAction.mockReset();
  confirmAdminAction.mockResolvedValue({ ok: true, reason: null });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ url, method, body });
      if (method === "GET") {
        return new Response(JSON.stringify({ ok: true, items: [], policy: serverPolicy, policyRevision: serverRevision }), { status: 200 });
      }
      if (putStatus !== 200) {
        serverRevision = "r2";
        serverPolicy = { enabled: false, showOnOsRestore: true };
        return new Response(JSON.stringify({ ok: false, error: "stale_revision" }), { status: putStatus });
      }
      serverPolicy = (body as { policy: typeof serverPolicy }).policy;
      serverRevision = "r2";
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    })
  );
  host = document.createElement("div");
  document.body.appendChild(host);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllGlobals();
});

async function mount() {
  root = createRoot(host);
  await act(async () => {
    root!.render(<IntroPolicyPanel />);
  });
  await act(async () => {});
}

function sw(field: string): HTMLButtonElement {
  return host.querySelector(`[data-ads-placements-intro-policy-field="${field}"] [role="switch"]`) as HTMLButtonElement;
}

describe("자리·순서 › 앱 인트로 — 인트로 전체 설정", () => {
  it("읽은 값을 보이고, 「휴대폰이 앱을 종료한 뒤 다시 켤 때도」 끄기 = 확인 → 같은 저장 API(읽은 판) → 다시 읽기", async () => {
    await mount();
    expect(calls[0]).toMatchObject({ url: "/api/admin/launch-intro/pool", method: "GET" });
    expect(sw("enabled").getAttribute("aria-checked")).toBe("true");
    expect(sw("showOnOsRestore").getAttribute("aria-checked")).toBe("true");
    expect(host.textContent).toContain("휴대폰이 앱을 종료한 뒤 다시 켤 때도");

    await act(async () => {
      sw("showOnOsRestore").click();
    });
    await act(async () => {});

    expect(confirmAdminAction).toHaveBeenCalledTimes(1);
    expect(confirmAdminAction.mock.calls[0][0]).toMatchObject({ action: "save" });
    const put = calls.find((c) => c.method === "PUT");
    expect(put).toEqual({
      url: "/api/admin/launch-intro/pool/policy",
      method: "PUT",
      body: { policy: { enabled: true, showOnOsRestore: false }, expectedRevision: "r1" },
    });
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2);
    expect(sw("showOnOsRestore").getAttribute("aria-checked")).toBe("false");
  });

  it("확인창에서 취소하면 저장하지 않는다", async () => {
    confirmAdminAction.mockResolvedValue({ ok: false });
    await mount();
    await act(async () => {
      sw("enabled").click();
    });
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("다른 관리자가 먼저 바꿨으면(409) 덮어쓰지 않고 새 값을 다시 읽는다", async () => {
    putStatus = 409;
    await mount();
    await act(async () => {
      sw("showOnOsRestore").click();
    });
    await act(async () => {});
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2);
    expect(sw("enabled").getAttribute("aria-checked")).toBe("false");
    const { translate } = await import("@/lib/i18n/messages");
    expect(host.textContent).toContain(translate("ko", "admin_launch_intro_pool_err_stale"));
  });

  it("쓰기 권한이 없으면 스위치가 흐리고 이유 한 줄", async () => {
    access.allowed = false;
    await mount();
    expect(sw("enabled").disabled).toBe(true);
    expect(host.textContent).toContain("인트로 설정을 바꿀 권한이 없어요");
  });
});

describe("인트로 설정 자리 — 넘김 고리 없음", () => {
  it("옛 인트로 주소는 광고 콘솔로 넘기고, 콘솔 자리 주소는 옛 주소로 돌아가지 않는다", async () => {
    const { adsConsoleLegacyRedirectHref } = await import("@/lib/admin/ads-console/legacy-redirects");
    const { placementsHref, PLACEMENT_SPOTS } = await import("@/lib/admin/ads-console/placements/placement-registry");
    const to = adsConsoleLegacyRedirectHref("/admin/platform-promotion/intro", {});
    expect(to.startsWith("/admin/advertising/")).toBe(true);
    expect(placementsHref("app_intro")).toBe("/admin/advertising/placements?spot=app_intro");
    expect(PLACEMENT_SPOTS.some((s) => s.key === "app_intro")).toBe(true);
  });

  it("자리·순서 화면이 앱 인트로 자리에서 이 설정 칸을 그린다", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("components/admin/ads-console/placements/AdsConsolePlacementsView.tsx", "utf8");
    expect(src).toMatch(/spot\.key === "app_intro" \? <IntroPolicyPanel \/>/);
    expect(src).not.toContain("/admin/platform-promotion/intro");
  });
});
