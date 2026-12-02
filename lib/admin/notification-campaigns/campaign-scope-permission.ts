/**
 * 알림 캠페인 범위 권한 (정보 공유 5단계 D7 · 설계 §4-4 D7) — 서버 전용.
 * 정보 공유 › 알림 보내기에서 만든 알림(`admin_notification_campaigns.service_domain = 'community'`)은
 * 발송 키(`manage`) 대신 `community`(정보 공유 운영) 키로도 다룬다. 범위 = 캠페인 행 자신의 서비스 구분이라
 * 범위 밖(공통 알림)에는 `community` 키가 닿지 않는다. 못 읽으면 null(범위 없음 → 원래 키만).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseCampaignServiceDomain } from "@/lib/admin/notification-campaigns/campaign-service-domain";
import type { AdminPermissionScope } from "@/lib/admin/access/admin-permission-scope";

export async function loadCampaignPermissionScope(
  sb: SupabaseClient | null,
  campaignId: string
): Promise<AdminPermissionScope | null> {
  if (!sb || !campaignId) return null;
  const { data, error } = await sb
    .from("admin_notification_campaigns")
    .select("service_domain")
    .eq("id", campaignId)
    .maybeSingle();
  if (error || !data) return null;
  return parseCampaignServiceDomain((data as { service_domain?: unknown }).service_domain) === "community"
    ? "community"
    : null;
}
