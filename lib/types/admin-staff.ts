/**
 * 관리자(스태프) 타입 — 회원관리 화면에서 회원과 분리하여 관리
 * 운영 분석 기준 권한 키로 세분화 권한 부여
 */

import type { AdminRole } from "@/lib/admin-menu-config";

/** 운영 메뉴 기준 권한 키 (실질운영·광고·포인트·설정·관리/보고·개발) */
export type AdminPermissionKey =
  | "users"        // 회원관리
  | "users_edit_membership" // 회원 구분·전화인증 수정 (DB 반영)
  | "regions"      // 지역관리
  | "products"    // 중고거래(상품/카테고리/가격제안/찜/거래상태)
  | "boards"      // 커뮤니티(게시판/카테고리/인기글/공지)
  | "post_write"   // 글쓰기(게시글 작성·수정·삭제)
  | "comment_write" // 댓글쓰기(댓글 작성·삭제)
  | "product_edit" // 상품 등록·수정·삭제
  | "business"    // 매장 (배달관련)
  | "jobs"        // 알바
  | "real_estate" // 부동산
  | "used_car"    // 중고차
  | "chats"       // 채팅관리
  | "reviews"     // 리뷰관리
  | "reports"     // 신고/제재관리
  | "support"     // 고객지원 (문의·지원 케이스 조회·처리 — RS-04)
  | "moim"        // 모임(커뮤니티 모임) 조회·수정·제재 — 모임 삭제·복구·콘텐츠 삭제는 최고관리자만 (설계 moim §5.1·§8)
  | "community"   // 정보 공유 운영 — /admin/community/** 전부(공통 기능 범위판 포함) · 서버가 범위(scope=community)를 확인할 때만 (정보 공유 5단계 D7)
  | "ads"         // 광고/노출
  | "point"       // 포인트 운영
  | "finance"     // 재무 — 돈이 오가는 처리(상품권 지급·캐시 충전 승인·환불 승인 등). 예전 `point` 키도 인정 (어드민 감사 2단계 PM1 · 2026-12-03)
  | "settings"    // 운영 설정
  | "manage"      // 관리/보고
  | "dev"         // 개발/시스템
  | "create_admin"; // 관리자 수동 생성 (최고 관리자 전용)

/** Canonical permission payload keys — Live jsonb string array authority. */
export const ADMIN_PERMISSION_KEYS = [
  "users",
  "users_edit_membership",
  "regions",
  "products",
  "boards",
  "post_write",
  "comment_write",
  "product_edit",
  "business",
  "jobs",
  "real_estate",
  "used_car",
  "chats",
  "reviews",
  "reports",
  "support",
  "moim",
  "community",
  "ads",
  "point",
  "finance",
  "settings",
  "manage",
  "dev",
  "create_admin",
] as const satisfies readonly AdminPermissionKey[];

export const ADMIN_PERMISSION_KEY_SET: ReadonlySet<string> = new Set(ADMIN_PERMISSION_KEYS);

export interface AdminStaff {
  id: string;
  /** 로그인 아이디(이메일 또는 username) */
  loginId: string;
  displayName: string;
  /** 역할: master만 관리자 생성 가능 */
  role: AdminRole;
  /** admin_memberships.admin_tier */
  adminTier?: string | null;
  /** 세부 권한 (비어 있으면 역할 기본 권한 사용) */
  permissions: AdminPermissionKey[];
  /** admin_memberships.status */
  status?: string;
  createdAt: string;
  createdBy?: string;
  lastLoginAt?: string;
  /** 비활성화 시 로그인 불가 */
  disabled?: boolean;
}

export type CreateAdminInput = {
  /** 신규 스태프 계정 생성 시 필수. 기존 회원 승격 시에는 생략. */
  loginId?: string;
  password?: string;
  displayName?: string;
  role: AdminRole;
  permissions: AdminPermissionKey[];
  /** 기존 일반 회원에게 관리자 membership 부여 */
  userId?: string;
};
