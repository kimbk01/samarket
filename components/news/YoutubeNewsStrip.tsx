"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { YoutubeMark, YoutubeNewsCards } from "@/components/news/YoutubeNewsCards";
import { DEFAULT_YOUTUBE_NEWS_TOPIC_SLUG, type YoutubeNewsPublicPayload } from "@/lib/news/youtube-news-contract";

/**
 * 정보 공유 「뉴스」 주제 맨 위 영상 띠 (설계 §3-6). 회원 글 목록은 그대로 아래.
 * 데이터 = `GET /api/public/youtube-news` — 엣지 60초 캐시 · 서버 캐시 하루 1번 만료. 앱 실행(문서)당 언어별 1번만 받는다.
 * 목록이 비었거나 꺼져 있으면 아무것도 그리지 않는다(빈 상자·실패 문구 없음).
 */
const memo = new Map<string, Promise<YoutubeNewsPublicPayload | null>>();

function loadOnce(lang: "ko" | "en"): Promise<YoutubeNewsPublicPayload | null> {
  let p = memo.get(lang);
  if (!p) {
    p = fetch(`/api/public/youtube-news?lang=${lang}`, { credentials: "omit" })
      .then(async (r) => (r.ok ? ((await r.json()) as YoutubeNewsPublicPayload) : null))
      .catch(() => null)
      .then((v) => {
        if (!v) memo.delete(lang); // 실패는 다음에 다시
        return v;
      });
    memo.set(lang, p);
  }
  return p;
}

/** 라운지 「뉴스」 영상 = 6개 — 옆으로 넘기지 않고 2칸×3줄 / 3칸×2줄 (설계 home-v2-redo §3-6, 홈 v2 영상과 같은 규칙) */
export const YOUTUBE_NEWS_STRIP_COUNT = 6;

export function YoutubeNewsStrip({ topicSlug }: { topicSlug: string }) {
  const { t, language } = useI18n();
  const lang = language === "ko" ? "ko" : "en";
  const [data, setData] = useState<YoutubeNewsPublicPayload | null>(null);

  /** 「뉴스」 주제를 열었을 때만 부른다 (설계 §3-5) — 다른 주제에서는 요청하지 않는다 */
  const isNewsTopic = topicSlug === DEFAULT_YOUTUBE_NEWS_TOPIC_SLUG;
  useEffect(() => {
    if (!isNewsTopic) return;
    let alive = true;
    void loadOnce(lang).then((v) => {
      if (alive) setData(v);
    });
    return () => {
      alive = false;
    };
  }, [lang, isNewsTopic]);

  /* 보이는 주제 = 상수 하나(「뉴스」) — 저장값 newsTopicSlug 는 보지 않는다 (어드민에 고칠 칸이 없으므로) */
  if (!isNewsTopic || !data || !data.enabled || data.items.length === 0) return null;
  const updated = data.fetchedAt
    ? new Intl.DateTimeFormat(lang === "ko" ? "ko-KR" : "en-PH", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Manila" }).format(new Date(data.fetchedAt))
    : null;
  return (
    <section className="ytn-strip" data-youtube-news-strip>
      <div className="ytn-head">
        <b>
          <YoutubeMark />
          {t("news_youtube_title")}
        </b>
        <small>{updated ? t("news_youtube_updated_at", { time: updated }) : t("news_youtube_tap_to_play")}</small>
      </div>
      <YoutubeNewsCards items={data.items.slice(0, YOUTUBE_NEWS_STRIP_COUNT)} />
    </section>
  );
}
