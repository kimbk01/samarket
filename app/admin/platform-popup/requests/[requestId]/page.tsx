import { redirect } from "next/navigation";
import { adsConsoleLegacyEditRedirectHref } from "@/lib/admin/ads-console/legacy-edit-redirect-server";

export const dynamic = "force-dynamic";

/**
 * 옛 편집 화면 → 광고 상세 수정 모드 (광고 설계 v4 7-19 · Owner 「권장안대로 승인」 2026-12-01).
 * 수정은 광고·배너 › 광고 상세 한 곳 — 종류·id 는 원장에서 실제 행으로 고른다.
 */
export default async function LegacyAdEditRedirectPage({ params }: { params: Promise<{ requestId: string }> }) {
  const { requestId } = await params;
  redirect(await adsConsoleLegacyEditRedirectHref("/admin/platform-popup/requests/[requestId]", requestId));
}
