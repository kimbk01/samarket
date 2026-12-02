/**
 * GET /api/admin/community/members/{userId}/moims — 정보 공유 회원 상세 「모임」 탭 (설계 §4-3 C11 · §5-3 S13 · 시안 §4-6 · 4단계). 읽기 전용.
 * 같은 데이터: 모임 어드민이 읽는 `moim_members`(이 회원의 가입 행) + `moims`(이름·상태) — 새 원장 없음.
 * 권한 = 모임 어드민과 같은 `moim` 키.
 * query: limit(기본 30 · 최대 50)
 * → { ok, rows: { member_id, moim_id, moim_name, moim_status, platform_state, role, status, joined_at, left_at }[] }
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import {
  communityMemberCheckRequired,
  guardCommunityScopeMemberTarget,
} from "@/lib/admin/community-admin/community-scope-member.server";
import { communityAdminUuidOrNull } from "@/lib/admin/community-admin/community-admin-period";
import { communityReadError } from "@/lib/admin/community-admin/community-admin-read-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type MemberRow = {
  id: string;
  moim_id: string;
  role: string | null;
  status: string | null;
  joined_at: string | null;
  left_at: string | null;
  created_at: string | null;
};
type MoimRow = { id: string; name: string | null; status: string | null; platform_state: string | null };

export async function GET(req: NextRequest, ctx: { params: Promise<{ userId: string }> }) {
  const gate = await requireAdminPermissionInScope("moim", "community");
  if (!gate.ok) return gate.response;
  const { userId: raw } = await ctx.params;
  const userId = communityAdminUuidOrNull(raw);
  if (!userId) return communityReadError("invalid_user_id", 400);
  // D7 재감사 3: `community` 키로만 통과했으면 대상이 정보 공유 회원이어야 한다 (관리자 대상 거부)
  if (communityMemberCheckRequired(gate)) {
    const denied = await guardCommunityScopeMemberTarget(gate.sb, userId);
    if (denied) return denied;
  }
  const limRaw = Math.floor(Number(req.nextUrl.searchParams.get("limit")));
  const limit = Number.isFinite(limRaw) && limRaw > 0 ? Math.min(limRaw, 50) : 30;

  const sb = gate.sb;
  const { data, error } = await sb
    .from("moim_members")
    .select("id, moim_id, role, status, joined_at, left_at, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return communityReadError(error.message ?? "moim_members_failed", 500);
  const members = (data ?? []) as MemberRow[];
  const moimIds = [...new Set(members.map((m) => m.moim_id).filter(Boolean))];
  let moims = new Map<string, MoimRow>();
  if (moimIds.length) {
    const res = await sb.from("moims").select("id, name, status, platform_state").in("id", moimIds);
    if (res.error) return communityReadError(res.error.message ?? "moims_failed", 500);
    moims = new Map(((res.data ?? []) as MoimRow[]).map((m) => [m.id, m]));
  }
  return NextResponse.json({
    ok: true,
    rows: members.map((m) => {
      const moim = moims.get(m.moim_id) ?? null;
      return {
        member_id: m.id,
        moim_id: m.moim_id,
        moim_name: moim?.name ?? null,
        moim_status: moim?.status ?? null,
        platform_state: moim?.platform_state ?? null,
        role: m.role,
        status: m.status,
        joined_at: m.joined_at ?? m.created_at,
        left_at: m.left_at,
      };
    }),
  });
}
