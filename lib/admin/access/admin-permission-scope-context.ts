/**
 * 요청 범위 문맥 (정보 공유 5단계 D7) — 서버 전용.
 *
 * 광고 조치처럼 route 가 범위 검사를 한 뒤 기존 처리기(다른 route 함수·삭제 처리기)를 다시 부르는 경로는,
 * 안쪽 처리기가 스스로 `requireAdminPermission(key)` 를 한 번 더 부른다. 바깥 route 가 범위(scope=community)를
 * 확인하고 그 범위 검사로 대상을 걸렀다면, 이 문맥 안에서 부른 `requireAdminPermission` 도 `community` 키를 인정한다.
 * 문맥은 `runWithAdminPermissionScope` 콜백(과 그 비동기 이어짐) 안에서만 살아 있다 — 다른 요청에 새지 않는다.
 */
import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import type { AdminPermissionScope } from "@/lib/admin/access/admin-permission-scope";

const store = new AsyncLocalStorage<{ scope: AdminPermissionScope }>();

/** 범위가 있으면 그 문맥 안에서 실행, 없으면 그냥 실행 — 반드시 범위 검사를 같은 범위로 하는 경로만 감싼다 */
export function runWithAdminPermissionScope<T>(scope: AdminPermissionScope | string | null | undefined, fn: () => T): T {
  // 어드민 감사 6단계: 마켓·배달 범위(trade·delivery)는 권한 문맥을 만들지 않는다 — 안쪽 처리기는 원래 키(ads 등) 그대로
  return scope === "community" ? store.run({ scope }, fn) : fn();
}

export function currentAdminPermissionScope(): AdminPermissionScope | null {
  return store.getStore()?.scope ?? null;
}

/**
 * 범위 문맥 밖에서 실행 (어드민 재감사 v2 결정 1 「돈 = 재무 권한 하나」) — 돈 처리 가드는 바깥 route 가 범위판이어도
 * `community` 키를 인정하지 않는다. 이 콜백 안의 `requireAdminPermission` 은 원래 키만 본다.
 */
export function runWithoutAdminPermissionScope<T>(fn: () => T): T {
  return store.getStore() ? store.exit(fn) : fn();
}
