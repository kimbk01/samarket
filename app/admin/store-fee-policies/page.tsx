import { redirect } from "next/navigation";
import { AdminStoreFeePoliciesPage } from "@/components/admin/stores/AdminStoreFeePoliciesPage";

/** 옛 「감면」 탭 주소(`?tab=relief`)는 단독 메뉴 「수수료 무료·감면」으로 이동 (DIPICK 어드민 감사 v2 §9) */
export default async function AdminStoreFeePoliciesRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  if (sp.tab === "relief") redirect("/admin/store-fee-reliefs");
  return <AdminStoreFeePoliciesPage />;
}
