import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermissionForApiUser } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  extForCampaignImageMime,
  validateCampaignImageFile,
} from "@/lib/admin/notification-campaigns/validate-campaign-image";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Reuse existing campaign image bucket — path namespace only. No new bucket/migration. */
const BUCKET = "admin-notification-campaign-images";

/** POST multipart: kind=hero|body, file */
export async function POST(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  /**
   * 어드민 감사 2단계 PM17 (2026-12-03) — 공지 사진 올리기 = 공지 쓰기와 같은 키.
   * 회원 공지 = settings, 사장님(매장) 공지 = business (같은 업로드를 함께 쓴다 — 둘 중 하나면 통과).
   */
  const settingsGate = await requireAdminPermissionForApiUser(admin, "settings");
  if (!settingsGate.ok) {
    const businessGate = await requireAdminPermissionForApiUser(admin, "business");
    if (!businessGate.ok) return settingsGate.response;
  }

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

  const kindRaw = form.get("kind");
  const kind = kindRaw === "hero" || kindRaw === "body" ? kindRaw : null;
  const file = form.get("file");
  if (!kind || !file || !(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }

  const validated = validateCampaignImageFile(file);
  if (!validated.ok) {
    return NextResponse.json({ ok: false, error: validated.error }, { status: 400 });
  }

  const ext = extForCampaignImageMime(validated.mime);
  const path = `_admin/customer-center/${kind}/${randomUUID()}.${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());

  const { error: upErr } = await svc.storage.from(BUCKET).upload(path, buf, {
    contentType: validated.mime === "image/jpg" ? "image/jpeg" : validated.mime,
    upsert: false,
  });

  if (upErr) {
    const raw = String(upErr.message ?? "");
    if (/bucket not found/i.test(raw)) {
      return NextResponse.json({ ok: false, error: "storage_bucket_missing" }, { status: 503 });
    }
    return internalErrorResponse("upload_failed", "[/api/admin/app-notices/upload-image POST]", upErr);
  }

  const {
    data: { publicUrl },
  } = svc.storage.from(BUCKET).getPublicUrl(path);

  await appendAdminRouteAudit(svc, req, {
    actorId: admin.userId,
    targetType: "app_notice_image",
    targetId: path,
    action: "app_notice_image.upload",
    after: { kind, path, url: publicUrl, size: buf.length, contentType: validated.mime },
  });

  return NextResponse.json({ ok: true, kind, url: publicUrl });
}
