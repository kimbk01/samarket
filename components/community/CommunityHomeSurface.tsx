/**
 * Canonical Community home surface — First HTML = Hydration = Warm Tab DOM.
 *
 * AUTHORITY: server route pages (`/philife`, `/community`) only. (`/`·`/home` = 앱 홈 `HomeSurface`, 2026-11-09)
 * DO NOT: InstantMainTabEnterPanel / KeepAlive host 에서 이 Surface 재생성.
 * DO NOT: `"use client"` 경계를 올려 First HTML shell 을 client-only authority 로 변경.
 * DO NOT: CommunityUiScope 를 PhilifeFeedClientEntry / useEffect 로 추가.
 * Feed data: server seed 또는 hydration 후 layoutEffect persistent snapshot → row patch.
 */
import { CommunityUiScope } from "@/components/community/CommunityUiScope";
import { PhilifeFeedClientEntry } from "@/components/community/PhilifeFeedClientEntry";
import type { PhilifeGlobalFeedInitialRsc } from "@/lib/philife/resolve-philife-global-feed-initial-rsc";

/** `initialGlobalFeed` = 손님 문서 시드(`/philife` page) — 그 밖에는 없음 */
export function CommunityHomeSurface({
  initialGlobalFeed = null,
}: {
  initialGlobalFeed?: PhilifeGlobalFeedInitialRsc | null;
} = {}) {
  return (
    <CommunityUiScope>
      <PhilifeFeedClientEntry initialGlobalFeed={initialGlobalFeed} />
    </CommunityUiScope>
  );
}

/** @deprecated Use `CommunityHomeSurface` — kept as alias for existing imports during rename. */
export const PhilifeHomeFeedPage = CommunityHomeSurface;
