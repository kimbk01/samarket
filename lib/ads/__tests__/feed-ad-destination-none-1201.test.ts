/** DS-3 예외: 라운지 피드 배너는 연결 없음 허용 (Owner 2026-12-01) — 저장 판정 · 노출 거름 · 누름 없음 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  feedAdDestinationRef,
  feedAdDomainAllowsNoDestination,
  isFeedAdDestinationNone,
  normalizeFeedAdDestination,
} from "@/lib/ads/feed-ad-destination";
import { feedAdDestinationCheckKey, filterFeedAdCampaignsByDestination } from "@/lib/ads/feed-ad-exposure-filter";
import { adsConsoleDestinationIsImageOnly } from "@/lib/admin/ads-console/display";
import { adsConsole1201Messages } from "@/lib/i18n/catalog/ads-console-1201";

describe("저장 판정 (normalizeFeedAdDestination)", () => {
  it("라운지 + 명시한 none = 연결 없음(그림만) 저장", () => {
    expect(normalizeFeedAdDestination({ destinationType: "none" }, { domain: "community" })).toEqual({
      ok: true,
      value: { destinationType: "none", destinationId: "", destinationUrl: "" },
    });
    // 남아 있던 id·주소는 버린다
    expect(normalizeFeedAdDestination({ destinationType: "none", destinationId: "x", destinationUrl: "/a" }, { domain: "community" })).toMatchObject({
      ok: true,
      value: { destinationType: "none", destinationId: "", destinationUrl: "" },
    });
  });

  it("마켓은 그대로 연결 필수 · 도메인을 모르면 거부", () => {
    expect(normalizeFeedAdDestination({ destinationType: "none" }, { domain: "trade" })).toEqual({ ok: false, error: "destination_required" });
    expect(normalizeFeedAdDestination({ destinationType: "none" })).toEqual({ ok: false, error: "destination_required" });
  });

  it("라운지라도 빈 칸(종류 없음·빈 앱 화면)은 연결 없음으로 보지 않는다 — 명시한 선택만", () => {
    expect(normalizeFeedAdDestination({ destinationType: "" }, { domain: "community" })).toEqual({ ok: false, error: "destination_required" });
    expect(normalizeFeedAdDestination({ destinationType: "internal_page" }, { domain: "community" })).toEqual({
      ok: false,
      error: "destination_required",
    });
    expect(feedAdDomainAllowsNoDestination("community")).toBe(true);
    expect(feedAdDomainAllowsNoDestination("trade")).toBe(false);
  });
});

describe("카드: 연결 없으면 링크·누름 없음", () => {
  it("none → 목적지 없음(DestinationLink 는 링크 없이 그림만 · 누름 기록은 이동할 때만)", () => {
    expect(feedAdDestinationRef({ destinationType: "none", destinationId: "", destinationUrl: "" })).toBeNull();
    expect(isFeedAdDestinationNone({ destinationType: "none", destinationId: "", destinationUrl: "" })).toBe(true);
  });
});

describe("노출 거름", () => {
  const slide = { id: "s1", imageUrl: "https://example.com/a.png" };
  const camp = (id: string, domain: "community" | "trade") =>
    ({
      id,
      domain,
      placement: domain === "community" ? "COMMUNITY_HOME" : "TRADE_HOME",
      destinationType: "none",
      destinationId: "",
      destinationUrl: "",
      slides: [slide],
    }) as never;

  it("그림만 소재 = 라운지는 노출 · 마켓은 뺀다 (DB 조회 없음)", async () => {
    expect(feedAdDestinationCheckKey({ destinationType: "none", destinationId: "", destinationUrl: "" })).toEqual({ kind: "image_only" });
    const sb = {} as SupabaseClient;
    const out = await filterFeedAdCampaignsByDestination(sb, [camp("c-1", "community"), camp("t-1", "trade")]);
    expect(out.map((c: { id: string }) => c.id)).toEqual(["c-1"]);
  });

  it("옛 「없음」(빈 앱 화면)은 라운지여도 그대로 뺀다", async () => {
    const legacy = { ...(camp("c-2", "community") as object), destinationType: "internal_page" } as never;
    const out = await filterFeedAdCampaignsByDestination({} as SupabaseClient, [legacy]);
    expect(out).toEqual([]);
  });
});

describe("어드민 표시", () => {
  it("광고 상세 연결 칸: none / 원장 none: = 연결 없음 (그림만)", () => {
    expect(adsConsoleDestinationIsImageOnly("none:")).toBe(true);
    expect(adsConsoleDestinationIsImageOnly("none")).toBe(true);
    expect(adsConsoleDestinationIsImageOnly("/market")).toBe(false);
    expect(adsConsole1201Messages.ko.feed_ad_dest_none_image_only).toBe("연결 없음 (그림만)");
    expect(adsConsole1201Messages.en.feed_ad_dest_none_image_only).toBeTruthy();
  });
});
