"use client";

/**
 * 정보 공유 › 알림 범위판 (설계 v2 §5-2 · §5-3 S12 · 시안 §4-9) — 공통 알림(`/admin/notifications`)과 같은 부품·같은 API.
 * - 받는 사람: 정보 공유 회원 전체 · 최근 30일 글·댓글 작성자 · 회원 지정 (고정 — 공통 대상은 열지 않음).
 *   「이 글 작성자」 = 글을 고르면 서버가 그 글 작성자 1명을 회원 지정으로 저장(게시글 상세 「작성자에게 알림」은 `?postId=` 로 미리 고름).
 *   서버도 같은 범위로 검사.
 * - 보낸 알림: 이 범위판에서 만든 알림(`service_domain = 'community'`)만 보인다. 예전 알림은 공통 목록에서 본다.
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  AdminNotificationCampaignCreatePage,
  type AdminNotificationComposeScope,
} from "@/components/admin/notifications/AdminNotificationCampaignCreatePage";
import { AdminNotificationCampaignsPage } from "@/components/admin/notifications/AdminNotificationCampaignsPage";
import { COMMUNITY_SCOPE_CAMPAIGN_TARGETS } from "@/lib/admin/notification-campaigns/campaign-service-domain";
import { COMMUNITY_NOTIFICATIONS_LIST_HREF } from "@/lib/admin-community/community-notification-links";

export {
  COMMUNITY_NOTIFICATIONS_COMPOSE_HREF,
  COMMUNITY_NOTIFICATIONS_LIST_HREF,
  communityNotifyMemberHref,
} from "@/lib/admin-community/community-notification-links";
/** 화면 선택지 — 시안 §4-9 순서: 정보 공유 회원 전체 · 최근 30일 · 회원 지정 · 이 글 작성자(저장은 회원 지정) */
export const COMMUNITY_NOTIFICATION_TARGETS = [...COMMUNITY_SCOPE_CAMPAIGN_TARGETS, "post_author"] as const;

function useCommunityComposeScope(): AdminNotificationComposeScope {
  const { t } = useI18n();
  return {
    allowedTargets: COMMUNITY_NOTIFICATION_TARGETS,
    targetNotice: t("admin_info_share_scope_n_target_notice"),
    listHref: COMMUNITY_NOTIFICATIONS_LIST_HREF,
    serviceDomain: "community",
  };
}

/** `/admin/community/notifications/new` — 알림 보내기 */
export function CommunityNotificationComposePage() {
  const compose = useCommunityComposeScope();
  return <AdminNotificationCampaignCreatePage scope={compose} />;
}

/** `/admin/community/notifications` — 보낸 알림 */
export function CommunityNotificationSentPage() {
  const { t } = useI18n();
  const compose = useCommunityComposeScope();
  return (
    <AdminNotificationCampaignsPage
      scope={{
        notice: t("admin_info_share_scope_n_sent_notice"),
        compose,
        detailHrefBase: COMMUNITY_NOTIFICATIONS_LIST_HREF,
        eventHrefBase: "/admin/community/events",
      }}
    />
  );
}
