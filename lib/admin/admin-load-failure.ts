/**
 * 관리자 화면 조회·저장 실패 → 화면에 넘길 오류 코드 (R6 화면 상태 4종).
 * 서버가 돌려준 `error` 가 코드 형식(snake_case)이 아니면(DB·예외 원문) 대체 코드로 바꾼다 — 원문 노출 금지.
 */

export type AdminLoadFailure = { code: string; httpStatus?: number };

const ADMIN_ERROR_CODE_RE = /^[a-z][a-z0-9_]{1,63}$/;

export function adminSafeErrorCode(raw: unknown, fallback = "load_failed"): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  return ADMIN_ERROR_CODE_RE.test(s) ? s : fallback;
}
