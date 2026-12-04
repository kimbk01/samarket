import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: vi.fn() }));

import {
  filterYoutubeNewsFresh,
  interleaveYoutubeNews,
  normalizeYoutubeNewsConfig,
  orderYoutubeNewsForLang,
  parseYoutubeChannelRss,
  YOUTUBE_NEWS_CONFIG_KEY,
  YOUTUBE_NEWS_ITEMS_KEY,
  type YoutubeNewsItem,
  type YoutubeNewsItems,
} from "@/lib/news/youtube-news-contract";
import { refreshYoutubeNews } from "@/lib/news/youtube-news.server";

const NOW = Date.parse("2026-12-05T21:00:00.000Z");
const H = 3600_000;

function rss(name: string, entries: { id: string; title: string; at: number }[]): string {
  return `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015"><title>${name}</title>${entries
    .map((e) => `<entry><yt:videoId>${e.id}</yt:videoId><title>${e.title}</title><published>${new Date(e.at).toISOString()}</published></entry>`)
    .join("")}</feed>`;
}

function item(id: string, ch: string, at: number, lang: "ko" | "en" = "en"): YoutubeNewsItem {
  return { videoId: id, title: `t-${id}`, channelId: ch, channelName: ch, lang, publishedAt: new Date(at).toISOString() };
}

const CH_A = "UCaaaaaaaaaaaaaaaaaaaaaa";
const CH_B = "UCbbbbbbbbbbbbbbbbbbbbbb";

/** admin_settings 2줄만 흉내 — 읽기(maybeSingle)와 쓰기(upsert) */
function fakeSb(rows: Record<string, unknown>) {
  const writes: { key: string; value: YoutubeNewsItems }[] = [];
  const sb = {
    from: () => ({
      select: () => ({
        eq: (_c: string, key: string) => ({
          maybeSingle: async () => ({ data: key in rows ? { value_json: rows[key], updated_at: "2026-12-04T00:00:00.000Z" } : null, error: null }),
        }),
      }),
      upsert: async (row: { key: string; value_json: YoutubeNewsItems }) => {
        writes.push({ key: row.key, value: row.value_json });
        return { error: null };
      },
    }),
  };
  return { sb: sb as never, writes };
}

function fakeFetch(map: Record<string, { status: number; body: string }>) {
  const calls: string[] = [];
  const fn = async (url: string) => {
    calls.push(url);
    const hit = Object.entries(map).find(([k]) => url.includes(k));
    const r = hit ? hit[1] : { status: 404, body: "" };
    return new Response(r.body, { status: r.status });
  };
  return { fn, calls };
}

const OEMBED_OK = { status: 200, body: JSON.stringify({ width: 200, height: 113 }) };

describe("유튜브 RSS 해석", () => {
  it("채널 이름·영상을 읽고 깨진 항목은 건너뛴다", () => {
    const xml = rss("GMA News", [
      { id: "abcdefghijk", title: "A &amp; B", at: NOW - H },
      { id: "bad", title: "x", at: NOW },
    ]);
    const r = parseYoutubeChannelRss(xml);
    expect(r?.channelName).toBe("GMA News");
    expect(r?.entries).toHaveLength(1);
    expect(r?.entries[0]?.title).toBe("A & B");
  });
  it("피드가 아니면 null, 빈 피드는 빈 목록", () => {
    expect(parseYoutubeChannelRss("<html>blocked</html>")).toBeNull();
    expect(parseYoutubeChannelRss(rss("X", []))?.entries).toEqual([]);
  });
});

describe("고르기", () => {
  it("채널을 번갈아 섞고 최대 개수·중복을 지킨다", () => {
    const a = [item("aaaaaaaaaa1", CH_A, NOW - H), item("aaaaaaaaaa2", CH_A, NOW - 2 * H), item("aaaaaaaaaa3", CH_A, NOW - 3 * H)];
    const b = [item("bbbbbbbbbb1", CH_B, NOW - 5 * H), item("aaaaaaaaaa1", CH_B, NOW - 6 * H)];
    expect(interleaveYoutubeNews([a, b], 4).map((i) => i.videoId)).toEqual(["aaaaaaaaaa1", "bbbbbbbbbb1", "aaaaaaaaaa2", "aaaaaaaaaa3"]);
  });
  it("기간 밖·뺀 영상은 뺀다", () => {
    const list = [item("aaaaaaaaaa1", CH_A, NOW - H), item("aaaaaaaaaa2", CH_A, NOW - 4 * 24 * H), item("aaaaaaaaaa3", CH_A, NOW - 2 * H)];
    expect(filterYoutubeNewsFresh(list, { maxAgeDays: 3, hiddenVideoIds: ["aaaaaaaaaa3"] }, NOW).map((i) => i.videoId)).toEqual(["aaaaaaaaaa1"]);
  });
  it("기기 언어 채널 먼저", () => {
    const list = [item("aaaaaaaaaa1", CH_A, NOW - H, "en"), item("bbbbbbbbbb1", CH_B, NOW - 5 * H, "ko")];
    expect(orderYoutubeNewsForLang(list, "ko")[0]?.videoId).toBe("bbbbbbbbbb1");
  });
  it("설정 값 범위를 지킨다", () => {
    const c = normalizeYoutubeNewsConfig({ maxItems: 99, maxAgeDays: 0, channels: [] });
    expect(c.maxItems).toBe(20);
    expect(c.maxAgeDays).toBe(1);
  });
});

describe("하루 1회 받기", () => {
  const config = {
    enabled: true,
    channels: [
      { channelId: CH_A, name: "A", lang: "en", enabled: true },
      { channelId: CH_B, name: "B", lang: "ko", enabled: true },
    ],
    maxItems: 12,
    maxAgeDays: 3,
    newsTopicSlug: "news",
    hiddenVideoIds: [],
  };

  it("세로 영상·퍼가기 막힌 영상은 빼고 저장한다", async () => {
    const { sb, writes } = fakeSb({ [YOUTUBE_NEWS_CONFIG_KEY]: config });
    const { fn } = fakeFetch({
      [CH_A]: { status: 200, body: rss("A", [{ id: "aaaaaaaaaa1", title: "ok", at: NOW - H }, { id: "aaaaaaaaaa2", title: "short", at: NOW - H }]) },
      [CH_B]: { status: 200, body: rss("B", [{ id: "bbbbbbbbbb1", title: "blocked", at: NOW - H }]) },
      aaaaaaaaaa1: OEMBED_OK,
      aaaaaaaaaa2: { status: 200, body: JSON.stringify({ width: 113, height: 200 }) },
      bbbbbbbbbb1: { status: 401, body: "" },
    });
    const r = await refreshYoutubeNews(sb, { fetchImpl: fn, now: NOW });
    expect(r.wrote).toBe(true);
    expect(r.items.map((i) => i.videoId)).toEqual(["aaaaaaaaaa1"]);
    expect(r.excluded).toBe(2);
    expect(writes[0]?.key).toBe(YOUTUBE_NEWS_ITEMS_KEY);
  });

  it("한 채널 실패 = 그 채널은 전날 영상 유지, 어제 받은 영상도 퍼가기를 다시 확인한다", async () => {
    const prev: YoutubeNewsItems = { fetchedAt: null, items: [item("bbbbbbbbbb9", CH_B, NOW - 10 * H, "ko"), item("aaaaaaaaaa1", CH_A, NOW - 2 * H)], lastRun: null };
    const { sb } = fakeSb({ [YOUTUBE_NEWS_CONFIG_KEY]: config, [YOUTUBE_NEWS_ITEMS_KEY]: prev });
    const { fn, calls } = fakeFetch({
      [CH_A]: { status: 200, body: rss("A", [{ id: "aaaaaaaaaa1", title: "ok", at: NOW - 2 * H }]) },
      [CH_B]: { status: 500, body: "" },
      aaaaaaaaaa1: OEMBED_OK,
      bbbbbbbbbb9: OEMBED_OK,
    });
    const r = await refreshYoutubeNews(sb, { fetchImpl: fn, now: NOW });
    expect(r.failedChannels).toEqual([CH_B]);
    expect(r.items.map((i) => i.videoId).sort()).toEqual(["aaaaaaaaaa1", "bbbbbbbbbb9"]);
    expect(calls.some((u) => u.includes("oembed") && u.includes("aaaaaaaaaa1"))).toBe(true);
  });

  it("어제 받은 영상이 오늘 퍼가기를 막았으면 뺀다 · 확인 중 통신 오류면 유지", async () => {
    const prev: YoutubeNewsItems = {
      fetchedAt: null,
      items: [item("aaaaaaaaaa1", CH_A, NOW - 2 * H), item("aaaaaaaaaa2", CH_A, NOW - 3 * H)],
      lastRun: null,
    };
    const { sb } = fakeSb({ [YOUTUBE_NEWS_CONFIG_KEY]: { ...config, channels: [config.channels[0]] }, [YOUTUBE_NEWS_ITEMS_KEY]: prev });
    const { fn } = fakeFetch({
      [CH_A]: { status: 200, body: rss("A", [{ id: "aaaaaaaaaa1", title: "now blocked", at: NOW - 2 * H }, { id: "aaaaaaaaaa2", title: "net err", at: NOW - 3 * H }]) },
      aaaaaaaaaa1: { status: 401, body: "" },
      aaaaaaaaaa2: { status: 500, body: "" },
    });
    const r = await refreshYoutubeNews(sb, { fetchImpl: fn, now: NOW });
    expect(r.items.map((i) => i.videoId)).toEqual(["aaaaaaaaaa2"]);
    expect(r.excluded).toBe(1);
  });

  it("새 영상인데 확인 중 통신 오류면 넣지 않는다", async () => {
    const { sb } = fakeSb({ [YOUTUBE_NEWS_CONFIG_KEY]: { ...config, channels: [config.channels[0]] } });
    const { fn } = fakeFetch({
      [CH_A]: { status: 200, body: rss("A", [{ id: "aaaaaaaaaa3", title: "new", at: NOW - H }]) },
      aaaaaaaaaa3: { status: 500, body: "" },
    });
    const r = await refreshYoutubeNews(sb, { fetchImpl: fn, now: NOW });
    expect(r.items).toEqual([]);
  });

  it("전부 실패 = 목록은 그대로, 실행 기록만 남긴다", async () => {
    const prev: YoutubeNewsItems = { fetchedAt: "2026-12-04T21:00:00.000Z", items: [item("aaaaaaaaaa1", CH_A, NOW - 2 * H)], lastRun: null };
    const { sb, writes } = fakeSb({ [YOUTUBE_NEWS_CONFIG_KEY]: config, [YOUTUBE_NEWS_ITEMS_KEY]: prev });
    const { fn } = fakeFetch({});
    const r = await refreshYoutubeNews(sb, { fetchImpl: fn, now: NOW });
    expect(r.wrote).toBe(false);
    expect(r.error).toBe("all_channels_failed");
    expect(writes[0]?.value.items.map((i) => i.videoId)).toEqual(["aaaaaaaaaa1"]);
    expect(writes[0]?.value.fetchedAt).toBe(prev.fetchedAt);
    expect(writes[0]?.value.lastRun?.error).toBe("all_channels_failed");
  });

  it("꺼져 있으면 아무것도 받지 않는다", async () => {
    const { sb, writes } = fakeSb({ [YOUTUBE_NEWS_CONFIG_KEY]: { ...config, enabled: false } });
    const { fn, calls } = fakeFetch({});
    const r = await refreshYoutubeNews(sb, { fetchImpl: fn, now: NOW });
    expect(r.error).toBe("disabled");
    expect(calls).toHaveLength(0);
    expect(writes).toHaveLength(0);
  });
});
