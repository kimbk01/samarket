/**
 * 제재 종료 광고주 알림 — 기존 종료 함수에 알림이 없는 종류(DIPICK 배너·매장 홍보·사장님 팝업)만 여기서 보낸다.
 * 상위노출(거래·정보공유)·회원 피드 배너는 기존 종료 경로가 이미 광고주에게 알린다
 * (`notifyTradePromotionDecision` · `notifyCommunityPromotionEnded` · `notifyFeedAdMember` admin_ended).
 * 알림 실패는 종료를 되돌리지 않는다(로그만).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appendUserNotification } from "@/lib/notifications/append-user-notification";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { notifySafeT } from "@/lib/notifications/notify-safe-translate";
import { DELIVERY_AD_OWNER_ROUTES } from "@/lib/stores/advertising/delivery-ad-routes";
import { AD_SANCTION_REASON_LABEL_KEY, type AdSanctionReasonCode } from "@/lib/ads/sanctions/sanction-contract";

export async function safeNotifyOwnerAdSanctionEnd(
  sb: SupabaseClient,
  input: {
    ownerUserId: string | null | undefined;
    storeId: string | null | undefined;
    adKind: string;
    adId: string;
    reasonCode: AdSanctionReasonCode;
  }
): Promise<boolean> {
  try {
    const userId = String(input.ownerUserId ?? "").trim();
    if (!userId) return false;
    const language = await loadNotificationUserLanguage(sb, userId);
    const reason = notifySafeT(language, AD_SANCTION_REASON_LABEL_KEY[input.reasonCode]);
    const storeId = String(input.storeId ?? "").trim();
    await appendUserNotification(sb, {
      user_id: userId,
      notification_type: "system",
      // 사장님 업무 알림 — 마케팅 아님(광고 수신 동의·조용한 시간 대상 아님)
      push_kind: "notice",
      title: notifySafeT(language, "ads_sanction_notify_end_title"),
      body: notifySafeT(language, "ads_sanction_notify_end_body", { vars: { reason } }),
      link_url: DELIVERY_AD_OWNER_ROUTES.hub,
      dedupe_key: `ad_sanction_end:${input.adKind}:${input.adId}`,
      ref_id: input.adId,
      meta: {
        kind: "ad_sanction_end",
        ad_kind: input.adKind,
        ad_id: input.adId,
        reason_code: input.reasonCode,
        ...(storeId ? { store_id: storeId } : {}),
      },
    });
    return true;
  } catch (err) {
    console.error("[safeNotifyOwnerAdSanctionEnd]", input.adKind, input.adId, err);
    return false;
  }
}
