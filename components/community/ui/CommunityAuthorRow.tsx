"use client";

import { MapPin } from "lucide-react";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { communityAuthorDisplayName } from "@/lib/community/community-author-display";
import {
  CM_AUTHOR_NAME_CLASS,
  CM_DETAIL_AUTHOR_NAME_CLASS,
  CM_DETAIL_META_CLASS,
  CM_META_CLASS,
} from "@/lib/community/community-ui-classes";
import { CommunityMoreMenu } from "./CommunityMoreMenu";

import { CommunityOwnPostMoreMenu } from "./CommunityOwnPostMoreMenu";

type Props = {
  authorName: string;
  locationLabel?: string;
  timeLabel?: string;
  avatarUrl?: string | null;
  subline?: string;
  showMoreMenu?: boolean;
  postId?: string;
  targetUserId?: string | null;
  canReport?: boolean;
  onReport?: () => void;
  isOwnPost?: boolean;
  onOwnDelete?: () => void;
  onOwnEdit?: () => void;
  ownDeleteBusy?: boolean;
  /** 글 상세 첫 데이터(`post.viewer`)의 관심이웃·차단 — ⋯ 메뉴 시작 값 */
  relationSeed?: { following?: boolean | null; blocked?: boolean | null };
  /** 글 상세 — 닉네임 16px · 동네/시간 14px (레거시 · info-share-read-audit-2026-12-05 §6 ②) */
  size?: "default" | "detail";
};

function AuthorAvatar({
  name,
  avatarUrl,
}: {
  name: string;
  avatarUrl?: string | null;
}) {
  const ch = (name?.trim()?.[0] ?? "?").toUpperCase();
  return (
    <SamarketThumbnail
      src={avatarUrl}
      size={40}
      roundedClassName="rounded-full"
      className="bg-[var(--cm-primary-soft)] ring-1 ring-[var(--cm-border)]"
      fallbackSrc=""
      fallbackNode={
        <span className="text-[14px] font-bold text-[var(--cm-primary)]" aria-hidden>
          {ch}
        </span>
      }
    />
  );
}

export function CommunityAuthorRow({
  authorName,
  locationLabel = "",
  timeLabel = "",
  avatarUrl,
  subline,
  showMoreMenu = false,
  postId,
  targetUserId,
  canReport,
  onReport,
  isOwnPost = false,
  onOwnDelete,
  onOwnEdit,
  ownDeleteBusy = false,
  relationSeed,
  size = "default",
}: Props) {
  const nameClass = size === "detail" ? CM_DETAIL_AUTHOR_NAME_CLASS : CM_AUTHOR_NAME_CLASS;
  const metaClass = size === "detail" ? CM_DETAIL_META_CLASS : CM_META_CLASS;
  const displayName = communityAuthorDisplayName(authorName, authorName.trim());
  const loc = locationLabel.trim();
  const time = timeLabel.trim();

  return (
    <div className="flex min-w-0 items-start gap-3">
      <AuthorAvatar name={displayName} avatarUrl={avatarUrl} />
      <div className="min-w-0 flex-1">
        <p className={nameClass}>{displayName}</p>
        {(loc || time) ? (
          <p className={`mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 ${metaClass}`}>
            {loc ? (
              <span className="inline-flex min-w-0 items-center gap-1">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-[var(--cm-text-muted)]" strokeWidth={2} aria-hidden />
                <span className="truncate">{loc}</span>
              </span>
            ) : null}
            {loc && time ? <span className="text-[var(--cm-text-muted)]" aria-hidden>·</span> : null}
            {time ? <span className="shrink-0">{time}</span> : null}
          </p>
        ) : null}
        {subline ? <p className={`mt-1 ${metaClass}`}>{subline}</p> : null}
      </div>
      {showMoreMenu && isOwnPost && onOwnDelete ? (
        <CommunityOwnPostMoreMenu
          onDelete={onOwnDelete}
          onEdit={onOwnEdit}
          deleteBusy={ownDeleteBusy}
        />
      ) : null}
      {showMoreMenu && postId && !isOwnPost ? (
        <CommunityMoreMenu
          postId={postId}
          targetUserId={targetUserId}
          canReport={canReport}
          onReport={onReport}
          targetName={displayName}
          relationSeed={relationSeed}
        />
      ) : null}
    </div>
  );
}
