import { AdminPlatformEventEditorClient } from "@/components/admin/platform-events/AdminPlatformEventEditorClient";

/** 정보 공유 › 광고 › 이벤트 만들기 — 공통 이벤트 만들기(`/admin/platform-events/new`) 범위판 (설계 v2 §5-1) */
export default function AdminCommunityEventNewPage() {
  return <AdminPlatformEventEditorClient eventId={null} lockedDomain="community" />;
}
