"use client";

import { Bookmark, MessageCircle, ThumbsUp } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAppNumber } from "@/lib/i18n/locale-for-app-language";

type Props = {
  postId: string;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  saveCount: number;
  likedByViewer?: boolean;
  savedByViewer?: boolean;
  busy: boolean;
  saveBusy?: boolean;
  onLike: () => void;
  onSave: () => void;
};

const ICON_BTN =
  "inline-flex min-h-11 items-center gap-1 border-0 bg-transparent px-1 text-[14px] font-medium transition-colors disabled:opacity-50";

/**
 * 글 상세 숫자 한 줄 — 레거시(당근 동네생활): `👍 N · 💬 N · 🔖 N ······ 조회 N`
 * (info-share-read-audit-2026-12-05 §5 R7·R8 · §6 ⑥). 공감·저장 아이콘이 곧 버튼.
 */
export function CommunityPostDetailStatsActions({
  postId,
  viewCount,
  likeCount,
  commentCount,
  saveCount,
  likedByViewer = false,
  savedByViewer = false,
  busy,
  saveBusy = false,
  onLike,
  onSave,
}: Props) {
  const { t, language } = useI18n();
  const n = (v: number) => formatAppNumber(Math.max(0, v), language);
  const on = "text-[var(--cm-primary)]";
  const off = "text-[var(--cm-text-muted)]";
  return (
    <div
      className="mt-5 flex min-w-0 items-center gap-3 border-t border-[var(--cm-border)] pt-1"
      data-post-id={postId}
      data-testid="community-post-stats-row"
    >
      <button
        type="button"
        disabled={busy}
        className={`${ICON_BTN} ${likedByViewer ? on : off}`}
        onClick={onLike}
        aria-pressed={likedByViewer}
        aria-label={t("community_stat_likes", { count: n(likeCount) })}
      >
        <ThumbsUp className="h-[18px] w-[18px] shrink-0" strokeWidth={2} fill={likedByViewer ? "currentColor" : "none"} aria-hidden />
        <span>{n(likeCount)}</span>
      </button>
      <span
        className={`inline-flex min-h-11 items-center gap-1 px-1 text-[14px] font-medium ${off}`}
        aria-label={t("community_stat_comments", { count: n(commentCount) })}
      >
        <MessageCircle className="h-[18px] w-[18px] shrink-0" strokeWidth={2} aria-hidden />
        <span>{n(commentCount)}</span>
      </span>
      <button
        type="button"
        disabled={saveBusy}
        className={`${ICON_BTN} ${savedByViewer ? on : off}`}
        onClick={onSave}
        aria-pressed={savedByViewer}
        aria-label={savedByViewer ? t("community_saved_label") : t("community_save")}
      >
        <Bookmark className="h-[18px] w-[18px] shrink-0" strokeWidth={2} fill={savedByViewer ? "currentColor" : "none"} aria-hidden />
        <span>{n(saveCount)}</span>
      </button>
      <span className={`ml-auto shrink-0 text-[14px] font-normal ${off}`}>
        {t("community_stat_views", { count: n(viewCount) })}
      </span>
    </div>
  );
}
