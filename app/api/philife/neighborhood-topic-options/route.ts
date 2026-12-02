/**
 * 필라이프 동네 피드·글쓰기 — `community_topics`(동네 피드 섹션) 기준 주제 목록 (공개 GET)
 * DB에 주제가 없으면 빈 배열 — 레거시 상수 칩으로 채우지 않음(어드민과 화면 일치).
 */
import { NextResponse } from "next/server";
import { getPhilifeShowNeighborOnlyFilterServer } from "@/lib/community-feed/philife-neighborhood-section";
import {
  buildPhilifeFeedChipsFromTopics,
  buildPhilifeWriteTopicOptionsFromTopics,
  loadPhilifeDefaultSectionTopics,
} from "@/lib/neighborhood/philife-neighborhood-topics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 엣지(CDN)·브라우저 캐시 없음 — 예전 `s-maxage=20, stale-while-revalidate=120` 은 관리자가 주제를 저장해도 엣지가 최대 140초
 * 옛 목록을 줬다(정보 공유 6단계 F6 · 캐시 3겹 중 엣지). 서버 값은 공유 캐시(주제 RPC·설정 키, 저장 시 즉시 만료)에서 오므로
 * 엣지를 빼도 Supabase 호출 수는 늘지 않는다(요청 예산 `/api/philife/neighborhood-topic-options` 1.5 그대로).
 */
const TOPIC_OPTIONS_CACHE_CONTROL = "private, no-cache";

export async function GET() {
  try {
    const [topics, showNeighborOnlyFilter] = await Promise.all([
      loadPhilifeDefaultSectionTopics(),
      getPhilifeShowNeighborOnlyFilterServer(),
    ]);
    const feedChips = topics.length > 0 ? buildPhilifeFeedChipsFromTopics(topics) : [];
    const writeTopics = topics.length > 0 ? buildPhilifeWriteTopicOptionsFromTopics(topics) : [];
    return NextResponse.json(
      {
        ok: true,
        feedChips,
        writeTopics,
        showNeighborOnlyFilter,
        source: topics.length > 0 ? "community_topics" : "community_topics_empty",
      },
      { headers: { "Cache-Control": TOPIC_OPTIONS_CACHE_CONTROL } }
    );
  } catch (e) {
    console.error("[philife/neighborhood-topic-options]", { message: e instanceof Error ? e.message : String(e) });
    return NextResponse.json(
      {
        ok: false,
        feedChips: [],
        writeTopics: [],
        showNeighborOnlyFilter: true,
        source: "error",
        error: "load_failed",
      },
      { status: 200, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
