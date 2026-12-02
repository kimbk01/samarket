import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { parseAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope";
import { loadActiveAdminMembership } from "@/lib/admin/admin-membership";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  // 정보 공유 5단계 D7: 정보 공유 회원 상세(`?scope=community`)는 `community`(정보 공유 운영) 키도 인정 — 회원 대상만(관리자 대상 403)
  const perm = await requireAdminPermissionInScope("users", parseAdminPermissionScope(req.nextUrl.searchParams.get("scope")));
  if (!perm.ok) return perm.response;

  const userId = req.nextUrl.searchParams.get("userId")?.trim() ?? "";
  if (!userId) {
    return NextResponse.json({ ok: false, error: "user_id_required" }, { status: 400 });
  }

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) {
    return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });
  }
  if (perm.via === "community_scope") {
    let targetMembership: Awaited<ReturnType<typeof loadActiveAdminMembership>>;
    try {
      targetMembership = await loadActiveAdminMembership(svc, userId);
    } catch {
      return NextResponse.json({ ok: false, error: "admin_target_check_failed" }, { status: 503 });
    }
    if (targetMembership) return NextResponse.json({ ok: false, error: "forbidden_admin_target" }, { status: 403 });
  }

  const { data: devices, error: devErr } = await svc
    .from("user_devices")
    .select("id, user_id, platform, device_id, push_provider, is_active, last_seen_at, app_version, created_at, updated_at")
    .eq("user_id", userId)
    .order("last_seen_at", { ascending: false });

  if (devErr) {
    if (devErr.message?.includes("does not exist") || devErr.code === "42P01") {
      return NextResponse.json({ ok: true, devices: [], deliveries: [], table_missing: true });
    }
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }

  const { data: deliveries, error: delErr } = await svc
    .from("notification_deliveries")
    .select("id, device_id, event_type, status, provider_response, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (delErr && !delErr.message?.includes("does not exist")) {
    return NextResponse.json({ ok: false, error: "delivery_query_failed" }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    devices: (devices ?? []).map((d) => ({
      ...d,
      push_token_preview: null,
    })),
    deliveries: deliveries ?? [],
  });
}
