"use client";

import { useState, useSyncExternalStore } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  youtubeEmbedUrl,
  youtubeThumbnailUrl,
  youtubeWatchUrl,
  type YoutubeNewsItem,
} from "@/lib/news/youtube-news-contract";

/** 「3시간 전」 — 화면 언어 키로만 */
/** 문서당 한 번 잰 기기 시각 — 서버 HTML·hydration 때는 null(「~전」 안 그림), 그 뒤 같은 값 */
let pageClock: number | null = null;
const noSubscribe = () => () => undefined;
function readPageClock(): number {
  pageClock ??= Date.now();
  return pageClock;
}

/** 「N분 전」 — hydration 이 끝난 뒤에만 값이 나온다(서버·기기 시각 차이로 hydration 이 어긋나지 않게) */
export function useYoutubeAgo(): (iso: string) => string {
  const { t } = useI18n();
  const now = useSyncExternalStore(noSubscribe, readPageClock, () => null);
  return (iso) => {
    if (now == null) return "";
    const min = Math.max(1, Math.floor((now - Date.parse(iso)) / 60_000));
    if (min < 60) return t("news_youtube_minutes_ago", { n: min });
    const h = Math.floor(min / 60);
    if (h < 24) return t("news_youtube_hours_ago", { n: h });
    return t("news_youtube_days_ago", { n: Math.floor(h / 24) });
  };
}

/**
 * 유튜브 영상 가로 카드 — 홈 v2 「오늘 영상 뉴스」·정보 공유 「뉴스」 띠 공용 (설계 §3-6).
 * 처음엔 썸네일만(유튜브에 요청 없음) → 누르면 그 카드 안에서 youtube-nocookie 플레이어 재생. 한 번에 1개만 재생.
 */
export function YoutubeNewsCards({ items, className = "" }: { items: YoutubeNewsItem[]; className?: string }) {
  const { t } = useI18n();
  const ago = useYoutubeAgo();
  const [playing, setPlaying] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <div className={`ytn-row ${className}`} data-youtube-news-row>
      {items.map((it) => (
        <div key={it.videoId} className="ytn-card" data-youtube-video={it.videoId}>
          {playing === it.videoId ? (
            <span className="ytn-th">
              <iframe
                src={youtubeEmbedUrl(it.videoId)}
                title={it.title}
                allow="autoplay; encrypted-media; picture-in-picture"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            </span>
          ) : (
            <button
              type="button"
              className="ytn-th"
              style={{ backgroundImage: `url(${youtubeThumbnailUrl(it.videoId)})` }}
              aria-label={t("news_youtube_play_aria", { title: it.title })}
              onClick={() => setPlaying(it.videoId)}
            >
              <span className="ytn-play" aria-hidden />
            </button>
          )}
          <div className="ytn-tx">
            <b>{it.title}</b>
            <div className="ytn-src">
              <span className="min-w-0 truncate">
                {it.channelName}
                {ago(it.publishedAt) ? ` · ${ago(it.publishedAt)}` : null}
              </span>
              <a href={youtubeWatchUrl(it.videoId)} target="_blank" rel="noopener noreferrer">
                {t("news_youtube_open_in_app")}
              </a>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

/** 유튜브 로고 (빨간 둥근 사각 + 흰 삼각형) */
export function YoutubeMark({ className = "h-4 w-[22px]" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 14" aria-hidden className={className}>
      <rect width="20" height="14" rx="4" fill="#FF0000" />
      <path d="M8 4l5 3-5 3z" fill="#fff" />
    </svg>
  );
}
