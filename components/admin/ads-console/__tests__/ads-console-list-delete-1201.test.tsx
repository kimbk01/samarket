// @vitest-environment jsdom
/** 전체 광고 목록 (설계 v4 §6-2) — 행 버튼 [수정][일시중지/재개][⋯ 복사·종료·삭제] · 삭제·되살리기 · 여러 개 한 번에 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdsConsoleRow } from "@/lib/admin/ads-console/types";

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, language: "ko" }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/admin/advertising/ads",
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
const toastApi = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn() }));
vi.mock("@/components/admin/ui/AdminToastHost", () => ({ useAdminToast: () => toastApi }));
vi.mock("@/components/admin/AdminPageHeader", () => ({ AdminPageHeader: () => null }));
vi.mock("@/components/admin/ui/AdminPagination", () => ({ AdminPagination: () => null }));
vi.mock("@/components/admin/ui/AdminStateViews", () => ({
  AdminEmptyState: ({ message }: { message?: string }) => <p data-empty="1">{message}</p>,
  AdminErrorState: () => <p data-error="1" />,
  AdminLoadingState: () => <p data-loading="1" />,
  AdminResultBanner: ({ result }: { result: { ok: boolean; message?: string } | null }) =>
    result ? <p data-result={result.ok ? "ok" : "fail"}>{result.message}</p> : null,
}));
const guardAllowed = { value: true };
vi.mock("@/components/admin/access/use-admin-route-access", () => ({
  useAdminWriteGuard: () => ({
    allowed: guardAllowed.value,
    loading: false,
    reason: guardAllowed.value ? null : "no-permission",
    guard: () => guardAllowed.value,
    buttonProps: { disabled: !guardAllowed.value, title: undefined, "aria-description": undefined, "data-admin-permission-denied": undefined },
  }),
  useAdminRouteAction: () => ({ allowed: guardAllowed.value, loading: false, reason: guardAllowed.value ? null : "no-permission" }),
}));
const confirmAdminAction = vi.fn();
vi.mock("@/lib/admin/operator-ux/admin-confirm-action", () => ({
  confirmAdminAction: (...a: unknown[]) => confirmAdminAction(...a),
}));

import { AdsConsoleListPage } from "@/components/admin/ads-console/AdsConsoleListPage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let host: HTMLDivElement;
const fetchMock = vi.fn();
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => Promise.resolve());
};

function row(id: string, extra: Partial<AdsConsoleRow> = {}): AdsConsoleRow {
  return {
    kind: "feed_member",
    group: "feed_banner",
    id,
    status: "live",
    advertiserClass: "member",
    advertiserName: "m",
    advertiserId: null,
    domain: "community",
    currency: "point",
    payAmount: 1000,
    payStatus: "paid",
    refundAmount: null,
    title: `ad-${id}`,
    imageUrl: null,
    destination: null,
    locationKey: null,
    locationTarget: null,
    locationTargetName: null,
    startAt: null,
    endAt: null,
    impressions: null,
    clicks: null,
    pausedBy: null,
    deleteKind: "feed_request",
    linkedRequestId: null,
    linkedCampaignId: null,
    storeId: null,
    isSample: false,
    expired: false,
    ops: null,
    at: null,
    ...extra,
  };
}

const NOW = Date.now();
const ROWS = [
  row("live-1", { endAt: new Date(NOW + 13 * 86_400_000 + 3_600_000).toISOString(), imageUrl: "https://img.example/a.png" }),
  row("pending-held", { status: "pending", payStatus: "held" }),
  row("deleted-1", { status: "deleted" }),
];
const listResponse = { ok: true, json: async () => ({ ok: true, rows: ROWS, total: 3, page: 1, size: 20 }) };
const jsonRes = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  toastApi.success.mockClear();
  toastApi.error.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  fetchMock.mockReset();
  confirmAdminAction.mockReset();
  guardAllowed.value = true;
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const actionBodies = () =>
  fetchMock.mock.calls
    .filter(([url]) => String(url) === "/api/admin/ads-console/action")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));

function rowEl(id: string): HTMLTableRowElement {
  const link = [...host.querySelectorAll("a")].find((a) => a.textContent === `ad-${id}`);
  return link!.closest("tr")!;
}

async function openMenu(id: string): Promise<Element> {
  await act(async () => {
    rowEl(id).querySelector<HTMLButtonElement>("[data-ads-console-row-more]")!.click();
  });
  return rowEl(id).querySelector("[data-ads-console-row-menu]")!;
}

const bulkBodies = () =>
  fetchMock.mock.calls
    .filter(([url]) => String(url) === "/api/admin/ads-console/action/bulk")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)));

async function renderList() {
  fetchMock.mockResolvedValueOnce(listResponse);
  act(() => root.render(<AdsConsoleListPage />));
  await flush();
}

describe("AdsConsoleListPage — 행 칸·버튼 (v4 §6-2)", () => {
  it("그림 · 남은 날 · [수정] = 같은 상세 `?edit=1` · [일시중지] · ⋯ 안 복사·종료·삭제", async () => {
    await renderList();
    const live = rowEl("live-1");
    expect(live.querySelector("[data-ads-console-thumb]")?.getAttribute("src")).toBe("https://img.example/a.png");
    expect(live.querySelector("[data-ads-console-days-left]")?.getAttribute("data-ads-console-days-left")).toBe("13");
    expect(live.querySelector('[data-ads-console-row-action="edit"]')?.getAttribute("href")).toBe(
      "/admin/advertising/ads/feed_member/live-1?edit=1"
    );
    expect(live.querySelector<HTMLButtonElement>('[data-ads-console-row-action="pause"]')!.disabled).toBe(false);
    const menu = await openMenu("live-1");
    // 회원 광고 = 복사 없음 · 종료·삭제(종료하고 삭제)
    expect([...menu.querySelectorAll("[data-ads-console-menu-action]")].map((e) => e.getAttribute("data-ads-console-menu-action"))).toEqual([
      "end",
      "delete",
    ]);
    expect(menu.querySelector('[data-ads-console-menu-action="delete"]')?.textContent).toBe("ads_v4_a_action_end_and_delete");
  });

  it("보류 중 승인 대기 = 삭제 흐림 + 「먼저 반려」 이유 · 삭제됨 = 되살리기", async () => {
    await renderList();
    const menu = await openMenu("pending-held");
    const del = menu.querySelector<HTMLButtonElement>('[data-ads-console-menu-action="delete"]')!;
    expect(del.disabled).toBe(true);
    expect(menu.querySelector('[data-ads-console-row-disabled-reason="delete"]')?.textContent).toBe("ads_console_reason_held_reject_first");
    const restoreMenu = await openMenu("deleted-1");
    expect(restoreMenu.querySelector<HTMLButtonElement>('[data-ads-console-menu-action="undelete"]')!.disabled).toBe(false);
  });
});

describe("AdsConsoleListPage — 삭제", () => {
  it("노출 중 삭제: 미리보기 → 확인창(종료하고 삭제 · 환급) → 실행 → 목록 다시 읽기", async () => {
    await renderList();
    fetchMock
      .mockResolvedValueOnce(
        jsonRes({ ok: true, preview: true, plan: { mode: "end_and_soft", refundAmount: 0, paidAmount: 0, refundUnit: "none", needsFault: false } })
      )
      .mockResolvedValueOnce(jsonRes({ ok: true, preview: false, plan: { mode: "end_and_soft" } }))
      .mockResolvedValueOnce(listResponse);
    confirmAdminAction.mockResolvedValueOnce({ ok: true, reason: "운영 정리" });
    const menu = await openMenu("live-1");
    await act(async () => {
      menu.querySelector<HTMLButtonElement>('[data-ads-console-menu-action="delete"]')!.click();
    });
    await flush();
    const bodies = actionBodies();
    expect(bodies[0]).toEqual({ kind: "feed_member", id: "live-1", action: "delete", payload: { lang: "ko", preview: true } });
    expect(bodies[1]).toEqual({ kind: "feed_member", id: "live-1", action: "delete", payload: { lang: "ko", reason: "운영 정리" } });
    const confirmArg = confirmAdminAction.mock.calls[0][0] as { action: string; confirmLabel: string; description: string };
    expect(confirmArg.action).toBe("adDelete");
    expect(confirmArg.confirmLabel).toBe("ads_console_delete_mode_end_and_soft");
    expect(confirmArg.description).toContain("ads_console_delete_refund_none");
    const listCalls = fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/admin/ads-console/list"));
    expect(listCalls).toHaveLength(2);
    expect(toastApi.success).toHaveBeenLastCalledWith("ads_console_delete_done");
  });

  it("결제한 광고의 종료하고 삭제: 종료 사유를 고르면 그 사유로 다시 미리보기 → 확인 → 귀책과 함께 실행", async () => {
    await renderList();
    fetchMock
      .mockResolvedValueOnce(
        jsonRes({ ok: true, preview: true, plan: { mode: "end_and_soft", refundAmount: 0, paidAmount: 1000, refundUnit: "point", needsFault: true } })
      )
      .mockResolvedValueOnce(
        jsonRes({ ok: true, preview: true, plan: { mode: "end_and_soft", refundAmount: 400, paidAmount: 1000, refundUnit: "point", needsFault: true } })
      )
      .mockResolvedValueOnce(jsonRes({ ok: true, preview: false, plan: { mode: "end_and_soft" } }))
      .mockResolvedValueOnce(listResponse);
    const menu = await openMenu("live-1");
    await act(async () => {
      menu.querySelector<HTMLButtonElement>('[data-ads-console-menu-action="delete"]')!.click();
    });
    await flush();
    expect(confirmAdminAction).not.toHaveBeenCalled();
    const panel = host.querySelector("[data-ads-console-delete-fault]")!;
    const operatorChip = [...panel.querySelectorAll("button")].find((b) => b.textContent === "ads_console_end_reason_operator")!;
    await act(async () => operatorChip.click());
    await flush();
    expect(panel.querySelector("[data-ads-console-delete-preview]")?.textContent).toContain("ads_console_delete_refund_line");
    confirmAdminAction.mockResolvedValueOnce({ ok: true, reason: "운영 실수" });
    const next = [...panel.querySelectorAll("button")].find((b) => b.textContent === "ads_console_delete_next")!;
    await act(async () => next.click());
    await flush();
    const bodies = actionBodies();
    expect(bodies[1].payload).toEqual({ lang: "ko", preview: true, fault: "operator" });
    expect(bodies[2].payload).toEqual({ lang: "ko", reason: "운영 실수", fault: "operator" });
  });

  it("쓰기 권한이 없으면 미리보기도 보내지 않는다", async () => {
    guardAllowed.value = false;
    await renderList();
    const menu = await openMenu("live-1");
    await act(async () => {
      menu.querySelector<HTMLButtonElement>('[data-ads-console-menu-action="delete"]')!.click();
    });
    await flush();
    expect(actionBodies()).toHaveLength(0);
  });
});

describe("AdsConsoleListPage — 여러 개 한 번에 (v4 §5-1)", () => {
  it("일시중지: 고른 것 중 할 수 있는 행만 · 확인창에 개수·돈 합계·뺀 개수 → 묶음 API 한 번 → 결과", async () => {
    await renderList();
    for (const id of ["live-1", "pending-held"]) {
      await act(async () => {
        rowEl(id).querySelector<HTMLInputElement>("[data-ads-console-select]")!.click();
      });
    }
    fetchMock
      .mockResolvedValueOnce(jsonRes({ ok: true, done: 1, failed: 0, results: [{ kind: "feed_member", id: "live-1", ok: true }] }))
      .mockResolvedValueOnce(listResponse);
    confirmAdminAction.mockResolvedValueOnce({ ok: true, reason: "점검" });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-ads-console-bulk-action="pause"]')!.click();
    });
    await flush();
    const arg = confirmAdminAction.mock.calls[0][0] as { action: string; description: string; title: string };
    expect(arg.action).toBe("pause");
    expect(arg.description).toContain("ads_v4_a_bulk_count_line");
    expect(arg.description).toContain("ads_v4_a_bulk_skipped_line");
    expect(arg.description).toContain("ads_v4_a_bulk_money_line");
    expect(bulkBodies()).toEqual([
      { action: "pause", items: [{ kind: "feed_member", id: "live-1" }], reason: "점검", fault: null, lang: "ko" },
    ]);
    expect(toastApi.success).toHaveBeenLastCalledWith("ads_v4_a_bulk_done");
  });

  it("회원 광고 종료: 귀책을 먼저 고른 뒤 확인창 → 묶음 API 에 귀책", async () => {
    await renderList();
    await act(async () => {
      rowEl("live-1").querySelector<HTMLInputElement>("[data-ads-console-select]")!.click();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-ads-console-bulk-action="end"]')!.click();
    });
    await flush();
    expect(confirmAdminAction).not.toHaveBeenCalled();
    const panel = host.querySelector('[data-ads-console-bulk-fault="end"]')!;
    const chip = [...panel.querySelectorAll("button")].find((b) => b.textContent === "ads_console_end_reason_advertiser")!;
    await act(async () => chip.click());
    fetchMock
      .mockResolvedValueOnce(jsonRes({ ok: true, done: 0, failed: 1, results: [] }))
      .mockResolvedValueOnce(listResponse);
    confirmAdminAction.mockResolvedValueOnce({ ok: true, reason: "광고주 요청" });
    const next = [...host.querySelector('[data-ads-console-bulk-fault="end"]')!.querySelectorAll("button")].find(
      (b) => b.textContent === "ads_v4_a_bulk_next"
    )!;
    await act(async () => next.click());
    await flush();
    expect(bulkBodies()[0]).toMatchObject({ action: "end", fault: "advertiser", reason: "광고주 요청" });
    expect((confirmAdminAction.mock.calls[0][0] as { description: string }).description).toContain("ads_v4_a_bulk_refund_advertiser");
    expect(toastApi.error).toHaveBeenLastCalledWith("ads_v4_a_bulk_partial");
  });

  it("할 수 있는 행이 없으면 요청하지 않는다", async () => {
    await renderList();
    await act(async () => {
      rowEl("deleted-1").querySelector<HTMLInputElement>("[data-ads-console-select]")!.click();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-ads-console-bulk-action="delete"]')!.click();
    });
    await flush();
    expect(bulkBodies()).toHaveLength(0);
    expect(toastApi.error).toHaveBeenLastCalledWith("ads_v4_a_bulk_none_eligible");
  });
});
