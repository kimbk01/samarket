import { Suspense } from "react";
import { redirect } from "next/navigation";
import { AdminCommunitySupportPage } from "@/components/admin/community/support/AdminCommunitySupportPage";
import { communityAppealsRedirectHref } from "@/components/admin/community/appeals/community-appeal-types";

/**
 * 정보 공유 어드민 4단계 C10 — 옛 이의신청 주소(`?type=appeal`)는 이의신청 판정 화면 `/admin/community/appeals` 로 넘긴다.
 * 다른 문의 주소는 그대로 고객지원 범위판.
 * 넘길 때 조건 유지(재감사 낮음 9) — `communityAppealsRedirectHref`.
 */
export default async function AdminCommunitySupportRoute({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const one = (k: string) => {
    const v = sp[k];
    return String((Array.isArray(v) ? v[0] : v) ?? "").trim();
  };
  if (one("type").toLowerCase() === "appeal") redirect(communityAppealsRedirectHref(one));
  return (
    <Suspense fallback={null}>
      <AdminCommunitySupportPage />
    </Suspense>
  );
}
