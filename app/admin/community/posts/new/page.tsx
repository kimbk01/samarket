import { Suspense } from "react";
import { AdminCommunityPostCreateForm } from "./AdminCommunityPostCreateForm";

/** 정보 공유 › 게시글 › 글 쓰기 (설계 §4-3 C1 · §5-4 게시글 목록 머리 줄 「글 쓰기」) */
export default function AdminCommunityPostCreateRoute() {
  return (
    <Suspense fallback={null}>
      <AdminCommunityPostCreateForm />
    </Suspense>
  );
}
