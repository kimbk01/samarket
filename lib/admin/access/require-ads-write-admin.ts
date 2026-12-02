/**
 * 광고 쓰기 서버 가드 (설계 `ads-admin-ssot-design-2026-11-07.md` §4 · 2026-11-07) — 클라이언트에서 import 금지.
 * 거래·커뮤니티 상위노출 쓰기(도메인 API · 공통 광고 화면) = **ads 키 하나**. 예전 「거래 관리자(O-2 전원)」·
 * 「커뮤니티 promotion」 대신 이 함수를 쓴다. 정지된 운영자는 `requireAdminApiActor` 가 이미 막는다(최고관리자 제외).
 * 화면 쪽 같은 키 = `ADS_BOOST_WRITE_REQUIREMENT` (`admin-ads-authority.ts`).
 */
import "server-only";
import type { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAdminPermission, type AdminApiActor } from "@/lib/admin/require-admin-permission";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import type { AdminPermissionScope } from "@/lib/admin/access/admin-permission-scope";

export type AdsWriteAdminGate =
  | { ok: true; userId: string; actor: AdminApiActor; sb: SupabaseClient }
  | { ok: false; response: NextResponse };

/**
 * 정보 공유 5단계 D7: `{ scope: "community" }` = 정보 공유 대상만 다루는 상위노출 쓰기(커뮤니티 상위노출 주문 API) —
 * 범위가 정보 공유 고정이라 `community`(정보 공유 운영) 키도 인정. 인자 없음(거래 상위노출 등) = ads 키만 (예전 그대로).
 */
export async function requireAdsWriteAdmin(opts?: { scope?: AdminPermissionScope | null }): Promise<AdsWriteAdminGate> {
  if (opts?.scope) {
    const scoped = await requireAdminPermissionInScope("ads", opts.scope);
    if (!scoped.ok) return scoped;
    return { ok: true, actor: scoped.actor, sb: scoped.sb, userId: scoped.actor.userId };
  }
  const base = await requireAdminPermission("ads");
  if (!base.ok) return base;
  return { ...base, userId: base.actor.userId };
}
