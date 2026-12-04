/**
 * 정보 공유 「뉴스」 · 홈 v2 「오늘 영상 뉴스」 — 유튜브 공식 채널 영상 목록 단일 정의
 * (설계 `docs/design/home-v2-and-youtube-news-final-design-2026-12-05.md` §3 · Owner 「구현을 진행 해라」 2026-12-05).
 *
 * 법적 기준: 언론사 허락을 받은 곳이 없으므로 기사·사진을 옮겨 싣지 않는다. 채널 주인이 퍼가기를 켠 영상만
 * 유튜브 플레이어(youtube-nocookie)로 띄운다. 저장하는 것 = 공개 RSS 의 영상 id·제목·채널 이름·올린 시각뿐
 * (썸네일은 `i.ytimg.com` 주소를 그대로 쓴다 — 사본 없음).
 *
 * 저장 위치 (`admin_settings`, 새 표 없음):
 *  - `youtube_news_config` — 어드민만 쓴다 (켜기·채널·개수·기간·뉴스 주제·뺀 영상)
 *  - `youtube_news_items`  — 하루 1회 예약 작업(05:00 PHT)만 쓴다
 */

export const YOUTUBE_NEWS_CONFIG_KEY = "youtube_news_config" as const;
export const YOUTUBE_NEWS_ITEMS_KEY = "youtube_news_items" as const;
export const YOUTUBE_NEWS_CACHE_TAG = "youtube-news" as const;

export const YOUTUBE_NEWS_LANGS = ["ko", "en"] as const;
export type YoutubeNewsLang = (typeof YOUTUBE_NEWS_LANGS)[number];

export type YoutubeNewsChannel = { channelId: string; name: string; lang: YoutubeNewsLang; enabled: boolean };

export type YoutubeNewsConfig = {
  enabled: boolean;
  channels: YoutubeNewsChannel[];
  maxItems: number;
  maxAgeDays: number;
  /** 영상 띠를 보일 정보 공유 주제 slug */
  newsTopicSlug: string;
  /** 어드민이 「빼기」한 영상 id */
  hiddenVideoIds: string[];
};

export type YoutubeNewsItem = {
  videoId: string;
  title: string;
  channelId: string;
  channelName: string;
  lang: YoutubeNewsLang;
  publishedAt: string;
};

export type YoutubeNewsRun = {
  at: string;
  okChannels: string[];
  failedChannels: string[];
  error: string | null;
};

export type YoutubeNewsItems = {
  fetchedAt: string | null;
  items: YoutubeNewsItem[];
  lastRun: YoutubeNewsRun | null;
};

export const YOUTUBE_NEWS_MAX_ITEMS_MIN = 6;
export const YOUTUBE_NEWS_MAX_ITEMS_MAX = 20;
export const YOUTUBE_NEWS_MAX_AGE_MIN = 1;
export const YOUTUBE_NEWS_MAX_AGE_MAX = 7;
export const YOUTUBE_NEWS_CHANNELS_MAX = 10;
export const YOUTUBE_NEWS_HIDDEN_MAX = 200;
/** 퍼가기 확인 최대 횟수 (하루 1회 실행) */
export const YOUTUBE_NEWS_OEMBED_MAX = 40;
/** 홈 v2 칸에 보이는 최대 장수 */
export const YOUTUBE_NEWS_HOME_MAX = 6;

/** 시작 채널 4곳 — 12-05 RSS·퍼가기 확인 */
export const DEFAULT_YOUTUBE_NEWS_CHANNELS: readonly YoutubeNewsChannel[] = [
  { channelId: "UCqYw-CTd1dU2yGI71sEyqNw", name: "GMA Integrated News", lang: "en", enabled: true },
  { channelId: "UCE2606prvXQc_noEqKxVJXA", name: "ABS-CBN News", lang: "en", enabled: true },
  { channelId: "UCJCUbMaY593_4SN1QPG7NFQ", name: "PTV Philippines", lang: "en", enabled: true },
  { channelId: "UChlgI3UHCOnwUGzWzbJ3H5w", name: "YTN", lang: "ko", enabled: true },
];

/** 정보 공유 「뉴스」 주제 slug — 운영 주제 `community_topics.slug` (어드민에서 바꿀 수 있음) */
export const DEFAULT_YOUTUBE_NEWS_TOPIC_SLUG = "news";

export function defaultYoutubeNewsConfig(): YoutubeNewsConfig {
  return {
    enabled: true,
    channels: DEFAULT_YOUTUBE_NEWS_CHANNELS.map((c) => ({ ...c })),
    maxItems: 12,
    maxAgeDays: 3,
    newsTopicSlug: DEFAULT_YOUTUBE_NEWS_TOPIC_SLUG,
    hiddenVideoIds: [],
  };
}

export function emptyYoutubeNewsItems(): YoutubeNewsItems {
  return { fetchedAt: null, items: [], lastRun: null };
}

/* ───────────────────────── 검사·정규화 ───────────────────────── */

const CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]{22}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function isYoutubeChannelId(v: string): boolean {
  return CHANNEL_ID_RE.test(v);
}
export function isYoutubeVideoId(v: string): boolean {
  return VIDEO_ID_RE.test(v);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Math.round(Number(raw));
  if (raw == null || raw === "" || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
function iso(raw: unknown): string | null {
  const v = String(raw ?? "").trim();
  if (!v) return null;
  const ms = Date.parse(v);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
function lang(raw: unknown): YoutubeNewsLang {
  return raw === "ko" ? "ko" : "en";
}

export function normalizeYoutubeNewsConfig(raw: unknown): YoutubeNewsConfig {
  const d = defaultYoutubeNewsConfig();
  if (!isRecord(raw)) return d;
  const seen = new Set<string>();
  const channels: YoutubeNewsChannel[] = [];
  if (Array.isArray(raw.channels)) {
    for (const c of raw.channels) {
      if (!isRecord(c)) continue;
      const channelId = String(c.channelId ?? "").trim();
      if (!isYoutubeChannelId(channelId) || seen.has(channelId)) continue;
      seen.add(channelId);
      channels.push({
        channelId,
        name: String(c.name ?? "").trim().slice(0, 60) || channelId,
        lang: lang(c.lang),
        enabled: c.enabled !== false,
      });
      if (channels.length >= YOUTUBE_NEWS_CHANNELS_MAX) break;
    }
  }
  const hidden = Array.isArray(raw.hiddenVideoIds)
    ? [...new Set(raw.hiddenVideoIds.map((v) => String(v).trim()).filter(isYoutubeVideoId))].slice(-YOUTUBE_NEWS_HIDDEN_MAX)
    : [];
  const slug = String(raw.newsTopicSlug ?? "").trim().slice(0, 60);
  return {
    enabled: raw.enabled !== false,
    channels: Array.isArray(raw.channels) ? channels : d.channels,
    maxItems: clampInt(raw.maxItems, YOUTUBE_NEWS_MAX_ITEMS_MIN, YOUTUBE_NEWS_MAX_ITEMS_MAX, d.maxItems),
    maxAgeDays: clampInt(raw.maxAgeDays, YOUTUBE_NEWS_MAX_AGE_MIN, YOUTUBE_NEWS_MAX_AGE_MAX, d.maxAgeDays),
    newsTopicSlug: slug || d.newsTopicSlug,
    hiddenVideoIds: hidden,
  };
}

function normalizeItem(raw: unknown): YoutubeNewsItem | null {
  if (!isRecord(raw)) return null;
  const videoId = String(raw.videoId ?? "").trim();
  const channelId = String(raw.channelId ?? "").trim();
  const publishedAt = iso(raw.publishedAt);
  const title = String(raw.title ?? "").trim().slice(0, 200);
  if (!isYoutubeVideoId(videoId) || !isYoutubeChannelId(channelId) || !publishedAt || !title) return null;
  return {
    videoId,
    title,
    channelId,
    channelName: String(raw.channelName ?? "").trim().slice(0, 60) || channelId,
    lang: lang(raw.lang),
    publishedAt,
  };
}

export function normalizeYoutubeNewsItems(raw: unknown): YoutubeNewsItems {
  if (!isRecord(raw)) return emptyYoutubeNewsItems();
  const items = Array.isArray(raw.items)
    ? raw.items.map(normalizeItem).filter((x): x is YoutubeNewsItem => x != null).slice(0, YOUTUBE_NEWS_MAX_ITEMS_MAX)
    : [];
  const lr = isRecord(raw.lastRun) ? raw.lastRun : null;
  const strList = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x)).filter(isYoutubeChannelId) : []);
  return {
    fetchedAt: iso(raw.fetchedAt),
    items,
    lastRun:
      lr && iso(lr.at)
        ? {
            at: iso(lr.at)!,
            okChannels: strList(lr.okChannels),
            failedChannels: strList(lr.failedChannels),
            error: lr.error == null ? null : String(lr.error).slice(0, 200),
          }
        : null,
  };
}

/* ───────────────────────── RSS ───────────────────────── */

function decodeXml(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&")
    .trim();
}

function tag(block: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(block);
  return m ? decodeXml(m[1] ?? "") : null;
}

export type YoutubeRssEntry = { videoId: string; title: string; publishedAt: string };

/** 채널 RSS(`feeds/videos.xml`) 해석 — 깨진 항목은 건너뛴다. 피드 자체가 아니면 null */
export function parseYoutubeChannelRss(xml: string): { channelName: string | null; entries: YoutubeRssEntry[] } | null {
  if (!/<feed[\s>]/.test(xml)) return null;
  const head = xml.split("<entry")[0] ?? "";
  const channelName = tag(head, "title");
  const entries: YoutubeRssEntry[] = [];
  const re = /<entry[\s>]([\s\S]*?)<\/entry>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const block = m[1] ?? "";
    const videoId = tag(block, "yt:videoId") ?? "";
    const title = tag(block, "title") ?? "";
    const publishedAt = iso(tag(block, "published"));
    if (!isYoutubeVideoId(videoId) || !title || !publishedAt) continue;
    entries.push({ videoId, title: title.slice(0, 200), publishedAt });
  }
  return { channelName, entries };
}

/* ───────────────────────── 고르기 ───────────────────────── */

/**
 * 채널별 후보를 번갈아 섞어 최대 `max` 개 — 한 채널이 목록을 다 차지하지 않게. 각 채널 안은 최신순.
 * 같은 영상 id 는 한 번만.
 */
export function interleaveYoutubeNews(byChannel: YoutubeNewsItem[][], max: number): YoutubeNewsItem[] {
  const lists = byChannel.map((l) => [...l].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)));
  const out: YoutubeNewsItem[] = [];
  const seen = new Set<string>();
  for (let round = 0; out.length < max; round++) {
    let added = false;
    for (const l of lists) {
      const it = l[round];
      if (!it) continue;
      added = true;
      if (seen.has(it.videoId)) continue;
      seen.add(it.videoId);
      out.push(it);
      if (out.length >= max) break;
    }
    if (!added) break;
  }
  return out;
}

/** 기간 안·뺀 영상 아님 */
export function filterYoutubeNewsFresh(items: YoutubeNewsItem[], cfg: Pick<YoutubeNewsConfig, "maxAgeDays" | "hiddenVideoIds">, now: number): YoutubeNewsItem[] {
  const minMs = now - cfg.maxAgeDays * 86_400_000;
  const hidden = new Set(cfg.hiddenVideoIds);
  return items.filter((it) => Date.parse(it.publishedAt) >= minMs && !hidden.has(it.videoId));
}

/** 화면 순서 — 기기 언어 채널 먼저, 그 안은 최신순 (설계 §3-2) */
export function orderYoutubeNewsForLang(items: YoutubeNewsItem[], viewerLang: YoutubeNewsLang): YoutubeNewsItem[] {
  return [...items].sort((a, b) => {
    const la = a.lang === viewerLang ? 0 : 1;
    const lb = b.lang === viewerLang ? 0 : 1;
    if (la !== lb) return la - lb;
    return Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
  });
}

/* ───────────────────────── 주소 ───────────────────────── */

export function youtubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}
export function youtubeEmbedUrl(videoId: string): string {
  return `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0`;
}
export function youtubeWatchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}
export function youtubeChannelRssUrl(channelId: string): string {
  return `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
}
export function youtubeOembedUrl(videoId: string): string {
  return `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(youtubeWatchUrl(videoId))}`;
}

/** 공개 화면이 받는 모양 */
export type YoutubeNewsPublicPayload = {
  ok: true;
  enabled: boolean;
  newsTopicSlug: string;
  fetchedAt: string | null;
  items: YoutubeNewsItem[];
};
