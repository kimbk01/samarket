import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import { getAuditRequestMeta } from "@/lib/audit/request-meta";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import {
  ORDER_MATCH_CHAT_ALERT_SOUND_KEY,
  parseOrderMatchAlertSoundUrl,
} from "@/lib/stores/order-match-alert-sound";
import { isValidStoreDeliverySoundUrlInput } from "@/lib/stores/store-delivery-alert-sound";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SOUND_BUCKET = "store-order-sounds";
const SOUND_MAX_BYTES = 2 * 1024 * 1024;
const SOUND_MIME = new Set([
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/webm",
]);

function extForSoundMime(mime: string): string {
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("webm")) return "webm";
  return "bin";
}

function objectPathInStoreOrderSoundsFromPublicUrl(publicUrl: string): string | null {
  const u = publicUrl.trim();
  const m = u.match(/\/object\/public\/store-order-sounds\/(.+?)(?:\?|$)/i);
  if (!m?.[1]) return null;
  try {
    return decodeURIComponent(m[1].replace(/\/+$/, ""));
  } catch {
    return null;
  }
}

async function removeAdminUploadedOrderMatchSoundIfPresent(
  sb: NonNullable<ReturnType<typeof tryGetSupabaseForStores>>,
  publicUrl: string | null | undefined
): Promise<void> {
  const u = typeof publicUrl === "string" ? publicUrl.trim() : "";
  if (!u) return;
  const path = objectPathInStoreOrderSoundsFromPublicUrl(u);
  if (!path || !path.startsWith("_admin/global-order-match-chat/")) return;
  const { error } = await sb.storage.from(SOUND_BUCKET).remove([path]);
  if (error) {
    console.warn("[removeAdminUploadedOrderMatchSoundIfPresent]", path, error.message);
  }
}

async function fetchOrderMatchAlertSoundUrl(
  sb: NonNullable<ReturnType<typeof tryGetSupabaseForStores>>
): Promise<string | null> {
  const { data, error } = await sb
    .from("admin_settings")
    .select("value_json")
    .eq("key", ORDER_MATCH_CHAT_ALERT_SOUND_KEY)
    .maybeSingle();
  if (error) {
    if (error.message?.includes("admin_settings") && error.message.includes("does not exist")) {
      return null;
    }
    console.warn("[fetchOrderMatchAlertSoundUrl]", error.message);
    return null;
  }
  return parseOrderMatchAlertSoundUrl(data?.value_json);
}

export async function GET() {
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const { data: row, error } = await sb
    .from("admin_settings")
    .select("value_json")
    .eq("key", ORDER_MATCH_CHAT_ALERT_SOUND_KEY)
    .maybeSingle();

  if (error) {
    if (error.message?.includes("admin_settings") && error.message.includes("does not exist")) {
      return NextResponse.json({ ok: true, url: null, from_db: false });
    }
    console.error("[GET order-match-chat-alert-sound]", error);
    return internalErrorResponse("load_failed", "[/api/admin/order-match-chat-alert-sound GET]", error);
  }

  const url = parseOrderMatchAlertSoundUrl(row?.value_json);
  return NextResponse.json({
    ok: true,
    url,
    from_db: row != null,
  });
}

export async function POST(req: NextRequest) {
  /** 어드민 감사 2단계 PM9 (2026-12-03) — 주문 매칭 알림음 쓰기 = 운영 설정 권한 */
  const settingsGate = await requireAdminPermission("settings");
  if (!settingsGate.ok) return settingsGate.response;

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_form" }, { status: 400 });
  }
  const file = form.get("file");
  if (!file || !(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "file_required" }, { status: 400 });
  }
  if (file.size > SOUND_MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "file_too_large" }, { status: 413 });
  }
  const mime = (file.type || "audio/mpeg").toLowerCase();
  if (!SOUND_MIME.has(mime)) {
    return NextResponse.json(
      {
        ok: false,
        error: "invalid_type",
        message: await adminServerText("admin_api_sound_formats"),
      },
      { status: 400 }
    );
  }

  const ext = extForSoundMime(mime);
  const path = `_admin/global-order-match-chat/${randomUUID()}.${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());
  const { error: upErr } = await sb.storage.from(SOUND_BUCKET).upload(path, buf, {
    contentType: mime === "audio/mp3" ? "audio/mpeg" : mime,
    upsert: false,
  });

  if (upErr) {
    console.error("[POST order-match-chat-alert-sound upload]", upErr);
    const raw = String(upErr.message ?? "");
    const bucketMissing =
      /bucket not found/i.test(raw) ||
      (raw.toLowerCase().includes("not found") && raw.toLowerCase().includes("bucket"));
    if (bucketMissing) {
      return NextResponse.json(
        {
          ok: false,
          error: "storage_bucket_missing",
          message:
            await adminServerText("admin_api_sound_bucket_missing_migrate"),
        },
        { status: 503 }
      );
    }
    return internalErrorResponse("upload_failed", "[/api/admin/order-match-chat-alert-sound POST]", upErr);
  }

  const {
    data: { publicUrl },
  } = sb.storage.from(SOUND_BUCKET).getPublicUrl(path);

  if (!isValidStoreDeliverySoundUrlInput(publicUrl)) {
    return NextResponse.json({ ok: false, error: "invalid_public_url" }, { status: 500 });
  }

  const { data: prevRow } = await sb
    .from("admin_settings")
    .select("value_json")
    .eq("key", ORDER_MATCH_CHAT_ALERT_SOUND_KEY)
    .maybeSingle();
  const prevUrl = parseOrderMatchAlertSoundUrl(prevRow?.value_json);
  if (prevUrl && prevUrl !== publicUrl) {
    await removeAdminUploadedOrderMatchSoundIfPresent(sb, prevUrl);
  }

  const { error: dbErr } = await sb.from("admin_settings").upsert(
    {
      key: ORDER_MATCH_CHAT_ALERT_SOUND_KEY,
      value_json: { url: publicUrl },
      updated_at: new Date().toISOString(),
    },
    { onConflict: "key" }
  );
  if (dbErr) {
    if (dbErr.message?.includes("admin_settings") && dbErr.message?.includes("does not exist")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    console.error("[POST order-match-chat-alert-sound upsert]", dbErr);
    return internalErrorResponse("save_failed", "[/api/admin/order-match-chat-alert-sound POST]", dbErr);
  }

  const payload = { ok: true as const, url: publicUrl, from_db: true as const };
  const actorId = await getRouteUserId();
  const rm = getAuditRequestMeta(req);
  void appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: actorId,
    target_type: "order_match_chat_alert_sound",
    target_id: "global",
    action: "order_match_chat_alert_sound.upload",
    after_json: payload as unknown as Record<string, unknown>,
    ip: rm.ip,
    user_agent: rm.userAgent,
  });

  return NextResponse.json(payload);
}

export async function DELETE(req: NextRequest) {
  /** 어드민 감사 2단계 PM9 (2026-12-03) — 주문 매칭 알림음 쓰기 = 운영 설정 권한 */
  const settingsGate = await requireAdminPermission("settings");
  if (!settingsGate.ok) return settingsGate.response;

  // R2 — DB 알림음 삭제(delete L3)는 확인창 사유 필수 → 감사 after_json.reason.
  const delBody = (await req.json().catch(() => null)) as { reason?: unknown } | null;
  const reason = parseAdminReason(delBody?.reason);
  if (!reason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const { data: row } = await sb
    .from("admin_settings")
    .select("value_json")
    .eq("key", ORDER_MATCH_CHAT_ALERT_SOUND_KEY)
    .maybeSingle();

  const prevUrl = parseOrderMatchAlertSoundUrl(row?.value_json);
  await removeAdminUploadedOrderMatchSoundIfPresent(sb, prevUrl);

  const { error } = await sb.from("admin_settings").delete().eq("key", ORDER_MATCH_CHAT_ALERT_SOUND_KEY);
  if (error) {
    if (error.message?.includes("admin_settings") && error.message.includes("does not exist")) {
      return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
    }
    console.error("[DELETE order-match-chat-alert-sound]", error);
    return internalErrorResponse("save_failed", "[/api/admin/order-match-chat-alert-sound DELETE]", error);
  }

  const payload = { ok: true as const, url: null as string | null, from_db: false as const };
  const actorId = await getRouteUserId();
  const rm = getAuditRequestMeta(req);
  void appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: actorId,
    target_type: "order_match_chat_alert_sound",
    target_id: "global",
    action: "order_match_chat_alert_sound.delete",
    after_json: { ...payload, reason },
    ip: rm.ip,
    user_agent: rm.userAgent,
  });

  return NextResponse.json(payload);
}

type PutBody = { url?: string | null };

export async function PUT(req: NextRequest) {
  /** 어드민 감사 2단계 PM9 (2026-12-03) — 주문 매칭 알림음 쓰기 = 운영 설정 권한 */
  const settingsGate = await requireAdminPermission("settings");
  if (!settingsGate.ok) return settingsGate.response;

  let body: PutBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const raw = body.url;
  if (raw === null || raw === undefined || String(raw).trim() === "") {
    const { data: row } = await sb
      .from("admin_settings")
      .select("value_json")
      .eq("key", ORDER_MATCH_CHAT_ALERT_SOUND_KEY)
      .maybeSingle();
    const prevUrl = parseOrderMatchAlertSoundUrl(row?.value_json);
    await removeAdminUploadedOrderMatchSoundIfPresent(sb, prevUrl);

    const { error } = await sb.from("admin_settings").delete().eq("key", ORDER_MATCH_CHAT_ALERT_SOUND_KEY);
    if (error) {
      if (error.message?.includes("admin_settings") && error.message.includes("does not exist")) {
        return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
      }
      console.error("[PUT order-match-chat-alert-sound delete]", error);
      return internalErrorResponse("save_failed", "[/api/admin/order-match-chat-alert-sound PUT]", error);
    }
  } else {
    const url = String(raw).trim();
    if (!isValidStoreDeliverySoundUrlInput(url)) {
      return NextResponse.json({ ok: false, error: "invalid_url" }, { status: 400 });
    }

    const { data: prevRow } = await sb
      .from("admin_settings")
      .select("value_json")
      .eq("key", ORDER_MATCH_CHAT_ALERT_SOUND_KEY)
      .maybeSingle();
    const prevUrl = parseOrderMatchAlertSoundUrl(prevRow?.value_json);
    if (prevUrl && prevUrl !== url) {
      await removeAdminUploadedOrderMatchSoundIfPresent(sb, prevUrl);
    }

    const { error } = await sb.from("admin_settings").upsert(
      {
        key: ORDER_MATCH_CHAT_ALERT_SOUND_KEY,
        value_json: { url },
        updated_at: new Date().toISOString(),
      },
      { onConflict: "key" }
    );
    if (error) {
      if (error.message?.includes("admin_settings") && error.message?.includes("does not exist")) {
        return NextResponse.json({ ok: false, error: "table_missing" }, { status: 503 });
      }
      console.error("[PUT order-match-chat-alert-sound upsert]", error);
      return internalErrorResponse("save_failed", "[/api/admin/order-match-chat-alert-sound PUT]", error);
    }
  }

  const url = await fetchOrderMatchAlertSoundUrl(sb);
  const payload = { ok: true as const, url, from_db: url != null };

  const actorId = await getRouteUserId();
  const rm = getAuditRequestMeta(req);
  void appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: actorId,
    target_type: "order_match_chat_alert_sound",
    target_id: "global",
    action: "order_match_chat_alert_sound.update",
    after_json: payload as unknown as Record<string, unknown>,
    ip: rm.ip,
    user_agent: rm.userAgent,
  });

  return NextResponse.json(payload);
}
