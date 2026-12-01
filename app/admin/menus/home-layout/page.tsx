import { AdminHomeLayoutPage } from "@/components/admin/home/AdminHomeLayoutPage";
import { AdsConsoleEditorNotice } from "@/components/admin/ads-console/AdsConsoleEditorNotice";

/**
 * 앱 홈 구성 — 칸 순서·보이기·서비스 입구·바로가기·주제판 (설계안 v11 §7).
 * 홈 배너 등록·수정·순서·삭제는 광고·배너 (광고 설계 v4 3-9 · 7-19) — 맨 위 안내 링크. 광고 아닌 설정은 이 화면 그대로.
 */
export default function AdminMenusHomeLayoutRoute() {
  return (
    <div className="space-y-3">
      <AdsConsoleEditorNotice screen="home_layout" />
      <AdminHomeLayoutPage />
    </div>
  );
}
