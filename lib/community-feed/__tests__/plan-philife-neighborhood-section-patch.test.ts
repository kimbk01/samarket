import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { planPhilifeNeighborhoodSectionPatch } from "@/lib/community-feed/plan-philife-neighborhood-section-patch";
import { buildFeedChipsFromPhilifeTopicOptionsJson } from "@/lib/philife/philife-feed-chips-from-topic-options";
import {
  composeCommunityNavItems,
  communityNavToFeedQuery,
  parseCommunityNavFromSearchParams,
} from "@/lib/community/community-nav";

const routeSrc = readFileSync(
  join(__dirname, "../../../app/api/admin/community/philife-neighborhood-section/route.ts"),
  "utf8"
);

describe("「관심이웃만 보기」 PATCH 계획 — 옛 show_all_feed_tab 제거 (정보 공유 6단계 F3)", () => {
  it("show_neighbor_only_filter 가 없으면 거부 (옛 show_all_feed_tab 만 보내도 거부)", () => {
    expect(planPhilifeNeighborhoodSectionPatch({})).toEqual({ ok: false, error: "show_neighbor_only_filter_required" });
    expect(planPhilifeNeighborhoodSectionPatch({ show_all_feed_tab: true } as never)).toEqual({
      ok: false,
      error: "show_neighbor_only_filter_required",
    });
  });

  it("show_neighbor_only_filter 만 저장 — 옛 키는 계획에 없다", () => {
    expect(planPhilifeNeighborhoodSectionPatch({ show_neighbor_only_filter: false })).toEqual({
      ok: true,
      write: { show_neighbor_only_filter: false },
    });
    expect(
      planPhilifeNeighborhoodSectionPatch({ show_all_feed_tab: false, show_neighbor_only_filter: true } as never)
    ).toEqual({ ok: true, write: { show_neighbor_only_filter: true } });
  });

  it("코드에 show_all_feed_tab 읽기·쓰기·응답이 남아 있지 않다 (DB 옛 키는 병합 저장이 그대로 둔다)", () => {
    const files = [
      "app/api/admin/community/philife-neighborhood-section/route.ts",
      "app/api/philife/neighborhood-topic-options/route.ts",
      "lib/community-feed/philife-neighborhood-section.ts",
      "lib/philife/neighborhood-topic-options-contract.ts",
      "lib/philife/philife-feed-chips-from-topic-options.ts",
      "lib/philife/resolve-philife-global-feed-initial-rsc.ts",
      "lib/community/resolve-initial-community-feed-snapshot.ts",
    ];
    for (const f of files) {
      const src = readFileSync(join(process.cwd(), f), "utf8");
      expect(src, f).not.toMatch(/show_all_feed_tab|showAllFeedTab|ShowAllFeedTab/);
    }
    expect(routeSrc).toContain("planPhilifeNeighborhoodSectionPatch");
    expect(routeSrc).toContain("...prev,");
  });

  it("주제 칩·nav 는 그대로 (전체 탭 설정 없이)", () => {
    const chips = buildFeedChipsFromPhilifeTopicOptionsJson({
      ok: true,
      feedChips: [{ slug: "phlifee", name: "필라이프" }],
      writeTopics: [],
    }).chips;
    expect(composeCommunityNavItems(chips).map((i) => i.kind)).toEqual(["topic", "local"]);
  });

  it("product feed plans unchanged (Latest|Popular/Topic/Local + allSort)", () => {
    expect(communityNavToFeedQuery(parseCommunityNavFromSearchParams(new URLSearchParams("")))).toMatchObject({
      feedSort: "latest",
      category: "",
      globalFeed: true,
      requiresRegion: false,
    });
    expect(
      communityNavToFeedQuery(parseCommunityNavFromSearchParams(new URLSearchParams("nav=all&sort=latest")))
    ).toMatchObject({ feedSort: "latest", category: "", globalFeed: true });
    expect(
      communityNavToFeedQuery(parseCommunityNavFromSearchParams(new URLSearchParams("sort=latest")))
    ).toMatchObject({ feedSort: "latest", category: "", globalFeed: true });
    expect(
      communityNavToFeedQuery(parseCommunityNavFromSearchParams(new URLSearchParams("nav=popular")))
    ).toMatchObject({ feedSort: "popular", category: "", globalFeed: true });
    expect(
      communityNavToFeedQuery(parseCommunityNavFromSearchParams(new URLSearchParams("nav=local")))
    ).toMatchObject({ requiresRegion: true, globalFeed: false });
    expect(
      communityNavToFeedQuery(parseCommunityNavFromSearchParams(new URLSearchParams("category=phlifee")))
    ).toMatchObject({ category: "phlifee", feedSort: "latest" });
  });
});
