// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resp =
  | { ok: true; items: { id: string }[]; hasAddress: boolean; nextBefore: null; cityLabel: null }
  | { ok: false; error: string };
const pending: Array<{ category: string | null | undefined; resolve: (r: Resp) => void }> = [];

vi.mock("@/lib/moim/moim-client-api", () => ({
  moimApi: {
    listLocal: (args: { category?: string | null }) =>
      new Promise<Resp>((resolve) => pending.push({ category: args.category, resolve })),
  },
}));

const retryRegistrations: Array<{ name: string; active: boolean }> = [];
vi.mock("@/lib/app-resume/use-retry-on-reconnect", () => ({
  useRetryOnReconnect: (name: string, active: boolean) => {
    retryRegistrations.push({ name, active });
  },
}));

import { useMoimLocalList, type MoimLocalListState } from "@/components/moim/use-moim-local-list";
import { MoimErrorState, resolveMoimErrorPresentation } from "@/components/moim/moim-ui";

const probe: { latest: MoimLocalListState | null } = { latest: null };
function Probe(props: { category?: string | null }) {
  const state = useMoimLocalList(props);
  useEffect(() => {
    probe.latest = state;
  });
  return null;
}

const ok = (i: number, id: string) =>
  act(async () => {
    pending[i]!.resolve({ ok: true, items: [{ id }], hasAddress: true, nextBefore: null, cityLabel: null });
  });
const fail = (i: number) =>
  act(async () => {
    pending[i]!.resolve({ ok: false, error: "moim_unknown" });
  });

/** 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7-21 — 다시 받기 실패가 보이던 목록을 지우지 않는다 */
describe("모임 동네 목록 — 다시 받기 실패", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    pending.length = 0;
    retryRegistrations.length = 0;
    probe.latest = null;
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(() => act(() => root.unmount()));

  it("같은 조건 목록이 있으면 실패해도 「준비됨」 + 카드 유지", async () => {
    await act(async () => root.render(createElement(Probe, { category: "X" })));
    await ok(0, "x1");
    expect(probe.latest!.status).toBe("ready");
    await act(async () => probe.latest!.reload());
    expect(pending).toHaveLength(2);
    await fail(1);
    expect(probe.latest!.status).toBe("ready");
    expect(probe.latest!.items.map((i) => i.id)).toEqual(["x1"]);
  });

  it("보여 줄 목록이 없으면 실패 화면 + 연결 복귀 자동 다시 읽기 등록", async () => {
    await act(async () => root.render(createElement(Probe, { category: "X" })));
    await fail(0);
    expect(probe.latest!.status).toBe("error");
    expect(retryRegistrations.at(-1)).toEqual({ name: "moim-local-list", active: true });
  });

  it("다른 조건의 예전 목록은 남기지 않는다", async () => {
    await act(async () => root.render(createElement(Probe, { category: "X" })));
    await ok(0, "x1");
    await act(async () => root.render(createElement(Probe, { category: "Y" })));
    await fail(1);
    expect(probe.latest!.status).toBe("error");
  });
});

/** §7-23 — 모임 공통 실패 부품 = 표준 실패 화면 */
describe("MoimErrorState", () => {
  it("문구 없음·일시 실패 → 표준 실패 화면(연결 판정 문구 + 다시 시도)", () => {
    for (const key of [undefined, "moim_err_moim_unknown", "moim_screen_load_failed"] as const) {
      const html = renderToStaticMarkup(<MoimErrorState messageKey={key} onRetry={() => undefined} />);
      expect(html).toContain("data-load-failure");
      expect(html).toContain('data-testid="moim-load-failure"');
      expect(html).toContain("<button");
    }
  });

  it("권한 없음 → 표준 실패 화면 forbidden(다시 시도 없음)", () => {
    const html = renderToStaticMarkup(<MoimErrorState messageKey="moim_err_moim_forbidden" onRetry={() => undefined} />);
    expect(html).toContain("data-load-failure");
    expect(html).not.toContain("<button");
    // 재감사 3차 낮음 3 — 「모임 멤버만」은 가입 안내 문구 그대로(일반 권한 화면으로 뜻을 잃지 않게)
    expect(resolveMoimErrorPresentation("moim_err_moim_not_member")).toBe("message");
    expect(renderToStaticMarkup(<MoimErrorState messageKey="moim_err_moim_not_member" />)).toContain("moim-error-message");
  });

  it("없는 모임 같은 확정 답은 그 문구 그대로(연결 문제로 바꾸지 않음)", () => {
    const html = renderToStaticMarkup(<MoimErrorState messageKey="moim_err_moim_not_found" />);
    expect(html).toContain('data-testid="moim-error-message"');
    expect(html).not.toContain("data-load-failure");
  });
});
