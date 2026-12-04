import { requireAdminPermissionInScope } from "@/lib/admin/require-admin-permission-in-scope";
import { parseAdminPermissionScope } from "@/lib/admin/access/admin-permission-scope";
import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  extForCampaignImageMime,
  validateCampaignImageFile,
} from "@/lib/admin/notification-campaigns/validate-campaign-image";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  PLATFORM_EVENT_MEDIA_BUCKET,
  PLATFORM_EVENT_MEDIA_MAX_BYTES,
} from "@/lib/platform-events/media";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export { PLATFORM_EVENT_MEDIA_BUCKET, PLATFORM_EVENT_MEDIA_MAX_BYTES };

/**
 * POST multipart:
 * - file (required)
 * - kind = hero | section (optional path prefix)
 *
 * Reuses shared Admin image validation + service-role Storage upload.
 * No new upload engine.
 */
export async function POST(req: NextRequest) {
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  // 정보 공유 5단계 D7: 범위판(`?scope=community`)이면 `community` 키도 인정 — 사진 올리기만 한다(노출·게시 없음)
  const gate = await requireAdminPermissionInScope("ads", parseAdminPermissionScope(req.nextUrl.searchParams.get("scope")));
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) {
    return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });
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

  const kindRaw = String(form.get("kind") ?? "hero").trim().toLowerCase();
  const kind = kindRaw === "section" ? "section" : "hero";

  const validated = validateCampaignImageFile(file, {
    maxBytes: PLATFORM_EVENT_MEDIA_MAX_BYTES,
  });
  if (!validated.ok) {
    return NextResponse.json({ ok: false, error: validated.error }, { status: 400 });
  }

  const ext = extForCampaignImageMime(validated.mime);
  const path = `_admin/platform-events/${kind}/${admin.userId}/${randomUUID()}.${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());

  const { error: upErr } = await svc.storage.from(PLATFORM_EVENT_MEDIA_BUCKET).upload(path, buf, {
    contentType: validated.mime === "image/jpg" ? "image/jpeg" : validated.mime,
    upsert: false,
  });

  if (upErr) {
    const raw = String(upErr.message ?? "");
    if (/bucket not found/i.test(raw)) {
      return NextResponse.json({ ok: false, error: "storage_bucket_missing" }, { status: 503 });
    }
    // Replace failure: do not mutate Event row here — upload is additive only.
    return internalErrorResponse("upload_failed", "[/api/admin/platform-events/upload-image POST]", upErr);
  }

  const {
    data: { publicUrl },
  } = svc.storage.from(PLATFORM_EVENT_MEDIA_BUCKET).getPublicUrl(path);

  await appendAdminRouteAudit(svc, req, {
    actorId: admin.userId,
    targetType: "platform_event_media",
    targetId: path,
    action: "platform_event_media.upload",
    after: { path, url: publicUrl, size: file.size, contentType: validated.mime, kind },
  });

  return NextResponse.json({
    ok: true as const,
    kind,
    url: publicUrl,
    path,
  });
}
