import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetPtrRevealAdsForTests,
  __setPtrRevealAdForTests,
  finishPtrRevealExposure,
  listPtrRevealHeldCampaignIds,
  readPtrRevealAd,
  type PtrRevealAd,
} from "@/lib/platform-popup/ptr-reveal-client";

function ad(campaignId: string, frequencyMode: PtrRevealAd["frequencyMode"]): PtrRevealAd {
  const band = { creativeId: `cr-${campaignId}`, imageUrl: "https://cdn.example/a.webp", altText: "a" };
  return {
    campaignId, surface: "TRADE", href: "/market", ctaLabel: null, title: null, frequencyMode,
    suppressionDurationSeconds: null, timezone: "Asia/Manila", bands: { default: band, tablet: null, logo: null },
  };
}

describe("ptr-reveal client — frequency handling", () => {
  const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
  beforeEach(() => {
    __resetPtrRevealAdsForTests();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", { sessionStorage: { getItem: () => "s1", setItem: () => {} }, localStorage: { getItem: () => "d1", setItem: () => {} } });
    fetchMock.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("close_only: no DB suppression row; held on the same surface, released after moving to another surface", () => {
    __setPtrRevealAdForTests("TRADE", ad("c1", "close_only"));
    expect(readPtrRevealAd("/market", "default")?.campaignId).toBe("c1");
    finishPtrRevealExposure("/market", ad("c1", "close_only"));
    expect(fetchMock).not.toHaveBeenCalled();
    // 재조회로 같은 캠페인이 와도 같은 표면에서는 보류
    __setPtrRevealAdForTests("TRADE", ad("c1", "close_only"));
    expect(readPtrRevealAd("/market", "default")).toBeNull();
    // 다른 캠페인은 보류 대상 아님
    __setPtrRevealAdForTests("TRADE", ad("c2", "close_only"));
    expect(readPtrRevealAd("/market", "default")?.campaignId).toBe("c2");
    // 다른 표면 방문 후 복귀 → 해제
    __setPtrRevealAdForTests("TRADE", ad("c1", "close_only"));
    readPtrRevealAd("/philife", "default");
    expect(readPtrRevealAd("/market", "default")?.campaignId).toBe("c1");
  });

  it("once_per_session: writes SESSION suppression via /api/platform-popup/suppress (separate from impression)", () => {
    __setPtrRevealAdForTests("TRADE", ad("c3", "once_per_session"));
    finishPtrRevealExposure("/market", ad("c3", "once_per_session"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("/api/platform-popup/suppress");
    expect(JSON.parse(String(call[1].body))).toMatchObject({ campaignId: "c3", mode: "SESSION" });
    expect(readPtrRevealAd("/market", "default")).toBeNull(); // 캐시 비움 → 재조회 대상
  });

  it("R-5: frequency suppress holds the campaign until the suppress write finishes, then clears the cache", async () => {
    let resolveFetch: (r: Response) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => { resolveFetch = r; }));
    __setPtrRevealAdForTests("TRADE", ad("c4", "once_per_day"));
    finishPtrRevealExposure("/market", ad("c4", "once_per_day"));
    // 재조회가 억제 행보다 먼저 와서 같은 캠페인을 다시 채워도 보류
    __setPtrRevealAdForTests("TRADE", ad("c4", "once_per_day"));
    expect(readPtrRevealAd("/market", "default")).toBeNull();
    resolveFetch(new Response("{}", { status: 200 }));
    await new Promise((r) => setTimeout(r, 0));
    expect(readPtrRevealAd("/market", "default")).toBeNull(); // 캐시 비움 → 재조회 대상
    __setPtrRevealAdForTests("TRADE", ad("c5", "once_per_day"));
    expect(readPtrRevealAd("/market", "default")?.campaignId).toBe("c5");
  });

  it("R-5 (재감사): a failed suppress write keeps the campaign hidden for this app session", async () => {
    fetchMock.mockImplementationOnce(async () => new Response("{}", { status: 500 }));
    __setPtrRevealAdForTests("TRADE", ad("c7", "once_per_day"));
    finishPtrRevealExposure("/market", ad("c7", "once_per_day"));
    await new Promise((r) => setTimeout(r, 0));
    __setPtrRevealAdForTests("TRADE", ad("c7", "once_per_day"));
    expect(readPtrRevealAd("/market", "default")).toBeNull();
    __setPtrRevealAdForTests("TRADE", ad("c8", "once_per_day"));
    expect(readPtrRevealAd("/market", "default")?.campaignId).toBe("c8");
  });

  it("광고 감사 2026-12-01: 한 화면에서 닫은 빈도 숨김 띠는 미리 받아 둔 다른 화면에서도 나오지 않는다", async () => {
    let resolveFetch: (r: Response) => void = () => {};
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => { resolveFetch = r; }));
    __setPtrRevealAdForTests("TRADE", ad("c9", "once_per_day"));
    __setPtrRevealAdForTests("COMMUNITY", ad("c9", "once_per_day"));
    expect(readPtrRevealAd("/philife", "default")?.campaignId).toBe("c9");
    finishPtrRevealExposure("/market", ad("c9", "once_per_day"));
    expect(readPtrRevealAd("/philife", "default")).toBeNull();
    expect(listPtrRevealHeldCampaignIds("COMMUNITY")).toContain("c9");
    resolveFetch(new Response("{}", { status: 200 }));
    await new Promise((r) => setTimeout(r, 0));
    expect(readPtrRevealAd("/philife", "default")).toBeNull(); // 다른 화면 보관본도 비움 → 재조회(서버 숨김 반영)
    expect(listPtrRevealHeldCampaignIds("COMMUNITY")).not.toContain("c9");
  });

  it("R-6: an ad decoded for one device variant is not served for the other", () => {
    __setPtrRevealAdForTests("TRADE", ad("c6", "close_only"), "default");
    expect(readPtrRevealAd("/market", "tablet")).toBeNull();
    expect(readPtrRevealAd("/market", "default")?.campaignId).toBe("c6");
  });

  it("messenger path never yields an ad", () => {
    __setPtrRevealAdForTests("TRADE", ad("c1", "close_only"));
    expect(readPtrRevealAd("/community-messenger", "default")).toBeNull();
  });
});
