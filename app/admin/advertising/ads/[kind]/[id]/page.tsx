import { notFound } from "next/navigation";
import { AdsConsoleDetailPage } from "@/components/admin/ads-console/AdsConsoleDetailPage";
import { isAdsConsoleKind } from "@/lib/admin/ads-console/types";

/** 광고·배너 › 전체 광고 › 광고 상세 — 모든 광고 같은 화면·같은 버튼 (설계 v3 §5 · 시안 8-3) */
export default async function AdminAdvertisingAdDetailRoute({
  params,
}: {
  params: Promise<{ kind: string; id: string }>;
}) {
  const { kind, id } = await params;
  if (!isAdsConsoleKind(kind) || !/^[0-9A-Za-z_-]{1,80}$/.test(id)) notFound();
  return <AdsConsoleDetailPage kind={kind} id={id} />;
}
