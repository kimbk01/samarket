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

  it("배너는 연결 상태와 상관없이 나온다 — 그림만 소재는 라운지·마켓 모두 그대로 (DB 조회 없음 · Owner 2026-12-01)", async () => {
    expect(feedAdDestinationCheckKey({ destinationType: "none", destinationId: "", destinationUrl: "" })).toEqual({ kind: "image_only" });
    const sb = {} as SupabaseClient;
    const out = await filterFeedAdCampaignsByDestination(sb, [camp("c-1", "community"), camp("t-1", "trade")]);
    expect(out.map((c: { id: string }) => c.id)).toEqual(["c-1", "t-1"]);
  });

  it("깨진 연결(빈 앱 화면)도 배너는 나오고 연결만 끊긴다(그림만)", async () => {
    const legacy = { ...(camp("c-2", "community") as object), destinationType: "internal_page" } as never;
    const out = (await filterFeedAdCampaignsByDestination({} as SupabaseClient, [legacy])) as unknown as {
      id: string;
      slides: { destinationType: string }[];
    }[];
    expect(out.map((c) => c.id)).toEqual(["c-2"]);
    expect(out[0]!.slides[0]!.destinationType).toBe("none");
  });

  it("연결된 글이 숨김이어도 배너는 나오고 연결만 끊긴다 (12-01 운영: 소개 글 숨김 → 배너 0개 재발 방지)", async () => {
    const linked = {
      ...(camp("c-3", "community") as object),
      destinationType: "community_post",
      destinationId: "11111111-1111-4111-8111-111111111111",
    } as never;
    const hiddenPostSb = {
      from: () => ({
        select: () => ({
          in: async () => ({ data: [{ id: "11111111-1111-4111-8111-111111111111", status: "hidden", is_hidden: true, is_deleted: false }], error: null }),
        }),
      }),
    } as unknown as SupabaseClient;
    const out = (await filterFeedAdCampaignsByDestination(hiddenPostSb, [linked])) as unknown as {
      id: string;
      slides: { destinationType: string }[];
    }[];
    expect(out.map((c) => c.id)).toEqual(["c-3"]);
    expect(out[0]!.slides[0]!.destinationType).toBe("none");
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
