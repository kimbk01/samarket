// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Resp = { ok: true; items: { id: string }[]; hasAddress: boolean; nextBefore: null; cityLabel: null };
const pending: Array<{ category: string | null | undefined; q: string | null | undefined; resolve: (r: Resp) => void }> = [];

vi.mock("@/lib/moim/moim-client-api", () => ({
  moimApi: {
    listLocal: (args: { category?: string | null; q?: string | null }) =>
      new Promise<Resp>((resolve) => pending.push({ category: args.category, q: args.q, resolve })),
  },
}));

import { useMoimLocalList, type MoimLocalListState } from "@/components/moim/use-moim-local-list";

const probe: { latest: MoimLocalListState | null } = { latest: null };
function Probe(props: { category?: string | null; q?: string | null; enabled?: boolean }) {
  const state = useMoimLocalList(props);
  useEffect(() => {
    probe.latest = state;
  });
  return null;
}

const reply = (i: number, id: string) =>
  act(async () => {
    pending[i]!.resolve({ ok: true, items: [{ id }], hasAddress: true, nextBefore: null, cityLabel: null });
  });

/** PR #710 독립 재감사 결함 1 — 60초 규칙 기록이 마지막 성공 하나만 기억해 늦은 응답이 다른 조건 자리에 붙던 문제 */
describe("모임 목록 60초 규칙 — 조건 왕복·지우기", () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    pending.length = 0;
    probe.latest = null;
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(() => act(() => root.unmount()));

  it("X 받음 → Y 요청 중 X 로 돌아오면 X 를 다시 받고, 늦은 Y 응답은 버린다", async () => {
    await act(async () => root.render(createElement(Probe, { category: "X" })));
    await reply(0, "x1");
    expect(probe.latest!.items.map((i) => i.id)).toEqual(["x1"]);
    await act(async () => root.render(createElement(Probe, { category: "Y" })));
    await act(async () => root.render(createElement(Probe, { category: "X" })));
    expect(pending.map((p) => p.category)).toEqual(["X", "Y", "X"]);
    await reply(1, "y1");
    await reply(2, "x2");
    expect(probe.latest!.items.map((i) => i.id)).toEqual(["x2"]);
  });

  it("검색어를 지웠다가 60초 안에 같은 말로 다시 찾으면 다시 받는다", async () => {
    await act(async () => root.render(createElement(Probe, { q: "bike", enabled: true })));
    await reply(0, "b1");
    await act(async () => root.render(createElement(Probe, { q: "", enabled: false })));
    expect(probe.latest!.items).toEqual([]);
    await act(async () => root.render(createElement(Probe, { q: "bike", enabled: true })));
    expect(pending.map((p) => p.q)).toEqual(["bike", "bike"]);
    await reply(1, "b2");
    expect(probe.latest!.items.map((i) => i.id)).toEqual(["b2"]);
  });
});
