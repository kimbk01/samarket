"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { useLayoutEffect, useMemo } from "react";
import { usePathname } from "next/navigation";
import { resolveMainTier1Subpage } from "@/lib/layout/resolve-main-tier1";
import { Tier1NotificationAnchor } from "@/components/notifications/Tier1NotificationAnchor";
import { useSetMainTier1ExtrasOptional } from "@/contexts/MainTier1ExtrasContext";
import {
  SAM_TIER1_HEADER_ACTION_BTN_CLASS,
  SAM_TIER1_HEADER_ICON_GLYPH_CLASS,
  samTier1HeaderIconCluster,
} from "@/lib/ui/tier1-header-icon";
import { Share2 } from "lucide-react";
import { DibayHeaderShareButton } from "@/components/share/DibayHeaderShareButton";
import { AppBackButton } from "@/components/navigation/AppBackButton";
import { isCommunityHomeSurfacePath, isHomeSurfacePath } from "@/lib/layout/resolve-main-surface";
import type { FixedDestinationBackOptions } from "@/lib/navigation/fixed-destination-back";

function splitHref(href: string): { path: string; search: string } {
  const q = href.indexOf("?");
  return q === -1 ? { path: href, search: "" } : { path: href.slice(0, q), search: href.slice(q) };
}

/**
 * 같은 화면 판정 — 커뮤니티 허브 별칭(`/philife`·`/community`)끼리, HOME 별칭(`/`·`/home`)끼리.
 * (2026-11-09 앱 홈 분리로 `/`·`/home` 은 커뮤니티가 아닌 HOME 화면이다.)
 */
export const COMMUNITY_FIXED_BACK_OPTIONS: FixedDestinationBackOptions = {
  isSameDestination: (prev, target) => {
    const a = splitHref(prev);
    const b = splitHref(target);
    if (a.search !== b.search) return false;
    if (isCommunityHomeSurfacePath(a.path) && isCommunityHomeSurfacePath(b.path)) return true;
    return isHomeSurfacePath(a.path) && isHomeSurfacePath(b.path);
  },
};

/** ‹ 읽기 이름 — 목적지가 HOME 이면 「피드로」가 아니라 「뒤로가기」 */
export function backAriaKey(backHref: string): "nav_back" | "community_feed_back_aria" {
  return isHomeSurfacePath(splitHref(backHref).path) ? "nav_back" : "community_feed_back_aria";
}

type Props = {
  titleText: string;
  backHref: string;
  /**
   * Navigation API 가 없을 때만: 이 글의 진입 기록(같은 postId 출처)이 있으면 직전 기록 = 목적지로 본다.
   */
  hasEntryOriginForPost?: boolean;
  /** 글 공유 — 화면의 공유는 이 머리글 1곳 (Owner 2026-11-14 §N-3). 없으면 아이콘을 그리지 않는다 */
  onShare?: () => void;
};

/**
 * 글 읽기 머리줄 오른쪽 — [공유] + 피드 목록과 같은 `bottom_nav_community` 알림함.
 * 글 값이 오기 전(앱 셸 기본 머리줄 · `resolve-main-tier1` `trailingKind: "community-post"`)에도 같은 부품을 그린다 —
 * 공유는 글 값(사진·요약)이 있어야 열 수 있어 그동안 같은 자리·같은 모양의 누를 수 없는 그림만 둔다.
 * 예전에는 기본 머리줄이 알림만 그려 글이 붙는 순간 공유 아이콘이 새로 나타났다(실기 2026-12-06 Samsung).
 */
export function CommunityPostDetailHeaderTrailing({ onShare }: { onShare?: () => void }) {
  return (
    <div className={samTier1HeaderIconCluster}>
      {onShare ? (
        <DibayHeaderShareButton
          onClick={onShare}
          buttonClassName={SAM_TIER1_HEADER_ACTION_BTN_CLASS}
          glyphClassName={SAM_TIER1_HEADER_ICON_GLYPH_CLASS}
        />
      ) : (
        <span
          className={`${SAM_TIER1_HEADER_ACTION_BTN_CLASS} pointer-events-none`}
          aria-hidden
          data-dibay-header-share-pending=""
        >
          <Share2 className={SAM_TIER1_HEADER_ICON_GLYPH_CLASS} strokeWidth={2} aria-hidden />
        </span>
      )}
      <Tier1NotificationAnchor surface="bottom_nav_community" />
    </div>
  );
}

/**
 * 글을 볼 수 없는 화면(없음·삭제·비공개·차단·로그인 필요 — `CommunityPostAccessScreen`) 머리줄.
 * 앱 셸 기본 머리줄은 글이 붙을 것으로 보고 제목을 숨기고 공유 자리를 비워 두므로, 글이 끝내 안 붙는 이 화면에서는
 * 제목(라운지)을 보이게 하고 오른쪽은 알림만 둔다 — 누를 수 없는 공유 그림이 남지 않게.
 */
export function CommunityPostUnavailableHeader() {
  const setMainTier1Extras = useSetMainTier1ExtrasOptional();
  useLayoutEffect(() => {
    if (!setMainTier1Extras) return;
    setMainTier1Extras({
      tier1: {
        titleText: "tier1_community",
        showHubQuickActions: false,
        rightSlot: (
          <div className={samTier1HeaderIconCluster}>
            <Tier1NotificationAnchor surface="bottom_nav_community" />
          </div>
        ),
      },
    });
    return () => setMainTier1Extras(null);
  }, [setMainTier1Extras]);
  return null;
}

/**
 * 앱 셸 오류 화면(`app/(main)/error.tsx`)용 — 라운지 글 주소에서 글을 못 받아 오류 화면이 뜨면
 * 기본 머리줄의 숨긴 제목·공유 대기 그림이 남지 않게 `CommunityPostUnavailableHeader` 를 그린다. 다른 주소는 아무것도 안 그림.
 */
export function CommunityPostUnavailableHeaderOnPostPath() {
  const pathname = usePathname() ?? "";
  const isPostPath = resolveMainTier1Subpage(pathname.split("?")[0] ?? "")?.trailingKind === "community-post";
  return isPostPath ? <CommunityPostUnavailableHeader /> : null;
}

/** 상세 1단 — ‹(정확한 출처) · 제목은 화면 읽기만 · 오른쪽 `CommunityPostDetailHeaderTrailing` */
export function CommunityPostDetailHeader({ titleText, backHref, hasEntryOriginForPost = false, onShare }: Props) {
  const { t } = useI18n();
  const setMainTier1Extras = useSetMainTier1ExtrasOptional();

  const rightSlot = useMemo(() => <CommunityPostDetailHeaderTrailing onShare={onShare} />, [onShare]);

  /** FIXED 목적지(정확한 피드 출처) 유지 + settle 이동 (Q7: 상세→목록→상세 루프·목록 중복 없음) */
  const leftSlot = useMemo(
    () => (
      <AppBackButton
        preferHistoryBack={false}
        backHref={backHref}
        fixedBackHistory="settle"
        fixedBackOptions={{
          ...COMMUNITY_FIXED_BACK_OPTIONS,
          assumePreviousIsTarget: () => hasEntryOriginForPost,
        }}
        ariaLabel={t(backAriaKey(backHref))}
      />
    ),
    [backHref, hasEntryOriginForPost, t]
  );

  const srTitle = useMemo(
    () => <span className="sr-only">{titleText || t("community_community_label")}</span>,
    [titleText, t]
  );

  useLayoutEffect(() => {
    if (!setMainTier1Extras) return;
    setMainTier1Extras({
      tier1: {
        /**
         * 머리줄에 주제 글자를 쓰지 않는다 — 주제는 본문 맨 위 칩 1번 (레거시 · info-share-read-audit-2026-12-05 §5 R1).
         * 화면 읽기 이름만 남긴다.
         */
        title: srTitle,
        titleText: titleText || t("community_community_label"),
        backHref,
        preferHistoryBack: false,
        ariaLabel: t(backAriaKey(backHref)),
        showHubQuickActions: false,
        leftSlot,
        rightSlot,
      },
    });
    return () => setMainTier1Extras(null);
  }, [setMainTier1Extras, titleText, srTitle, backHref, leftSlot, rightSlot, t]);

  return null;
}
