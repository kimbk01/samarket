import "server-only";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import {
  emptyYoutubeNewsItems,
  filterYoutubeNewsFresh,
  interleaveYoutubeNews,
  normalizeYoutubeNewsConfig,
  normalizeYoutubeNewsItems,
  parseYoutubeChannelRss,
  YOUTUBE_NEWS_CACHE_TAG,
  YOUTUBE_NEWS_CONFIG_KEY,
  YOUTUBE_NEWS_ITEMS_KEY,
  YOUTUBE_NEWS_OEMBED_MAX,
  youtubeChannelRssUrl,
  youtubeOembedUrl,
  type YoutubeNewsConfig,
  type YoutubeNewsItem,
  type YoutubeNewsItems,
} from "@/lib/news/youtube-news-contract";

/**
 * 유튜브 뉴스 서버 — 설정·결과 읽기(캐시)와 하루 1회 받기.
 * 사용자 화면은 `loadYoutubeNewsPublicCached()` 만 읽는다: 하루 1번 예약 작업이 태그를 비운 뒤 첫 요청 1번만 DB 를 읽는다.
 */

export class YoutubeNewsReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "YoutubeNewsReadError";
  }
}

type Sb = SupabaseClient;

async function readSetting(sb: Sb, key: string): Promise<{ value: unknown; updatedAt: string | null } | null> {
  const { data, error } = await sb.from("admin_settings").select("value_json, updated_at").eq("key", key).maybeSingle();
  if (error) throw new YoutubeNewsReadError(error.message);
  if (!data) return null;
  const row = data as { value_json?: unknown; updated_at?: string | null };
  return { value: row.value_json ?? null, updatedAt: row.updated_at ?? null };
}

export type YoutubeNewsConfigPayload = { source: "db" | "default"; config: YoutubeNewsConfig; revision: string | null };

export async function loadYoutubeNewsConfigFromStore(sb: Sb): Promise<YoutubeNewsConfigPayload> {
  const row = await readSetting(sb, YOUTUBE_NEWS_CONFIG_KEY);
  if (!row || row.value == null) return { source: "default", config: normalizeYoutubeNewsConfig(null), revision: null };
  return { source: "db", config: normalizeYoutubeNewsConfig(row.value), revision: row.updatedAt };
}

export async function loadYoutubeNewsItemsFromStore(sb: Sb): Promise<YoutubeNewsItems> {
  const row = await readSetting(sb, YOUTUBE_NEWS_ITEMS_KEY);
  return row ? normalizeYoutubeNewsItems(row.value) : emptyYoutubeNewsItems();
}

export type YoutubeNewsPublicData = {
  enabled: boolean;
  newsTopicSlug: string;
  fetchedAt: string | null;
  items: YoutubeNewsItem[];
};

type YoutubeNewsCachedData = YoutubeNewsPublicData & { maxAgeDays: number; hiddenVideoIds: string[] };

async function loadPublicFromStore(): Promise<YoutubeNewsCachedData> {
  const sb = tryGetSupabaseForStores() as Sb | null;
  if (!sb) return { enabled: false, newsTopicSlug: "", fetchedAt: null, items: [], maxAgeDays: 3, hiddenVideoIds: [] };
  const [cfg, items] = await Promise.all([loadYoutubeNewsConfigFromStore(sb), loadYoutubeNewsItemsFromStore(sb)]);
  return {
    enabled: cfg.config.enabled,
    newsTopicSlug: cfg.config.newsTopicSlug,
    fetchedAt: items.fetchedAt,
    items: items.items,
    maxAgeDays: cfg.config.maxAgeDays,
    hiddenVideoIds: cfg.config.hiddenVideoIds,
  };
}

const loadPublicCachedInternal = unstable_cache(loadPublicFromStore, ["youtube-news:public:v1"], {
  revalidate: 86_400,
  tags: [YOUTUBE_NEWS_CACHE_TAG],
});

/**
 * 사용자 화면용 — 서버 캐시(예약 작업·어드민 저장 시 태그 만료, 자연 만료 24시간).
 * 기간이 지난 영상·뺀 영상은 읽을 때마다 다시 거른다(예약 작업이 며칠 실패해도 오래된 영상이 남지 않음).
 * 읽기 실패 = 빈 목록(띠 숨김) — 오류를 캐시하지 않는다.
 */
export async function loadYoutubeNewsPublicCached(now: number = Date.now()): Promise<YoutubeNewsPublicData> {
  try {
    const d = await loadPublicCachedInternal();
    const base = { enabled: d.enabled, newsTopicSlug: d.newsTopicSlug, fetchedAt: d.fetchedAt };
    if (!d.enabled) return { ...base, items: [] };
    return { ...base, items: filterYoutubeNewsFresh(d.items, d, now) };
  } catch (e) {
    console.warn("[youtube-news] public load failed:", e instanceof Error ? e.message : e);
    return { enabled: false, newsTopicSlug: "", fetchedAt: null, items: [] };
  }
}

/* ───────────────────────── 하루 1회 받기 ───────────────────────── */

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const FETCH_TIMEOUT_MS = 8_000;
const OEMBED_CONCURRENCY = 4;
/** 퍼가기 확인 시간 한도 — RSS(최대 8초) + 확인 35초 + 마지막 묶음 8초 + 저장 < 예약 작업 60초 */
const CHECK_DEADLINE_MS = 35_000;

async function fetchText(fetchImpl: FetchLike, url: string): Promise<{ ok: true; status: number; text: string } | { ok: false; status: number }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, cache: "no-store", headers: { "user-agent": "DIBAY-news/1.0" } });
    if (!res.ok) return { ok: false, status: res.status };
    return { ok: true, status: res.status, text: await res.text() };
  } catch {
    return { ok: false, status: 0 };
  } finally {
    clearTimeout(timer);
  }
}

/** 퍼가기 가능(가로 영상)인지 — oEmbed 401·404 = 퍼가기 막힘/삭제, 높이 > 너비 = 세로(쇼츠) */
export async function checkYoutubeEmbeddable(fetchImpl: FetchLike, videoId: string): Promise<"ok" | "blocked" | "vertical" | "error"> {
  const r = await fetchText(fetchImpl, youtubeOembedUrl(videoId));
  if (!r.ok) return r.status === 401 || r.status === 403 || r.status === 404 ? "blocked" : "error";
  try {
    const j = JSON.parse(r.text) as { width?: number; height?: number };
    if (Number(j.height) > Number(j.width)) return "vertical";
    return "ok";
  } catch {
    return "error";
  }
}

export type YoutubeNewsRefreshResult = {
  wrote: boolean;
  items: YoutubeNewsItem[];
  okChannels: string[];
  failedChannels: string[];
  checked: number;
  excluded: number;
  error: string | null;
};

/**
 * 받기 본체 (예약 작업·어드민 「지금 다시 받기」 공용).
 * 채널 실패 = 그 채널은 전날 목록의 영상을 유지(기간 안만). 전부 실패 = 목록을 바꾸지 않고 실행 기록만 남긴다.
 */
export async function refreshYoutubeNews(
  sb: Sb,
  opts: { fetchImpl?: FetchLike; now?: number } = {}
): Promise<YoutubeNewsRefreshResult> {
  const fetchImpl = opts.fetchImpl ?? ((u, i) => fetch(u, i));
  const now = opts.now ?? Date.now();
  const [{ config }, prev] = await Promise.all([loadYoutubeNewsConfigFromStore(sb), loadYoutubeNewsItemsFromStore(sb)]);
  const channels = config.channels.filter((c) => c.enabled);
  const result: YoutubeNewsRefreshResult = {
    wrote: false,
    items: prev.items,
    okChannels: [],
    failedChannels: [],
    checked: 0,
    excluded: 0,
    error: null,
  };
  if (!config.enabled || channels.length === 0) {
    result.error = config.enabled ? "no_channels" : "disabled";
    return result;
  }

  const prevFresh = filterYoutubeNewsFresh(prev.items, config, now);
  const prevIds = new Set(prev.items.map((i) => i.videoId));
  const byChannel: YoutubeNewsItem[][] = [];

  // 채널 RSS 는 동시에 받는다 (채널 최대 10개 · 각 8초 한도 → 예약 작업 60초 안)
  const feeds = await Promise.all(channels.map((ch) => fetchText(fetchImpl, youtubeChannelRssUrl(ch.channelId))));
  channels.forEach((ch, idx) => {
    const r = feeds[idx]!;
    const parsed = r.ok ? parseYoutubeChannelRss(r.text) : null;
    if (!parsed) {
      result.failedChannels.push(ch.channelId);
      byChannel.push(prevFresh.filter((i) => i.channelId === ch.channelId));
      return;
    }
    result.okChannels.push(ch.channelId);
    const candidates: YoutubeNewsItem[] = filterYoutubeNewsFresh(
      parsed.entries.map((e) => ({
        videoId: e.videoId,
        title: e.title,
        channelId: ch.channelId,
        channelName: ch.name,
        lang: ch.lang,
        publishedAt: e.publishedAt,
      })),
      config,
      now
    );
    byChannel.push(candidates);
  });

  /**
   * 퍼가기 확인 — 매일 다시 확인한다(설계 §3-1: 어제 받아들인 영상도 퍼가기를 막았으면 뺀다).
   * 최신순으로 하루 최대 40번, 4개씩. 시간 한도(시작 뒤 35초)를 넘으면 더 확인하지 않는다.
   * 확인 못 한 영상: 어제 받아들인 것은 유지, 새 영상은 넣지 않음. 확인 중 통신 오류도 같다(막힘 확인이 아님).
   */
  const startedAt = Date.now();
  const candidatesAll = byChannel.flat();
  const ordered = [...new Map(candidatesAll.map((i) => [i.videoId, i])).values()].sort(
    (x, y) => Date.parse(y.publishedAt) - Date.parse(x.publishedAt)
  );
  const verdict = new Map<string, Awaited<ReturnType<typeof checkYoutubeEmbeddable>>>();
  const queue = ordered.slice(0, YOUTUBE_NEWS_OEMBED_MAX);
  for (let i = 0; i < queue.length; i += OEMBED_CONCURRENCY) {
    if (Date.now() - startedAt > CHECK_DEADLINE_MS) break;
    const batch = queue.slice(i, i + OEMBED_CONCURRENCY);
    const out = await Promise.all(batch.map((it) => checkYoutubeEmbeddable(fetchImpl, it.videoId)));
    batch.forEach((it, k) => verdict.set(it.videoId, out[k]!));
  }
  result.checked = verdict.size;
  const accepted = byChannel.map((list) =>
    list.filter((it) => {
      const v = verdict.get(it.videoId);
      if (v === "ok") return true;
      if (v === "blocked" || v === "vertical") {
        result.excluded += 1;
        return false;
      }
      // 확인 못 함·통신 오류 — 어제 받아들인 영상만 유지
      return prevIds.has(it.videoId);
    })
  );

  const runAt = new Date(now).toISOString();
  if (result.okChannels.length === 0) {
    result.error = "all_channels_failed";
    await writeItems(sb, { ...prev, lastRun: { at: runAt, okChannels: [], failedChannels: result.failedChannels, error: result.error } });
    return result;
  }
  const items = interleaveYoutubeNews(accepted, config.maxItems);
  await writeItems(sb, {
    fetchedAt: runAt,
    items,
    lastRun: { at: runAt, okChannels: result.okChannels, failedChannels: result.failedChannels, error: null },
  });
  result.wrote = true;
  result.items = items;
  return result;
}

async function writeItems(sb: Sb, value: YoutubeNewsItems): Promise<void> {
  const { error } = await sb
    .from("admin_settings")
    .upsert({ key: YOUTUBE_NEWS_ITEMS_KEY, value_json: value as unknown as Record<string, unknown>, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(`youtube_news_items_write_failed:${error.message}`);
}

/** 어드민이 채널을 추가할 때 — RSS 를 한 번 받아 채널 이름을 채운다. 못 받으면 null */
export async function probeYoutubeChannel(channelId: string, fetchImpl: FetchLike = (u, i) => fetch(u, i)): Promise<{ name: string; latest: number } | null> {
  const r = await fetchText(fetchImpl, youtubeChannelRssUrl(channelId));
  if (!r.ok) return null;
  const parsed = parseYoutubeChannelRss(r.text);
  if (!parsed) return null;
  return { name: (parsed.channelName ?? "").slice(0, 60) || channelId, latest: parsed.entries.length };
}
