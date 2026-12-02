import { redirect } from "next/navigation";
import { AdminReportListPage } from "@/components/admin/reports/AdminReportListPage";
import { tradeReportsRedirectHref } from "@/lib/admin/trade-admin/trade-report-scope";

interface PageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * 거래 신고(`?domain=trade`)는 거래 Admin 신고 화면이 처리한다 (거래 Admin 설계 v2 §B-3). 그 외는 통합 관찰 목록.
 * 넘길 때 나머지 주소 값(탭·기간·대상)은 그대로 둔다 (마켓 재감사 v2 R-5).
 */
export default async function AdminReportsPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const domain = Array.isArray(params.domain) ? params.domain[0] : params.domain;
  if (domain === "trade") redirect(tradeReportsRedirectHref(params));
  return <AdminReportListPage />;
}
