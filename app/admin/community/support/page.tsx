import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AdminCommunitySupportPage } from "@/components/admin/community/support/AdminCommunitySupportPage";

/**
 * 정보 공유 어드민 4단계 C10 — 옛 이의신청 주소(`?type=appeal`)는 이의신청 판정 화면 `/admin/community/appeals` 로 넘긴다.
 * 다른 문의 주소는 그대로 고객지원 범위판.
 */
export default async function AdminCommunitySupportRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const type = Array.isArray(sp.type) ? sp.type[0] : sp.type;
  if (String(type ?? "").trim().toLowerCase() === "appeal") redirect("/admin/community/appeals");
  return (
    <Suspense fallback={null}>
      <AdminCommunitySupportPage />
    </Suspense>
  );
}
