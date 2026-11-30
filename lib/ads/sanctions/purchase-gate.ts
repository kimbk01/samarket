/**
 * 광고 구매·신청 진입 차단 (설계 plan.html v3 §7 「광고 제한」 · impl-spec §6 「구매 차단」).
 * 회원 상위노출 결제 · 회원 피드 배너 신청 · 사장님 DIPICK 배너/매장 홍보 제출 · 사장님 팝업 제출 진입에서 부른다.
 * 제한 중이면 403 `{ ok:false, error:"ad_restricted", code:"ad_restricted" }` — 문구는 화면 오류 키 표가 정한다.
 */
import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AD_RESTRICTED_ERROR } from "@/lib/ads/sanctions/sanction-contract";
import { isAnyAdvertiserRestricted, type AdRestrictionSubject } from "@/lib/ads/sanctions/restrictions";

export function adRestrictedResponse(): NextResponse {
  return NextResponse.json({ ok: false, error: AD_RESTRICTED_ERROR, code: AD_RESTRICTED_ERROR }, { status: 403 });
}

/** 제한 중이면 403 응답, 아니면 null (판정 실패는 통과 — restrictions.ts) */
export async function blockIfAdRestricted(
  sb: SupabaseClient,
  subjects: readonly AdRestrictionSubject[]
): Promise<NextResponse | null> {
  return (await isAnyAdvertiserRestricted(sb, subjects)) ? adRestrictedResponse() : null;
}
