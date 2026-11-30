import { redirect } from "next/navigation";

/**
 * 옛 주소 「팝업 등록」 → 광고 등록 · 팝업 (광고 어드민 통합 · Owner 「권장안대로 승인」 2026-12-01 · impl-spec §2).
 * 같은 만들기 화면(`AdminAdsDirectPopupCreateView`)을 광고 등록이 그대로 쓴다. 이동 표 = `adsConsoleLegacyRedirectHref`.
 */
export default function LegacyAdsDirectPopupRedirectPage() {
  redirect("/admin/advertising/new/popup");
}
