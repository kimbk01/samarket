"use client";

import { useMemo, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { Eye, MapPin, MessageCircle, ThumbsUp } from "lucide-react";
import { useRouter } from "next/navigation";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { loadCommunityFeedThumbnailFetchUrl } from "@/lib/image";
import { CM_FEED_CARD_CLASS, CM_META_CLASS } from "@/lib/community/community-ui-classes";
import { openCommunityPost } from "@/lib/community/open-community-post";
import { formatCommunityCount } from "@/lib/community/community-count-format";
import {
  communityPostSeedFromCardViewModel,
  type FeedListCardViewModel,
} from "@/lib/community/community-feed-card-model";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { SearchHighlightText } from "@/components/search/global/SearchHighlightText";
import { Sam } from "@/lib/ui/sam-component-classes";
import {
  COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS,
  COMMUNITY_FEED_LIST_THUMB_BOX_CLASS,
} from "@/components/community/feed-list-geometry";

/**
 * 라운지 목록 카드 — **그리기 단일 정의** (라운지 목록 카드 SSOT `docs/audit/lounge-list-card-meta-ssot-2026-12-05.md` §3, Owner 시안 승인 2026-12-06).
 * 화면 값은 `lib/community/community-feed-card-model.ts` 1벌. 라운지 피드·관심이웃 글 목록·전체 검색이 모두 이 카드만 쓴다.
 *
 * ① 배지 줄(항상): [포인트 노출][공지|고정][주제|질문] … 📍 지역(오른쪽 끝, 가장 먼저 「…」)
 * ② 글 줄(최소 높이 = 사진): 제목 최대 2줄 · 요약 1줄(해시태그 스킨은 요약 자리에 태그 1개) | 사진(스킨 compact_media_left 면 왼쪽)
 * ③ 메타 줄: 작성자(「…」, 최소 2.5글자) · 시간(줄지 않음) … 👁 조회 👍 공감 💬 댓글(줄지 않음, 1만↑ 줄여 쓰기)
 * 카드 높이는 사진·배지 유무와 상관없이 같다(Owner v4 2026-11-16) — 광고 칸 높이(`feed-ad-community-card.ts` 165·173·181)와 같은 줄 높이 유지.
 */

export type { FeedListCardViewModel };
export { normalizeFeedListBodyPreview } from "@/lib/community/community-feed-card-model";
export { COMMUNITY_FEED_LIST_THUMB_BOX_CLASS, COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS };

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

/** 주제 칩 1개 — 이름이 길면 이것만 「…」 */
const TOPIC_CHIP_BOX_CLASS = "rounded-[4px] border px-2 py-1 text-[11px] font-medium";

function TopicBadge({ vm }: { vm: FeedListCardViewModel }) {
  const { t } = useI18n();
  const label = vm.topicLabel.trim();
  if (label) {
    const c = vm.topicColor?.trim();
    return (
      <span
        className={`inline-flex min-w-0 max-w-full items-center border-[#E5E7EB] bg-[#F7F8FA] text-[#6B7280] ${TOPIC_CHIP_BOX_CLASS}`}
        style={c ? { borderColor: `${c}55`, color: c, backgroundColor: `${c}12` } : undefined}
        title={label}
      >
        <span className="truncate">{label}</span>
      </span>
    );
  }
  if (vm.isQuestion) {
    return (
      <span className={`shrink-0 border-amber-200/80 bg-amber-50 text-amber-900 ${TOPIC_CHIP_BOX_CLASS}`}>
        {t("community_badge_question")}
      </span>
    );
  }
  return null;
}

/** ① 배지 줄 — 항상 있다(배지가 하나도 없어도 같은 높이: 배지와 같은 상자 크기의 보이지 않는 받침) */
function CardBadgeRow({ vm }: { vm: FeedListCardViewModel }) {
  const region = vm.regionLabel.trim();
  return (
    <div className="mb-1.5 flex w-full min-w-0 items-center gap-1.5" data-community-card-row="badges">
      {/* 받침: 주제 칩과 같은 세로 크기·폭 0 — 줄 사이 간격(gap)은 -mr 로 지운다 */}
      <span aria-hidden className="invisible -mr-1.5 w-0 shrink-0 overflow-hidden border border-transparent py-1 text-[11px] font-medium">
        {"\u200b"}
      </span>
      <span className="flex min-w-0 flex-[0_1_auto] items-center gap-1.5 overflow-hidden">
        {vm.isAd ? <CommunityAdBadge /> : null}
        <CommunityTopPostBadge kind={vm.topBadge} />
        <TopicBadge vm={vm} />
      </span>
      {region ? (
        <span
          className="ml-auto inline-flex min-w-0 flex-[0_9999_auto] items-center gap-0.5 whitespace-nowrap text-[12px] leading-none text-[var(--cm-text-muted)]"
          data-community-card-region=""
          title={region}
        >
          <MapPin className="h-[13px] w-[13px] shrink-0" strokeWidth={1.8} aria-hidden />
          <span className="min-w-0 truncate">{region}</span>
        </span>
      ) : null}
    </div>
  );
}

/** ② 제목 최대 2줄 · 요약 1줄(또는 해시태그 1개) */
function CardTextColumn({ vm }: { vm: FeedListCardViewModel }) {
  const summary = vm.summary.trim();
  const tag = vm.hashtagTag ? (vm.hashtagTag.startsWith("#") ? vm.hashtagTag : `#${vm.hashtagTag}`) : null;
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <h3
        className="line-clamp-2 min-w-0 break-words text-left text-[15px] font-semibold leading-snug text-[var(--cm-text)]"
        title={vm.title}
      >
        {vm.highlightQuery ? <SearchHighlightText text={vm.title} query={vm.highlightQuery} /> : vm.title}
      </h3>
      {tag ? (
        <div className="mt-1 min-w-0">
          <span className="inline-block max-w-full truncate rounded-full bg-[var(--cm-primary-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--cm-primary)]">
            {tag}
          </span>
        </div>
      ) : summary ? (
        <p className="mt-1 line-clamp-1 break-words text-left text-[13px] font-normal leading-[1.45] text-[var(--cm-text-muted)]">
          {vm.highlightBody && vm.highlightQuery ? (
            <SearchHighlightText text={summary} query={vm.highlightQuery} />
          ) : (
            summary
          )}
        </p>
      ) : null}
    </div>
  );
}

function Stat({
  icon,
  value,
  srLabel,
  title,
  kind,
}: {
  icon: ReactNode;
  value: string;
  srLabel: string;
  title: string;
  kind: "views" | "likes" | "comments";
}) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums" title={title} data-community-stat={kind}>
      {icon}
      <span aria-hidden>{value}</span>
      <span className="sr-only">{srLabel}</span>
    </span>
  );
}

/** ③ 메타 줄 — 작성자 · 시간 / 조회·공감·댓글 묶음(줄지 않음) */
function CardMetaRow({ vm }: { vm: FeedListCardViewModel }) {
  const { t, language } = useI18n();
  const time = vm.timeLabel.trim();
  const iconClass = "h-4 w-4 shrink-0 text-[var(--cm-text-muted)]";
  return (
    /** 높이 고정 18.5px — 글 카드 겉 높이 = 광고 칸 높이(165·173·181 · `FEED_AD_COMMUNITY_CARD_HEIGHT_PX`) 계약. 글자 줄 높이(16.8)·아이콘(16)만으로는 18px 이 되어 0.5px 모자람(로컬 실측) */
    <div className="mt-2 flex h-[18.5px] w-full min-w-0 items-center gap-2" data-community-card-row="meta">
      <p className={`flex min-w-0 flex-1 items-center whitespace-nowrap ${CM_META_CLASS}`}>
        <span
          className="min-w-[2.5em] flex-[0_1_auto] overflow-hidden text-ellipsis font-semibold text-[var(--cm-text)]"
          title={vm.authorName}
        >
          {vm.authorName}
        </span>
        {time ? (
          <>
            <span aria-hidden className="shrink-0 px-1">
              ·
            </span>
            <span className="shrink-0">{time}</span>
          </>
        ) : null}
      </p>
      <div className="flex shrink-0 items-center gap-2.5 text-[12px] text-[var(--cm-text-muted)]" data-community-card-stats="">
        <Stat
          kind="views"
          icon={<Eye className={iconClass} strokeWidth={1.8} aria-hidden />}
          value={formatCommunityCount(vm.viewCount, language)}
          srLabel={t("community_stat_views", { count: vm.viewCount })}
          title={t("community_stat_views_title")}
        />
        <Stat
          kind="likes"
          icon={<ThumbsUp className={iconClass} strokeWidth={1.8} aria-hidden />}
          value={formatCommunityCount(vm.likeCount, language)}
          srLabel={t("community_stat_likes", { count: vm.likeCount })}
          title={t("community_stat_likes_title")}
        />
        <Stat
          kind="comments"
          icon={<MessageCircle className={iconClass} strokeWidth={1.8} aria-hidden />}
          value={formatCommunityCount(vm.commentCount, language)}
          srLabel={t("community_stat_comments", { count: vm.commentCount })}
          title={t("community_stat_comments_title")}
        />
      </div>
    </div>
  );
}

/** 사진: 72~88px 정사각형 고정(세로형 원본도 object-cover) · 2장↑ 장수 */
function ListThumb({ url, totalImages, priority = false }: { url: string; totalImages: number; priority?: boolean }) {
  const { t } = useI18n();
  const thumbFetchUrl = useMemo(() => loadCommunityFeedThumbnailFetchUrl(url) ?? url, [url]);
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
      {totalImages > 1 ? (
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

/**
 * 카드 틀 — 누르면 `openCommunityPost` 1곳(기록·첫 화면·대기 없는 이동).
 * 누름 미리받기는 없다(설계 §6 10번 N3 — 이동과 동시에 출발해 헛일이던 2요청 · 지워지지 않던 기록 Map C19 · 손가락 1번에 2번 C20).
 * 보이기만 한 카드는 상세를 미리 그리지 않는다(`prefetch={false}` — Supabase 급증 수정 2026-12-04 `1cdebc81f`).
 */
function CardShell({ vm, children }: { vm: FeedListCardViewModel; children: ReactNode }) {
  const router = useRouter();
  const onCardClick = (e: MouseEvent<HTMLAnchorElement>) => {
    openCommunityPost({
      href: vm.href,
      router,
      event: e,
      seed: communityPostSeedFromCardViewModel(vm),
    });
  };

  return (
    <article
      /* 커뮤니티 상위노출 표시 재설계 (Owner 2026-11-04): 상위노출 글은 일반 글과 같은 카드 · 배경만 다르다 */
      className={`min-h-0 ${CM_FEED_CARD_CLASS}${vm.isAd ? " !bg-[var(--sam-boost-card-bg)]" : ""}`}
      data-community-boosted={vm.isAd ? "1" : undefined}
      data-community-renderer="canonical-v1"
      data-community-card="post"
      data-community-nav="card-shell"
    >
      <Link
        href={vm.href}
        prefetch={false}
        onClick={onCardClick}
        className="block transition-colors hover:bg-[var(--cm-primary-soft)]/40 active:bg-[var(--cm-primary-soft)]/60"
      >
        {children}
      </Link>
    </article>
  );
}

/** 라운지 목록 카드 1개 — 스킨은 사진 자리만 정한다(`text_primary` = 사진 숨김 · `compact_media_left` = 사진 왼쪽 · 그 밖 = 오른쪽) */
export function FeedListCard({ vm, priorityThumb = false }: { vm: FeedListCardViewModel; priorityThumb?: boolean }) {
  const url = vm.skin === "text_primary" ? null : vm.thumbnailUrl;
  const thumb = url ? <ListThumb url={url} totalImages={vm.imageCount} priority={priorityThumb} /> : null;
  const thumbLeft = vm.skin === "compact_media_left";
  return (
    <CardShell vm={vm}>
      <CardBadgeRow vm={vm} />
      <div
        className={`flex min-w-0 items-start gap-2.5 sm:gap-3 ${COMMUNITY_FEED_LIST_MID_ROW_MIN_H_CLASS}`}
        data-community-card-row="body"
      >
        {thumbLeft ? thumb : null}
        <CardTextColumn vm={vm} />
        {thumbLeft ? null : thumb}
      </div>
      <CardMetaRow vm={vm} />
    </CardShell>
  );
}
