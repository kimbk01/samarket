import { NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { ADMIN_MESSENGER_CALL_SOUND_SETTINGS_SELECT } from "@/lib/admin/admin-public-settings-select";
import { LEGACY_CALL_SOUND_WRITE_CLOSED_BODY } from "@/lib/admin/notification-sounds/legacy-call-sound-write-closed";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sbOr503() {
  try {
    return getSupabaseServer();
  } catch {
    return null;
  }
}

export async function GET() {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = sbOr503();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  const { data, error } = await sb
    .from("admin_messenger_call_sound_settings")
    .select(ADMIN_MESSENGER_CALL_SOUND_SETTINGS_SELECT)
    .eq("id", "default")
    .maybeSingle();
  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
  return NextResponse.json({ ok: true, row: data ?? null });
}

/**
 * 4단계 (docs/audit/admin-notifications-stage4-call-ring-design-2026-12-03.md): 쓰기 닫음(410).
 * 쓰기는 어드민 SSOT `/api/admin/notification-sound-ssot` 하나(저장 시 옛 표 동기화는 그쪽 legacy mirror).
 * 표·읽기 GET 은 유지 — DROP 금지(잠금 문서 1번).
 */
export async function PATCH() {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  return NextResponse.json(LEGACY_CALL_SOUND_WRITE_CLOSED_BODY, { status: 410 });
}
