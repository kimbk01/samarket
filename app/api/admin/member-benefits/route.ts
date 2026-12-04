import { adminAuditNote } from "@/lib/admin/audit/admin-audit-note";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermissionForApiUser } from "@/lib/admin/require-admin-permission";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  getMemberBenefitSummariesFromDb,
  insertMemberBenefitLog,
  insertMemberBenefitPolicy,
  listMemberBenefitPolicies,
} from "@/lib/member-benefits/member-benefit-policies-db";
import type { MemberBenefitPolicy } from "@/lib/types/member-benefit";
import { labelFromDisplayAndUsername } from "@/lib/users/user-label";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  /** 어드민 감사 2단계 PM12 — 회원 혜택 조회 = 회원 권한(쓰기와 같은 키) (2026-12-03) */
  const permGate = await requireAdminPermissionForApiUser(admin, "users");
  if (!permGate.ok) return permGate.response;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: true, policies: [], summaries: [] });
  }

  try {
    const [policies, summaries] = await Promise.all([
      listMemberBenefitPolicies(sb),
      getMemberBenefitSummariesFromDb(sb),
    ]);
    return NextResponse.json({ ok: true, policies, summaries });
  } catch (e) {
    return adminErrorResponse("load_failed", 500, e);
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  // IA-02/J-6: 회원 혜택 정책 쓰기 = 회원 키 `users` (조회는 활성 관리자 전원 그대로)
  const gate = await requireAdminPermission("users");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  }

  const body = (await req.json().catch(() => ({}))) as Partial<MemberBenefitPolicy>;

  try {
    const policy = await insertMemberBenefitPolicy(sb, {
      memberType: body.memberType ?? "normal",
      title: body.title ?? "",
      description: body.description ?? "",
      isActive: body.isActive ?? true,
      profileFrameType: body.profileFrameType ?? "dark",
      badgeLabel: body.badgeLabel ?? "",
      homePriorityBoost: body.homePriorityBoost ?? 0,
      searchPriorityBoost: body.searchPriorityBoost ?? 0,
      shopFeaturedPriorityBoost: body.shopFeaturedPriorityBoost ?? 0,
      pointRewardBonusRate: body.pointRewardBonusRate ?? 0,
      adDiscountRate: body.adDiscountRate ?? 0,
      productLimitPerMonth: body.productLimitPerMonth,
      canOpenBusinessProfile: body.canOpenBusinessProfile ?? true,
      canAccessPremiumPromotion: body.canAccessPremiumPromotion ?? false,
      adminMemo: body.adminMemo,
    });

    const { data: prof } = await sb
      .from("profiles")
      .select("display_name, nickname, username")
      .eq("id", admin.userId)
      .maybeSingle();
    const nick = labelFromDisplayAndUsername(
      String(prof?.display_name ?? prof?.nickname ?? ""),
      String(prof?.username ?? "")
    );

    await insertMemberBenefitLog(sb, {
      userId: "",
      userNickname: "",
      memberType: policy.memberType,
      policyId: policy.id,
      actionType: "update",
      note: await adminAuditNote("admin_audit_note_policy_created"),
      actorType: "admin",
      actorId: admin.userId,
      actorNickname: nick || "admin",
    });

    await appendAdminRouteAudit(sb, req, {
      actorId: admin.userId,
      targetType: "member_benefit_policy",
      targetId: policy.id,
      action: "member_benefit_policy.create",
      after: { memberType: policy.memberType, title: policy.title, isActive: policy.isActive },
    });

    return NextResponse.json({ ok: true, policy });
  } catch (e) {
    return adminErrorResponse("save_failed", 500, e);
  }
}
