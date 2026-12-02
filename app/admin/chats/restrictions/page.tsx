import { Suspense } from "react";
import { AdminChatRestrictionsPage } from "@/components/admin/chats/AdminChatRestrictionsPage";

/** telRING › 신고·제재 › 채팅 이용 제한 (Owner 2026-12-02 · 설계 §6-1·§6-3) — `sanctions.chat_ban` 목록·해제. */
export default function AdminChatsRestrictionsRoute() {
  return (
    <Suspense fallback={null}>
      <AdminChatRestrictionsPage />
    </Suspense>
  );
}
