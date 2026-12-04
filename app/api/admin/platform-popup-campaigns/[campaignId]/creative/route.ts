import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { removeUnreferencedPopupCreativeFiles } from "@/lib/platform-popup/creative-storage-cleanup";
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { validateCampaignImageFile } from "@/lib/admin/notification-campaigns/validate-campaign-image";
import {
  removePlatformPopupPtrBandVariant,
  replacePlatformPopupReadyCreative,
} from "@/lib/platform-popup/admin-campaign-writer";
import {
  processPlatformPopupCreativeToCanonical,
  readPlatformPopupCreativeOrientedSize,
} from "@/lib/platform-popup/creative-pipeline";
import {
  DIBAY_CANONICAL_POPUP_CREATIVE_SIZE,
  POPUP_CREATIVE_SOURCE_MAX_BYTES,
} from "@/lib/platform-popup/creative-pixel-ssot";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  checkPtrBandSource,
  normalizePtrBandVariant,
  PTR_BAND_SPECS,
} from "@/lib/platform-popup/ptr-reveal-contract";
import { adminServerLanguage, adminServerText } from "@/lib/i18n/admin-server-language";
import { checkPopupCreativeSourceSize } from "@/lib/platform-popup/creative-size-spec";
import { parsePlatformPopupCropRectFields } from "@/lib/platform-popup/creative-pipeline-geometry";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUCKET = "platform-popup-creatives";

/** v3 ④ — 자르기 틀 검사 오류 → 안내 문구 */
const CROP_RECT_MESSAGE_KEY = {
  crop_rect_invalid: "admin_api_popup_creative_crop_rect_invalid",
  crop_rect_out_of_bounds: "admin_api_popup_creative_crop_rect_out_of_bounds",
  crop_rect_ratio: "admin_api_popup_creative_crop_rect_ratio",
  crop_rect_too_small: "admin_api_popup_creative_crop_rect_too_small",
} as const;

/**
 * POST multipart `file` (+ optional applyCrop=center, altText)
 * Final production creative = DIBAY_CANONICAL_POPUP_CREATIVE_SIZE @ 36:25.
 * creativeMode=ptr_band (+ variant=default|tablet|logo) → PTR 띠 표준 크기 (`ptr-reveal-contract.ts`).
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ campaignId: string }> }
): Promise<NextResponse> {
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  }

  const { campaignId } = await ctx.params;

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

  const validated = validateCampaignImageFile(file, {
    maxBytes: POPUP_CREATIVE_SOURCE_MAX_BYTES,
  });
  if (!validated.ok) {
    const maxMb = Math.round(POPUP_CREATIVE_SOURCE_MAX_BYTES / (1024 * 1024));
    return NextResponse.json(
      {
        ok: false,
        error: validated.error,
        message:
          validated.error === "invalid_type"
            ? await adminServerText("admin_api_popup_creative_invalid_type")
            : validated.error === "file_too_large"
              ? await adminServerText("admin_api_popup_creative_too_large", { maxMb })
              : await adminServerText("admin_api_popup_creative_check_file"),
      },
      { status: 400 }
    );
  }

  const applyCrop = String(form.get("applyCrop") ?? "").trim().toLowerCase() === "center";
  // v3 ④: 자르기 틀(원본 픽셀 cropX·cropY·cropW·cropH) — 카드 소재만. 없으면 기존 가운데 자르기 그대로
  const cropParsed = parsePlatformPopupCropRectFields({
    x: form.get("cropX"),
    y: form.get("cropY"),
    width: form.get("cropW"),
    height: form.get("cropH"),
  });
  if (!cropParsed.ok) {
    return NextResponse.json(
      { ok: false, error: cropParsed.error, message: await adminServerText("admin_api_popup_creative_crop_rect_invalid") },
      { status: 400 }
    );
  }
  const altText = String(form.get("altText") ?? "").trim() || null;
  const creativeModeRaw = String(form.get("creativeMode") ?? "card").trim().toLowerCase();
  const creativeMode =
    creativeModeRaw === "artwork" ? "artwork" : creativeModeRaw === "ptr_band" ? "ptr_band" : "card";
  const ptrBandVariant = normalizePtrBandVariant(String(form.get("variant") ?? "default"));
  const buf = Buffer.from(await file.arrayBuffer());

  // 빌드 전 감사 A8: 보이는 방향(EXIF 회전 뒤) 크기로 규격·비율을 판단한다(헤더만 읽음 — 화소 상한 검사가 디코드 전)
  const oriented = await readPlatformPopupCreativeOrientedSize(buf);
  if (!oriented) {
    return NextResponse.json(
      { ok: false, error: "image_decode_failed", message: await adminServerText("admin_api_popup_creative_decode_failed") },
      { status: 400 }
    );
  }
  const { width, height } = oriented;
  if (!(width > 0) || !(height > 0)) {
    return NextResponse.json(
      { ok: false, error: "invalid_dimensions", message: await adminServerText("admin_api_popup_creative_invalid_dimensions") },
      { status: 400 }
    );
  }

  // 재감사: 카드·그림형 원본 최소 해상도 · 최대 화소 (`creative-size-spec.ts`) — PTR 띠는 아래 자체 규격
  if (creativeMode === "card" || creativeMode === "artwork") {
    const size = checkPopupCreativeSourceSize({ creativeMode, width, height });
    if (!size.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: size.error,
          width,
          height,
          ...(size.error === "popup_image_too_small" ? { minWidth: size.minWidth, minHeight: size.minHeight } : {}),
        },
        { status: 400 }
      );
    }
  }

  if (creativeMode === "ptr_band") {
    const spec = PTR_BAND_SPECS[ptrBandVariant];
    const check = checkPtrBandSource({
      variant: ptrBandVariant,
      mime: file.type,
      bytes: file.size,
      width,
      height,
    });
    if (!check.ok && check.error === "too_small") {
      return NextResponse.json(
        {
          ok: false,
          error: "ptr_band_too_small",
          variant: ptrBandVariant,
          minWidth: spec.minSourceWidth,
          minHeight: spec.minSourceHeight,
          width,
          height,
          message: await adminServerText("admin_api_popup_creative_ptr_too_small", { label: spec[(await adminServerLanguage()) === "en" ? "labelEn" : "labelKo"], w: spec.minSourceWidth, h: spec.minSourceHeight }),
        },
        { status: 400 }
      );
    }
  }

  const processed = await processPlatformPopupCreativeToCanonical({
    buffer: buf,
    width,
    height,
    applyCenterCrop: applyCrop,
    creativeMode,
    ptrBandVariant,
    cropRect: creativeMode === "card" ? cropParsed.rect : null,
  });

  if (!processed.ok) {
    if (
      processed.error === "crop_rect_invalid" ||
      processed.error === "crop_rect_out_of_bounds" ||
      processed.error === "crop_rect_ratio" ||
      processed.error === "crop_rect_too_small"
    ) {
      return NextResponse.json(
        {
          ok: false,
          error: processed.error,
          width,
          height,
          message: await adminServerText(CROP_RECT_MESSAGE_KEY[processed.error]),
        },
        { status: 400 }
      );
    }
    if (processed.error === "needs_crop" && creativeMode === "ptr_band") {
      const spec = PTR_BAND_SPECS[ptrBandVariant];
      return NextResponse.json(
        {
          ok: false,
          error: "needs_crop",
          variant: ptrBandVariant,
          requiredAspect: `${spec.aspectW}:${spec.aspectH}`,
          canonicalWidth: spec.width,
          canonicalHeight: spec.height,
          width,
          height,
          ratio: width / height,
          proposedCrop: processed.proposedCrop,
          message: await adminServerText("admin_api_popup_creative_ptr_needs_crop", { label: spec[(await adminServerLanguage()) === "en" ? "labelEn" : "labelKo"], aw: spec.aspectW, ah: spec.aspectH }),
        },
        { status: 400 }
      );
    }
    if (processed.error === "needs_crop") {
      return NextResponse.json(
        {
          ok: false,
          error: "needs_crop",
          requiredAspect: "36:25",
          canonicalWidth: DIBAY_CANONICAL_POPUP_CREATIVE_SIZE.width,
          canonicalHeight: DIBAY_CANONICAL_POPUP_CREATIVE_SIZE.height,
          width,
          height,
          ratio: width / height,
          proposedCrop: processed.proposedCrop,
          message: await adminServerText("admin_api_popup_creative_needs_crop"),
        },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { ok: false, error: "crop_failed", message: await adminServerText("admin_api_popup_creative_crop_failed") },
      { status: 400 }
    );
  }

  const path = `campaigns/${campaignId}/${admin.userId}/${randomUUID()}.webp`;
  const { error: upErr } = await sb.storage.from(BUCKET).upload(path, processed.buffer, {
    contentType: "image/webp",
    upsert: false,
  });
  if (upErr) {
    const raw = String(upErr.message ?? "");
    if (/bucket not found/i.test(raw)) {
      return NextResponse.json({ ok: false, error: "storage_bucket_missing" }, { status: 503 });
    }
    return internalErrorResponse("upload_failed", "[/api/admin/platform-popup-campaigns/[campaignId]/creative POST]", upErr);
  }

  const {
    data: { publicUrl },
  } = sb.storage.from(BUCKET).getPublicUrl(path);

  const replaced = await replacePlatformPopupReadyCreative(sb, {
    campaignId,
    adminUserId: admin.userId,
    assetPath: path,
    assetUrl: publicUrl,
    altText,
    aspectW: processed.width,
    aspectH: processed.height,
    creativeMode: processed.creativeMode,
    ptrBandVariant: processed.creativeMode === "ptr_band" ? ptrBandVariant : undefined,
  });
  if (!replaced.ok) {
    // 진입 감사 PO-9: 연결에 실패한 새 파일은 지운다(예전에는 남아 저장소에 쌓였다)
    await removeUnreferencedPopupCreativeFiles(sb, [path], "admin_replace_failed");
    return NextResponse.json(
      { ok: false, error: replaced.error },
      { status: replaced.httpStatus ?? 400 }
    );
  }

  return NextResponse.json({
    ok: true,
    creativeId: replaced.creativeId,
    path,
    url: publicUrl,
    width: processed.width,
    height: processed.height,
    aspect:
      processed.creativeMode === "card"
        ? "36:25"
        : processed.creativeMode === "ptr_band"
          ? `${PTR_BAND_SPECS[ptrBandVariant].aspectW}:${PTR_BAND_SPECS[ptrBandVariant].aspectH}`
          : `${processed.width}:${processed.height}`,
    creativeMode: processed.creativeMode,
    variant: processed.creativeMode === "ptr_band" ? ptrBandVariant : "default",
    hasAlpha: processed.hasAlpha,
    canonical: processed.creativeMode === "card",
    cropped: processed.cropped,
    revertedToReview: replaced.revertedToReview,
  });
}

/**
 * DELETE ?variant=default|tablet|logo — PTR 띠 소재 변형 삭제(ready 해제, 감사 로그).
 * 휴대폰 띠는 노출·예약 중 삭제 불가. 팝업 캠페인 소재에는 사용할 수 없다.
 */
export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ campaignId: string }> }
): Promise<NextResponse> {
  // G-18: 홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  }

  const { campaignId } = await ctx.params;
  const variant = new URL(req.url).searchParams.get("variant") ?? "";
  // R2 — 소재 삭제(delete, L3)는 처리 사유 필수 (본문 { reason }). 삭제 감사 after_json.reason 에 남긴다.
  const delBody = (await req.json().catch(() => ({}))) as { reason?: unknown };
  const reason = parseAdminReason(delBody.reason);
  if (!reason) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }
  const result = await removePlatformPopupPtrBandVariant(sb, {
    campaignId,
    adminUserId: admin.userId,
    variant,
    reason,
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error }, { status: result.httpStatus ?? 400 });
  }
  return NextResponse.json({ ok: true, removed: result.removed, revertedToReview: result.revertedToReview });
}
