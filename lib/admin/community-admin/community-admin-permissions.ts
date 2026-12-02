/**
 * 커뮤니티 Admin 권한 매핑 (설계 v2 §E-1-2) — 기존 권한 키 + 정보 공유 운영 키 `community`(5단계 D7).
 * 클라이언트·서버 공용 (상수만).
 */
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import type { MessageKey } from "@/lib/i18n/messages";

export type CommunityAdminArea =
  /** 게시글·댓글·카테고리·섹션·외부 글·공지·고정·모임·운영 설정·문의 */
  | "content"
  /** 신고 처리·경고·커뮤니티 활동 제한 */
  | "moderation"
  /** 상위노출 노출 중지·재개·종료·환급 */
  | "promotion"
  /** 포인트 지급·회수·충전·포인트 정책 */
  | "points"
  /** 조회 전용 화면 (작성자·기록·통계·상위노출 목록·보상 원장) */
  | "read"
  /** 모임 어드민 (설계 moim §8 · 권한 키 `moim`) — 커뮤니티 대시보드의 모임 지표 표시 판정 */
  | "moim";

/**
 * 정보 공유 5단계 D7 (설계 §4-4 D7 · §6 「커뮤니티 범위 권한」): `community`(정보 공유 운영) 키는 정보 공유 안 모든 영역을 연다.
 * 이 영역 판정(`requireCommunityAdmin`)을 쓰는 API 는 전부 정보 공유 대상만 다루므로 범위 검사가 따로 필요 없다.
 */
export const COMMUNITY_ADMIN_AREA_PERMISSIONS: Record<CommunityAdminArea, readonly AdminPermissionKey[]> = {
  content: ["boards", "community"],
  moderation: ["reports", "community"],
  promotion: ["ads", "community"],
  points: ["point", "community"],
  read: ["boards", "reports", "ads", "point", "community"],
  moim: ["moim", "community"],
};

/** 영역 이름 — 카탈로그 키 (화면에서 `t(key)`) */
export const COMMUNITY_ADMIN_AREA_LABEL_KEY: Record<CommunityAdminArea, MessageKey> = {
  content: "admin_community_area_content",
  moderation: "admin_community_area_moderation",
  promotion: "admin_community_area_promotion",
  points: "admin_community_area_points",
  read: "admin_community_area_read",
  moim: "admin_community_area_moim",
};

export function communityAreaAllowed(
  permissions: readonly AdminPermissionKey[] | null | undefined,
  area: CommunityAdminArea,
  isSuperAdmin = false
): boolean {
  if (isSuperAdmin) return true;
  const have = new Set(permissions ?? []);
  return COMMUNITY_ADMIN_AREA_PERMISSIONS[area].some((k) => have.has(k));
}
