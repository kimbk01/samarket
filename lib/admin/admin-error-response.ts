/**
 * 어드민 API 오류 응답 — 단일 정의 (어드민 재감사 v2 §4-9 · 감사 D11 「오류 원문 응답 130곳」).
 *
 * 응답 본문은 `{ ok: false, error: <코드>, errorKey: <문구 키> }` 로 고정한다.
 * 원문(`cause` — DB·Storage·예외)은 서버 로그(`console.error`)로만 남기고 응답에 싣지 않는다.
 * `code` 가 코드 모양(`snake_case`)이 아니면(원문이 잘못 넘어온 경우) `internal_error` 로 바꿔 보낸다.
 * 재발 방지: `lib/admin/__tests__/admin-api-error-leak-ratchet.test.ts` (어드민 route 응답 원문 0곳).
 */
import { NextResponse } from "next/server";
import { adminErrorKey } from "@/lib/admin/ui/admin-error-message";
import { isApiErrorCode } from "@/lib/i18n/api-error-text";
import { internalErrorLogMessage } from "@/lib/security/internal-error-code";

export type AdminErrorResponseOptions = {
  /** 서버 로그 머리표 */
  logTag?: string;
  /** 응답에 함께 실을 값 (원문 금지 — 숫자·고정 코드·목록 등) */
  extra?: Record<string, unknown>;
};

export function adminErrorResponse(
  code: string | null | undefined,
  status = 500,
  cause?: unknown,
  options: AdminErrorResponseOptions = {}
): NextResponse {
  const raw = String(code ?? "").trim();
  const safe = isApiErrorCode(raw) ? raw : "internal_error";
  if (cause !== undefined || safe !== raw) {
    console.error(options.logTag ?? "[admin-api]", safe, internalErrorLogMessage(cause !== undefined ? cause : raw));
  }
  return NextResponse.json(
    { ...(options.extra ?? {}), ok: false, error: safe, errorKey: adminErrorKey(safe) },
    { status }
  );
}
