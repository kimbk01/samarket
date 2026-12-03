/** @vitest-environment jsdom */
/**
 * 감사 SD14 (2026-12-03) — 한 탭에서 받은 알림 요약이 바뀌면 같은 브라우저의 다른 관리자 탭도 바로 받는다.
 * 고치기 전: 같은 탭 CustomEvent 만 — 다른 탭은 다음 75초 확인 때 반영.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type L = (e: MessageEvent) => void;
const peers: Array<{ ls: Set<L> }> = [];
class FakeBC {
  me = { ls: new Set<L>() };
  constructor(public name: string) {
    peers.push(this.me);
  }
  postMessage(data: unknown) {
    for (const p of peers) if (p !== this.me) p.ls.forEach((l) => l({ data } as MessageEvent));
  }
  addEventListener(_t: string, l: L) {
    this.me.ls.add(l);
  }
  close() {}
}

beforeEach(() => {
  peers.length = 0;
  vi.stubGlobal("BroadcastChannel", FakeBC);
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

describe("admin inbox summary cross-tab", () => {
  it("다른 탭이 보낸 요약을 받아 이 탭 아이콘 이벤트로 넘긴다(다시 보내지 않음)", async () => {
    const mod = await import("@/lib/admin/notifications/admin-inbox-summary-client");
    mod.publishAdminInboxSummary({ unread: 3, failed: false }, 1_000);
    const otherTab = new FakeBC(mod.ADMIN_INBOX_SUMMARY_CHANNEL);
    const sentByUs: unknown[] = [];
    otherTab.addEventListener("message", (e) => sentByUs.push(e.data));
    const seen: number[] = [];
    window.addEventListener(mod.ADMIN_INBOX_SUMMARY_EVENT, (e) => seen.push((e as CustomEvent).detail.unread));
    otherTab.postMessage({ v: 1, view: { unread: 0, failed: false }, at: 2_000 });
    expect(seen).toEqual([0]);
    expect(mod.peekAdminInboxSummary()).toEqual({ unread: 0, failed: false });
    expect(sentByUs).toEqual([]);
  });

  it("이 탭이 요약을 받으면 다른 탭에도 보낸다", async () => {
    const mod = await import("@/lib/admin/notifications/admin-inbox-summary-client");
    const otherTab = new FakeBC(mod.ADMIN_INBOX_SUMMARY_CHANNEL);
    const got: unknown[] = [];
    otherTab.addEventListener("message", (e) => got.push(e.data));
    mod.publishAdminInboxSummary({ unread: 5, failed: true }, 3_000);
    expect(got).toEqual([{ v: 1, view: { unread: 5, failed: true }, at: 3_000 }]);
  });

  it("재감사 7 — 조회 자체가 실패한 요약(예전 숫자)은 다른 탭에 보내지 않는다", async () => {
    const mod = await import("@/lib/admin/notifications/admin-inbox-summary-client");
    const otherTab = new FakeBC(mod.ADMIN_INBOX_SUMMARY_CHANNEL);
    const got: unknown[] = [];
    otherTab.addEventListener("message", (e) => got.push(e.data));
    mod.publishAdminInboxSummary({ unread: 1, failed: true }, 1_000, { fetchOk: false });
    expect(got).toEqual([]);
  });

  it("재감사 3차 2 — 서버가 알려 준 발송 실패(failed:true)가 있어도 정상 조회 숫자는 다른 탭에 넘어간다", async () => {
    const mod = await import("@/lib/admin/notifications/admin-inbox-summary-client");
    mod.publishAdminInboxSummary({ unread: 1, failed: false }, 1_000);
    const otherTab = new FakeBC(mod.ADMIN_INBOX_SUMMARY_CHANNEL);
    otherTab.postMessage({ v: 1, view: { unread: 4, failed: true }, at: 2_000 });
    expect(mod.peekAdminInboxSummary()?.unread).toBe(4);
  });

  it("더 오래된 요약은 무시한다", async () => {
    const mod = await import("@/lib/admin/notifications/admin-inbox-summary-client");
    mod.publishAdminInboxSummary({ unread: 2, failed: false }, 5_000);
    const otherTab = new FakeBC(mod.ADMIN_INBOX_SUMMARY_CHANNEL);
    otherTab.postMessage({ v: 1, view: { unread: 9, failed: false }, at: 4_000 });
    expect(mod.peekAdminInboxSummary()?.unread).toBe(2);
  });
});
