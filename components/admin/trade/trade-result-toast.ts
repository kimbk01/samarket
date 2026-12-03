/**
 * 어드민 감사 7단계 2부 S5 — 마켓 화면 조치 결과(`CommunityBanner`)를 공용 토스트 하나로 띄운다.
 * 성공 = 성공 토스트(3초) · 경고 = 안내 토스트 · 오류 = 오류 토스트(닫을 때까지). 덧붙은 경고 문구(extra)는 한 줄로 이어 붙인다.
 */
import type { AdminToastApi } from "@/components/admin/ui/AdminToastHost";
import type { CommunityBanner } from "@/components/admin/community/reports/community-report-admin-shared";

export function toastCommunityBanner(toast: AdminToastApi, banner: CommunityBanner): void {
  if (!banner) return;
  const text = [banner.text, ...(banner.extra ?? [])].filter((x) => x && x.trim()).join(" · ");
  if (banner.tone === "error") toast.error(text);
  else if (banner.tone === "warning") toast.info(text);
  else toast.success(text);
}
