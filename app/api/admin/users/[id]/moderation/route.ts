import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { handleAdminMemberModerationGet, handleAdminMemberModerationPost } from "@/lib/admin/shared-handlers/admin-member-moderation";
import { parseAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope";
import {
  communityMemberCheckRequired,
  guardCommunityScopeMemberTarget,
} from "@/lib/admin/community-admin/community-scope-member.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 정보 공유 회원 상세 계정 조치(정지·차단·해제)가 보내는 조치 — `community` 키로는 이것만 */
const COMMUNITY_SCOPE_MODERATION_ACTIONS: ReadonlySet<string> = new Set(["suspend", "ban", "restore"]);

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const gate = await requireAdminPermission("users");
  if (!gate.ok) return gate.response;
  return handleAdminMemberModerationGet(gate, req, ctx);
}

/**
 * 정보 공유 5단계 D7: 정보 공유 회원 상세(`scope: "community"`)의 정지·차단·해제는 `community`(정보 공유 운영) 키도 인정.
 * 대상이 관리자면 처리기의 대상 보호(`assertMemberModerationTargetAllowed` — 최고관리자 아닌 실행자는 관리자 대상 403)가 막는다.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const raw = (await req.clone().json().catch(() => null)) as { scope?: unknown; action?: unknown } | null;
  const gate = await requireAdminPermissionInScope("users", parseAdminPermissionScope(raw?.scope));
  if (!gate.ok) return gate.response;
  if (gate.via === "community_scope" && !COMMUNITY_SCOPE_MODERATION_ACTIONS.has(String(raw?.action ?? ""))) {
    return NextResponse.json({ ok: false, error: "forbidden_permission", permission: "users" }, { status: 403 });
  }
  // D7 재감사 3: `community` 키로만 통과했으면 대상이 정보 공유 회원이어야 한다 (관리자 대상 거부)
  if (communityMemberCheckRequired(gate)) {
    const { id } = await ctx.params;
    const denied = await guardCommunityScopeMemberTarget(gate.sb, id);
    if (denied) return denied;
  }
  return handleAdminMemberModerationPost(gate, req, ctx);
}
