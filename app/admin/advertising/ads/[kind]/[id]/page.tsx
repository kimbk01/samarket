import { notFound } from "next/navigation";
import { AdsConsoleDetailPage } from "@/components/admin/ads-console/AdsConsoleDetailPage";
import { isAdsConsoleKind } from "@/lib/admin/ads-console/types";

const ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/**
 * 광고·배너 › 전체 광고 › 광고 상세 — 모든 광고 같은 화면·같은 버튼 (설계 v3 §5 · 시안 8-3).
 * `?reportId=` = 제재 › 신고된 광고에서 온 신고 — 제재 종료 때 함께 보내 신고 처리 기록을 남긴다.
 */
export default async function AdminAdvertisingAdDetailRoute({
  params,
  searchParams,
}: {
  params: Promise<{ kind: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { kind, id } = await params;
  if (!isAdsConsoleKind(kind) || !ID_RE.test(id)) notFound();
  const raw = (await searchParams)?.reportId;
  const reportId = typeof raw === "string" && ID_RE.test(raw.trim()) ? raw.trim() : null;
  return <AdsConsoleDetailPage kind={kind} id={id} reportId={reportId} />;
}
