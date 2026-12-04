"use client";

import { useLayoutEffect, useMemo, useRef, type ReactNode, type MouseEvent } from "react";
import Link from "next/link";
import { ThumbsUp, MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { loadCommunityFeedThumbnailFetchUrl } from "@/lib/image";
import type { FeedListThumbColumn } from "@/lib/community-feed/topic-feed-skin";
import { beginRouteEntryPerf } from "@/lib/runtime/samarket-runtime-debug";
import { stripMarkdownImageSyntaxForFeedPreview } from "@/lib/philife/interleaved-body-markdown";
import { communityAuthorDisplayName } from "@/lib/community/community-author-display";
import { CM_FEED_CARD_CLASS, CM_META_CLASS } from "@/lib/community/community-ui-classes";
import {
  beginCommunityPostEntryFromCard,
  releaseCommunityPostSourceFade,
} from "@/lib/community/community-post-entry-nav";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { SearchHighlightText } from "@/components/search/global/SearchHighlightText";
import { Sam } from "@/lib/ui/sam-component-classes";

export type FeedListCardViewModel = {
  href: string;
  topicLabel: string;
  topicColor: string | null;
  title: string;
  summary: string;
  timeLabel: string;
  authorName: string;
  secondaryMeta: string;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  isQuestion: boolean;
  thumbnailUrl: string | null;
  /** 원본 `images` 배열 길이(썸네일 2장+ 오버레이) */
  imageCount: number;
  placeLine: string | null;
  hashtagTags: string[];
  highlightQuery?: string;
  highlightBody?: boolean;
  /** 피드 상단 공지·관리자 고정 (§F-5-2) */
  topBadge?: "notice" | "pinned" | null;
  /** Owner 결정 O-2: 일반 자리에 나온 광고 중(유료 상위노출) 글 — 「광고」 표시 */
  isAd?: boolean;
};

const FEED_LINK_PREFETCH_TTL_MS = 60_000;
const feedLinkPrefetchedAt = new Map<string, number>();

/** 리스트: HTML 제거·공백 정리·이미지 마크다운 제거 (DB 변경 없음) */
export function normalizeFeedListBodyPreview(raw: string): string {
  if (!raw?.trim()) return "";
  let t = String(raw).replace(/<[^>]+>/g, " ");
  t = stripMarkdownImageSyntaxForFeedPreview(t);
  t = t
    .replace(/&nbsp;/g, " ")
    .replace(/&[a-z#0-9]+;/gi, " ");
  t = t.replace(/[\r\n\u2028\u2029\t]+/g, " ");
  t = t.replace(/\s+/g, " ").trim();
  return t;
}

function hasCategoryBadge(
  vm: Pick<FeedListCardViewModel, "topicLabel" | "isQuestion" | "topBadge" | "isAd">,
) {
  return Boolean((vm.topicLabel ?? "").trim() || vm.isQuestion || vm.topBadge || vm.isAd);
}

/** 「포인트 노출」 — 커뮤니티 유료 상위노출 글 표시 (Owner 2026-11-04 「배경 + 글자」 · 배경은 `CardShell boosted`) */
export function CommunityAdBadge() {
  const { t } = useI18n();
  return (
    <span className={`${Sam.badge.info} shrink-0`} data-community-ad-badge="">
      {t("community_top_fix_badge")}
    </span>
  );
}

/** 「공지」/「고정」 — 말머리 앞에 붙는 운영 배지 */
export function CommunityTopPostBadge({ kind }: { kind: "notice" | "pinned" | null | undefined }) {
  const { t } = useI18n();
  if (!kind) return null;
  return (
    <span
      className={`${kind === "notice" ? Sam.badge.primary : Sam.badge.info} shrink-0`}
      data-community-top-badge={kind}
    >
      {kind === "notice" ? t("community_badge_notice") : t("community_badge_pinned")}
    </span>
  );
}

function SingleListBadge({ vm }: { vm: Pick<FeedListCardViewModel, "topicLabel" | "topicColor" | "isQuestion"> }) {
  const { t } = useI18n();
  const label = (vm.topicLabel ?? "").trim();
  if (label) {
    const c = vm.topicColor?.trim();
    return (
      <span
        className="inline-flex max-w-full shrink-0 items-center rounded-[4px] border border-[#E5E7EB] bg-[#F7F8FA] px-2 py-1 text-[11px] font-medium text-[#6B7280]"
        style={c ? { borderColor: `${c}55`, color: c, backgroundColor: `${c}12` } : undefined}
        title={label}
      >
        <span className="truncate">{label}</span>
      </span>
    );
  }
  if (vm.isQuestion) {
    return (
      <span className="shrink-0 rounded-[4px] border border-amber-200/80 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900">
        {t("community_badge_question")}
      </span>
    );
  }
  return null;
}

/** 말머리/질문 — 상단 한 줄(제목과 분리) */
function ListCategoryPillRow({ vm }: { vm: FeedListCardViewModel }) {
  if (!hasCategoryBadge(vm)) return null;
  return (
    <div className="mb-1.5 flex w-full min-w-0 items-center gap-1.5">
      {vm.isAd ? <CommunityAdBadge /> : null}
      <CommunityTopPostBadge kind={vm.topBadge} />
      <SingleListBadge vm={vm} />
    </div>
  );
}

function ListTitleOnly({ title, highlightQuery }: { title: string; highlightQuery?: string }) {
  return (
    <h3
      className="min-w-0 truncate text-left text-[15px] font-semibold leading-snug text-[var(--cm-text)]"
      title={title}
    >
      {highlightQuery ? <SearchHighlightText text={title} query={highlightQuery} /> : title}
    </h3>
  );
}

function ListBodyPreview({ text, highlightQuery }: { text: string; highlightQuery?: string }) {
  if (!text.trim()) return null;
  return (
    <p className="mt-1 line-clamp-2 text-left text-[13px] font-normal leading-[1.45] text-[var(--cm-text-muted)]">
      {highlightQuery ? <SearchHighlightText text={text} query={highlightQuery} /> : text}
    </p>
  );
}

function ListHashtagOne({ tag }: { tag: string | null | undefined }) {
  if (!tag) return null;
  const t = tag.startsWith("#") ? tag : `#${tag}`;
  return (
    <div className="mt-0.5 min-w-0">
      <span className="inline-block max-w-full truncate rounded-full bg-[var(--cm-primary-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--cm-primary)]">
        {t}
      </span>
    </div>
  );
}

/** 피드 메타: 작성자 강조 + 위치·시간·조회 / 공감·댓글 */
function ListMetaCompact({
  vm,
  placeInMeta,
  className = "",
}: {
  vm: FeedListCardViewModel;
  placeInMeta: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const author = communityAuthorDisplayName(vm.authorName, t("community_member_fallback"));
  const pl = (vm.placeLine ?? "").trim();
  const sec = (vm.secondaryMeta ?? "").trim();
  const locationPart = placeInMeta && pl ? pl : sec && sec !== author ? sec : "";
  const time = (vm.timeLabel ?? "").trim();

  const titleStr = [author, locationPart, time, t("community_stat_views_inline", { count: vm.viewCount })].filter(Boolean).join(" · ");

  return (
    <div
      className={["mt-2", "flex w-full min-w-0 items-center justify-between gap-2", className]
        .filter(Boolean)
        .join(" ")}
    >
      <p className={`min-w-0 flex-1 truncate ${CM_META_CLASS}`} title={titleStr}>
        <span className="font-semibold text-[var(--cm-text)]">{author}</span>
        {locationPart ? <> · {locationPart}</> : null}
        {time ? <> · {time}</> : null}
        <> · </> {t("community_stat_views_inline", { count: vm.viewCount })}
      </p>
      <div className="flex shrink-0 items-center gap-3 text-[12px] text-[var(--cm-text-muted)]">
        <span className="inline-flex items-center gap-1 tabular-nums" title={t("community_stat_likes_title")}>
          <ThumbsUp className="h-4 w-4 shrink-0 text-[var(--cm-text-muted)]" strokeWidth={1.8} />
          {vm.likeCount}
        </span>
        <span className="inline-flex items-center gap-1 tabular-nums" title={t("community_stat_comments_title")}>
          <MessageCircle className="h-4 w-4 shrink-0 text-[var(--cm-text-muted)]" strokeWidth={1.8} />
          {vm.commentCount}
        </span>
      </div>
    </div>
  );
}

/**
 * 커뮤니티 `ListThumb` · 거래 `PostCard` 공통 — 카테고리·주제와 무관 단일 규격.
 * 반응형: 72px → sm 80px (`h-20`) → md 88px 정사각형.
 */
export const COMMUNITY_FEED_LIST_THUMB_BOX_CLASS =
  "relative h-[72px] w-[72px] shrink-0 self-start overflow-hidden rounded-2xl sm:h-20 sm:w-20 md:h-[88px] md:w-[88px]";

/**
 * v4 (Owner 2026-11-16 「라운지 게시물 썸네일이 있든 없든 카드의 높이가 동일해야」) — 카드 가운데 줄(제목·요약 | 썸네일)의
 * 최소 높이 = 썸네일 크기(위 상자와 같은 72 → sm 80 → md 88). 제목 1줄 + 요약 최대 2줄(62)은 썸네일보다 낮으므로
 * 썸네일이 없어도 같은 높이가 되고, 작성자·좋아요 줄은 늘 그 아래 같은 자리.
 */
export const COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS = "min-h-[72px] sm:min-h-20 md:min-h-[88px]";

/** 리스트: 72~88px 정사각형 고정(세로형 원본도 object-cover, 메타행과 겹침 방지) */
function ListThumb({
  url,
  totalImages,
  priority = false,
}: {
  url: string;
  totalImages: number;
  priority?: boolean;
}) {
  const { t } = useI18n();
  const showMore = totalImages > 1;
  const thumbFetchUrl = useMemo(
    () => loadCommunityFeedThumbnailFetchUrl(url) ?? url,
    [url]
  );
  return (
    <div className={COMMUNITY_FEED_LIST_THUMB_BOX_CLASS}>
      <SamarketThumbnail
        src={thumbFetchUrl}
        fill
        roundedClassName="rounded-2xl"
        className="bg-[var(--cm-page-bg)]"
        priority={priority}
        bootMetricTrack={priority}
      />
      {showMore ? (
        <span
          className="absolute left-0.5 top-0.5 min-w-[1.125rem] rounded-[4px] bg-black/65 px-1 text-center text-[10px] font-medium leading-tight text-white"
          aria-label={t("community_images_aria", { count: totalImages })}
        >
          {totalImages > 9 ? "9+" : totalImages}
        </span>
      ) : null}
    </div>
  );
}

function ListTextStack({
  vm,
  firstHashtag,
  placeInMeta,
  trailingAside,
}: {
  vm: FeedListCardViewModel;
  firstHashtag: string | null;
  placeInMeta: boolean;
  trailingAside?: ReactNode;
}) {
  /* v4: 썸네일 유무와 무관하게 같은 틀 — 가운데 줄 최소 높이 = 썸네일 크기, 작성자 줄은 그 아래 */
  return (
    <>
      <ListCategoryPillRow vm={vm} />
      <div className={`flex min-w-0 items-start gap-2.5 sm:gap-3 ${COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS}`}>
        <div className="flex min-w-0 flex-1 flex-col">
          <ListTitleOnly title={vm.title} highlightQuery={vm.highlightQuery} />
          <ListBodyPreview text={vm.summary} highlightQuery={vm.highlightBody ? vm.highlightQuery : undefined} />
          {firstHashtag ? <ListHashtagOne tag={firstHashtag} /> : null}
        </div>
        {trailingAside ?? null}
      </div>
      <ListMetaCompact vm={vm} placeInMeta={placeInMeta} className="!mt-2" />
    </>
  );
}

function CardShell({ href, children, boosted = false }: { href: string; children: ReactNode; boosted?: boolean }) {
  const router = useRouter();
  const articleRef = useRef<HTMLElement | null>(null);
  /**
   * 누른 카드의 「사라짐」 클래스 수명 = 이 카드가 화면에 보이는 동안.
   * 허브 보관대(`Activity hidden`)가 피드를 숨길 때·카드가 없어질 때 React 가 이 정리를 실행한다 → 돌아오면 깨끗한 카드.
   * 숨김 때 ref 는 null 로 떼어지므로 정리 대상은 효과 시작 때 잡아 둔 요소로 한다.
   */
  useLayoutEffect(() => {
    const el = articleRef.current;
    return () => releaseCommunityPostSourceFade(el);
  }, []);
  const prefetchOnIntent = () => {
    const key = href.trim();
    if (!key) return;
    const now = Date.now();
    const prev = feedLinkPrefetchedAt.get(key) ?? 0;
    if (now - prev < FEED_LINK_PREFETCH_TTL_MS) return;
    feedLinkPrefetchedAt.set(key, now);
    router.prefetch(key);
  };

  const onCardClick = (e: MouseEvent<HTMLAnchorElement>) => {
    beginRouteEntryPerf("community_detail", href);
    prefetchOnIntent();
    const handled = beginCommunityPostEntryFromCard({
      href,
      event: e,
      cardEl: articleRef.current,
      navigate: (to) => {
        void router.push(to, { scroll: false });
      },
    });
    if (handled) e.preventDefault();
  };

  return (
    <article
      ref={articleRef}
      /* 커뮤니티 상위노출 표시 재설계 (Owner 2026-11-04): 상위노출 글은 일반 글과 같은 카드 · 배경만 다르다 */
      className={`min-h-0 ${CM_FEED_CARD_CLASS}${boosted ? " !bg-[var(--sam-boost-card-bg)]" : ""}`}
      data-community-boosted={boosted ? "1" : undefined}
      data-community-renderer="canonical-v1"
      data-community-card="post"
      data-community-nav="card-shell"
    >
      <Link
        href={href}
        /**
         * 보이기만 한 카드는 상세를 서버에서 통째로 그리지 않는다(Supabase 급증 2026-12-04 · 운영 12-03 `/philife/[postId]` 1,748번).
         * 누름 의도(`prefetchOnIntent`)는 기본 미리받기 = 로딩 화면(`loading.tsx`)까지만이라 서버 조회가 없다.
         */
        prefetch={false}
        onMouseEnter={prefetchOnIntent}
        onTouchStart={prefetchOnIntent}
        onPointerDown={prefetchOnIntent}
        onClick={onCardClick}
        className="block transition-colors hover:bg-[var(--cm-primary-soft)]/40 active:bg-[var(--cm-primary-soft)]/60"
      >
        {children}
      </Link>
    </article>
  );
}

const placeInMetaForVm = (vm: FeedListCardViewModel) => Boolean((vm.placeLine ?? "").trim());

export function FeedListLayoutThumbRight({
  vm,
  priorityThumb = false,
}: {
  vm: FeedListCardViewModel;
  priorityThumb?: boolean;
}) {
  const url = vm.thumbnailUrl;
  return (
    <CardShell href={vm.href} boosted={vm.isAd === true}>
      <div
        className={url ? "min-h-[5.5rem] sm:min-h-[5.75rem]" : "min-h-[4.5rem] sm:min-h-[4.75rem]"}
      >
        <ListTextStack
          vm={vm}
          firstHashtag={null}
          placeInMeta={placeInMetaForVm(vm)}
          trailingAside={
            url ? <ListThumb url={url} totalImages={vm.imageCount} priority={priorityThumb} /> : null
          }
        />
      </div>
    </CardShell>
  );
}

/** 스킨 `compact_media_left`: 썸네일을 **텍스트 열 앞**에(좌·우 톤, 좌·우는 스킨으로만 갈림) */
export function FeedListLayoutThumbLeft({
  vm,
  priorityThumb = false,
}: {
  vm: FeedListCardViewModel;
  priorityThumb?: boolean;
}) {
  const url = vm.thumbnailUrl;
  if (!url) {
    return (
      <CardShell href={vm.href} boosted={vm.isAd === true}>
        <div className="min-h-[4.5rem] w-full min-w-0 sm:min-h-[4.75rem]">
          <ListTextStack
            vm={vm}
            firstHashtag={null}
            placeInMeta={placeInMetaForVm(vm)}
          />
        </div>
      </CardShell>
    );
  }
  return (
    <CardShell href={vm.href} boosted={vm.isAd === true}>
      <div className="min-h-[5.5rem] w-full min-w-0 sm:min-h-[5.75rem]">
        <ListCategoryPillRow vm={vm} />
        <div className={`flex min-w-0 items-start gap-2.5 sm:gap-3 ${COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS}`}>
          <ListThumb url={url} totalImages={vm.imageCount} priority={priorityThumb} />
          <div className="flex min-w-0 flex-1 flex-col">
            <ListTitleOnly title={vm.title} highlightQuery={vm.highlightQuery} />
            <ListBodyPreview text={vm.summary} highlightQuery={vm.highlightBody ? vm.highlightQuery : undefined} />
          </div>
        </div>
        <ListMetaCompact vm={vm} placeInMeta={placeInMetaForVm(vm)} className="!mt-2" />
      </div>
    </CardShell>
  );
}

export function FeedListLayoutTextOnly({ vm }: { vm: FeedListCardViewModel }) {
  return (
    <CardShell href={vm.href} boosted={vm.isAd === true}>
      <div className="min-h-[4.5rem] w-full min-w-0 sm:min-h-[4.75rem]">
        <ListTextStack
          vm={vm}
          firstHashtag={null}
          placeInMeta={placeInMetaForVm(vm)}
        />
      </div>
    </CardShell>
  );
}

export function FeedListLayoutPlace({
  vm,
  thumbColumn,
  priorityThumb = false,
}: {
  vm: FeedListCardViewModel;
  thumbColumn: FeedListThumbColumn;
  priorityThumb?: boolean;
}) {
  const place = (vm.placeLine ?? "").trim();
  const url = vm.thumbnailUrl;
  const pinM = Boolean(place);

  if (thumbColumn === "left" && url) {
    return (
      <CardShell href={vm.href} boosted={vm.isAd === true}>
        <div>
          <div className="flex min-w-0 items-start gap-2.5 sm:min-h-[5.75rem] sm:gap-3">
            <ListThumb url={url} totalImages={vm.imageCount} priority={priorityThumb} />
            <div className="min-w-0 flex-1">
              <ListCategoryPillRow vm={vm} />
              <ListTitleOnly title={vm.title} highlightQuery={vm.highlightQuery} />
              {vm.summary.trim() ? (
                <ListBodyPreview
                  text={vm.summary}
                  highlightQuery={vm.highlightBody ? vm.highlightQuery : undefined}
                />
              ) : null}
            </div>
          </div>
          <ListMetaCompact vm={vm} placeInMeta={pinM} className="!mt-2" />
        </div>
      </CardShell>
    );
  }
  if (thumbColumn === "right" && url) {
    return (
      <CardShell href={vm.href} boosted={vm.isAd === true}>
        <div className="min-h-[5.5rem] w-full min-w-0 sm:min-h-[5.75rem]">
          <ListTextStack
            vm={vm}
            firstHashtag={null}
            placeInMeta={pinM}
            trailingAside={
              <ListThumb url={url} totalImages={vm.imageCount} priority={priorityThumb} />
            }
          />
        </div>
      </CardShell>
    );
  }
  return (
    <CardShell href={vm.href} boosted={vm.isAd === true}>
      <div className="min-h-[4.5rem] w-full min-w-0 sm:min-h-[4.75rem]">
        <ListTextStack vm={vm} firstHashtag={null} placeInMeta={pinM} />
      </div>
    </CardShell>
  );
}

export function FeedListLayoutTags({
  vm,
  thumbColumn,
  priorityThumb = false,
}: {
  vm: FeedListCardViewModel;
  thumbColumn: FeedListThumbColumn;
  priorityThumb?: boolean;
}) {
  const tags = vm.hashtagTags;
  const one = tags.length > 0 ? tags[0]! : null;
  const url = vm.thumbnailUrl;
  const pinM = placeInMetaForVm(vm);

  if (thumbColumn === "left" && url) {
    return (
      <CardShell href={vm.href} boosted={vm.isAd === true}>
        <div>
          <div className="flex min-w-0 items-start gap-2.5 sm:min-h-[5.75rem] sm:gap-3">
            <ListThumb url={url} totalImages={vm.imageCount} priority={priorityThumb} />
            <div className="min-w-0 flex-1">
              <ListCategoryPillRow vm={vm} />
              <ListTitleOnly title={vm.title} highlightQuery={vm.highlightQuery} />
              <ListBodyPreview text={vm.summary} highlightQuery={vm.highlightBody ? vm.highlightQuery : undefined} />
              {one ? <ListHashtagOne tag={one} /> : null}
            </div>
          </div>
          <ListMetaCompact vm={vm} placeInMeta={pinM} className="!mt-2" />
        </div>
      </CardShell>
    );
  }
  if (thumbColumn === "right" && url) {
    return (
      <CardShell href={vm.href} boosted={vm.isAd === true}>
        <div className="min-h-[5.5rem] w-full min-w-0 sm:min-h-[5.75rem]">
          <ListTextStack
            vm={vm}
            firstHashtag={one}
            placeInMeta={pinM}
            trailingAside={
              <ListThumb url={url} totalImages={vm.imageCount} priority={priorityThumb} />
            }
          />
        </div>
      </CardShell>
    );
  }
  return (
    <CardShell href={vm.href} boosted={vm.isAd === true}>
      <div className="min-h-[4.5rem] w-full min-w-0 sm:min-h-[4.75rem]">
        <ListTextStack vm={vm} firstHashtag={one} placeInMeta={pinM} />
      </div>
    </CardShell>
  );
}
