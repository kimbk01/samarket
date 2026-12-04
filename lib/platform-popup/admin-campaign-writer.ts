/**
 * CUT 4 — Admin create / update campaign writer (service_role).
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { appendAuditLog } from "@/lib/audit/append-audit-log";
import {
  isPlatformPopupCtaType,
  isPlatformPopupSuppressionMode,
  isPlatformPopupTargetSurface,
  platformPopupMaterialEditRequiresReview,
  validatePlatformPopupCampaignForApproval,
  type PlatformPopupAdminCampaignSnapshot,
  type PlatformPopupMaterialField,
} from "@/lib/platform-popup/admin-campaign-authority";
import { validatePlatformPopupCta } from "@/lib/platform-popup/cta";
import {
  PLATFORM_POPUP_DEFAULT_TIMEZONE,
} from "@/lib/platform-popup/types";
import type {
  PlatformPopupCtaType,
  PlatformPopupSuppressionMode,
  PlatformPopupTargetSurface,
} from "@/lib/platform-popup/types";
import {
  isPlatformPopupAdminSelectablePresentation,
  isPlatformPopupFrequencyMode,
  isPlatformPopupPresentationType,
  isPlatformPopupPtrRevealPresentation,
} from "@/lib/platform-popup/presentation-contract";
import {
  normalizePtrBandVariant,
  PTR_BAND_REQUIRED_VARIANTS,
  PTR_BAND_SPECS,
  ptrBandRepresentativeVariant,
  type PtrBandVariant,
} from "@/lib/platform-popup/ptr-reveal-contract";
import { platformPopupPatchReviewGroups } from "@/lib/platform-popup/popup-admin-patch";
import { frequencyModeToDismissSuppressMode } from "@/lib/platform-popup/dismiss-ssot";
import { platformPopupSurfacesForPresentation } from "@/lib/platform-popup/admin-surface-target-mode";
import { checkPopupCopyLengths } from "@/lib/platform-popup/creative-size-spec";
import {
  PLATFORM_POPUP_TOOLTIP_ANCHORS,
  normalizePlatformPopupAutoDismissSeconds,
  normalizePlatformPopupHexColor,
} from "@/lib/platform-popup/presentation-contract";
import { PLATFORM_POPUP_LIST_SHEET_MAX_STORES } from "@/lib/platform-popup/entry-queue-enrich";
import {
  normalizeAudienceUserIds,
  normalizePtrRevealAudienceMode,
  type PtrRevealAudienceMode,
} from "@/lib/platform-popup/ptr-reveal-audience";
import { invalidatePlatformPopupCatalog } from "@/lib/platform-popup/load-popup-candidates";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type PlatformPopupAdminUpsertInput = {
  name?: string;
  priority?: number;
  startAt?: string | null;
  endAt?: string | null;
  timezone?: string;
  suppressionMode?: string;
  suppressionDurationSeconds?: number | null;
  ctaType?: string;
  ctaTarget?: string;
  externalUrl?: string | null;
  surfaces?: string[];
  presentationType?: string;
  frequencyMode?: string;
  /** Persist A/B creative mode without requiring re-upload. */
  creativeMode?: "card" | "artwork";
  ctaLabel?: string | null;
  title?: string | null;
  body?: string | null;
  /** P-2: 팝업 준비된 소재(ready)의 대체 텍스트 — PTR 띠는 띠별 alt 를 업로드로만 바꾼다 */
  altText?: string | null;
  /** ptr_reveal only — ignored for interruptive popup campaigns */
  audienceMode?: PtrRevealAudienceMode | string;
  audienceUserIds?: string[];
  /** 진입 감사 PO-2·PO-3 (2026-11-17) — 진입 대기열 구분 · 자동 닫힘 초 · 그림 전체형 버튼 색 · 매장 목록 · 말풍선 위치 */
  queueClass?: string;
  autoDismissSeconds?: number | null;
  ctaBgColor?: string | null;
  ctaTextColor?: string | null;
  listStoreIds?: string[];
  tooltipAnchor?: string;
};

const STAGE4_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 진입 감사 4단계 칸 검사 — 모르는 값은 거절(조용히 기본값으로 바꾸지 않음) */
export function platformPopupEntryFieldsPatch(
  p: PlatformPopupAdminUpsertInput
): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string } {
  const out: Record<string, unknown> = {};
  if (p.queueClass != null) {
    if (p.queueClass !== "mandatory" && p.queueClass !== "optional") return { ok: false, error: "queue_class_invalid" };
    out.queue_class = p.queueClass;
  }
  if ("autoDismissSeconds" in p) {
    const v = p.autoDismissSeconds;
    if (v == null) out.auto_dismiss_seconds = null;
    else {
      const n = normalizePlatformPopupAutoDismissSeconds(v);
      if (n == null || n !== v) return { ok: false, error: "auto_dismiss_invalid" };
      out.auto_dismiss_seconds = n;
    }
  }
  for (const [k, col] of [
    ["ctaBgColor", "cta_bg_color"],
    ["ctaTextColor", "cta_text_color"],
  ] as const) {
    if (!(k in p)) continue;
    const raw = p[k];
    if (raw == null || String(raw).trim() === "") {
      out[col] = null;
      continue;
    }
    const c = normalizePlatformPopupHexColor(raw);
    if (!c) return { ok: false, error: "cta_color_invalid" };
    out[col] = c.toUpperCase();
  }
  if ("listStoreIds" in p) {
    const ids = Array.isArray(p.listStoreIds) ? p.listStoreIds.map((v) => String(v).trim()).filter(Boolean) : [];
    if (ids.some((id) => !STAGE4_UUID_RE.test(id))) return { ok: false, error: "list_store_ids_invalid" };
    const uniq = [...new Set(ids)];
    if (uniq.length > PLATFORM_POPUP_LIST_SHEET_MAX_STORES) return { ok: false, error: "list_store_ids_too_many" };
    out.list_store_ids = uniq;
  }
  if (p.tooltipAnchor != null) {
    if (!(PLATFORM_POPUP_TOOLTIP_ANCHORS as readonly string[]).includes(p.tooltipAnchor)) {
      return { ok: false, error: "tooltip_anchor_invalid" };
    }
    out.tooltip_anchor = p.tooltipAnchor;
  }
  return { ok: true, patch: out };
}

/** P-6: IANA 시간대 이름인지 — `Intl.DateTimeFormat` 이 받아들이는 값만 저장한다 */
export function isValidIanaTimezone(tz: string): boolean {
  const v = tz.trim();
  if (!v) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: v });
    return true;
  } catch {
    return false;
  }
}

function normalizeSurfaces(raw: string[] | undefined): PlatformPopupTargetSurface[] | { error: string } {
  if (!raw) return [];
  const out: PlatformPopupTargetSurface[] = [];
  for (const s of raw) {
    let v = String(s).trim().toUpperCase();
    if (v === "OWNER_OPS") v = "DELIVERY_OWNER";
    if (!isPlatformPopupTargetSurface(v)) return { error: `surface_invalid:${v}` };
    if (!out.includes(v)) out.push(v);
  }
  // GLOBAL is exclusive — never persist mixed with domain rows.
  if (out.includes("GLOBAL")) return ["GLOBAL"];
  return out;
}

async function createPlatformPopupAdminCampaignImpl(
  sb: SupabaseClient,
  input: {
    adminUserId: string;
    name: string;
    surfaces?: string[];
    priority?: number;
    timezone?: string;
    /** 생략 시 center_modal. `ptr_reveal` = 당겨서 새로고침 띠 광고 */
    presentationType?: string;
  }
): Promise<{ ok: true; id: string } | { ok: false; error: string; httpStatus?: number }> {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "name_required", httpStatus: 400 };
  const presentationType = String(input.presentationType ?? "center_modal").trim().toLowerCase();
  if (!isPlatformPopupAdminSelectablePresentation(presentationType)) {
    return { ok: false, error: "presentation_invalid", httpStatus: 400 };
  }

  const surfaces = normalizeSurfaces(
    platformPopupSurfacesForPresentation(presentationType, input.surfaces?.length ? input.surfaces : ["GLOBAL"])
  );
  if ("error" in surfaces) return { ok: false, error: surfaces.error, httpStatus: 400 };
  const createTz = (input.timezone ?? PLATFORM_POPUP_DEFAULT_TIMEZONE).trim() || PLATFORM_POPUP_DEFAULT_TIMEZONE;
  if (!isValidIanaTimezone(createTz)) return { ok: false, error: "timezone_invalid", httpStatus: 400 };

  const { data, error } = await sb
    .from("platform_popup_campaigns")
    .insert({
      name,
      status: "draft",
      approval_status: "not_submitted",
      priority: Number.isFinite(input.priority) ? Number(input.priority) : 0,
      timezone: createTz,
      // DS-5 (Owner 「설계안대로」 2026-11-04): 이동 경로 기본값(/market) 없음 — 초안은 빈칸, 검토 요청·저장 때 입력을 요구한다
      cta_type: "internal_page",
      cta_target: "",
      external_url: null,
      presentation_type: presentationType,
      // PTR 띠 광고는 생성 시 허용 목록(빈 목록 = 누구에게도 미노출, fail-closed) — 공개는 관리자가 명시적으로 전환
      ...(presentationType === "ptr_reveal" ? { audience_mode: "allowlist", audience_user_ids: [] } : {}),
      frequency_mode: "once_per_session",
      suppression_mode: "SESSION",
      created_by: input.adminUserId,
    })
    .select("id")
    .maybeSingle();

  if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-writer]", error), httpStatus: 500 };
  if (!data?.id) return { ok: false, error: "create_failed", httpStatus: 500 };

  if (surfaces.length) {
    const { error: sErr } = await sb.from("platform_popup_campaign_surfaces").insert(
      surfaces.map((surface) => ({ campaign_id: data.id, surface }))
    );
    if (sErr) return { ok: false, error: dbErrorCode("save_failed", "[admin-campaign-writer]", sErr), httpStatus: 500 };
  }

  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "platform_popup_campaign",
    target_id: data.id,
    action: "platform_popup.create",
    before_json: null,
    after_json: { name, surfaces, presentationType },
  });

  return { ok: true, id: data.id as string };
}

async function updatePlatformPopupAdminCampaignImpl(
  sb: SupabaseClient,
  input: {
    campaignId: string;
    adminUserId: string;
    patch: PlatformPopupAdminUpsertInput;
    materialTouched?: PlatformPopupMaterialField[];
  }
): Promise<
  | { ok: true; id: string; revertedToReview: boolean }
  | { ok: false; error: string; httpStatus?: number }
> {
  const campaignId = input.campaignId.trim();
  if (!campaignId) return { ok: false, error: "missing_id", httpStatus: 400 };

  const { data: current, error: fetchErr } = await sb
    .from("platform_popup_campaigns")
    .select(
      "id, name, status, approval_status, priority, start_at, end_at, timezone, suppression_mode, suppression_duration_seconds, cta_type, cta_target, external_url, presentation_type, owner_request_id"
    )
    .eq("id", campaignId)
    .maybeSingle();

  if (fetchErr) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-writer]", fetchErr), httpStatus: 500 };
  if (!current) return { ok: false, error: "not_found", httpStatus: 404 };

  if (current.status === "ended") {
    return { ok: false, error: "ended_immutable", httpStatus: 409 };
  }

  const patch: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (input.patch.name != null) {
    const name = input.patch.name.trim();
    if (!name) return { ok: false, error: "name_required", httpStatus: 400 };
    patch.name = name;
  }
  if (input.patch.priority != null) {
    if (!Number.isFinite(input.patch.priority)) {
      return { ok: false, error: "priority_invalid", httpStatus: 400 };
    }
    patch.priority = Math.trunc(input.patch.priority);
  }
  if (input.patch.timezone != null) {
    const tz = input.patch.timezone.trim();
    if (!tz) return { ok: false, error: "timezone_required", httpStatus: 400 };
    if (!isValidIanaTimezone(tz)) return { ok: false, error: "timezone_invalid", httpStatus: 400 };
    patch.timezone = tz;
  }
  if ("startAt" in input.patch) patch.start_at = input.patch.startAt || null;
  if ("endAt" in input.patch) patch.end_at = input.patch.endAt || null;

  if (input.patch.suppressionMode != null) {
    const mode = String(input.patch.suppressionMode).trim().toUpperCase();
    if (!isPlatformPopupSuppressionMode(mode)) {
      return { ok: false, error: "suppression_invalid", httpStatus: 400 };
    }
    patch.suppression_mode = mode;
  }
  if ("suppressionDurationSeconds" in input.patch) {
    const d = input.patch.suppressionDurationSeconds;
    if (d != null && (!(Number.isFinite(d) && d > 0))) {
      return { ok: false, error: "suppression_duration_invalid", httpStatus: 400 };
    }
    patch.suppression_duration_seconds = d ?? null;
  }

  if (input.patch.presentationType != null) {
    const p = String(input.patch.presentationType).trim().toLowerCase();
    if (!isPlatformPopupPresentationType(p) || !isPlatformPopupAdminSelectablePresentation(p)) {
      return { ok: false, error: "presentation_invalid", httpStatus: 400 };
    }
    // 팝업 ↔ PTR 띠 배너 전환 금지 — 소재 규격이 달라 팝업이 PTR 로(또는 반대로) 노출되는 것을 막는다.
    if (
      isPlatformPopupPtrRevealPresentation(p) !==
      isPlatformPopupPtrRevealPresentation(current.presentation_type as string | null)
    ) {
      return { ok: false, error: "presentation_family_locked", httpStatus: 409 };
    }
    patch.presentation_type = p;
  }
  if (input.patch.frequencyMode != null) {
    const f = String(input.patch.frequencyMode).trim().toLowerCase();
    if (!isPlatformPopupFrequencyMode(f)) {
      return { ok: false, error: "frequency_invalid", httpStatus: 400 };
    }
    patch.frequency_mode = f;
    // 빈도 = 숨김 정본 — 숨김 모드를 따로 받지 않았으면 빈도에서 만든다(두 어드민 화면 같은 결과 · 광고 감사 2026-12-01 §1)
    if (input.patch.suppressionMode == null) patch.suppression_mode = frequencyModeToDismissSuppressMode(f);
  }

  const isPtrCurrent = isPlatformPopupPtrRevealPresentation(current.presentation_type as string | null);
  if (input.patch.audienceMode != null || "audienceUserIds" in input.patch) {
    if (!isPtrCurrent) {
      return { ok: false, error: "audience_ptr_only", httpStatus: 400 };
    }
    if (input.patch.audienceMode != null) {
      const mode = normalizePtrRevealAudienceMode(input.patch.audienceMode);
      patch.audience_mode = mode;
    }
    if ("audienceUserIds" in input.patch) {
      const normalized = normalizeAudienceUserIds(input.patch.audienceUserIds);
      if (!normalized.ok) return { ok: false, error: normalized.error, httpStatus: 400 };
      patch.audience_user_ids = normalized.ids;
    }
  }

  const entryFields = platformPopupEntryFieldsPatch(input.patch);
  if (!entryFields.ok) return { ok: false, error: entryFields.error, httpStatus: 400 };
  Object.assign(patch, entryFields.patch);

  // 재감사: 제목·본문·버튼 글 길이(`creative-size-spec.ts`) — 넘으면 거절(조용히 자르지 않음)
  {
    const copy = checkPopupCopyLengths({
      title: "title" in input.patch ? input.patch.title : null,
      body: "body" in input.patch ? input.patch.body : null,
      ctaLabel: "ctaLabel" in input.patch ? input.patch.ctaLabel : null,
    });
    if (!copy.ok) return { ok: false, error: copy.error, httpStatus: 400 };
  }
  if ("ctaLabel" in input.patch) {
    const label = input.patch.ctaLabel?.trim() || null;
    patch.cta_label = label;
  }
  if ("title" in input.patch) {
    patch.title = input.patch.title?.trim() || null;
  }
  if ("body" in input.patch) {
    patch.body = input.patch.body?.trim() || null;
  }

  if (input.patch.ctaType != null || input.patch.ctaTarget != null || "externalUrl" in input.patch) {
    const ctaType = String(input.patch.ctaType ?? current.cta_type).trim().toLowerCase();
    if (!isPlatformPopupCtaType(ctaType)) {
      return { ok: false, error: "cta_type_invalid", httpStatus: 400 };
    }
    const ctaTargetRaw =
      input.patch.ctaTarget != null ? String(input.patch.ctaTarget).trim() : String(current.cta_target ?? "");
    // DS-5: 앱 안 경로 CTA 가 빈칸이면 /market 으로 바꾸지 않고 막는다(기존 진행 중 행의 저장값은 건드리지 않음)
    if (ctaType === "internal_page" && !ctaTargetRaw) {
      return { ok: false, error: "cta_target_required", httpStatus: 400 };
    }
    const ctaTarget = ctaTargetRaw;
    const externalUrl =
      "externalUrl" in input.patch
        ? input.patch.externalUrl?.trim() || null
        : (current.external_url as string | null);
    const cta = validatePlatformPopupCta({ ctaType, ctaTarget, externalUrl });
    if (!cta.ok) return { ok: false, error: `cta_invalid:${cta.error}`, httpStatus: 400 };
    patch.cta_type = cta.value.ctaType;
    patch.cta_target = cta.value.ctaTarget;
    patch.external_url = cta.value.externalUrl;
  }

  const startAt = ("start_at" in patch ? patch.start_at : current.start_at) as string | null;
  const endAt = ("end_at" in patch ? patch.end_at : current.end_at) as string | null;
  if (startAt && endAt) {
    const a = new Date(startAt).getTime();
    const b = new Date(endAt).getTime();
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) {
      return { ok: false, error: "schedule_invalid", httpStatus: 400 };
    }
  }

  const nextMode = String(patch.suppression_mode ?? current.suppression_mode).toUpperCase();
  const nextDuration =
    "suppression_duration_seconds" in patch
      ? (patch.suppression_duration_seconds as number | null)
      : (current.suppression_duration_seconds as number | null);
  if (nextMode === "DURATION" && !(nextDuration != null && nextDuration > 0)) {
    return { ok: false, error: "suppression_duration_required", httpStatus: 400 };
  }

  let surfacesChanged = false;
  /** 바꿀 노출 위치 — 아래 DB 함수가 캠페인 갱신과 한 트랜잭션으로 쓴다(광고 감사 2026-12-01 §1) */
  let surfacesToWrite: string[] | null = null;
  // P3 / RA-5: 바꾼 뒤 형태가 말풍선이면 노출 위치 = 홈 고정(이미 홈이면 아래 「같으면 안 바꿈」으로 그대로)
  const requestedSurfaces = platformPopupSurfacesForPresentation(
    (patch.presentation_type as string | undefined) ?? (current.presentation_type as string | null),
    input.patch.surfaces
  );
  if (requestedSurfaces) {
    const surfaces = normalizeSurfaces(requestedSurfaces);
    if ("error" in surfaces) return { ok: false, error: surfaces.error, httpStatus: 400 };
    if (!surfaces.length) return { ok: false, error: "surface_required", httpStatus: 400 };
    // P-1: 지금 저장된 노출 위치와 같으면 바꾸지 않는다(재검토 사유 아님)
    const { data: curSurfRows, error: curSurfErr } = await sb
      .from("platform_popup_campaign_surfaces")
      .select("surface")
      .eq("campaign_id", campaignId);
    if (curSurfErr) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-writer]", curSurfErr), httpStatus: 500 };
    const curSurfaces = normalizeSurfaces(
      ((curSurfRows ?? []) as { surface: string }[]).map((r) => String(r.surface))
    );
    const unchanged =
      !("error" in curSurfaces) &&
      curSurfaces.length === surfaces.length &&
      surfaces.every((x) => curSurfaces.includes(x));
    if (!unchanged) {
      surfacesToWrite = surfaces;
      surfacesChanged = true;
    }
  }

  // P-2: 팝업 준비된 소재 대체 텍스트 (PTR 띠는 띠별 업로드로만)
  const altTextRequested = "altText" in input.patch && !isPtrCurrent;
  const nextAltText = altTextRequested ? input.patch.altText?.trim() || null : null;

  // P-1: 소재 형태(카드·아트워크)는 준비된 소재의 지금 값과 다를 때만 바뀐 것으로 본다
  let creativeModeChanged = false;
  let altTextChanged = false;
  const wantsCreativeMode = input.patch.creativeMode === "artwork" || input.patch.creativeMode === "card";
  if (wantsCreativeMode && isPtrCurrent) {
    return { ok: false, error: "creative_mode_invalid_for_ptr", httpStatus: 400 };
  }
  if (wantsCreativeMode || altTextRequested) {
    const { data: readyRows, error: readyErr } = await sb
      .from("platform_popup_creatives")
      .select("creative_mode, alt_text, aspect_w, aspect_h")
      .eq("campaign_id", campaignId)
      .eq("status", "ready");
    if (readyErr) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-writer]", readyErr), httpStatus: 500 };
    const rows = (readyRows ?? []) as {
      creative_mode: string | null;
      alt_text: string | null;
      aspect_w: number | null;
      aspect_h: number | null;
    }[];
    if (wantsCreativeMode) {
      creativeModeChanged = rows.some((r) => (r.creative_mode ?? "card") !== input.patch.creativeMode);
      // 진입 감사 PO-6 (2026-11-17): 카드형은 36:25 소재만 허용(DB CHECK `platform_popup_creatives_card_aspect_36_25`).
      // 예전에는 캠페인 행을 먼저 바꾼 뒤 소재 형태 변경이 DB 제약에 걸려 일부만 저장됐다 — 쓰기 전에 거절한다.
      if (
        creativeModeChanged &&
        input.patch.creativeMode === "card" &&
        rows.some((r) => !(r.aspect_w === 36 && r.aspect_h === 25))
      ) {
        return { ok: false, error: "creative_needs_card_crop", httpStatus: 400 };
      }
    }
    if (altTextRequested) {
      altTextChanged = rows.some((r) => (r.alt_text?.trim() || null) !== nextAltText);
    }
  }

  // 재검토 묶음 = 화면 확인창과 같은 함수(`platformPopupPatchReviewGroups`) — 실제로 안 바뀐 노출 위치·소재 형태·대체 텍스트는 뺀다
  const operatorPopup = !(current as { owner_request_id?: string | null }).owner_request_id;
  const effectiveBody: Record<string, unknown> = { ...input.patch };
  delete effectiveBody.materialTouched;
  if (!surfacesChanged) delete effectiveBody.surfaces;
  else effectiveBody.surfaces = requestedSurfaces;
  if (!creativeModeChanged) delete effectiveBody.creativeMode;
  if (!altTextChanged) delete effectiveBody.altText;
  const material = platformPopupPatchReviewGroups(effectiveBody, { operatorPopup });
  for (const m of input.materialTouched ?? []) material.add(m);
  // E-2 (Owner 2026-11-04): 운영자 팝업(사장님 신청 없음)은 기간만 바꿀 때 재검토로 되돌리지 않는다 — 관리자가 곧 승인자.
  if (operatorPopup) material.delete("schedule");

  let revertedToReview = false;
  if (
    material.size > 0 &&
    platformPopupMaterialEditRequiresReview(
      current.status as import("@/lib/platform-popup/types").PlatformPopupCampaignStatus
    )
  ) {
    patch.status = "pending_review";
    patch.approval_status = "pending_review";
    patch.approved_by = null;
    patch.approved_at = null;
    revertedToReview = true;
  }

  /**
   * 노출 위치 교체 + 캠페인 갱신(재검토 전환 포함)을 한 트랜잭션으로 — 예전에는 지우기→넣기→갱신이 따로 실행돼,
   * 넣기가 실패하면 노출 중 팝업의 노출 위치가 0개가 되어 앱에서 사라졌다(광고 감사 2026-12-01 §1 · DB 20271202100000).
   */
  const { error: updErr } = await sb.rpc("admin_platform_popup_apply_update", {
    p_campaign_id: campaignId,
    p_patch: patch,
    p_surfaces: surfacesToWrite,
  });
  if (updErr) return { ok: false, error: dbErrorCode("save_failed", "[admin-campaign-writer]", updErr), httpStatus: 500 };

  if (altTextChanged) {
    const { error: altErr } = await sb
      .from("platform_popup_creatives")
      .update({ alt_text: nextAltText, updated_at: new Date().toISOString() })
      .eq("campaign_id", campaignId)
      .eq("status", "ready");
    if (altErr) return { ok: false, error: dbErrorCode("save_failed", "[admin-campaign-writer]", altErr), httpStatus: 500 };
  }

  if (creativeModeChanged && (input.patch.creativeMode === "artwork" || input.patch.creativeMode === "card")) {
    const mode = input.patch.creativeMode;
    const { error: modeErr } = await sb
      .from("platform_popup_creatives")
      .update({ creative_mode: mode, updated_at: new Date().toISOString() })
      .eq("campaign_id", campaignId)
      .eq("status", "ready");
    if (modeErr) return { ok: false, error: dbErrorCode("save_failed", "[admin-campaign-writer]", modeErr), httpStatus: 500 };
  }

  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "platform_popup_campaign",
    target_id: campaignId,
    action: revertedToReview ? "platform_popup.material_edit_review" : "platform_popup.update",
    before_json: {
      status: current.status,
      approval_status: current.approval_status,
    },
    after_json: {
      patch,
      material: [...material],
      revertedToReview,
    },
  });

  return { ok: true, id: campaignId, revertedToReview };
}

async function replacePlatformPopupReadyCreativeImpl(
  sb: SupabaseClient,
  input: {
    campaignId: string;
    adminUserId: string;
    assetPath: string;
    assetUrl: string;
    altText?: string | null;
    aspectW?: number;
    aspectH?: number;
    creativeMode?: "card" | "artwork" | "ptr_band";
    /** creativeMode=ptr_band 전용 */
    ptrBandVariant?: PtrBandVariant;
  }
): Promise<{ ok: true; creativeId: string; revertedToReview: boolean } | { ok: false; error: string; httpStatus?: number }> {
  const campaignId = input.campaignId.trim();
  if (!campaignId) return { ok: false, error: "missing_id", httpStatus: 400 };

  const { data: campaign, error: cErr } = await sb
    .from("platform_popup_campaigns")
    .select("id, status, presentation_type")
    .eq("id", campaignId)
    .maybeSingle();
  if (cErr) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-writer]", cErr), httpStatus: 500 };
  if (!campaign) return { ok: false, error: "not_found", httpStatus: 404 };
  if (campaign.status === "ended") return { ok: false, error: "ended_immutable", httpStatus: 409 };

  const isPtrCampaign = isPlatformPopupPtrRevealPresentation(
    (campaign as { presentation_type?: string | null }).presentation_type
  );
  if (isPtrCampaign !== (input.creativeMode === "ptr_band")) {
    // PTR 캠페인 ↔ ptr_band 소재만 짝 — 팝업 소재가 PTR 로, PTR 띠가 팝업으로 쓰이지 않게.
    return { ok: false, error: "creative_mode_presentation_mismatch", httpStatus: 400 };
  }

  const creativeMode =
    input.creativeMode === "ptr_band" ? "ptr_band" : input.creativeMode === "artwork" ? "artwork" : "card";
  const ptrVariant = normalizePtrBandVariant(input.ptrBandVariant);
  const aspectW =
    creativeMode === "ptr_band"
      ? PTR_BAND_SPECS[ptrVariant].aspectW
      : creativeMode === "artwork" && input.aspectW && input.aspectW > 0
        ? Math.trunc(input.aspectW)
        : 36;
  const aspectH =
    creativeMode === "ptr_band"
      ? PTR_BAND_SPECS[ptrVariant].aspectH
      : creativeMode === "artwork" && input.aspectH && input.aspectH > 0
        ? Math.trunc(input.aspectH)
        : 25;

  if (creativeMode === "ptr_band") {
    // 같은 변형의 ready 만 교체 — 휴대폰·태블릿 띠·로고는 각각 1개씩 ready 유지.
    const { error: rejErr } = await sb
      .from("platform_popup_creatives")
      .update({ status: "rejected", updated_at: new Date().toISOString() })
      .eq("campaign_id", campaignId)
      .eq("status", "ready")
      .eq("variant", ptrVariant);
    if (rejErr) return { ok: false, error: dbErrorCode("save_failed", "[admin-campaign-writer]", rejErr), httpStatus: 500 };
  } else {
    await sb
      .from("platform_popup_creatives")
      .update({ status: "rejected", updated_at: new Date().toISOString() })
      .eq("campaign_id", campaignId)
      .eq("status", "ready");
  }

  const row: Record<string, unknown> = {
    campaign_id: campaignId,
    asset_path: input.assetPath,
    asset_url: input.assetUrl,
    aspect_w: aspectW,
    aspect_h: aspectH,
    creative_mode: creativeMode,
    alt_text: input.altText?.trim() || null,
    status: "ready",
  };
  // `variant` 컬럼은 PTR 마이그레이션 이후에만 존재 — 기존 팝업 경로는 컬럼을 참조하지 않는다(기본값 default).
  if (creativeMode === "ptr_band") row.variant = ptrVariant;

  const { data: created, error: insErr } = await sb
    .from("platform_popup_creatives")
    .insert(row)
    .select("id")
    .maybeSingle();

  if (insErr) return { ok: false, error: dbErrorCode("save_failed", "[admin-campaign-writer]", insErr), httpStatus: 500 };
  if (!created?.id) return { ok: false, error: "creative_create_failed", httpStatus: 500 };

  let revertedToReview = false;
  if (
    platformPopupMaterialEditRequiresReview(
      String(campaign.status) as import("@/lib/platform-popup/types").PlatformPopupCampaignStatus
    )
  ) {
    await sb
      .from("platform_popup_campaigns")
      .update({
        status: "pending_review",
        approval_status: "pending_review",
        approved_by: null,
        approved_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", campaignId);
    revertedToReview = true;
  } else {
    await sb
      .from("platform_popup_campaigns")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", campaignId);
  }

  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "platform_popup_campaign",
    target_id: campaignId,
    action: "platform_popup.creative_changed",
    before_json: null,
    after_json: {
      creativeId: created.id,
      assetPath: input.assetPath,
      creativeMode,
      ...(creativeMode === "ptr_band" ? { variant: ptrVariant } : {}),
      revertedToReview,
    },
  });

  return { ok: true, creativeId: created.id as string, revertedToReview };
}

export async function loadSnapshotForApproval(
  sb: SupabaseClient,
  campaignId: string
): Promise<PlatformPopupAdminCampaignSnapshot | null> {
  const { data: row } = await sb
    .from("platform_popup_campaigns")
    .select(
      "name, status, approval_status, priority, start_at, end_at, timezone, suppression_mode, suppression_duration_seconds, cta_type, cta_target, external_url, presentation_type"
    )
    .eq("id", campaignId)
    .maybeSingle();
  if (!row) return null;

  // PTR 캠페인은 변형별 ready 가 여러 개 — `*` 로 읽어 variant 컬럼 유무(마이그레이션 전후)와 무관하게 동작.
  const [{ data: surfaces }, { data: readyCreatives }] = await Promise.all([
    sb.from("platform_popup_campaign_surfaces").select("surface").eq("campaign_id", campaignId),
    sb
      .from("platform_popup_creatives")
      .select("*")
      .eq("campaign_id", campaignId)
      .eq("status", "ready"),
  ]);
  const readyRows = (readyCreatives ?? []) as Array<Record<string, unknown>>;
  // 광고 설계 v4 §3-7: 대표 소재 = 휴대폰 띠, 없으면 태블릿 띠 (`ptrBandRepresentativeVariant`)
  const representative = ptrBandRepresentativeVariant(readyRows.map((r) => r.variant as string | null));
  const creative =
    readyRows.find((r) => normalizePtrBandVariant(r.variant as string | null) === (representative ?? "default")) ?? null;
  const isPtr = isPlatformPopupPtrRevealPresentation(
    (row as { presentation_type?: string | null }).presentation_type
  );

  return {
    name: String(row.name ?? ""),
    status: row.status,
    approvalStatus: row.approval_status,
    priority: Number(row.priority ?? 0),
    startAt: row.start_at,
    endAt: row.end_at,
    timezone: String(row.timezone ?? ""),
    suppressionMode: row.suppression_mode as PlatformPopupSuppressionMode,
    suppressionDurationSeconds: row.suppression_duration_seconds,
    ctaType: row.cta_type as PlatformPopupCtaType,
    ctaTarget: String(row.cta_target ?? ""),
    externalUrl: row.external_url,
    surfaces: (surfaces ?? []).map((s) => (s as { surface: PlatformPopupTargetSurface }).surface),
    presentationType: (row as { presentation_type?: string | null }).presentation_type ?? null,
    ptrBandVariants: isPtr
      ? readyRows
          .filter((r) => r.creative_mode === "ptr_band")
          .map((r) => normalizePtrBandVariant(r.variant as string | null))
      : undefined,
    creative: creative
      ? {
          id: String((creative as { id: string }).id),
          status: String((creative as { status: string }).status),
          aspectW: Number((creative as { aspect_w: number }).aspect_w),
          aspectH: Number((creative as { aspect_h: number }).aspect_h),
          creativeMode: (creative as { creative_mode?: string | null }).creative_mode ?? null,
          assetPath: String((creative as { asset_path: string }).asset_path),
          assetUrl: (creative as { asset_url: string | null }).asset_url,
        }
      : null,
  };
}

export { validatePlatformPopupCampaignForApproval };

/**
 * 캠페인 복사 — 설정·대상 화면·ready 소재(같은 저장 파일 재사용)를 새 draft 로.
 * 승인·기간은 복사하지 않는다(새 캠페인은 다시 승인). 원본 소재 파일은 삭제 경로가 없어 공유해도 안전.
 */
async function copyPlatformPopupAdminCampaignImpl(
  sb: SupabaseClient,
  input: { campaignId: string; adminUserId: string; nameSuffix: string }
): Promise<{ ok: true; id: string } | { ok: false; error: string; httpStatus?: number }> {
  const sourceId = input.campaignId.trim();
  if (!sourceId) return { ok: false, error: "missing_id", httpStatus: 400 };

  const { data: src, error: srcErr } = await sb
    .from("platform_popup_campaigns")
    .select(
      // 재감사: `*` — 진입 감사 4단계 칸(진입 순서·자동 닫힘·버튼 색·매장 목록·말풍선 위치)도 복사
      "*"
    )
    .eq("id", sourceId)
    .maybeSingle();
  if (srcErr) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-writer]", srcErr), httpStatus: 500 };
  if (!src) return { ok: false, error: "not_found", httpStatus: 404 };
  if ((src as { owner_store_id?: string | null }).owner_store_id) {
    // 오너 요청 캠페인은 오너 요청 흐름 소유 — 관리자 복사 대상 아님
    return { ok: false, error: "owner_campaign_copy_forbidden", httpStatus: 409 };
  }
  const s = src as Record<string, unknown>;
  // PTR: 노출 대상(허용 목록)도 복사 — 복사본이 공개(all)로 바뀌어 승인 시 의도치 않게 공개 노출되는 것 방지
  let audienceCopy: Record<string, unknown> | null = null;
  if (isPlatformPopupPtrRevealPresentation(s.presentation_type as string | null)) {
    const { data: aud, error: audErr } = await sb
      .from("platform_popup_campaigns")
      .select("audience_mode, audience_user_ids")
      .eq("id", sourceId)
      .maybeSingle();
    if (audErr) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-writer]", audErr), httpStatus: 500 };
    const a = (aud ?? {}) as { audience_mode?: string | null; audience_user_ids?: string[] | null };
    audienceCopy = {
      audience_mode: normalizePtrRevealAudienceMode(a.audience_mode),
      audience_user_ids: Array.isArray(a.audience_user_ids) ? a.audience_user_ids : [],
    };
  }

  const { data: created, error: insErr } = await sb
    .from("platform_popup_campaigns")
    .insert({
      name: `${String(s.name ?? "").trim()}${input.nameSuffix}`.slice(0, 200),
      status: "draft",
      approval_status: "not_submitted",
      priority: s.priority ?? 0,
      timezone: s.timezone ?? PLATFORM_POPUP_DEFAULT_TIMEZONE,
      suppression_mode: s.suppression_mode ?? "SESSION",
      suppression_duration_seconds: s.suppression_duration_seconds ?? null,
      cta_type: s.cta_type,
      cta_target: s.cta_target,
      external_url: s.external_url ?? null,
      cta_label: s.cta_label ?? null,
      title: s.title ?? null,
      body: s.body ?? null,
      presentation_type: s.presentation_type,
      frequency_mode: s.frequency_mode ?? "once_per_session",
      queue_class: s.queue_class ?? "optional",
      auto_dismiss_seconds: s.auto_dismiss_seconds ?? null,
      cta_bg_color: s.cta_bg_color ?? null,
      cta_text_color: s.cta_text_color ?? null,
      list_store_ids: s.list_store_ids ?? null,
      tooltip_anchor: s.tooltip_anchor ?? null,
      created_by: input.adminUserId,
      ...(audienceCopy ?? {}),
    })
    .select("id")
    .maybeSingle();
  if (insErr) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-writer]", insErr), httpStatus: 500 };
  if (!created?.id) return { ok: false, error: "create_failed", httpStatus: 500 };
  const newId = created.id as string;

  const [{ data: surfaces }, { data: creatives }] = await Promise.all([
    sb.from("platform_popup_campaign_surfaces").select("surface").eq("campaign_id", sourceId),
    sb.from("platform_popup_creatives").select("*").eq("campaign_id", sourceId).eq("status", "ready"),
  ]);
  if (surfaces?.length) {
    const { error } = await sb.from("platform_popup_campaign_surfaces").insert(
      surfaces.map((r) => ({ campaign_id: newId, surface: (r as { surface: string }).surface }))
    );
    if (error) return { ok: false, error: dbErrorCode("save_failed", "[admin-campaign-writer]", error), httpStatus: 500 };
  }
  if (creatives?.length) {
    const rows = (creatives as Array<Record<string, unknown>>).map((c) => {
      const row: Record<string, unknown> = {
        campaign_id: newId,
        asset_path: c.asset_path,
        asset_url: c.asset_url,
        aspect_w: c.aspect_w,
        aspect_h: c.aspect_h,
        creative_mode: c.creative_mode,
        alt_text: c.alt_text ?? null,
        status: "ready",
      };
      if (c.creative_mode === "ptr_band") row.variant = c.variant;
      return row;
    });
    const { error } = await sb.from("platform_popup_creatives").insert(rows);
    if (error) return { ok: false, error: dbErrorCode("save_failed", "[admin-campaign-writer]", error), httpStatus: 500 };
  }

  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "platform_popup_campaign",
    target_id: newId,
    action: "platform_popup.copy",
    before_json: { sourceCampaignId: sourceId },
    after_json: { surfaces: surfaces?.length ?? 0, creatives: creatives?.length ?? 0 },
  });

  return { ok: true, id: newId };
}

/**
 * PTR 띠 소재 변형 삭제(ready → rejected, 저장 파일은 유지·감사 로그 기록).
 * 광고 설계 v4 §3-7: 태블릿 띠·로고가 필수 — 노출 중·예약 중에는 삭제 불가(교체만). 휴대폰 띠는 선택(지우면 휴대폰은 태블릿 띠 가운데).
 * 노출 중 변경은 재검토로 전환.
 */
async function removePlatformPopupPtrBandVariantImpl(
  sb: SupabaseClient,
  input: { campaignId: string; adminUserId: string; variant: string; reason?: string | null }
): Promise<{ ok: true; revertedToReview: boolean; removed: number } | { ok: false; error: string; httpStatus?: number }> {
  const campaignId = input.campaignId.trim();
  if (!campaignId) return { ok: false, error: "missing_id", httpStatus: 400 };
  const variant = String(input.variant ?? "").trim().toLowerCase();
  if (variant !== "default" && variant !== "tablet" && variant !== "logo") {
    return { ok: false, error: "variant_invalid", httpStatus: 400 };
  }

  const { data: campaign, error: cErr } = await sb
    .from("platform_popup_campaigns")
    .select("id, status, presentation_type")
    .eq("id", campaignId)
    .maybeSingle();
  if (cErr) return { ok: false, error: dbErrorCode("load_failed", "[admin-campaign-writer]", cErr), httpStatus: 500 };
  if (!campaign) return { ok: false, error: "not_found", httpStatus: 404 };
  if (!isPlatformPopupPtrRevealPresentation((campaign as { presentation_type?: string | null }).presentation_type)) {
    return { ok: false, error: "creative_mode_presentation_mismatch", httpStatus: 400 };
  }
  const status = String(campaign.status) as import("@/lib/platform-popup/types").PlatformPopupCampaignStatus;
  if (status === "ended") return { ok: false, error: "ended_immutable", httpStatus: 409 };
  const live = platformPopupMaterialEditRequiresReview(status);
  if (live && (PTR_BAND_REQUIRED_VARIANTS as readonly string[]).includes(variant)) {
    return { ok: false, error: "ptr_band_required_live", httpStatus: 409 };
  }

  const { data: removedRows, error: rmErr } = await sb
    .from("platform_popup_creatives")
    .update({ status: "rejected", updated_at: new Date().toISOString() })
    .eq("campaign_id", campaignId)
    .eq("status", "ready")
    .eq("variant", variant)
    .select("id");
  if (rmErr) return { ok: false, error: dbErrorCode("save_failed", "[admin-campaign-writer]", rmErr), httpStatus: 500 };
  const removed = (removedRows ?? []).length;
  if (removed === 0) return { ok: false, error: "creative_not_found", httpStatus: 404 };

  let revertedToReview = false;
  if (live) {
    await sb
      .from("platform_popup_campaigns")
      .update({
        status: "pending_review",
        approval_status: "pending_review",
        approved_by: null,
        approved_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", campaignId);
    revertedToReview = true;
  } else {
    await sb.from("platform_popup_campaigns").update({ updated_at: new Date().toISOString() }).eq("id", campaignId);
  }

  await appendAuditLog(sb, {
    actor_type: "admin",
    actor_id: input.adminUserId,
    target_type: "platform_popup_campaign",
    target_id: campaignId,
    action: "platform_popup.creative_removed",
    before_json: null,
    after_json: { variant, removed, revertedToReview, ...(input.reason ? { reason: input.reason } : {}) },
  });

  return { ok: true, revertedToReview, removed };
}

/**
 * D7 (Owner 「설계안대로 진행」 2026-11-30 · docs/audit/ads-dashboard-live12-fix-design-2026-11-30.md §2 D7)
 * 목록 「새 팝업」은 누르는 순간 초안 행을 만든다 → 손대지 않고 나가면 빈 초안이 쌓였다(운영 20건).
 * 같은 관리자가 만든 「빈 초안」이 있으면 새로 만들지 않고 그 id 를 돌려준다(관리자당 빈 초안 최대 1건).
 * 빈 초안 = 운영자 직접 · draft · not_submitted · 기간 없음 · 삭제 표시 없음 · 이름이 기본값 · 당김 광고 아님 · 소재 0 · 노출 기록 0
 *   · **한 번도 저장하지 않음**(updated_at = created_at — 저장 PATCH 는 updated_at 을 바꾼다 · 위치·우선순위만 바꾼 초안도 제외).
 * 이름이 기본값이 아니면(작업 중인 초안) 건드리지 않는다. 조회 실패 = null(새로 만든다 — 기존 동작).
 */
export async function findReusableBlankPopupDraft(
  sb: SupabaseClient,
  adminUserId: string,
  defaultNames: readonly string[]
): Promise<string | null> {
  const names = defaultNames.map((n) => n.trim()).filter(Boolean);
  if (!adminUserId || names.length === 0) return null;
  const { data, error } = await sb
    .from("platform_popup_campaigns")
    .select("id, created_at, updated_at")
    .eq("created_by", adminUserId)
    .eq("status", "draft")
    .eq("approval_status", "not_submitted")
    .is("start_at", null)
    .is("end_at", null)
    .is("deleted_at", null)
    .is("owner_store_id", null)
    .is("owner_request_id", null)
    .neq("presentation_type", "ptr_reveal")
    .in("name", names)
    .order("created_at", { ascending: false })
    .limit(5);
  if (error || !data?.length) return null;
  const neverSaved = (r: { created_at?: string | null; updated_at?: string | null }) => {
    const c = Date.parse(String(r.created_at ?? ""));
    const u = Date.parse(String(r.updated_at ?? ""));
    return Number.isFinite(c) && Number.isFinite(u) && Math.abs(u - c) < 1000;
  };
  const ids = (data as Array<{ id: string; created_at?: string | null; updated_at?: string | null }>)
    .filter(neverSaved)
    .map((r) => r.id);
  if (ids.length === 0) return null;
  const [creatives, events] = await Promise.all([
    sb.from("platform_popup_creatives").select("campaign_id").in("campaign_id", ids),
    sb.from("platform_popup_campaign_events").select("campaign_id").in("campaign_id", ids).limit(1000),
  ]);
  if (creatives.error || events.error) return null;
  const used = new Set<string>([
    ...((creatives.data ?? []) as Array<{ campaign_id: string }>).map((r) => r.campaign_id),
    ...((events.data ?? []) as Array<{ campaign_id: string }>).map((r) => r.campaign_id),
  ]);
  return ids.find((id) => !used.has(id)) ?? null;
}


/* 광고 감사 2026-12-01 후속 — 팝업 표를 바꾸는 경로: 끝나면 고객 조회용 공유 캐시를 비운다(성공·실패 모두 · 실패면 캐시만 새로 읽음) */

export async function createPlatformPopupAdminCampaign(...args: Parameters<typeof createPlatformPopupAdminCampaignImpl>): ReturnType<typeof createPlatformPopupAdminCampaignImpl> {
  try {
    return await createPlatformPopupAdminCampaignImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}

export async function updatePlatformPopupAdminCampaign(...args: Parameters<typeof updatePlatformPopupAdminCampaignImpl>): ReturnType<typeof updatePlatformPopupAdminCampaignImpl> {
  try {
    return await updatePlatformPopupAdminCampaignImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}

export async function replacePlatformPopupReadyCreative(...args: Parameters<typeof replacePlatformPopupReadyCreativeImpl>): ReturnType<typeof replacePlatformPopupReadyCreativeImpl> {
  try {
    return await replacePlatformPopupReadyCreativeImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}

export async function copyPlatformPopupAdminCampaign(...args: Parameters<typeof copyPlatformPopupAdminCampaignImpl>): ReturnType<typeof copyPlatformPopupAdminCampaignImpl> {
  try {
    return await copyPlatformPopupAdminCampaignImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}

export async function removePlatformPopupPtrBandVariant(...args: Parameters<typeof removePlatformPopupPtrBandVariantImpl>): ReturnType<typeof removePlatformPopupPtrBandVariantImpl> {
  try {
    return await removePlatformPopupPtrBandVariantImpl(...args);
  } finally {
    invalidatePlatformPopupCatalog();
  }
}
