/**
 * DIPICK 유료 연장 정책 켜짐 여부 — 광고 콘솔 판정 표(`paidExtensionEnabled`)용 (광고 감사 2026-12-01).
 * 읽기 실패 = null(모름) → 버튼은 켜 두고 서버 조치·DB 함수가 다시 거절한다.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DELIVERY_AD_EXTENSION_POLICY_TABLE } from "@/lib/stores/advertising/delivery-ad-commercial-contract";

export async function loadDeliveryAdPaidExtensionEnabled(sb: SupabaseClient): Promise<boolean | null> {
  const { data, error } = await sb.from(DELIVERY_AD_EXTENSION_POLICY_TABLE).select("extension_enabled").limit(1).maybeSingle();
  if (error) return null;
  return (data as { extension_enabled?: boolean } | null)?.extension_enabled === true;
}
