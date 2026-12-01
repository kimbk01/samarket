"use client";

import { GuestLoginRequiredPanel } from "@/components/auth/GuestLoginRequiredPanel";

export function MypageCommunityActivityGuestPanel() {
  return (
    <GuestLoginRequiredPanel
      actionType="community_write"
      titleKey="auth_login_required_title"
      next="/mypage/community-activity"
      messageKey="route_community_activity_login_prompt"
      ctaKey="profile_guest_login_cta"
    />
  );
}
