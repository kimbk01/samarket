import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";

/**
 * 이전 거래 광고(신규 신청 중단·운영 0건) → 광고·배너 › 전체 광고 · 상위노출 · 마켓 (거래 Admin 설계 v2 §B-3 · D-23).
 * 마켓 재감사 v2 X-2: 옛 `/admin/trade/promotions` 를 한 번 더 거치지 않고 최종 주소로 바로 보낸다 (같은 변환 함수).
 */
export default function AdminTradePostAdsRedirect() {
  redirect(adsConsoleLegacyRedirectHref("/admin/trade/promotions", {}));
}
