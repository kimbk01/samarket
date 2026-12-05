"use client";
import type { ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { CommunityAdBadge, CommunityTopPostBadge } from "@/components/community/feed-list-layouts";

type Props = {
  label: string;
  isQuestion?: boolean;
  topBadge?: "notice" | "pinned" | null;
  /** Owner 결정 O-3: 광고 중인 글 */
  isAd?: boolean;
  /** 줄 오른쪽 끝 — 「번역 보기」 버튼 (시안 v3 2026-12-04) */
  trailing?: ReactNode;
};

export function CommunityPostCategoryRow({ label, isQuestion, topBadge, isAd, trailing }: Props) {
  const { t } = useI18n();
  const badges = (
    <>
      {isAd ? <CommunityAdBadge /> : null}
      <CommunityTopPostBadge kind={topBadge} />
      <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--cm-border)] bg-[var(--cm-page-bg)] px-3 py-1 text-[14px] font-medium text-[var(--cm-text-muted)]">
        <span className="truncate">{label}</span>
        {isQuestion ? <span className="shrink-0 text-amber-800">{t("community_post_category_question")}</span> : null}
      </div>
    </>
  );
  if (!trailing) return <div className="mb-3 flex max-w-full items-center gap-1.5">{badges}</div>;
  return (
    <div className="mb-3 flex max-w-full items-start justify-between gap-2">
      <div className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 overflow-hidden">{badges}</div>
      {trailing}
    </div>
  );
}
