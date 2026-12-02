import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const perm = await requireAdminPermission("users");
  if (!perm.ok) return perm.response;

  const userId = req.nextUrl.searchParams.get("userId")?.trim() ?? "";
  if (!userId) {
    return NextResponse.json({ ok: false, error: "user_id_required" }, { status: 400 });
  }

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) {
    return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });
  }

  // 기기·최근 푸시·회원 이름을 동시에 읽는다 (화면이 이름을 따로 검색하지 않게 — 감사 2026-12-02).
  const [devRes, delRes, profRes] = await Promise.all([
    svc
      .from("user_devices")
      .select("id, user_id, platform, device_id, push_provider, is_active, last_seen_at, app_version, created_at, updated_at")
      .eq("user_id", userId)
      .order("last_seen_at", { ascending: false }),
    svc
      .from("notification_deliveries")
      .select("id, device_id, event_type, status, provider_response, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50),
    svc.from("profiles").select("id, nickname, display_name, dibay_id, username").eq("id", userId).maybeSingle(),
  ]);
  const { data: devices, error: devErr } = devRes;
  const { data: deliveries, error: delErr } = delRes;

  if (devErr) {
    if (devErr.message?.includes("does not exist") || devErr.code === "42P01") {
      return NextResponse.json({ ok: true, devices: [], deliveries: [], member: null, table_missing: true });
    }
    return NextResponse.json({ ok: false, error: "query_failed" }, { status: 500 });
  }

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
    member: memberFromProfile(userId, profRes.data as Record<string, unknown> | null),
  });
}

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** 머리줄 회원 검색과 같은 표시(닉네임 · DIBAY ID). 회원 행이 없으면 null. */
function memberFromProfile(
  userId: string,
  p: Record<string, unknown> | null
): { id: string; nickname: string; handle: string | null } | null {
  if (!p) return null;
  return {
    id: userId,
    nickname: text(p.nickname) ?? text(p.display_name) ?? "—",
    handle: text(p.dibay_id) ?? text(p.username),
  };
}
