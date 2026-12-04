import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { clientSafeInternalErrorMessage } from "@/lib/http/api-route";
import { verifyCronRequestAuthorization } from "@/lib/security/cron-auth";
import { rejectCronIfSideEffectsBlocked } from "@/lib/security/cron-side-effect-gate";
import { getTradeServiceClient } from "@/lib/trade/service-supabase";
import { refreshYoutubeNews } from "@/lib/news/youtube-news.server";
import { YOUTUBE_NEWS_CACHE_TAG } from "@/lib/news/youtube-news-contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * 유튜브 뉴스 하루 1회 받기 — 05:00 PHT (vercel.json `0 21 * * *` UTC).
 * 공식 채널 RSS → 기간 안 → 새 영상만 퍼가기 확인(oEmbed) → 채널별로 섞어 저장 → 캐시 태그 만료.
 * 외부 요청 하루 최대 44번 · Supabase 읽기 2 + 쓰기 1. 설계 `docs/design/home-v2-and-youtube-news-final-design-2026-12-05.md` §3-4.
 */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ ok: false, error: "cron_secret_not_configured" }, { status: 503 });
  if (!verifyCronRequestAuthorization(req, secret)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const blocked = rejectCronIfSideEffectsBlocked();
  if (blocked) return blocked;
  const sb = getTradeServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  try {
    const r = await refreshYoutubeNews(sb as import("@supabase/supabase-js").SupabaseClient);
    revalidateTag(YOUTUBE_NEWS_CACHE_TAG, { expire: 0 });
    return NextResponse.json({
      ok: r.error == null || r.error === "disabled",
      wrote: r.wrote,
      items: r.items.length,
      okChannels: r.okChannels.length,
      failedChannels: r.failedChannels,
      checked: r.checked,
      excluded: r.excluded,
      error: r.error,
    });
  } catch (err) {
    console.error("[cron youtube-news-daily]", err);
    return NextResponse.json({ ok: false, error: clientSafeInternalErrorMessage(String(err)) }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return run(req);
}

export async function POST(req: Request) {
  return run(req);
}
