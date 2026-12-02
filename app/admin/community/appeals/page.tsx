import { Suspense } from "react";
import { AdminCommunityAppealsPage } from "@/components/admin/community/appeals/AdminCommunityAppealsPage";

/** 이의신청 판정 (정보 공유 어드민 설계 §4-3 C10 · 시안 §4-3) */
export default function AdminCommunityAppealsRoute() {
  return (
    <Suspense fallback={null}>
      <AdminCommunityAppealsPage />
    </Suspense>
  );
}
