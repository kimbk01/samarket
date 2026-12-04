import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: Request, context: { params: Promise<{ id: string }> }) {
  /** 어드민 감사 2단계 PM4 (2026-12-03) — 감사 기록(이전·이후 값 포함)은 최고관리자만 */
  const superGate = await requireSuperAdmin();
  if (!superGate.ok) return superGate.response;

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const { id } = await context.params;
  const logId = id?.trim();
  if (!logId) {
    return NextResponse.json({ ok: false, error: "invalid_id" }, { status: 400 });
  }

  const { data, error } = await sb
    .from("audit_logs")
    .select("id, actor_type, actor_id, target_type, target_id, action, before_json, after_json, ip, user_agent, created_at")
    .eq("id", logId)
    .maybeSingle();

  if (error) {
    if (error.message?.includes("audit_logs") && error.message.includes("does not exist")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    return internalErrorResponse("audit_log_fetch_failed", "[/api/admin/audit-logs/[id] GET]", error);
  }

  if (!data) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  return NextResponse.json({ ok: true, log: data });
}
