// @vitest-environment jsdom
/**
 * 「전체 처리 대기함」 묶음 목록 (시스템·플랫폼 운영 감사 v2 · Owner 2026-12-01).
 * - 불러오기 실패를 「처리할 일 없음」으로 보이지 않는다 (재감사 결함 1)
 * - 확인 불가 줄이 섞인 묶음 합계는 「+」
 * - 0건 줄은 기본 숨김, 「0건 포함」에서 보임 · 사장님 처리 줄은 별도 묶음
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, language: "ko" }),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { AdminActionQueueGroupedList } from "@/components/admin/action-queue/AdminActionQueueGroupedList";
import type { AdminActionQueueCategoryResult } from "@/lib/admin/admin-action-queue-registry";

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

const row = (
  key: AdminActionQueueCategoryResult["key"],
  count: number | null,
  extra: Partial<AdminActionQueueCategoryResult> = {}
): AdminActionQueueCategoryResult =>
  ({
    key,
    count,
    status: count === null ? "unavailable" : "ok",
    inTotal: true,
    listHref: `/admin/x/${key}`,
    ...extra,
  }) as AdminActionQueueCategoryResult;

function render(props: Parameters<typeof AdminActionQueueGroupedList>[0]) {
  act(() => root.render(<AdminActionQueueGroupedList {...props} />));
}

describe("AdminActionQueueGroupedList", () => {
  it("첫 불러오기 실패(항목 0개)면 「처리할 일 없음」 대신 불러오기 실패 안내", () => {
    render({ categories: [], loading: false, loadFailed: true });
    expect(host.querySelector("[data-admin-queue-load-failed]")?.textContent).toBe("admin_cp_queue_load_failed");
    expect(host.textContent).not.toContain("admin_cp_queue_empty");
  });

  it("모두 0건이면 빈 안내 · 「0건 포함」을 누르면 줄이 보인다", () => {
    render({ categories: [row("cash_charges", 0), row("reports", 0)], loading: false });
    expect(host.textContent).toContain("admin_cp_queue_empty");
    expect(host.querySelector("[data-admin-queue-category]")).toBeNull();
    act(() => (host.querySelector('[data-admin-queue-include-zero="1"]') as HTMLButtonElement).click());
    expect(host.querySelectorAll("[data-admin-queue-category]").length).toBe(2);
  });

  it("묶음별로 나뉘고, 확인 불가가 섞인 묶음 합계는 「+」", () => {
    render({
      categories: [row("cash_charges", 2), row("user_charges", null), row("reports", 1)],
      loading: false,
    });
    const finance = host.querySelector('[data-admin-queue-group="finance"]')!;
    expect(finance.querySelector("h3")?.textContent).toContain("2+");
    expect(finance.querySelectorAll("[data-admin-queue-category]").length).toBe(2);
    expect(host.querySelector('[data-admin-queue-group="reports"] h3')?.textContent).toContain("1");
    expect(host.querySelector('[data-admin-queue-category="user_charges"]')?.getAttribute("data-count")).toBe(
      "unavailable"
    );
  });

  it("사장님 처리 줄은 합계 밖 별도 묶음 · 묶음 칩으로 거르면 다른 묶음은 숨김", () => {
    render({
      categories: [row("reports", 3), row("store_inquiry_open", 4, { inTotal: false })],
      loading: false,
    });
    expect(host.querySelector('[data-admin-queue-group="owner"] [data-admin-queue-category="store_inquiry_open"]')).not.toBeNull();
    expect(host.querySelector('[data-admin-queue-filter="all"]')?.textContent).toContain("3");
    act(() => (host.querySelector('[data-admin-queue-filter="reports"]') as HTMLButtonElement).click());
    expect(host.querySelector('[data-admin-queue-group="owner"]')).toBeNull();
    expect(host.querySelector('[data-admin-queue-group="reports"]')).not.toBeNull();
  });
});
