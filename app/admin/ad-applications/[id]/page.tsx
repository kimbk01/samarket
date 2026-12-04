import { redirect } from "next/navigation";
import { adsConsoleLegacyRedirectHref } from "@/lib/admin/ads-console/legacy-redirects";

export const dynamic = "force-dynamic";

/**
 * 옛 주소 「옛 도메인 신청 상세」 → 광고·배너 승인 대기 (광고 어드민 통합 · Owner 「권장안대로 승인」 2026-12-01).
 * 목록(`/admin/ad-applications`)은 12-01 에 이미 같은 곳으로 옮겼고, 이 상세만 남아 어디서도 링크하지 않았다(재감사 v2 §7).
 * 이 화면이 다루던 `post_ads` 는 운영 0행이고 회원 신청 화면도 없다(2026-12-05 운영 DB 조회) — 목록과 같은 곳으로 보낸다.
 */
export default async function LegacyAdApplicationDetailRedirectPage() {
  redirect(adsConsoleLegacyRedirectHref("/admin/ad-applications", {}));
}
