import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermissionForApiUser } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { invalidateNotificationSoundSsotReadCache } from "@/lib/notifications/load-notification-sound-ssot-server";
import { invalidateNotificationSoundSsotSharedCache } from "@/lib/notifications/notification-sound-ssot-shared-cache.server";
import { invalidateNotificationSoundSsotServerHydrate } from "@/lib/notifications/notification-sound-ssot-server-hydrate";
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
  const m = mime.toLowerCase();
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  if (m.includes("wav")) return "wav";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("webm")) return "webm";
  return "bin";
}

/** Seed DIBAY-SND-### IDs와 충돌하지 않는 커스텀 업로드 전용 prefix. */
function createCustomUploadAssetId(): string {
  return `DIBAY-CUSTOM-SND-${randomUUID()}`;
}

async function removeUploadedSoundOrphan(
  sb: ReturnType<typeof getSupabaseServer>,
  storagePath: string
): Promise<void> {
  const { error } = await sb.storage.from(SOUND_BUCKET).remove([storagePath]);
  if (error) {
    console.warn("[notification-sound-ssot upload remove orphan]", storagePath, error.message);
  }
}

export async function POST(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  // 알림 › 알림음은 「알림」 영역 — 쓰기는 접근표(`/admin/notifications` action = manage)와 같은 권한 (재감사 2026-12-02).
  const gate = await requireAdminPermissionForApiUser(admin, "manage");
  if (!gate.ok) return gate.response;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_form" }, { status: 400 });
  }

  const file = form.get("file");
  const labelRaw = form.get("label");
  const domainRaw = form.get("domain");
  const label = typeof labelRaw === "string" ? labelRaw.trim() : "Custom upload";
  const domain = typeof domainRaw === "string" ? domainRaw.trim() : null;

  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "file_required" }, { status: 400 });
  }
  if (file.size > SOUND_MAX_BYTES) {
    return NextResponse.json({ ok: false, error: "file_too_large" }, { status: 400 });
  }
  const mime = file.type || "application/octet-stream";
  if (!SOUND_MIME.has(mime)) {
    return NextResponse.json({ ok: false, error: "invalid_mime" }, { status: 400 });
  }

  const ext = extForSoundMime(mime);
  const path = `_admin/notification-sound-ssot/${randomUUID()}.${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());
  const { error: upErr } = await sb.storage.from(SOUND_BUCKET).upload(path, buf, {
    contentType: mime,
    upsert: false,
  });
  if (upErr) {
    return internalErrorResponse("save_failed", "[/api/admin/notification-sound-ssot/upload POST]", upErr);
  }

  const { data: pub } = sb.storage.from(SOUND_BUCKET).getPublicUrl(path);
  const fileUrl = pub?.publicUrl ?? null;
  const assetId = createCustomUploadAssetId();

  const { error: insErr } = await sb.from("notification_sound_assets").insert({
    id: assetId,
    label,
    kind: "dibay_custom",
    domain,
    file_url: fileUrl,
    legacy_source: { table: "upload", path, uploaded_by: admin.userId },
    enabled: true,
  });
  if (insErr) {
    await removeUploadedSoundOrphan(sb, path);
    return internalErrorResponse("save_failed", "[/api/admin/notification-sound-ssot/upload POST]", insErr);
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "notification_sound_asset",
    targetId: assetId,
    action: "notification_sound_asset.upload",
    after: { path, url: fileUrl, size: file.size, contentType: mime, label, domain },
  });

  // 순서 5 E7: 앱 읽기 경로 서버 기억 즉시 무효화
  invalidateNotificationSoundSsotReadCache();
  invalidateNotificationSoundSsotSharedCache();
  invalidateNotificationSoundSsotServerHydrate();
  return NextResponse.json({ ok: true, asset_id: assetId, file_url: fileUrl });
}
