import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

/** 연결 판정 = 휴대폰 끊김 — 예전에는 스피너·오류 화면 아래 「휴대폰의 인터넷 연결…」 한 줄이 그려졌다 */
vi.mock("@/lib/net/network-health.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/net/network-health.client")>()),
  subscribeNetworkHealth: () => () => undefined,
  getNetworkHealthState: () => "device_offline",
  getNetworkHealthServerState: () => "device_offline",
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children?: unknown }) => <a href={href}>{children as never}</a>,
}));
vi.mock("@/lib/next/segment-error-recovery.client", () => ({
  onSegmentErrorShown: () => undefined,
  retrySegmentError: () => undefined,
}));
vi.mock("@/lib/startup/startup-metrics", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/startup/startup-metrics")>()),
  tryDismissNativeSplash: () => undefined,
}));
vi.mock("@/lib/telemetry/entry-telemetry.client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/telemetry/entry-telemetry.client")>()),
  noteEntryFailure: () => undefined,
}));

import { DibayPendingSpinner } from "@/components/ui/DibaySpinner";
import AppError from "@/app/(main)/error";
import CommunityMessengerError from "@/app/(main)/community-messenger/error";
import RootError from "@/app/error";

const err = Object.assign(new Error("boom"), { digest: "d" });

/** 설계 `docs/audit/network-error-ui-ssot-audit-2026-12-05.md` §7-15 — 앱 화면 안 연결 안내는 하단 상태 띠 하나 */
describe("연결 안내 중복 제거 — 앱 셸 안 화면은 띠만", () => {
  it("대기 스피너 아래 연결 안내 한 줄을 그리지 않는다", () => {
    for (const layout of ["page", "fill", "block", "inline"] as const) {
      const html = renderToStaticMarkup(<DibayPendingSpinner layout={layout} />);
      expect(html).toContain("sam-spinner--lg");
      expect(html).not.toContain("data-network-hint");
    }
  });

  it("(main) 오류 화면·메신저 오류 화면도 연결 안내 한 줄 없음", () => {
    expect(renderToStaticMarkup(<AppError error={err} reset={() => undefined} />)).not.toContain("data-network-hint");
    expect(renderToStaticMarkup(<CommunityMessengerError error={err} reset={() => undefined} />)).not.toContain(
      "data-network-hint"
    );
  });

  it("최상위 오류 화면은 (main) 셸(띠) 밖이라 연결 안내 한 줄 유지", () => {
    expect(renderToStaticMarkup(<RootError error={err} reset={() => undefined} />)).toContain(
      'data-network-hint="device_offline"'
    );
  });
});
