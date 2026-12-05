// @vitest-environment jsdom
/**
 * 디픽 S9·S19(2026-12-05) — 어드민 배달 화면 구성 › 홈 탭.
 * - 배달 오픈 모드가 모집 중이면 「히어로 배너가 앱에 안 나옴」 경고 + 배달 오픈 관리 링크(히어로 구역·모집 배너 칸), 열림이면 없음.
 * - 맨 위 0번 칸 「메뉴판」 + 배달 메뉴 편집 링크, 히어로 「순서 관리」 = 배달 자리 화면(`?domain=delivery`).
 * - S11 업종 정책 화면 안내 줄은 「구조 확인」(문자열) 시험.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, language: "ko" }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...(rest as Record<string, unknown>)}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/admin/stores/AdminStoresHomeShelvesPage", () => ({ AdminStoresHomeShelvesEditor: () => null }));
vi.mock("@/components/admin/stores/AdminDeliveryAdPlacementPolicyPanel", () => ({ AdminDeliveryAdHomePolicyPanel: () => null }));
vi.mock("@/components/admin/ui/AdminStateViews", () => ({ AdminErrorState: () => null }));
vi.mock("@/components/admin/stores/delivery-screens/delivery-screens-status", () => ({
  fetchHeroPlacementResult: async () => ({ ok: true, value: { capacity: 3, slots: [] } }),
  fetchDeliveryAdPolicyCountsResult: async () => ({ ok: true, value: { exposable_now: 0, under_review: 0 } }),
}));

import { DeliveryScreensHomeTab } from "@/components/admin/stores/delivery-screens/DeliveryScreensHomeTab";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

function stubLaunchMode(mode: "open" | "recruiting") {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, json: async () => ({ ok: true, settings: { mode } }) }))
  );
}

async function render() {
  await act(async () => {
    root.render(<DeliveryScreensHomeTab />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("S9 모집 중 히어로 경고", () => {
  it("모집 중 → 히어로 구역·모집 배너 칸에 경고 + 배달 오픈 관리 링크", async () => {
    stubLaunchMode("recruiting");
    await render();
    const notices = host.querySelectorAll("[data-delivery-screens-hero-hidden-recruiting]");
    expect(notices.length).toBe(2);
    expect(notices[0]!.textContent).toContain("admin_stores_hero_hidden_recruiting");
    expect(notices[0]!.querySelector("a")?.getAttribute("href")).toBe("/admin/delivery-screens?tab=launch");
    expect(host.querySelector('[data-delivery-screens-section="home_recruiting_banner"]')).not.toBeNull();
    const hero = host.querySelector('[data-delivery-screens-section="home_hero"]')!;
    expect(hero.querySelector("[data-delivery-screens-hero-hidden-recruiting]")).not.toBeNull();
  });

  it("열림 → 경고·모집 배너 칸 없음", async () => {
    stubLaunchMode("open");
    await render();
    expect(host.querySelector("[data-delivery-screens-hero-hidden-recruiting]")).toBeNull();
    expect(host.querySelector('[data-delivery-screens-section="home_recruiting_banner"]')).toBeNull();
  });
});

describe("S19 홈 탭 순서·링크", () => {
  it("0번 칸 메뉴판 + 배달 메뉴 편집 링크, 히어로 순서 관리 = 배달 자리 화면", async () => {
    stubLaunchMode("open");
    await render();
    const sections = [...host.querySelectorAll("[data-delivery-screens-section]")].map((el) =>
      el.getAttribute("data-delivery-screens-section")
    );
    expect(sections[0]).toBe("home_menu_board");
    expect(sections[1]).toBe("home_hero");
    expect(host.querySelector("[data-delivery-screens-edit-menus]")?.getAttribute("href")).toBe("/admin/delivery-menus");
    expect(host.querySelector("[data-delivery-screens-hero-order]")?.getAttribute("href")).toBe(
      "/admin/advertising/placements?domain=delivery"
    );
  });
});

describe("S11 업종 정책 화면 안내 줄 (구조 확인)", () => {
  it("편집기 머리에 적용 범위 안내 키를 그린다", () => {
    const src = readFileSync(join(process.cwd(), "components/admin/stores/AdminStoresCategoryPolicyPage.tsx"), "utf8");
    expect(src).toContain('"admin_stores_category_policy_scope_note"');
    expect(src).toContain("data-admin-category-policy-scope-note");
  });
});
