"use client";

/**
 * 정보 공유 › 알림 범위판 (설계 v2 §5-2 · 시안 §4-9) — 공통 알림(`/admin/notifications`)과 같은 부품·같은 API.
 * - 받는 사람: 정보 공유 회원만 고르는 대상 종류가 서버에 없어(`CAMPAIGN_INPUT_TARGETS` = 전체·지정·활동·지역)
 *   서비스와 무관하게 맞는 「회원 지정」만 연다. 대상 계산 추가 = DB 승인 필요 (새로 만들지 않음).
 * - 보낸 알림: 캠페인에 서비스 구분 칸이 없어 거르지 못함 — 전체를 보이고 안내 한 줄.
 */
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import {
  AdminNotificationCampaignCreatePage,
  type AdminNotificationComposeScope,
} from "@/components/admin/notifications/AdminNotificationCampaignCreatePage";
import { AdminNotificationCampaignsPage } from "@/components/admin/notifications/AdminNotificationCampaignsPage";

export const COMMUNITY_NOTIFICATIONS_LIST_HREF = "/admin/community/notifications";
export const COMMUNITY_NOTIFICATION_TARGETS = ["selected_users"] as const;

function useCommunityComposeScope(): AdminNotificationComposeScope {
  const { t } = useI18n();
  return {
    allowedTargets: COMMUNITY_NOTIFICATION_TARGETS,
    targetNotice: t("admin_info_share_scope_notif_target_gap"),
    listHref: COMMUNITY_NOTIFICATIONS_LIST_HREF,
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
        notice: t("admin_info_share_scope_notif_sent_gap"),
        compose,
        detailHrefBase: COMMUNITY_NOTIFICATIONS_LIST_HREF,
        eventHrefBase: "/admin/community/events",
      }}
    />
  );
}
