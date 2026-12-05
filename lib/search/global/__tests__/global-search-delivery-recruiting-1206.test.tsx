/**
 * 디픽 재감사 2026-12-06 D18 — `/delivery/search` 이동 2번 · 모집 중에도 통합 검색 배달 결과가 보였다.
 * 시험: 옛 주소는 통합 검색으로 한 번에(검색어 유지) · 모집 판정은 공개 설정이 모집일 때만 오픈 상태를 읽는다.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { DeliveryLaunchPublicState } from "@/lib/delivery/launch/delivery-launch-contract";
import { DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE } from "@/lib/delivery/launch/delivery-launch-contract";

const nav = vi.hoisted(() => ({ to: null as string | null }));
vi.mock("next/navigation", () => ({
  permanentRedirect: (url: string) => {
    nav.to = url;
    throw new Error("NEXT_REDIRECT");
  },
  redirect: (url: string) => {
    nav.to = url;
    throw new Error("NEXT_REDIRECT");
  },
}));

const hub = vi.hoisted(() => ({ mode: null as "recruiting" | "open" | null }));
vi.mock("@/lib/hub/hub-public-config.client", () => ({
  useHubPublicConfig: () => (hub.mode ? { deliveryLaunchMode: hub.mode } : null),
}));

const launch = vi.hoisted(() => ({
  enabledCalls: [] as boolean[],
  state: null as DeliveryLaunchPublicState | null,
}));
vi.mock("@/lib/delivery/launch/use-delivery-launch-state", async (orig) => {
  const real = (await orig()) as Record<string, unknown>;
  return {
    ...real,
    useDeliveryLaunchState: (enabled: boolean) => {
      launch.enabledCalls.push(enabled);
      return enabled ? launch.state : null;
    },
  };
});

import DeliverySearchRoutePage from "@/app/(main)/delivery/search/page";
import {
  resolveGlobalSearchDeliveryRecruiting,
  useGlobalSearchDeliveryRecruiting,
} from "@/lib/search/global/global-search-delivery-recruiting";

const recruiting = (viewerBypass = false): DeliveryLaunchPublicState => ({
  ...DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE,
  mode: "recruiting",
  viewerBypass,
});

function Probe() {
  return <span>{useGlobalSearchDeliveryRecruiting() ? "R" : "O"}</span>;
}

afterEach(() => {
  nav.to = null;
  hub.mode = null;
  launch.enabledCalls = [];
  launch.state = null;
});

describe("D18 옛 배달 검색 주소", () => {
  it("/delivery/search?q= → /search?domain=delivery&q= 한 번에", async () => {
    await expect(
      DeliverySearchRoutePage({ searchParams: Promise.resolve({ q: "  fried   chicken " }) })
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(nav.to).toBe("/search?domain=delivery&q=fried%20chicken");
  });

  it("검색어 없으면 /search?domain=delivery", async () => {
    await expect(DeliverySearchRoutePage({ searchParams: Promise.resolve({}) })).rejects.toThrow("NEXT_REDIRECT");
    expect(nav.to).toBe("/search?domain=delivery");
  });
});

describe("D18 통합 검색 배달 구역 모집 판정", () => {
  it("판정 표 — 정식 운영·확인용 계정은 결과, 모집·판정 전 모집은 안내", () => {
    expect(resolveGlobalSearchDeliveryRecruiting("open", null)).toBe(false);
    expect(resolveGlobalSearchDeliveryRecruiting(null, null)).toBe(false);
    expect(resolveGlobalSearchDeliveryRecruiting("recruiting", null)).toBe(true);
    expect(resolveGlobalSearchDeliveryRecruiting("recruiting", recruiting())).toBe(true);
    expect(resolveGlobalSearchDeliveryRecruiting("recruiting", recruiting(true))).toBe(false);
    expect(resolveGlobalSearchDeliveryRecruiting("recruiting", DEFAULT_DELIVERY_LAUNCH_PUBLIC_STATE)).toBe(false);
  });

  it("정식 운영이면 오픈 상태를 읽지 않는다 (추가 요청 0)", () => {
    hub.mode = "open";
    expect(renderToStaticMarkup(<Probe />)).toContain("O");
    expect(launch.enabledCalls.every((e) => e === false)).toBe(true);
  });

  it("공개 설정이 모집이면 오픈 상태로 확인용 계정을 가린다", () => {
    hub.mode = "recruiting";
    launch.state = recruiting();
    expect(renderToStaticMarkup(<Probe />)).toContain("R");
    launch.state = recruiting(true);
    expect(renderToStaticMarkup(<Probe />)).toContain("O");
    expect(launch.enabledCalls.every((e) => e === true)).toBe(true);
  });
});
