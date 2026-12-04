import { NextResponse } from "next/server";
import { loadYoutubeNewsPublicCached } from "@/lib/news/youtube-news.server";
import { orderYoutubeNewsForLang, type YoutubeNewsPublicPayload } from "@/lib/news/youtube-news-contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 정보 공유 「뉴스」 영상 띠 — 공개(로그인 불필요). 서버 캐시만 읽는다(하루 1번 만료) + CDN 60초(어드민 빼기·끄기가 1분 안에 반영).
 * `?lang=ko|en` = 그 언어 채널 먼저. 예산 `/api/public/youtube-news` 0.1.
 */
export async function GET(req: Request) {
  const lang = new URL(req.url).searchParams.get("lang") === "ko" ? "ko" : "en";
  const d = await loadYoutubeNewsPublicCached();
  const body: YoutubeNewsPublicPayload = {
    ok: true,
    enabled: d.enabled,
    newsTopicSlug: d.newsTopicSlug,
    fetchedAt: d.fetchedAt,
    items: orderYoutubeNewsForLang(d.items, lang),
  };
  return NextResponse.json(body, {
    headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" },
  });
}
