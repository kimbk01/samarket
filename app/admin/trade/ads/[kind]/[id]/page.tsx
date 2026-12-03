import { notFound } from "next/navigation";
import { AdsConsoleDetailPage } from "@/components/admin/ads-console/AdsConsoleDetailPage";
import { isAdsConsoleKind } from "@/lib/admin/ads-console/types";

const ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/**
 * 마켓 › 광고·홍보 › 광고 상세 — 공통 광고 상세(`/admin/advertising/ads/[kind]/[id]`) 범위판 (어드민 감사 6단계 G11 · 정보 공유 범위판과 같은 방식).
 * 같은 부품·같은 API, 마켓 고정 — 마켓 밖 광고면 안내와 목록 링크만 보인다. `?reportId=` 는 원본과 같이 받는다.
 */
export default async function AdminTradeAdDetailRoute({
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
  return <AdsConsoleDetailPage kind={kind} id={id} reportId={reportId} lockedDomain="trade" />;
}
