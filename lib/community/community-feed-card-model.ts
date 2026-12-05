/**
 * 라운지 목록 카드 화면 값 — **단일 정의** (라운지 목록 카드 SSOT `docs/audit/lounge-list-card-meta-ssot-2026-12-05.md` §3).
 *
 * 라운지 피드·관심이웃 글 목록·전체 검색 결과가 모두 이 함수 하나로 카드 값을 만든다.
 * 예전에는 라운지(`CommunityCard`)와 검색(`CommunityPostCard`)이 따로 만들어 시간 기준·배지가 달랐다(C7~C10).
 */
import type { NeighborhoodFeedPostDTO } from "@/lib/neighborhood/types";
import type { CommunityFeedListSkin } from "@/lib/community-feed/topic-feed-skin";
import type { AppLanguageCode } from "@/lib/i18n/config";
import type { ApiErrorTranslate } from "@/lib/i18n/api-error-text";
import { formatRelativeTimeAgo } from "@/lib/i18n/format-relative-time";
import { resolveCommunityTopicUILabel } from "@/lib/i18n/community-topic-label-i18n";
import { communityPostPublicDisplayClock } from "@/lib/community/community-publication-time";
import { communityAuthorDisplayName } from "@/lib/community/community-author-display";
import {
  communityAuthorNameText,
  communityRegionLabelText,
  localizeImportedPostBody,
} from "@/lib/community/community-display-fallbacks";
import { extractHashtagPreview } from "@/lib/community-feed/topic-feed-skin";
import { resolveNeighborhoodFeedListThumbnail } from "@/lib/community-feed/feed-list-thumbnail";
import { stripMarkdownImageSyntaxForFeedPreview } from "@/lib/philife/interleaved-body-markdown";
import { matchCommunityGlobalSearch } from "@/lib/search/global/semantics/domain-fields";
import { buildMatchedSnippet } from "@/lib/search/global/semantics/match";
import { philifeAppPaths } from "@/lib/philife/paths";
import type { CommunityPostEntrySeed } from "@/lib/community/open-community-post";

export type FeedListCardViewModel = {
  postId: string;
  href: string;
  skin: CommunityFeedListSkin;
  topicLabel: string;
  topicColor: string | null;
  title: string;
  summary: string;
  timeLabel: string;
  /** 공개 시각(가져온 글 = 게시일) — 읽기 첫 화면이 읽기 화면과 같은 형식으로 쓴다 */
  clockIso: string;
  authorName: string;
  /** 원래 작성자 이름(다듬기 전) — 읽기 화면 작성자 줄과 같은 값만 첫 화면에 넘긴다. 탈퇴·빈 이름은 "" */
  authorRaw: string;
  /** 원래 제목(빈 제목은 "") — 읽기 화면은 원래 제목을 그린다 */
  titleRaw: string;
  /** 검색 낱말 조각이 아닌 글 앞부분 요약 — 첫 화면용 */
  /** 배지 줄 오른쪽 📍 — 스킨과 상관없이 한 자리 (§3 ①) */
  regionLabel: string;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  isQuestion: boolean;
  thumbnailUrl: string | null;
  /** 원본 `images` 배열 길이(썸네일 2장+ 표시) */
  imageCount: number;
  /** 스킨 `hashtags_below` 만 — 있으면 요약 자리에 태그 1개 (§3 ② · C16) */
  hashtagTag: string | null;
  highlightQuery?: string;
  highlightBody?: boolean;
  /** 피드 상단 공지·관리자 고정 */
  topBadge: "notice" | "pinned" | null;
  /** 유료 상위노출 글 — 「포인트 노출」 배지 + 배경 */
  isAd: boolean;
};

/** 리스트: HTML 제거·공백 정리·이미지 마크다운 제거 (DB 변경 없음) */
export function normalizeFeedListBodyPreview(raw: string): string {
  if (!raw?.trim()) return "";
  let t = String(raw).replace(/<[^>]+>/g, " ");
  t = stripMarkdownImageSyntaxForFeedPreview(t);
  t = t.replace(/&nbsp;/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
  t = t.replace(/[\r\n\u2028\u2029\t]+/g, " ");
  t = t.replace(/\s+/g, " ").trim();
  return t;
}

function foldForCompare(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * 요약이 제목으로 시작하면 그 부분을 뺀다 (C6 — 운영 글 4개가 목록에 같은 문장을 두 번 보였다).
 * 뺀 뒤 앞에 남은 구두점·공백도 뺀다. 남는 글이 없으면 빈 값(요약 줄 없음).
 */
export function stripTitlePrefixFromSummary(summary: string, title: string): string {
  const s = summary.trim();
  const tt = title.trim();
  if (!s || !tt) return s;
  const fs = foldForCompare(s);
  const ft = foldForCompare(tt);
  if (!ft || !fs.startsWith(ft)) return s;
  /** 낱말 경계 — 「오늘 날씨」 제목에 「오늘 날씨가 좋네요」 요약은 반복이 아니다(뒤에 글자가 붙으면 그대로) */
  const next = fs.charAt(ft.length);
  if (next && !/[\s\-–—:·|,.!?…]/u.test(next)) return s;
  /** 원문 위치로 자르기 — 접은 글과 원문의 공백 수가 다를 수 있어 제목 낱말 수만큼 원문에서 건너뛴다 */
  const titleWords = ft.split(" ").filter(Boolean).length;
  const words = s.split(/\s+/);
  const rest = words.slice(titleWords).join(" ");
  return rest.replace(/^[\s\-–—:·|,.!?…]+/u, "").trim();
}

/** 목록 카드 시간 — 공개 시각 1개(가져온 글 = 게시일), 7일 지난 다른 해 글은 연도까지 (C8·C17) */
export function communityFeedCardTimeLabel(
  post: Pick<NeighborhoodFeedPostDTO, "origin_kind" | "display_date" | "published_at" | "created_at">,
  language: AppLanguageCode,
  now?: Date
): string {
  const clockIso = communityPostPublicDisplayClock({
    origin_kind: post.origin_kind,
    display_date: post.display_date,
    published_at: post.published_at,
    created_at: post.created_at,
  });
  if (!clockIso || Number.isNaN(Date.parse(clockIso))) return "";
  return formatRelativeTimeAgo(clockIso, language, { yearWhenDifferent: true, now });
}

/** 공개 이름(없으면 「익명」 등 화면 언어) → `@아이디` 꼬리 뗀 닉네임 — 읽기 화면 작성자 줄과 같은 이름 */
function authorName(raw: string | null | undefined, t: ApiErrorTranslate): string {
  const name = communityAuthorNameText(raw, t);
  return communityAuthorDisplayName(name, name);
}

export function buildCommunityFeedCardViewModel(
  post: NeighborhoodFeedPostDTO,
  opts: {
    t: ApiErrorTranslate;
    language: AppLanguageCode;
    untitledLabel: string;
    /** 「N분 전」은 지금 시각에 따라 달라 서버 첫 렌더와 다를 수 있다 → 화면 준비(hydration) 뒤에만 (C10) */
    showTime: boolean;
    isAd?: boolean;
    highlightQuery?: string;
  }
): FeedListCardViewModel {
  const { t, language } = opts;
  const skin = post.feed_list_skin;
  const title = post.title?.trim() || opts.untitledLabel;
  const summaryBase =
    (post.summary ?? "").trim() ||
    (post.origin_kind === "imported" ? localizeImportedPostBody(post.content ?? "", null, t) : (post.content ?? ""));
  let summary = stripTitlePrefixFromSummary(normalizeFeedListBodyPreview(summaryBase), post.title ?? "");
  let highlightBody = false;
  const q = opts.highlightQuery?.trim();
  if (q) {
    const match = matchCommunityGlobalSearch(post, q);
    if (match.matched && match.matchedField !== "title") {
      const source = match.matchedField === "summary" ? post.summary : post.content;
      /** 원문 그대로 자르면 `![](https://…)`·HTML 이 미리보기에 노출된다 — 목록과 같은 정리 후 자른다 */
      summary = buildMatchedSnippet(normalizeFeedListBodyPreview(source ?? ""), q);
      highlightBody = true;
    }
  }
  const imageUrls = Array.isArray(post.images) ? post.images.filter((u) => typeof u === "string" && u.trim()) : [];
  const previewForTags = stripMarkdownImageSyntaxForFeedPreview((post.summary ?? "").trim() || post.content || "");
  const hashtagTag =
    skin === "hashtags_below" ? extractHashtagPreview(`${post.title}\n${previewForTags}`, 1)[0] ?? null : null;

  return {
    postId: post.id,
    href: philifeAppPaths.post(post.id),
    skin,
    topicLabel: resolveCommunityTopicUILabel(language, post.category_label, post.category_name_en, post.category),
    topicColor: post.topic_color,
    title,
    summary,
    timeLabel: opts.showTime ? communityFeedCardTimeLabel(post, language) : "",
    clockIso:
      communityPostPublicDisplayClock({
        origin_kind: post.origin_kind,
        display_date: post.display_date,
        published_at: post.published_at,
        created_at: post.created_at,
      }) ?? "",
    authorName: authorName(post.author_name, t),
    authorRaw: post.author_withdrawn ? "" : (post.author_name ?? "").trim(),
    titleRaw: (post.title ?? "").trim(),
    regionLabel: communityRegionLabelText(post.location_label, t),
    likeCount: post.like_count,
    commentCount: post.comment_count,
    viewCount: post.view_count,
    isQuestion: post.is_question,
    thumbnailUrl: resolveNeighborhoodFeedListThumbnail({ ...post, images: imageUrls }),
    imageCount: imageUrls.length,
    hashtagTag,
    highlightQuery: q || undefined,
    highlightBody,
    topBadge: post.is_notice ? "notice" : post.is_pinned ? "pinned" : null,
    isAd: opts.isAd === true,
  };
}

/** `memo` 비교 — 카드에 그리는 값이 바뀐 때만 다시 그린다 */
export function isSameCommunityFeedCardPost(prev: NeighborhoodFeedPostDTO, next: NeighborhoodFeedPostDTO): boolean {
  if (prev === next) return true;
  return (
    prev.id === next.id &&
    prev.feed_list_skin === next.feed_list_skin &&
    prev.created_at === next.created_at &&
    prev.published_at === next.published_at &&
    prev.display_date === next.display_date &&
    prev.origin_kind === next.origin_kind &&
    prev.title === next.title &&
    prev.summary === next.summary &&
    prev.content === next.content &&
    prev.author_name === next.author_name &&
    prev.author_withdrawn === next.author_withdrawn &&
    prev.category === next.category &&
    prev.category_label === next.category_label &&
    prev.category_name_en === next.category_name_en &&
    prev.topic_color === next.topic_color &&
    prev.location_label === next.location_label &&
    prev.like_count === next.like_count &&
    prev.comment_count === next.comment_count &&
    prev.view_count === next.view_count &&
    prev.is_question === next.is_question &&
    prev.is_notice === next.is_notice &&
    prev.is_pinned === next.is_pinned &&
    (prev.images ?? []).join("\n") === (next.images ?? []).join("\n")
  );
}

/** 카드 값 → 읽기 첫 화면 값(숫자·사진 제외 — `openCommunityPost` 설명) */
export function communityPostSeedFromCardViewModel(vm: FeedListCardViewModel): CommunityPostEntrySeed {
  /**
   * 읽기 화면 첫 그림과 같은 값만 — 작성자 = 원래 이름(같은 다듬기 함수를 첫 화면·읽기 화면이 함께 씀), 빈 이름·탈퇴는 자리만,
   * 시간 = 같은 공개 시각을 읽기 화면 형식으로, 제목 = 원래 제목, 요약 = 검색 조각이 아닌 글 앞부분.
   */
  return {
    topicLabel: vm.topicLabel,
    isQuestion: vm.isQuestion,
    topBadge: vm.topBadge,
    isAd: vm.isAd,
    authorName: vm.authorRaw || undefined,
    regionLabel: vm.regionLabel,
    clockIso: vm.clockIso || undefined,
    title: vm.titleRaw,
  };
}

/**
 * 카드가 아닌 목록(홈 v1·v2 등)이 동네 피드 글을 통째로 가진 경우 — 카드와 같은 값으로 첫 화면을 만든다.
 * 누름 처리 안에서만 부른다(화면 준비 뒤라 시간을 넣어도 됨).
 */
export function communityPostSeedFromFeedPost(
  post: NeighborhoodFeedPostDTO,
  opts: { t: ApiErrorTranslate; language: AppLanguageCode; untitledLabel: string }
): CommunityPostEntrySeed {
  return communityPostSeedFromCardViewModel(
    buildCommunityFeedCardViewModel(post, { ...opts, showTime: true })
  );
}
