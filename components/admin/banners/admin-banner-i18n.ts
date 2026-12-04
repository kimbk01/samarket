import type { MessageKey } from "@/lib/i18n/messages";
import type { BannerPlacement, BannerStatus } from "@/lib/types/admin-banner";

export const ADMIN_BANNER_STATUS_KEYS: Record<BannerStatus, MessageKey> = {
  draft: "admin_banners_status_draft",
  active: "admin_banners_status_active",
  paused: "admin_banners_status_paused",
  expired: "admin_banners_status_expired",
  hidden: "admin_banners_status_hidden",
};

export const ADMIN_BANNER_PLACEMENT_KEYS: Record<BannerPlacement, MessageKey> = {
  mypage_top: "admin_banners_placement_mypage_top",
};
