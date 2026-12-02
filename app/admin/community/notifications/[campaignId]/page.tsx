import { AdminNotificationCampaignDetailPage } from "@/components/admin/notifications/AdminNotificationCampaignDetailPage";

const SCOPE = {
  listHref: "/admin/community/notifications",
  eventHrefBase: "/admin/community/events",
  composeHref: "/admin/community/notifications/new",
} as const;

/** 정보 공유 › 알림 › 보낸 알림 상세 — 공통 알림 상세(`/admin/notifications/[campaignId]`) 범위판 (설계 v2 §5-1 · §5-2) */
export default function Page() {
  return <AdminNotificationCampaignDetailPage scope={SCOPE} />;
}
