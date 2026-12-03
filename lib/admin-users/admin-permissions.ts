/**
 * 운영 분석 기준 관리자 권한 라벨·그룹
 * - 실질 운영 / 광고·노출 / 포인트 / 운영 설정 / 관리·보고 / 개발·시스템
 */

import type { AdminRole } from "@/lib/admin-menu-config";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";

export {
  getPermissionLabel,
  getPermissionDescription,
  ADMIN_PERMISSION_GROUPS,
  adminPermissionGroupLabel,
} from "@/lib/admin-users/admin-permissions-label-i18n";

/** 역할별 기본 권한 (한 번에 적용용) */
export const DEFAULT_PERMISSIONS_BY_ROLE: Record<AdminRole, AdminPermissionKey[]> = {
  operator: [
    "users",
    "users_edit_membership",
    "regions",
    "products",
    "product_edit",
    "boards",
    "post_write",
    "comment_write",
    "business",
    "jobs",
    "real_estate",
    "used_car",
    "chats",
    "reviews",
    "reports",
    // RS-04: 고객지원 케이스 — 기존 운영자 접근 유지를 위해 전 역할 기본 포함
    "support",
    // 모임 어드민 (설계 moim §5.1·§8, M5 2026-11-12) — 조회·수정·제재 한 키. 삭제·복구는 최고관리자만(API 판정)
    "moim",
    // Owner 결정 (커뮤니티 Admin PR #86): 모든 활성 운영자에게 홍보(노출 중지·종료·환급) 권한.
    // 금전 처리 규칙(사유·귀책·환급 RPC·감사)은 그대로 적용된다.
    "ads",
  ],
  manager: [
    "users",
    "users_edit_membership",
    "regions",
    "products",
    "product_edit",
    "boards",
    "post_write",
    "comment_write",
    "business",
    "jobs",
    "real_estate",
    "used_car",
    "chats",
    "reviews",
    "reports",
    // RS-04: 고객지원 케이스 — 기존 운영자 접근 유지를 위해 전 역할 기본 포함
    "support",
    // 모임 어드민 (설계 moim §5.1·§8, M5 2026-11-12) — 조회·수정·제재 한 키. 삭제·복구는 최고관리자만(API 판정)
    "moim",
    "ads",
    "point",
    // 어드민 감사 2단계 PM1 (2026-12-03): 재무 — 돈이 오가는 처리
    "finance",
    "settings",
    "manage",
  ],
  master: [
    "users",
    "users_edit_membership",
    "regions",
    "products",
    "product_edit",
    "boards",
    "post_write",
    "comment_write",
    "business",
    "jobs",
    "real_estate",
    "used_car",
    "chats",
    "reviews",
    "reports",
    // RS-04: 고객지원 케이스 — 기존 운영자 접근 유지를 위해 전 역할 기본 포함
    "support",
    // 모임 어드민 (설계 moim §5.1·§8, M5 2026-11-12) — 조회·수정·제재 한 키. 삭제·복구는 최고관리자만(API 판정)
    "moim",
    "ads",
    "point",
    "finance",
    "settings",
    "manage",
    "dev",
    "create_admin",
  ],
};
