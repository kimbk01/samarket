import { ADMIN_GUIDE_CHAT_MD } from "@/lib/admin-docs/admin-guide-chat";

/**
 * 감사 v3 (2026-12-02): 게시판 사용 설명서(/admin/docs/board — 파일이 없어 늘 깨지던 화면)는 코드 삭제 → 채팅 설명서 하나.
 */
export type AdminGuideId = "chat";

/** 관리자 사용 설명서 마크다운 — 번들 포함 보장을 위해 모듈 문자열 (docs/*.md 는 서버리스 추적 대상이 아님). */
export function readAdminGuideMd(id: AdminGuideId): string {
  void id;
  return ADMIN_GUIDE_CHAT_MD;
}
