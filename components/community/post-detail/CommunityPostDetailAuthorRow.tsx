"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatTimeAgo } from "@/lib/utils/format";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";
import { CommunityAuthorRow } from "@/components/community/ui/CommunityAuthorRow";

type Props = {
  authorName: string;
  authorAvatarUrl?: string | null;
  locationLabel: string;
  createdAt: string;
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
};

export function CommunityPostDetailAuthorRow({
  authorName,
  authorAvatarUrl,
  locationLabel,
  createdAt,
  subline,
  showMoreMenu,
  postId,
  targetUserId,
  canReport,
  onReport,
  isOwnPost,
  onOwnDelete,
  onOwnEdit,
  ownDeleteBusy,
  relationSeed,
}: Props) {
  const { t, language } = useI18n();
  /**
   * 「18시간 전」은 지금 시각 기준 — 서버 렌더 시각과 기기 시각이 달라 hydration 불일치가 나지 않게 hydration 뒤에만 계산
   * (서버 본문 화면 · 검색 감사 S2). 앱 안 이동(hydration 아님)은 처음부터 표시.
   */
  const hydrated = useShellHydrated();
  const time =
    hydrated && createdAt && !Number.isNaN(Date.parse(createdAt)) ? formatTimeAgo(createdAt, language) : "";

  return (
    <CommunityAuthorRow
      authorName={authorName || t("community_anonymous")}
      avatarUrl={authorAvatarUrl}
      locationLabel={locationLabel}
      timeLabel={time}
      subline={subline}
      showMoreMenu={showMoreMenu}
      postId={postId}
      targetUserId={targetUserId}
      canReport={canReport}
      onReport={onReport}
      isOwnPost={isOwnPost}
      onOwnDelete={onOwnDelete}
      onOwnEdit={onOwnEdit}
      ownDeleteBusy={ownDeleteBusy}
      relationSeed={relationSeed}
      size="detail"
    />
  );
}
