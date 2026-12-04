/**
 * 회원 임시 비밀번호 설정 게이트 (어드민 재감사 v2 §4-6 · 결정 3 「최고관리자 전용 + 사유 필수」 — 계정을 넘겨받는 수단).
 * 비밀번호를 바꾸는 두 경로(`users/[id]/auth` PATCH · `users/[id]` PATCH 의 password)가 같은 판정을 쓴다.
 * 순수 함수 — route 가 `requireAdminPermission`·`requireSuperAdmin` 으로 얻은 actor 와 본문 사유를 넘긴다.
 */
import { NextResponse } from "next/server";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";

export const MEMBER_TEMP_PASSWORD_SUPER_ONLY_CODE = "super_admin_only";

export function memberTempPasswordGate(
  actor: { isSuperAdmin: boolean },
  rawReason: unknown
): { ok: true; reason: string } | { ok: false; response: NextResponse } {
  if (!actor.isSuperAdmin) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: MEMBER_TEMP_PASSWORD_SUPER_ONLY_CODE }, { status: 403 }),
    };
  }
  const reason = parseAdminReason(rawReason);
  if (!reason) {
    return { ok: false, response: NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 }) };
  }
  return { ok: true, reason };
}
