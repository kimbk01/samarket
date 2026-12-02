/**
 * 어드민 마켓 최종 감사 §6 — 대시보드 기간을 빠르게 바꾸면 이전 요청을 취소하고 마지막 응답만 그린다.
 * 화면: 요청마다 AbortController · 효과 정리(cleanup)에서 abort · 취소된 응답은 상태를 바꾸지 않는다.
 * 서버: req.signal 이 취소돼 있으면 사전 조회 뒤 나머지 조회를 시작하지 않는다(499).
 */
import "@/lib/i18n/admin-catalog";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const sbCalls: string[] = [];
const fakeSb = {
  from: (t: string) => {
    sbCalls.push(t);
    throw new Error("취소된 요청에서 조회를 시작하면 안 된다");
  },
  rpc: (fn: string) => {
    sbCalls.push(fn);
    throw new Error("취소된 요청에서 조회를 시작하면 안 된다");
  },
};

vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", sb: fakeSb }),
}));
vi.mock("@/lib/trade/marketplace/sold-visible-window.server", () => ({
  resolveTradeSoldVisibleWindow: async () => ({ days: 30, sinceIso: "2026-11-02T00:00:00.000Z", soldAtReady: true }),
}));
vi.mock("@/lib/admin/trade-admin/trade-posts-query", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadTradePostsContext: async () => ({
    ok: true,
    ctx: { activeTradeCategoryIds: [], allTradeCategoryIds: [], legacyLguPairs: [], soldVisibleSinceIso: null },
  }),
}));

import { fetchTradeOverviewOnce } from "@/components/admin/trade/dashboard/TradeDashboardPage";
import { GET as overviewGET } from "@/app/api/admin/trade/overview/route";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

/** 실제 fetch 처럼 신호가 취소되면 AbortError 로 끝나는 가짜 fetch (응답은 resolveWith 로 나중에) */
function slowFetch() {
  const seen: Array<{ url: string; signal: AbortSignal | undefined }> = [];
  const resolvers: Array<(body: unknown) => void> = [];
  const impl = ((url: string, init?: RequestInit) => {
    const signal = init?.signal ?? undefined;
    seen.push({ url, signal });
    return new Promise<Response>((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      resolvers.push((body) => resolve(new Response(JSON.stringify(body), { status: 200 })));
    });
  }) as unknown as typeof fetch;
  return { impl, seen, resolvers };
}

describe("최종 감사 §6 — 화면: 이전 기간 요청 취소", () => {
  it("7일 → 30일로 빨리 바꾸면 7일 요청은 취소(aborted) · 30일 응답만 쓴다", async () => {
    const f = slowFetch();
    const c7 = new AbortController();
    const r7 = fetchTradeOverviewOnce("/api/admin/trade/overview?period=7d", c7.signal, f.impl);
    // 기간 변경 → 효과 정리에서 이전 요청 abort → 새 요청
    c7.abort();
    const c30 = new AbortController();
    const r30 = fetchTradeOverviewOnce("/api/admin/trade/overview?period=30d", c30.signal, f.impl);
    f.resolvers[1]({ ok: true, periodKind: "30d" });
    expect(await r7).toEqual({ kind: "aborted" });
    expect(await r30).toEqual({ kind: "ok", data: { ok: true, periodKind: "30d" } });
    // 요청마다 자기 신호를 넘긴다 (브라우저가 이전 HTTP 요청을 실제로 끊는다)
    expect(f.seen.map((s) => s.signal)).toEqual([c7.signal, c30.signal]);
  });

  it("응답이 이미 와도 취소된 요청이면 aborted (늦은 응답이 화면을 덮지 않는다)", async () => {
    const ctrl = new AbortController();
    const impl = (async () => {
      ctrl.abort();
      return new Response(JSON.stringify({ ok: true, periodKind: "7d" }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await fetchTradeOverviewOnce("/x", ctrl.signal, impl)).toEqual({ kind: "aborted" });
  });

  it("실패는 오류 코드 그대로 (네트워크 오류는 network_error)", async () => {
    const ctrl = new AbortController();
    const bad = (async () => new Response(JSON.stringify({ ok: false, error: "forbidden" }), { status: 403 })) as unknown as typeof fetch;
    expect(await fetchTradeOverviewOnce("/x", ctrl.signal, bad)).toEqual({ kind: "error", code: "forbidden", httpStatus: 403 });
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    expect(await fetchTradeOverviewOnce("/x", ctrl.signal, down)).toEqual({ kind: "error", code: "network_error", httpStatus: 0 });
  });

  it("구조 확인 — 화면 훅은 요청마다 AbortController 를 만들고 효과 정리에서 abort 한다", () => {
    const src = read("components/admin/trade/dashboard/TradeDashboardPage.tsx");
    expect(src).toContain("const ctrl = new AbortController();");
    expect(src).toContain("return () => ctrl.abort();");
    expect(src).not.toContain("useCommunityAdminJson");
  });
});

describe("최종 감사 §6 — 서버: 취소된 요청은 나머지 조회를 시작하지 않는다", () => {
  it("req.signal 취소 → 499 · DB 조회 0번", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const res = await overviewGET(new NextRequest("http://localhost/api/admin/trade/overview?period=7d", { signal: ctrl.signal }));
    expect(res.status).toBe(499);
    expect(sbCalls).toEqual([]);
  });
});
