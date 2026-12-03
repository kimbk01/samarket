// @vitest-environment jsdom
/**
 * 감사 `lounge-entry-full-audit` §8 — P5-1 첫 그리기 카드 수 제한 · P5-2 가격 형식 객체 재사용.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { useFirstPaintCardCap } from "@/lib/trade/marketplace/use-first-paint-card-cap";
import { formatPrice } from "@/lib/utils/format";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

function Probe({ eligible, seen }: { eligible: boolean; seen: (v: number | null) => void }) {
  const cap = useFirstPaintCardCap(eligible, () => 9);
  seen(cap);
  return null;
}

describe("P5-1 첫 그리기 카드 수 제한", () => {
  it("새로 들어온 앱 안 이동: 첫 그리기만 9장, 다음 프레임 뒤 제한 해제 (고치기 전: 처음부터 20장 모두)", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => (frames.push(cb), frames.length));
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const seen: (number | null)[] = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<Probe eligible seen={(v) => seen.push(v)} />));
    expect(seen[0]).toBe(9);
    expect(frames.length).toBe(1);
    act(() => frames[0]!(0));
    expect(seen.at(-1)).toBeNull();
  });

  it("돌아오기(위치 복원)에는 제한하지 않는다", () => {
    const seen: (number | null)[] = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<Probe eligible={false} seen={(v) => seen.push(v)} />));
    expect(seen.every((v) => v === null)).toBe(true);
  });

  it("hydration 첫 그림은 서버 HTML 과 같게 제한하지 않는다", () => {
    const serverSeen: (number | null)[] = [];
    const html = renderToString(<Probe eligible seen={(v) => serverSeen.push(v)} />);
    expect(serverSeen[0]).toBeNull();
    const host = document.createElement("div");
    host.innerHTML = html;
    document.body.appendChild(host);
    const seen: (number | null)[] = [];
    act(() => {
      root = hydrateRoot(host, <Probe eligible seen={(v) => seen.push(v)} />);
    });
    expect(seen[0]).toBeNull();
  });

  it("마켓 목록이 제한을 쓴다 — 제한 중에는 남은 예시 상품·더보기를 그리지 않음 (구조 확인)", () => {
    const src = readFileSync("components/home/HomeProductList.tsx", "utf8");
    expect(src).toContain("(firstPaintCardCapActive ? visiblePosts.slice(0, firstPaintCardCap!) : visiblePosts).map(");
    expect(src).toContain("{firstPaintCardCapActive ? null : (\n        <TradeListLoadMoreFooter");
    expect(src).toContain("!retainedBoot && retainedVisibleCountRef.current == null");
  });
});

describe("P5-2 가격 형식", () => {
  it("예전 toLocaleString 과 출력이 같다", () => {
    for (const n of [0, 5, 100, 1500, 25000, 1234567, 99999999]) {
      expect(formatPrice(n, "PHP")).toBe(`₱${n.toLocaleString("en-PH")}`);
      expect(formatPrice(n, "KRW")).toBe(`₩${n.toLocaleString("ko-KR")}`);
    }
    expect(formatPrice("abc")).toBe("");
  });
  it("형식 객체를 한 번만 만든다 (고치기 전: 부를 때마다)", () => {
    const spy = vi.spyOn(Intl, "NumberFormat");
    for (let i = 0; i < 20; i++) formatPrice(1000 + i, "USD");
    expect(spy.mock.calls.length).toBeLessThanOrEqual(1);
  });
});
