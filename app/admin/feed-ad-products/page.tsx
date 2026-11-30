import { redirect } from "next/navigation";

/**
 * 옛 주소 「피드 상품」 → 상품·가격 (광고 어드민 통합 · Owner 「권장안대로 승인」 2026-12-01 · impl-spec §2).
 * 이동 표 = `adsConsoleLegacyRedirectHref`.
 */
export default function LegacyFeedAdProductsRedirectPage() {
  redirect("/admin/advertising/products");
}
