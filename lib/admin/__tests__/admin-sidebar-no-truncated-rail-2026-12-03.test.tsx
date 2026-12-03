// @vitest-environment jsdom
/**
 * 운영 확인 결함 (2026-12-03 15:47 PHT · 800 폭) — 태블릿 폭·접힘에서 사이드 메뉴가 80px 막대가 되어
 * 아이콘 없이 글자만 「운…」「포…」 로 잘렸고, 머리글 이름은 앞 두 글자(「정보」)만 남았다.
 * Owner 「권장안 진행」: 막대를 없애고 1024 미만은 ☰ 덮개 메뉴(글자 전체), 1024 이상 접음 = 숨김.
 * 동작 시험: 실제 사이드 메뉴를 그려 이름이 잘리지 않는지·숨김 표시가 붙는지 본다. (폭별 배치는 CSS — 구조 확인은 all-devices 계약 시험)
 */
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: unknown; href: string } & Record<string, unknown>) => (
    <a href={href} {...rest}>
      {children as never}
    </a>
  ),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({
    t: (k: string) => (k === "admin_menu_community" ? "정보 공유" : k),
    safeT: (k: string) => k,
    tt: (k: string) => k,
    language: "ko",
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function renderSidebar(hidden: boolean) {
  const { AdminWorkspaceSidebar } = await import("@/components/admin/shell/AdminWorkspaceSidebar");
  const { listAdminWorkspaces } = await import("@/lib/admin/admin-workspace-routing");
  const ws = listAdminWorkspaces("master").find((w) => w.key === "community");
  expect(ws).toBeTruthy();
  await act(async () => {
    root.render(<AdminWorkspaceSidebar workspace={ws!} currentPath="/admin/community" hidden={hidden} />);
  });
  return host.querySelector("aside")!;
}

describe("어드민 사이드 메뉴 — 글자 잘린 막대 없음", () => {
  it("머리글 이름이 잘리지 않고, 막대(compact) 표시가 없다", async () => {
    const aside = await renderSidebar(false);
    expect(aside.querySelector(".admin-sidebar__brand")?.textContent).toBe("정보 공유");
    expect(aside.className).not.toContain("compact");
    expect(aside.className).not.toContain("admin-workspace-sidebar--hidden");
  });

  it("1024 이상에서 접음 = 숨김 표시만 붙고 메뉴 이름은 그대로", async () => {
    const aside = await renderSidebar(true);
    expect(aside.className).toContain("admin-workspace-sidebar--hidden");
    expect(aside.getAttribute("data-admin-sidebar-hidden")).toBe("1");
    expect(aside.querySelector(".admin-sidebar__brand")?.textContent).toBe("정보 공유");
  });
});
