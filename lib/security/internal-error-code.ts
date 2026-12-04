/**
 * 내부 오류 원문(DB·Storage·예외) → 고정 오류 코드 — 원문은 서버 로그로만 (next/server 없는 lib 용).
 *
 * lib 함수가 결과 `{ error }` 에 DB 원문을 넣으면 그 결과를 응답에 그대로 싣는 route 가 원문을 내보낸다
 * (어드민 재감사 v2 §4-9 · 감사 D11 「lib 결과 경유 75곳」). lib 는 이 함수로 코드만 돌려준다.
 */
export function internalErrorLogMessage(err: unknown): string {
  if (err == null) return "";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  if (typeof err === "object" && "message" in err) {
    const m = (err as { message?: unknown }).message;
    return typeof m === "string" ? m : String(m ?? "");
  }
  return String(err);
}

/** 원문을 `console.error(logTag, code, 원문)` 으로 남기고 고정 코드를 돌려준다. */
export function internalErrorCode(code: string, logTag: string, err: unknown): string {
  console.error(logTag, code, internalErrorLogMessage(err));
  return code;
}

const BUSINESS_CODE_RE = /^[a-z][a-z0-9_]*$/;

/**
 * DB 함수(RPC)가 `RAISE EXCEPTION 'insufficient_balance'` 처럼 업무 코드를 올린 경우는 그 코드를 그대로,
 * 그 밖의 원문(DB 문장)은 로그로만 남기고 `fallbackCode` 를 돌려준다.
 */
export function dbErrorCode(fallbackCode: string, logTag: string, err: unknown): string {
  const msg = internalErrorLogMessage(err).trim();
  if (BUSINESS_CODE_RE.test(msg)) return msg;
  return internalErrorCode(fallbackCode, logTag, err);
}
