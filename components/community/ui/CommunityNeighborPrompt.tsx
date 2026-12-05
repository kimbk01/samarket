"use client";

import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { NeighborFollowButton, useNeighborFollowToggle } from "@/components/community/ui/NeighborFollowButton";
import { communityAuthorDisplayName } from "@/lib/community/community-author-display";
import { CM_NEIGHBOR_PROMPT_CLASS } from "@/lib/community/community-ui-classes";

type Props = {
  authorName: string;
  /** 작성자 DIBAY 아이디 — 「@아이디 님과 관심이웃을 맺어 보세요」 (Owner 지시 2026-12-05) */
  authorDibayId?: string | null;
  authorAvatarUrl?: string | null;
  locationLabel?: string;
  targetUserId: string;
  /** 글 상세 첫 데이터(`post.viewer`) — 있으면 별도 조회 없이 시작 (설계 A · 감사 E11) */
  seed?: { following?: boolean | null; blocked?: boolean | null };
};

/** 문장 안 「@아이디」만 굵게 — 언어마다 어순이 달라 문장 키 하나에서 나눈다 */
function BoldHandle({ text, handle }: { text: string; handle: string }) {
  const i = handle ? text.indexOf(handle) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <b className="font-semibold text-[var(--cm-primary)]">{handle}</b>
      {text.slice(i + handle.length)}
    </>
  );
}

/**
 * 글 상세 본문 아래 관심이웃 줄 — 누구인지 아이디로 구분 (info-share-read-audit-2026-12-05 §5 R9 · §6 ⑦).
 * 사진 · 닉네임 · @아이디 / 「@아이디 님과 관심이웃을 맺어 보세요」 · [관심이웃 추가].
 * ⋯ 메뉴와 같은 상태(`neighbor-follow-store`). 본인·비로그인·차단·탈퇴(호출부가 대상 없음)는 줄 없음.
 */
export function CommunityNeighborPrompt({
  authorName,
  authorDibayId,
  authorAvatarUrl,
  locationLabel,
  targetUserId,
  seed,
}: Props) {
  const { t } = useI18n();
  const name = communityAuthorDisplayName(authorName, t("community_member_fallback"));
  const handle = authorDibayId?.trim() ? `@${authorDibayId.trim().replace(/^@+/, "")}` : "";
  const action = useNeighborFollowToggle({ targetUserId, name: handle || name, seed });

  if (!targetUserId || !action.isPeer || !action.isSignedIn || action.blocked === true) return null;

  const who = handle || name;
  const message =
    action.following === true
      ? t("community_neighbor_prompt_following", { id: who })
      : t("community_neighbor_prompt_id", { id: who });
  const initial = (name.trim()[0] ?? "?").toUpperCase();
  const loc = (locationLabel ?? "").trim();

  return (
    <>
      <div className={`${CM_NEIGHBOR_PROMPT_CLASS} mt-4`} data-testid="community-neighbor-prompt">
        <div className="flex min-w-0 items-center gap-2.5">
          <SamarketThumbnail
            src={authorAvatarUrl}
            size={36}
            roundedClassName="rounded-full"
            className="bg-[var(--cm-primary-soft)] ring-1 ring-[var(--cm-border)]"
            fallbackSrc=""
            fallbackNode={
              <span className="text-[13px] font-bold text-[var(--cm-primary)]" aria-hidden>
                {initial}
              </span>
            }
          />
          <div className="min-w-0 flex-1">
            <p className="m-0 flex min-w-0 items-baseline gap-1">
              <span className="truncate text-[15px] font-semibold text-[var(--cm-text)]">{name}</span>
              {handle ? <span className="shrink-0 text-[14px] font-medium text-[var(--cm-text-muted)]">{handle}</span> : null}
            </p>
            {loc ? <p className="m-0 truncate text-[13px] text-[var(--cm-text-muted)]">{loc}</p> : null}
          </div>
        </div>
        <p className="mb-3 mt-3 text-[15px] leading-[1.45] text-[var(--cm-text)]">
          <BoldHandle text={message} handle={who} />
        </p>
        <NeighborFollowButton
          following={action.following}
          busy={action.busy}
          onPress={() => void action.toggle()}
          fullWidth
          testId="community-neighbor-prompt-button"
        />
      </div>
      {action.toastNode}
    </>
  );
}
