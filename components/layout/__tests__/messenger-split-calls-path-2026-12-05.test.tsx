/**
 * 재감사 1회차 MEDIUM-1 — 통화 경로(`/community-messenger/calls*`)는 화면 구간 쿠키가 2단이어도 서버 첫 그림을 1단(PR 이전과 같음)으로 둔다.
 * 허브 경로는 쿠키 값(2단)을 첫 그림부터 쓴다.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ path: "/community-messenger" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.path }));

import { ShellDocumentHintsProvider } from "@/components/layout/ShellDocumentHintsProvider";
import { useIsMessengerSplitViewport } from "@/hooks/use-is-messenger-split-viewport";

function Probe() {
  return <i data-split={String(useIsMessengerSplitViewport())} />;
}
const render = (path: string, viewport: "split" | "single" | null) => {
  nav.path = path;
  return renderToStaticMarkup(
    <ShellDocumentHintsProvider value={{ hasLoginCookie: true, viewport }}>
      <Probe />
    </ShellDocumentHintsProvider>,
  );
};

describe("메신저 2단 서버 첫 그림 — 통화 경로 예외", () => {
  it.each(["/community-messenger/calls/logs", "/community-messenger/calls/abc", "/community-messenger/calls-v3/x", "/community-messenger/calls-v4/x", "/community-messenger/calls"])(
    "%s → 쿠키 2단이어도 1단",
    (p) => {
      expect(render(p, "split")).toContain('data-split="false"');
    },
  );
  it("허브·방·거래 채팅은 쿠키 값 그대로 · 쿠키 없으면 1단", () => {
    expect(render("/community-messenger", "split")).toContain('data-split="true"');
    expect(render("/community-messenger/rooms/r1", "split")).toContain('data-split="true"');
    expect(render("/community-messenger/trade-chats", "split")).toContain('data-split="true"');
    expect(render("/community-messenger/callsfoo", "split")).toContain('data-split="true"');
    expect(render("/community-messenger", null)).toContain('data-split="false"');
    expect(render("/community-messenger", "single")).toContain('data-split="false"');
  });
});
