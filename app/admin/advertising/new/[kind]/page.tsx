import { notFound } from "next/navigation";
import { AdsConsoleNewKindView } from "@/components/admin/ads-console/new/AdsConsoleNewKindView";
import { isAdsNewKind } from "@/lib/admin/ads-console/c2/new-kinds";

/** 광고·배너 › 광고 등록 › 종류 (설계 plan.html v3 §4) — 기존 만들기 화면을 같은 머리·단계로 */
export default async function AdminAdvertisingNewKindPage({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  if (!isAdsNewKind(kind)) notFound();
  return <AdsConsoleNewKindView kind={kind} />;
}
