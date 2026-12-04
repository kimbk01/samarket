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
import { HOME_UPLOAD_BUCKET } from "@/lib/home/home-layout-contract";
import { HOME_V2_PERSON_IMAGE_MAX_BYTES } from "@/lib/home/home-v2-hero-contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 홈 v2 꾸미기 그림 종류 — 사람 그림·배경 사진·아이콘·팔기 탭 그림 (설계 §2-2) */
const KINDS = ["person", "background", "icon", "sell"] as const;
type Kind = (typeof KINDS)[number];
/** 홈 첫 화면 무게를 지키려고 그림 크기 상한을 둔다 — 사람·배경 600KB, 아이콘·팔기 탭 200KB */
const MAX_BYTES: Record<Kind, number> = {
  person: HOME_V2_PERSON_IMAGE_MAX_BYTES,
  background: HOME_V2_PERSON_IMAGE_MAX_BYTES,
  icon: 200 * 1024,
  sell: 200 * 1024,
};

/** POST multipart: kind=person|background|icon|sell, file → 기존 홈 그림 버킷(`isSafeHomeImageUrl` 허용 경로)에 올린다 */
export async function POST(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  /** 홈 구성 저장(`PUT /api/admin/home-layout`)과 같은 권한 */
  const gate = await requireAdminPermissionForApiUser(admin, "settings");
  if (!gate.ok) return gate.response;

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_form" }, { status: 400 });
  }
  const kindRaw = String(form.get("kind") ?? "");
  const kind = (KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as Kind) : null;
  const file = form.get("file");
  if (!kind || !file || !(file instanceof File)) {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }
  const validated = validateCampaignImageFile(file, { maxBytes: MAX_BYTES[kind] });
  if (!validated.ok) return NextResponse.json({ ok: false, error: validated.error }, { status: 400 });
  /** 사람 그림은 배경 없는 그림만 (설계 §2-1 — PNG/WebP 투명) */
  if (kind === "person" && validated.mime !== "image/png" && validated.mime !== "image/webp") {
    return NextResponse.json({ ok: false, error: "invalid_type" }, { status: 400 });
  }

  const ext = extForCampaignImageMime(validated.mime);
  const path = `_admin/home-v2/${kind}/${randomUUID()}.${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());
  const { error: upErr } = await svc.storage.from(HOME_UPLOAD_BUCKET).upload(path, buf, {
    contentType: validated.mime === "image/jpg" ? "image/jpeg" : validated.mime,
    upsert: false,
  });
  if (upErr) {
    if (/bucket not found/i.test(String(upErr.message ?? ""))) {
      return NextResponse.json({ ok: false, error: "storage_bucket_missing" }, { status: 503 });
    }
    return internalErrorResponse("upload_failed", "[/api/admin/home-layout/upload-image POST]", upErr);
  }
  const {
    data: { publicUrl },
  } = svc.storage.from(HOME_UPLOAD_BUCKET).getPublicUrl(path);

  await appendAdminRouteAudit(svc, req, {
    actorId: admin.userId,
    targetType: "home_layout_image",
    targetId: path,
    action: "home_layout_image.upload",
    after: { kind, path, url: publicUrl, size: buf.length, contentType: validated.mime },
  });
  return NextResponse.json({ ok: true, kind, url: publicUrl });
}
