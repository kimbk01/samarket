import { redirect } from "next/navigation";

/**
 * 옛 주소 「라운지 배너 자리」 → 자리·순서 (광고 어드민 통합 · Owner 「권장안대로 승인」 2026-12-01 · impl-spec §2).
 * 같은 화면 부품(`AdminLoungeAdSlotsPage`)을 자리·순서가 그대로 쓴다. 이동 표 = `adsConsoleLegacyRedirectHref`.
 */
export default function LegacyLoungeSlotsRedirectPage() {
  redirect("/admin/advertising/placements");
}
