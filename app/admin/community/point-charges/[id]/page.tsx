import { AdminPointChargeDetailPage } from "@/components/admin/points/AdminPointChargeDetailPage";

const SCOPE = {
  backHref: "/admin/community/point-charges",
  ledgerHrefPrefix: "/admin/community/points?userId=",
  // 정보 공유 5단계 B — 정보 공유 시트에서 시작한 충전만 보이고 처리 (서버 403 out_of_scope)
  serviceScope: "community",
} as const;

/** 정보 공유 › 포인트 › 충전 신청 상세 — 공통 포인트 충전 상세(`/admin/point-charges/[id]`) 범위판 (설계 v2 §5-1 · 시안 §4-10) */
export default async function AdminCommunityPointChargeDetailRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminPointChargeDetailPage requestId={id} scope={SCOPE} />;
}
