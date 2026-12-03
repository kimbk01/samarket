import { notFound } from "next/navigation";
import { AdsConsoleDetailPage } from "@/components/admin/ads-console/AdsConsoleDetailPage";
import { isAdsConsoleKind } from "@/lib/admin/ads-console/types";

const ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/**
 * 배달·매장 › 광고·홍보 › 배달 광고 › 광고 상세 — 공통 광고 상세(`/admin/advertising/ads/[kind]/[id]`) 범위판 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식).
 * 같은 부품·같은 API, 배달 고정 — 배달 밖 광고면 안내와 목록 링크만 보인다. `?reportId=` 는 원본과 같이 받는다.
 */
export default async function AdminDeliveryAdDetailRoute({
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
  return <AdsConsoleDetailPage kind={kind} id={id} reportId={reportId} lockedDomain="delivery" />;
}
