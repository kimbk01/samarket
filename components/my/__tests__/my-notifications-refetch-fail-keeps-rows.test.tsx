// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let search = "";
const listMock = vi.fn();
const retryRegistrations: Array<{ name: string; active: boolean }> = [];
const retryFns = new Map<string, () => unknown>();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("@/lib/me/fetch-me-notifications-deduped", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/me/fetch-me-notifications-deduped")>()),
  fetchMeNotificationsListDeduped: (...a: unknown[]) => listMock(...a),
  invalidateMeNotificationsListDedupedCache: () => undefined,
}));
vi.mock("@/lib/notifications/badge-authority-rebuild/member-notification-a-projection", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/notifications/badge-authority-rebuild/member-notification-a-projection")
  >()),
  filterMemberNotificationAInboxRows: (rows: unknown[]) => rows,
}));
vi.mock("@/components/notifications/NotificationInboxByDateSections", () => ({
  NotificationInboxByDateSections: ({ items }: { items: unknown[] }) => (
    <div data-testid="inbox-rows" data-count={items.length} />
  ),
}));
vi.mock("@/lib/ui/use-refetch-on-page-show", () => ({ useRefetchOnPageShowRestore: () => undefined }));
vi.mock("@/lib/app-resume/use-retry-on-reconnect", () => ({
  useRetryOnReconnect: (name: string, active: boolean, retry: () => unknown) => {
    retryRegistrations.push({ name, active });
    retryFns.set(name, retry);
  },
}));

import { MyNotificationsView } from "@/components/my/MyNotificationsView";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = {
  id: "11111111-1111-4111-8111-111111111111",
  notification_type: "system",
  title: "hello",
  body: null,
  link_url: null,
  is_read: false,
  created_at: "2026-12-05T00:00:00.000Z",
};
let root: Root;
let host: HTMLDivElement;
const q = (id: string) => host.querySelector(`[data-testid="${id}"]`);
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await act(async () => Promise.resolve());
};

/** 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7-21 — 알림함 다시 받기 실패 */
describe("알림함 — 다시 받기 실패가 보이던 알림을 지우지 않는다", () => {
  beforeEach(() => {
    search = "";
    listMock.mockReset();
    retryRegistrations.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 200 }))
    );
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });

  it("같은 탭 알림이 보이는 중 다시 받기(보이는 다시 읽기) 실패 → 알림 그대로, 실패 화면 없음", async () => {
    listMock.mockResolvedValueOnce({ status: 200, json: { ok: true, notifications: [row], has_more: false } });
    await act(async () => root.render(<MyNotificationsView />));
    await flush();
    expect(q("inbox-rows")?.getAttribute("data-count")).toBe("1");
    /** 대상 알림 주소가 바뀌면 같은 탭을 보이는 다시 읽기로 받는다 */
    listMock.mockResolvedValueOnce({ status: 500, json: { ok: false, error: "load_failed" } });
    search = `notificationId=${row.id}`;
    await act(async () => root.render(<MyNotificationsView />));
    await flush();
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(q("inbox-rows")?.getAttribute("data-count")).toBe("1");
    expect(q("notifications-inbox-load-failure")).toBeNull();
  });

  it("알림이 보이는 중 다시 받기 실패 → 「더 보기」도 남는다 (재감사 3차 낮음 2 · 고치기 전: 사라짐)", async () => {
    const hasLoadMore = () =>
      Array.from(host.querySelectorAll("button")).some((b) => /더 보기|Load more/.test(b.textContent ?? ""));
    listMock.mockResolvedValueOnce({ status: 200, json: { ok: true, notifications: [row], has_more: true } });
    await act(async () => root.render(<MyNotificationsView />));
    await flush();
    expect(hasLoadMore()).toBe(true);
    listMock.mockResolvedValueOnce({ status: 500, json: { ok: false, error: "load_failed" } });
    search = `notificationId=${row.id}`;
    await act(async () => root.render(<MyNotificationsView />));
    await flush();
    expect(listMock).toHaveBeenCalledTimes(2);
    expect(q("inbox-rows")?.getAttribute("data-count")).toBe("1");
    expect(hasLoadMore()).toBe(true);
  });

  it("찾는 알림이 다음 쪽에 있는데 다음 쪽이 서버 오류 → 자동 요청 1번에서 멈추고 끝 줄 「다시 시도」 (재감사 4차 · 고치기 전: 끝없이 반복)", async () => {
    listMock.mockReset();
    listMock.mockResolvedValueOnce({ status: 200, json: { ok: true, notifications: [row], has_more: true } });
    listMock.mockResolvedValue({ status: 500, json: { ok: false, error: "load_failed" } });
    search = "notificationId=22222222-2222-4222-8222-222222222222";
    await act(async () => root.render(<MyNotificationsView />));
    await flush();
    await flush();
    expect(listMock).toHaveBeenCalledTimes(2); // 첫 쪽 + 다음 쪽 1번
    expect(q("inbox-rows")?.getAttribute("data-count")).toBe("1");
    const failedRow = q("notifications-inbox-load-more-failed");
    expect(failedRow).not.toBeNull();
    const retry = failedRow!.querySelector("button") as HTMLButtonElement;
    await act(async () => {
      retry.click();
    });
    await flush();
    await flush();
    expect(listMock).toHaveBeenCalledTimes(3); // 누른 1번만
    expect((listMock.mock.calls[2]![0] as { force?: boolean }).force).toBe(true);
  });

  it("다음 쪽 실패 뒤 연결 복귀 → 그 다음 쪽을 강제로 1번 (재감사 5차 · 고치기 전: 표시만 풀어 저장된 실패를 다시 받음)", async () => {
    listMock.mockReset();
    listMock.mockResolvedValueOnce({ status: 200, json: { ok: true, notifications: [row], has_more: true } });
    listMock.mockResolvedValue({ status: 503, json: { ok: false, error: "load_failed" } });
    search = "notificationId=22222222-2222-4222-8222-222222222222";
    await act(async () => root.render(<MyNotificationsView />));
    await flush();
    await flush();
    expect(listMock).toHaveBeenCalledTimes(2);
    const last = retryRegistrations.filter((r) => r.name === "notifications-inbox-more:default").at(-1);
    expect(last).toEqual({ name: "notifications-inbox-more:default", active: true });
    await act(async () => {
      await retryFns.get("notifications-inbox-more:default")!();
    });
    await flush();
    await flush();
    expect(listMock).toHaveBeenCalledTimes(3);
    expect((listMock.mock.calls[2]![0] as { force?: boolean }).force).toBe(true);
  });

  it("보여 줄 알림 없이 실패 → 표준 실패 화면 + 연결 복귀 자동 다시 읽기 등록", async () => {
    listMock.mockRejectedValueOnce(new Error("offline"));
    await act(async () => root.render(<MyNotificationsView />));
    await flush();
    expect(q("notifications-inbox-load-failure")).not.toBeNull();
    expect(retryRegistrations.filter((r) => r.name === "notifications-inbox:default").at(-1)).toEqual({
      name: "notifications-inbox:default",
      active: true,
    });
  });
});
