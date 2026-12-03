/**
 * 관리자 권한 키 판정 단일 정의 — 어드민 감사 2단계 PM1 (docs/audit/admin-full-audit-2026-12-03.md §5-2 · Owner 「2단계 시작」 2026-12-03).
 *
 * 예전에는 같은 규칙(`users` 가 `users_edit_membership` 포함)이 서버·화면·처리 대기 등 5곳에 복사돼 있었다. 이 파일 하나로 모은다.
 *
 * 새 키와 예전 키 인정 (운영 DB 권한 행을 바꾸지 않고도 오늘 하던 일은 그대로):
 * - `finance`(재무 — 돈이 나가거나 들어오는 처리): 예전 `point`(포인트 운영) 키를 가진 관리자도 인정.
 *   운영 DB(2026-12-03): 운영자 3명 중 `point` 2명 → 재무 처리 가능, 1명 → 상품권 지급·캐시 충전 승인 등 불가(결정 12).
 * 거래(마켓)는 Owner 결정 O-2(활성 관리자 전원 같은 권한)를 유지한다 — 마켓 전용 키를 두지 않는다.
 * Client-safe (서버 모듈 import 없음).
 */
import type { AdminPermissionKey } from "@/lib/types/admin-staff";

/** 키 → 그 키를 대신 인정하는 예전 키 */
export const ADMIN_PERMISSION_IMPLIED_BY: Readonly<Partial<Record<AdminPermissionKey, readonly AdminPermissionKey[]>>> = {
  users_edit_membership: ["users"],
  finance: ["point"],
};

export function adminPermissionKeyAllowed(
  permissions: readonly string[] | null | undefined,
  key: AdminPermissionKey
): boolean {
  const perms = permissions ?? [];
  if (perms.includes(key)) return true;
  const implied = ADMIN_PERMISSION_IMPLIED_BY[key];
  return Boolean(implied?.some((k) => perms.includes(k)));
}
