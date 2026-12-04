/**
 * 관리자 처리기 공통 틀 (어드민 재감사 v2 §4-8) — 서버 전용.
 *
 * 권한 확인보다 먼저 본문·주소를 검사해 400·403 을 돌려주면, 관리자가 아닌 요청도 입력 규칙·범위 판정 결과를 알 수 있다.
 * 키나 범위를 본문에서 읽어야 하는 처리기는 아래 순서로 쓴다:
 *   ① `const base = await requireAdminFirst(); if (!base.ok) return base.response;`   — 로그인·관리자·정지 확인 (DB 1회)
 *   ② 본문·주소 검사 (400)
 *   ③ `gateAdminActorPermission(base, key)` / `await gateAdminActorPermissionInScope(base, key, scope)` — 재조회 없이 키·범위 판정
 * 정적 검사 `lib/admin/__tests__/admin-guard-before-body.test.ts` 가 처리기 안에서 가드보다 먼저 응답을 돌려주면 실패한다.
 */
import "server-only";

export {
  requireAdminApiActor as requireAdminFirst,
  gateAdminActorPermission,
} from "@/lib/admin/require-admin-permission";
export { gateAdminActorPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
