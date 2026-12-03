import { AdminPointChargeDetailPage } from "@/components/admin/points/AdminPointChargeDetailPage";

const SCOPE = {
  backHref: "/admin/trade/point-charges",
  ledgerHrefPrefix: "/admin/trade/points?userId=",
  // 어드민 감사 6단계 — 마켓 시트에서 시작한 충전만 보이고 처리 (서버 403 out_of_scope)
  serviceScope: "trade",
} as const;

/** 마켓 › 포인트 › 충전 신청 상세 — 공통 포인트 충전 상세 범위판 (정보 공유 범위판과 같은 부품) */
export default async function AdminTradePointChargeDetailRoute({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdminPointChargeDetailPage requestId={id} scope={SCOPE} />;
}
