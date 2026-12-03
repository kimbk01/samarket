import { redirect } from "next/navigation";
import { chatRoomTypeListHref } from "@/lib/admin/chat-admin/chat-room-type-redirect";
import type { AdminPageSearchParamsPromise } from "@/lib/admin/admin-page-search-params";

/** 옛 주소 — 채팅방 목록 한 주소(`/admin/chats?type=general_direct`)로 이동 (telRING SSOT 2026-12-02). */
export default async function AdminChatsGeneralPage({
  searchParams,
}: {
  searchParams: AdminPageSearchParamsPromise;
}) {
  redirect(chatRoomTypeListHref("general_direct", await searchParams));
}
