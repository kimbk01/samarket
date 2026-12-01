import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { getOptionalAuthenticatedUserId, requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { requirePhoneVerified, validateActiveSession } from "@/lib/auth/server-guards";
import { isProductWriteDeniedMemberAccount, MEMBER_ACCOUNT_WRITE_DENIED_MESSAGE } from "@/lib/auth/member-account-state";
import { requireSignupCompleteForUser } from "@/lib/auth/require-signup-complete-api";
import { assertCommunityWriteAllowed } from "@/lib/community/community-write-restriction";
import { enforceRateLimit, getRateLimitKey } from "@/lib/http/api-route";
import { getSupabaseServer, type SupabaseServer } from "@/lib/chat/supabase-server";
import { isUuidString } from "@/lib/shared/uuid-string";

/**
 * 모임 API 공통 관문 — 로그인·세션·쓰기 제한·약관·(필요 시)전화 인증·요청 수 제한.
 * 권한(역할) 판정은 DB RPC 가 한다. 이 관문은 「누가 요청했는가」만 확정한다.
 */

export type MoimWriteKind = "post" | "comment" | "report" | "none";

export type MoimGuardOk = { ok: true; userId: string; sb: SupabaseServer };
export type MoimGuardFail = { ok: false; response: NextResponse };

export async function guardMoimWrite(
  req: NextRequest,
  /** consentExempt: 약관 동의 전에도 허용(나가기·신청 취소·신고·내 글 삭제 — member-consent-mutation-policy 와 같은 목록) */
  opts: { rateKey: string; limit?: number; writeKind?: MoimWriteKind; phone?: boolean; consentExempt?: boolean }
): Promise<MoimGuardOk | MoimGuardFail> {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth;
  const session = await validateActiveSession(auth.userId);
  if (!session.ok) return { ok: false, response: session.response };
  if (isProductWriteDeniedMemberAccount(session.profile)) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: MEMBER_ACCOUNT_WRITE_DENIED_MESSAGE, code: "member_activity_restricted" },
        { status: 403 }
      ),
    };
  }
  const kind = opts.writeKind ?? "post";
  if (kind !== "none") {
    /** 설계 P1 「조회 실패 시 거부」 — 모임만 실패 시 거부 (감사 B5) */
    const restricted = await assertCommunityWriteAllowed(auth.userId, kind, { failClosed: true });
    if (restricted) return { ok: false, response: restricted };
  }
  if (opts.phone) {
    const phone = await requirePhoneVerified(auth.userId);
    if (!phone.ok) return { ok: false, response: phone.response };
  }
  const rl = await enforceRateLimit({
    key: `moim:${opts.rateKey}:${getRateLimitKey(req, auth.userId)}`,
    limit: opts.limit ?? 30,
    windowMs: 60_000,
    code: "moim_rate_limited",
  });
  if (!rl.ok) return { ok: false, response: rl.response };
  const sb = getSupabaseServer();
  if (!opts.consentExempt) {
    const terms = await requireSignupCompleteForUser(sb, auth.userId);
    if (!terms.ok) return { ok: false, response: terms.response };
  }
  return { ok: true, userId: auth.userId, sb };
}

/**
 * 수락 분기 전용 추가 검사 (R1 A-09) — 초대 수락·위임 수락은 가입 버튼과 같은 이용 제한·휴대폰 확인을 거친다.
 * 거절은 검사하지 않는다(라우트는 body 를 읽은 뒤 수락일 때만 부른다).
 */
export async function guardMoimAcceptGate(userId: string): Promise<NextResponse | null> {
  const restricted = await assertCommunityWriteAllowed(userId, "post", { failClosed: true });
  if (restricted) return restricted;
  const phone = await requirePhoneVerified(userId);
  if (!phone.ok) return phone.response;
  return null;
}

/**
 * 읽기 — 기본 로그인 필수.
 * `allowGuest: true` = 비회원 읽기 허용 — 초대 링크 해석(`/api/moim/invite/[token]`) 과, 비회원 둘러보기 계약
 * (Owner 2026-12-01 「권장안으로 진행」 — 11-14 G-7·R5 B6 「초대 화면만」을 대체)의 GET 6개:
 * 모임 목록(`/api/moim`, 비회원 = 전체 지역) · 카테고리 · 모임 소개(`/api/moim/[id]`) · 모임 글 목록·글·댓글.
 * 보이는 범위는 로그인한 비멤버와 같다(공개 글만 · 비멤버 댓글 없음 · 게시판·멤버 정보 없음 — 조회 함수가 판정).
 */
export async function guardMoimRead(
  req: NextRequest,
  opts: { rateKey: string; limit?: number; allowGuest?: true }
): Promise<{ ok: true; userId: string | null; sb: SupabaseServer } | MoimGuardFail> {
  const userId = await getOptionalAuthenticatedUserId();
  if (!opts.allowGuest && !userId) {
    return { ok: false, response: NextResponse.json({ ok: false, error: "auth_required" }, { status: 401 }) };
  }
  const rl = await enforceRateLimit({
    key: `moim:${opts.rateKey}:${getRateLimitKey(req, userId)}`,
    limit: opts.limit ?? 120,
    windowMs: 60_000,
    code: "moim_rate_limited",
  });
  if (!rl.ok) return { ok: false, response: rl.response };
  return { ok: true, userId, sb: getSupabaseServer() };
}

export function moimBadRequest(error = "invalid_request") {
  return NextResponse.json({ ok: false, error }, { status: 400 });
}

export function moimNotFound() {
  return NextResponse.json({ ok: false, error: "moim_not_found" }, { status: 404 });
}

export async function readMoimJson<T>(req: NextRequest): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

export function requireUuid(value: string | undefined | null): string | null {
  const v = (value ?? "").trim();
  return isUuidString(v) ? v : null;
}

/**
 * 모임 오류 코드 → HTTP 번호 (사용자 라우트 단일 정의).
 * 권한 403(어드민 차단 해제 시도 포함 — R5 E3) · 없음 404 · 충돌·중복 409 · 모르는 오류 500(R5 E20) · 그 외 400.
 */
export function moimRpcStatus(error: string): number {
  if (error === "moim_forbidden" || error === "moim_not_member" || error === "moim_join_not_allowed" || error === "moim_ban_admin_only") return 403;
  if (error === "moim_not_found" || error.endsWith("_not_found")) return 404;
  if (error === "moim_conflict" || error === "moim_duplicate") return 409;
  if (error === "moim_unknown") return 500;
  return 400;
}

/** RPC 결과 → 응답 (번호는 moimRpcStatus) */
export function moimRpcResponse(result: { ok: true } | { ok: false; error: string }, extra?: Record<string, unknown>) {
  if (result.ok) return NextResponse.json({ ...result, ...(extra ?? {}) });
  const error = result.error;
  return NextResponse.json({ ok: false, error }, { status: moimRpcStatus(error) });
}
