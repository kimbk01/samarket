import { after, NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedUserId, getOptionalRouteHandlerCookieAuth } from "@/lib/auth/api-session";
import { buildRequestSessionMeta } from "@/lib/auth/request-device-info";
import {
  ME_PROFILE_GET_SESSION_TOUCH_THROTTLE_SEC,
  syncActiveSessionForUser,
  type SyncSessionTelemetry,
} from "@/lib/auth/server-guards";
import { createSupabaseRouteHandlerClient } from "@/lib/supabase/supabase-server-route";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import type { User } from "@supabase/supabase-js";
import type { ProfileRow, ProfileUpdatePayload } from "@/lib/profile/types";
import {
  createEmptyMeProfilePipelinePerf,
  runMeProfileReadPipeline,
  type MeProfilePipelinePerf,
} from "@/lib/profile/me-profile-read-pipeline";
import {
  clearMeProfileGetRouteCache,
  ME_PROFILE_GET_ROUTE_CACHE_TTL_MS,
  peekMeProfileGetRouteCache,
  setMeProfileGetRouteCache,
} from "@/lib/profile/me-profile-get-route-cache";
import {
  clearMeProfileResponseCachesForUser,
  ME_PROFILE_RESPONSE_CACHE_TTL_MS,
  peekMeProfileGetResponseCacheDetailed,
  setMeProfileGetResponseCache,
} from "@/lib/profile/me-profile-get-response-cache";
import { createEmptyProfileFetchMetrics, type ProfileFetchMetrics } from "@/lib/profile/fetch-profile-row-safe";
import { devPerfNow, logDevApiPerf } from "@/lib/dev/dev-api-perf-log";
import { normalizeAppLanguage, normalizeLanguagePreferenceForStorage } from "@/lib/i18n/config";
import { enforceProfileEnsureQuota } from "@/lib/security/rate-limit-presets";
import {
  clearProfileResponseCacheForUser,
  peekProfileResponseCache,
  PROFILE_RESPONSE_CACHE_TTL_MS as PROFILE_PROD_RESPONSE_CACHE_TTL_MS,
  setProfileResponseCache,
} from "@/lib/profile/profile-response-cache";
import { jsonError } from "@/lib/http/api-route";
import { guardBannedWords } from "@/lib/community-feed/banned-word-guard.server";
import { shouldBypassRouteMemoryCache } from "@/lib/http/route-cache-bypass";
import { isMemberNicknameTaken } from "@/lib/profile/member-nickname-policy";
import {
  isAllowedMemberAvatarUrl,
  isOwnProfileAvatarStoragePath,
  resolveMemberAvatarStorageOrigin,
} from "@/lib/profile/member-avatar-url-policy";
import { parseSupabasePublicObjectUrl } from "@/lib/media/canonical-image-path";
import { POST_IMAGES_BUCKET } from "@/lib/media/canonical-image-contract";
import { logRoutePerf } from "@/lib/http/route-perf-log";
import { computeProfileCompleted } from "@/lib/profile/profile-completed";
import {
  diffRemovedImageUrls,
  removeCanonicalImagesFromPublicUrls,
} from "@/lib/media/canonical-image-lifecycle.server";
import {
  applyExpectedConditions,
  expectedConditionsForPatch,
  parseProfilePatchExpected,
  PROFILE_CONFLICT_ERROR_CODE,
} from "@/lib/profile/profile-patch-concurrency";
export const dynamic = "force-dynamic";

/**
 * 감사 F1 (2026-12-04) — 함수 실행 전 구간 판정용. 모듈 적재 시각·인스턴스 첫 요청 여부를
 * `[perf-real-api-cost]`(이미 찍힐 때만)에 덧붙인다. 동작 변경 없음.
 */
const ME_PROFILE_ROUTE_MODULE_LOADED_AT = Date.now();
let meProfileRouteServedRequest = false;

type MeProfileInstanceMeta = {
  instance_first_request: 0 | 1;
  module_age_ms: number;
  x_vercel_id: string;
};

function takeMeProfileInstanceMeta(request: NextRequest): MeProfileInstanceMeta {
  const first = !meProfileRouteServedRequest;
  meProfileRouteServedRequest = true;
  return {
    instance_first_request: first ? 1 : 0,
    module_age_ms: Math.max(0, Date.now() - ME_PROFILE_ROUTE_MODULE_LOADED_AT),
    x_vercel_id: request.headers.get("x-vercel-id")?.trim() ?? "",
  };
}

type MeProfileServerTiming = {
  auth: number;
  getuser: number;
  /** true = getUser 가 응답 뒤(`after()`)로 미뤄져 핵심 경로에 없음 */
  getuserDeferred?: boolean;
  profile: number;
  admin: number;
};

function fmtServerTimingDur(ms: number): string {
  const n = Number.isFinite(ms) && ms > 0 ? ms : 0;
  return (Math.round(n * 10) / 10).toString();
}

/** 감사 F1 — 기기 Resource Timing 에서 바로 보이는 `Server-Timing` (GET 응답 전부) */
function applyMeProfileServerTiming<T extends Response>(res: T, t: MeProfileServerTiming): T {
  const getuser = t.getuserDeferred
    ? `getuser;desc="deferred";dur=0`
    : `getuser;dur=${fmtServerTimingDur(t.getuser)}`;
  res.headers.set(
    "Server-Timing",
    [
      `auth;dur=${fmtServerTimingDur(t.auth)}`,
      getuser,
      `profile;dur=${fmtServerTimingDur(t.profile)}`,
      `admin;dur=${fmtServerTimingDur(t.admin)}`,
    ].join(", ")
  );
  return res;
}

/**
 * GET /api/me/profile — 동일 userId 동시 요청이 `runMeProfileReadPipeline` 을 한 번만 타도록 (userId 키 분리, 실패 응답은 캐시하지 않음).
 * @see `PROFILE_ROUTE_PIPELINE_COALESCE_MS` — `[dev-api-perf]` 의 `profile_cache_ttl_ms` 설계 상한
 */
type MeProfilePipelineFlight = {
  profile: ProfileRow | null;
  profilePipelineMs: number;
  profileFetchMetrics: ProfileFetchMetrics;
  pipelineStepMs: MeProfilePipelinePerf;
  /** 핵심 경로에서 기다린 getUser ms (응답 뒤로 미뤘으면 0) */
  getUserMs: number;
  getUserCallCount: number;
  getUserDeferred: boolean;
};
const ME_PROFILE_PIPELINE_INFLIGHT = new Map<string, Promise<MeProfilePipelineFlight>>();
const PROFILE_ROUTE_PIPELINE_COALESCE_MS = ME_PROFILE_GET_ROUTE_CACHE_TTL_MS;

function buildProfilePipelineStepsJson(perf: MeProfilePipelinePerf): string {
  return JSON.stringify({
    ensure_user_profile_ms: perf.ensure_user_profile_ms,
    ensure_profile_total_ms: perf.ensure_profile_total_ms,
    ensure_profile_existing_check_ms: perf.ensure_profile_existing_check_ms,
    ensure_profile_auth_row_check_ms: perf.ensure_profile_auth_row_check_ms,
    ensure_profile_insert_ms: perf.ensure_profile_insert_ms,
    ensure_profile_upsert_ms: perf.ensure_profile_upsert_ms,
    ensure_profile_update_ms: perf.ensure_profile_update_ms,
    ensure_profile_rpc_ms: perf.ensure_profile_rpc_ms,
    ensure_profile_policy_or_rls_wait_ms: perf.ensure_profile_policy_or_rls_wait_ms,
    profile_row_fetch_ms: perf.profile_row_fetch_ms,
    profile_row_normalize_ms: perf.profile_row_normalize_ms,
    profile_row_fallback_ms: perf.profile_row_fallback_ms,
    profile_pipeline_total_ms: perf.pipeline_total_ms,
  });
}

function extractEnsureProfileNumericPhases(perf: MeProfilePipelinePerf): Record<string, number> {
  return {
    ensure_profile_total_ms: Math.round(perf.ensure_profile_total_ms),
    ensure_profile_existing_check_ms: Math.round(perf.ensure_profile_existing_check_ms),
    ensure_profile_auth_row_check_ms: Math.round(perf.ensure_profile_auth_row_check_ms),
    ensure_profile_insert_ms: Math.round(perf.ensure_profile_insert_ms),
    ensure_profile_upsert_ms: Math.round(perf.ensure_profile_upsert_ms),
    ensure_profile_update_ms: Math.round(perf.ensure_profile_update_ms),
    ensure_profile_rpc_ms: Math.round(perf.ensure_profile_rpc_ms),
    ensure_profile_policy_or_rls_wait_ms: Math.round(perf.ensure_profile_policy_or_rls_wait_ms),
    ensure_profile_attempt_count: perf.ensure_profile_attempt_count,
    ensure_profile_write_executed: perf.ensure_profile_write_executed,
    ensure_profile_read_executed: perf.ensure_profile_read_executed,
  };
}

function ensureProfileDiagForDevPerf(perf: MeProfilePipelinePerf): Record<string, string | number> {
  const o: Record<string, string | number> = {};
  if (perf.ensure_profile_patch_keys != null) o.ensure_profile_patch_keys = perf.ensure_profile_patch_keys;
  if (perf.ensure_profile_patch_count != null) o.ensure_profile_patch_count = perf.ensure_profile_patch_count;
  if (perf.ensure_profile_provider_persist_reason != null) {
    o.ensure_profile_provider_persist_reason = perf.ensure_profile_provider_persist_reason;
  }
  if (perf.ensure_profile_normalize_mismatch != null) {
    o.ensure_profile_normalize_mismatch = perf.ensure_profile_normalize_mismatch;
  }
  if (perf.ensure_profile_skipped_fields != null) o.ensure_profile_skipped_fields = perf.ensure_profile_skipped_fields;
  if (perf.ensure_profile_provider_existing_provider != null) {
    o.ensure_profile_provider_existing_provider = perf.ensure_profile_provider_existing_provider;
  }
  if (perf.ensure_profile_provider_existing_auth_provider != null) {
    o.ensure_profile_provider_existing_auth_provider = perf.ensure_profile_provider_existing_auth_provider;
  }
  if (perf.ensure_profile_provider_existing_provider_user_id != null) {
    o.ensure_profile_provider_existing_provider_user_id = perf.ensure_profile_provider_existing_provider_user_id;
  }
  if (perf.ensure_profile_provider_next_provider != null) {
    o.ensure_profile_provider_next_provider = perf.ensure_profile_provider_next_provider;
  }
  if (perf.ensure_profile_provider_next_auth_provider != null) {
    o.ensure_profile_provider_next_auth_provider = perf.ensure_profile_provider_next_auth_provider;
  }
  if (perf.ensure_profile_provider_next_provider_user_id != null) {
    o.ensure_profile_provider_next_provider_user_id = perf.ensure_profile_provider_next_provider_user_id;
  }
  if (perf.ensure_profile_provider_noop_skip != null) {
    o.ensure_profile_provider_noop_skip = perf.ensure_profile_provider_noop_skip;
  }
  if (perf.ensure_profile_patch_count_after != null) {
    o.ensure_profile_patch_count_after = perf.ensure_profile_patch_count_after;
  }
  return o;
}

function slowestProfilePipelineStep(perf: MeProfilePipelinePerf): { step: string; ms: number } {
  const pairs: [string, number][] = [
    ["ensure_user_profile", perf.ensure_user_profile_ms],
    ["ensure_profile_total", perf.ensure_profile_total_ms],
    ["profile_row_fetch", perf.profile_row_fetch_ms],
    ["profile_row_normalize", perf.profile_row_normalize_ms],
    ["profile_row_fallback", perf.profile_row_fallback_ms],
  ];
  let best: { step: string; ms: number } = { step: "none", ms: 0 };
  for (const [step, ms] of pairs) {
    if (ms > best.ms) best = { step, ms };
  }
  return best;
}

function emptySyncTelemetry(): SyncSessionTelemetry {
  return {
    sync_profiles_update_skipped: 1,
    sync_profiles_update_executed: 0,
    sync_registry_sync_skipped: 1,
    sync_registry_sync_executed: 0,
    sync_touch_reason: "unset",
    sync_last_login_age_ms: -1,
    sync_same_session_id: 0,
    sync_same_device_info: 0,
    sync_write_policy: "unset",
    sync_profile_write_throttle_ms: 0,
    sync_registry_write_throttle_ms: 0,
    sync_profile_write_due: 0,
    sync_registry_write_due: 0,
    sync_profile_write_skipped_reason: "unset",
    sync_registry_write_skipped_reason: "unset",
  };
}

/** `[dev-api-perf]` phases 숫자 필드 — bottleneck 후보에 포함 가능 */
function syncTelemetryPerfNumbers(tel: SyncSessionTelemetry): Record<string, number> {
  return {
    sync_profile_write_throttle_ms: tel.sync_profile_write_throttle_ms,
    sync_registry_write_throttle_ms: tel.sync_registry_write_throttle_ms,
    sync_profile_write_due: tel.sync_profile_write_due,
    sync_registry_write_due: tel.sync_registry_write_due,
  };
}

function syncTelemetryPerfExtras(tel: SyncSessionTelemetry): Record<string, string> {
  return {
    sync_write_policy: tel.sync_write_policy,
    sync_profile_write_skipped_reason: tel.sync_profile_write_skipped_reason,
    sync_registry_write_skipped_reason: tel.sync_registry_write_skipped_reason,
  };
}

/** 핸들러 내부에서 관측 가능한 구간 중 최대 1개 — compile 은 포함하지 않음 */
function computeTopProfileBottleneck(
  totalRouteMs: number,
  parts: Record<string, number>
): { top_profile_bottleneck: string; top_profile_bottleneck_ms: number; top_profile_bottleneck_percent: number } {
  let top = "none";
  let topMs = 0;
  for (const [k, v] of Object.entries(parts)) {
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) continue;
    if (n > topMs) {
      topMs = n;
      top = k;
    }
  }
  const denom = totalRouteMs > 0 ? totalRouteMs : topMs > 0 ? topMs : 1;
  const pct = Math.round((topMs / denom) * 100);
  return {
    top_profile_bottleneck: top,
    top_profile_bottleneck_ms: Math.round(topMs),
    top_profile_bottleneck_percent: pct,
  };
}

/** `[dev-api-perf]` — 핸들러 내부 구간 TOP1 (webpack compile 제외) */
function finalizeMeProfileGetPerfLog(
  phases: Record<string, number>,
  extras: Record<string, string | number | boolean | null | undefined>,
  instanceMeta: MeProfileInstanceMeta
): void {
  const total = phases.total_route_ms ?? 0;
  const top = computeTopProfileBottleneck(total, {
    auth_session_ms: phases.auth_session_ms ?? 0,
    quota_ms: phases.quota_ms ?? 0,
    get_user_ms: phases.get_user_ms ?? 0,
    profile_pipeline_ms: phases.profile_pipeline_ms ?? 0,
    sync_session_ms: phases.sync_session_ms ?? 0,
    json_payload_serialize_probe_ms: phases.json_payload_serialize_probe_ms ?? 0,
    api_render_ms: phases.api_render_ms ?? 0,
    profile_response_cache_lookup_ms: phases.profile_response_cache_lookup_ms ?? 0,
    profile_response_cache_store_ms: phases.profile_response_cache_store_ms ?? 0,
    profile_fetch_total_ms: phases.profile_fetch_total_ms ?? 0,
    ensure_profile_total_ms: phases.ensure_profile_total_ms ?? 0,
  });
  logDevApiPerf("/api/me/profile", phases, {
    ...extras,
    ...instanceMeta,
    top_profile_bottleneck: top.top_profile_bottleneck,
    top_profile_bottleneck_ms: top.top_profile_bottleneck_ms,
    top_profile_bottleneck_percent: top.top_profile_bottleneck_percent,
  });
}

/** 회원 프로필 위치 — `user_addresses`·매장 주소를 이 핸들러에서 수정하지 않음. @see `lib/addresses/address-source-architecture.ts` */

type PatchKey = keyof ProfileUpdatePayload;

const PROFILE_ADDRESS_KEYS = ["address_street_line", "address_detail"] as const;
const PROFILE_MAP_KEYS = ["latitude", "longitude", "full_address"] as const;
const PROFILE_COMPLETION_KEYS = ["profile_completed"] as const;

/** 재감사 2026-11-27 P1 — 화면 문장 대신 코드만 (`docs/i18n-ssot.md` §3-3). 원인은 로그로 */
function serviceUnavailable(why: string) {
  console.error("[me/profile] service_unavailable", why);
  return NextResponse.json({ ok: false, error: "service_unavailable", code: "service_unavailable" }, { status: 503 });
}

/** PATCH 오류 응답 — `error` = `code` (오류 코드만, 문구는 화면 카탈로그 `profile-save-error-text.ts`) */
function profileError(code: string, status: number) {
  return NextResponse.json({ ok: false, error: code, code }, { status });
}

/** PostgREST 스키마 캐시에 컬럼이 없을 때(마이그레이션 미적용) */
function isMissingProfileAddressColumnError(message: string): boolean {
  const m = message.toLowerCase();
  const mentionsCol =
    m.includes("address_detail") ||
    m.includes("address_street_line") ||
    m.includes("latitude") ||
    m.includes("longitude") ||
    m.includes("full_address") ||
    m.includes("profile_completed");
  if (!mentionsCol) return false;
  return (
    m.includes("schema cache") ||
    m.includes("does not exist") ||
    m.includes("unknown column") ||
    (m.includes("column") && m.includes("profiles"))
  );
}

/** DB 오류 → 오류 코드 (DB 원문은 화면에 보내지 않고 로그로만) */
function mapProfileDbError(message: string): string {
  const lower = message.toLowerCase();
  if (
    lower.includes("profiles_nickname_lower_unique_idx") ||
    lower.includes("duplicate key") ||
    (lower.includes("unique") && lower.includes("nickname"))
  ) {
    return "nickname_taken";
  }
  console.error("[me/profile PATCH] db_error", message);
  return "profile_save_failed";
}

/** PATCH 응답 — 클라이언트가 저장 결과를 검증·스냅샷에 반영 */
const PROFILE_PATCH_RETURN_COLUMNS = "id, nickname, display_name, bio, avatar_url, updated_at";

type ProfileWriteClient =
  | NonNullable<ReturnType<typeof tryCreateSupabaseServiceClient>>
  | NonNullable<Awaited<ReturnType<typeof createSupabaseRouteHandlerClient>>>;


/** 컬럼 미존재 시 한 번 더: 주소·지도 필드 없이 나머지만 저장 시도 */
function omitProfileAddressFields(row: Record<string, unknown>): Record<string, unknown> {
  const next = { ...row };
  for (const k of PROFILE_ADDRESS_KEYS) {
    delete next[k];
  }
  for (const k of PROFILE_MAP_KEYS) {
    delete next[k];
  }
  for (const k of PROFILE_COMPLETION_KEYS) {
    delete next[k];
  }
  return next;
}

function rowHasOptionalProfileAddressFields(row: Record<string, unknown>): boolean {
  return (
    PROFILE_ADDRESS_KEYS.some((k) => k in row) ||
    PROFILE_MAP_KEYS.some((k) => k in row) ||
    PROFILE_COMPLETION_KEYS.some((k) => k in row)
  );
}

function parsePatchBody(body: unknown): { ok: true; patch: Record<string, unknown> } | { ok: false; error: string } {
  if (body == null || typeof body !== "object") {
    return { ok: false, error: "invalid_request" };
  }
  const b = body as Record<string, unknown>;
  const patch: Record<string, unknown> = {};

  /**
   * MEMBER DISPLAY SSOT = profiles.nickname.
   * UI “닉네임” / display_name body → nickname canonical write.
   * display_name is legacy bridge only (same value), never the sole writer target.
   */
  const nicknameFromBody =
    "nickname" in b
      ? String(b.nickname ?? "").trim()
      : "display_name" in b
        ? String(b.display_name ?? "").trim()
        : null;
  if (nicknameFromBody != null) {
    if (nicknameFromBody.length < 2) return { ok: false, error: "nickname_too_short" };
    if (nicknameFromBody.length > 20) return { ok: false, error: "nickname_too_long" };
    patch.nickname = nicknameFromBody;
    patch.display_name = nicknameFromBody;
  }

  if ("avatar_url" in b) {
    const v = b.avatar_url;
    if (v === null || v === "") patch.avatar_url = null;
    else {
      const s = String(v).trim();
      patch.avatar_url = s || null;
    }
  }

  const optText = (key: PatchKey, allowNull: boolean) => {
    if (!(key in b)) return;
    const v = b[key];
    if (allowNull && (v === null || v === "")) {
      patch[key] = null;
      return;
    }
    patch[key] = String(v ?? "").trim() || null;
  };

  optText("bio", true);
  /** 주소 SSOT: profiles.region_code/region_name 은 받지 않는다 — 지역 기준은 대표 주소(user_addresses) (2026-11-09) */
  optText("address_street_line", true);
  optText("address_detail", true);
  if ("full_address" in b) {
    const v = b.full_address;
    if (v === null || v === "") patch.full_address = null;
    else patch.full_address = String(v ?? "").trim() || null;
  }
  if ("latitude" in b) {
    const v = b.latitude;
    if (v === null) patch.latitude = null;
    else {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) return { ok: false, error: "invalid_location" };
      patch.latitude = n;
    }
  }
  if ("longitude" in b) {
    const v = b.longitude;
    if (v === null) patch.longitude = null;
    else {
      const n = typeof v === "number" ? v : Number(v);
      if (!Number.isFinite(n)) return { ok: false, error: "invalid_location" };
      patch.longitude = n;
    }
  }
  // 전화번호는 OTP 인증 API만 갱신 — 프로필 PATCH 로 덮어쓰지 않음
  if ("phone" in b) {
    return {
      ok: false,
      error: "phone_change_via_verification",
    };
  }
  if ("preferred_language" in b) {
    patch.preferred_language = normalizeLanguagePreferenceForStorage(b.preferred_language);
  }
  if ("preferred_country" in b) {
    const s = String(b.preferred_country ?? "PH").trim() || "PH";
    patch.preferred_country = s;
  }

  return { ok: true, patch };
}

type ProfileCompletionRow = {
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
};

/** 금칙어 검사 대상 — 실제로 바뀌는 닉네임·소개글만 (기존 값 재전송으로 다른 항목 저장이 막히지 않게). */
async function changedProfileFilterTexts(
  userId: string,
  next: { nickname?: unknown; bio?: unknown }
): Promise<string[]> {
  const candidates = (["nickname", "bio"] as const).filter((k) => {
    const v = next[k];
    return typeof v === "string" && v.length > 0;
  });
  if (candidates.length === 0) return [];
  const serviceSb = tryCreateSupabaseServiceClient();
  const sb = serviceSb ?? (await createSupabaseRouteHandlerClient());
  const { data } = sb
    ? await sb.from("profiles").select("nickname, bio").eq("id", userId).maybeSingle()
    : { data: null };
  const current = (data ?? {}) as { nickname?: string | null; bio?: string | null };
  return candidates.filter((k) => next[k] !== (current[k] ?? null)).map((k) => next[k] as string);
}

async function fetchProfileCompletionRow(
  userId: string
): Promise<ProfileCompletionRow | null> {
  const serviceSb = tryCreateSupabaseServiceClient();
  const sb = serviceSb ?? (await createSupabaseRouteHandlerClient());
  if (!sb) return null;
  const { data, error } = await sb
    .from("profiles")
    .select("username, display_name, avatar_url")
    .eq("id", userId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as ProfileCompletionRow;
  return {
    username: row.username ?? null,
    display_name: row.display_name ?? null,
    avatar_url: row.avatar_url ?? null,
  };
}

function applyProfileCompletedFromMergedRow(
  patch: Record<string, unknown>,
  existing: ProfileCompletionRow | null
): void {
  const merged = {
    username:
      "username" in patch
        ? (patch.username as string | null)
        : (existing?.username ?? null),
    display_name:
      "display_name" in patch
        ? (patch.display_name as string | null)
        : (existing?.display_name ?? null),
    avatar_url:
      "avatar_url" in patch ? (patch.avatar_url as string | null) : (existing?.avatar_url ?? null),
  };
  patch.profile_completed = computeProfileCompleted(merged);
}

/**
 * 내 프로필 조회 — `runMeProfileReadPipeline` 단일 경로(SNS 식별·행 보장) + 활성 세션 동기.
 * 클라이언트 세션 하이드레이션은 `GET` 만 사용한다(`POST /api/auth/profile/ensure` 는 하위 호환·특수 옵션용).
 */
export async function GET(request: NextRequest) {
  const tRoute0 = devPerfNow();
  const instanceMeta = takeMeProfileInstanceMeta(request);
  const mode: "full" | "lite" = request.nextUrl.searchParams.get("lite") === "1" ? "lite" : "full";

  const auth0 = devPerfNow();
  const cookieAuth = await getOptionalRouteHandlerCookieAuth();
  const requireAuthMs = devPerfNow() - auth0;
  const authOnlyTiming: MeProfileServerTiming = { auth: requireAuthMs, getuser: 0, profile: 0, admin: 0 };
  if (!cookieAuth.userId) {
    return applyMeProfileServerTiming(
      jsonError("unauthorized", 401, { authenticated: false, code: "unauthorized" }),
      authOnlyTiming
    );
  }
  const userId = cookieAuth.userId;
  const bypassRouteCache = shouldBypassRouteMemoryCache(request.nextUrl.searchParams);

  const quota0 = devPerfNow();
  const ensureRl = await enforceProfileEnsureQuota(userId);
  const quotaMs = devPerfNow() - quota0;
  if (!ensureRl.ok) return applyMeProfileServerTiming(ensureRl.response, authOnlyTiming);

  const tProdPeek0 = devPerfNow();
  const prodProfilePeek = bypassRouteCache
    ? ({ hit: false as const, reason: "miss" as const, cache_key: `${userId}\0${mode}` })
    : peekProfileResponseCache(userId, mode);
  const prod_profile_response_cache_lookup_ms = Math.round(devPerfNow() - tProdPeek0);

  if (prodProfilePeek.hit) {
    const responseCacheAgeMs = Math.round(Date.now() - prodProfilePeek.storedAt);
    const syncTel = emptySyncTelemetry();
    const body = { ok: true, profile: prodProfilePeek.profile };
    let json_payload_serialize_probe_ms = 0;
    if (process.env.NODE_ENV === "development") {
      const j0 = devPerfNow();
      JSON.stringify(body);
      json_payload_serialize_probe_ms = Math.round(devPerfNow() - j0);
    }
    const r0 = devPerfNow();
    const res = NextResponse.json(body);
    const api_render_ms = Math.round(devPerfNow() - r0);
    const syncPhase: Partial<
      Record<
        "sync_prefetch_profile_ms" | "sync_profiles_update_ms" | "sync_registry_ms" | "sync_cookie_ms",
        number
      >
    > = {};
    const sync0 = devPerfNow();
    try {
      await syncActiveSessionForUser(userId, res, {
        rotate: false,
        sessionMeta: buildRequestSessionMeta(request),
        loginIdentifier: prodProfilePeek.profile.auth_login_email ?? prodProfilePeek.profile.email ?? null,
        request,
        existingProfile: prodProfilePeek.profile,
        touchProfileThrottleSeconds: ME_PROFILE_GET_SESSION_TOUCH_THROTTLE_SEC,
        devSyncPhaseMs: syncPhase,
        syncTelemetry: syncTel,
        deferBlockingDbWrites: true,
      });
    } catch {
      /* 세션 쿠키 동기 실패는 본문 응답에 영향 없음 */
    }
    const syncSessionMs = devPerfNow() - sync0;
    const emptyPerf = createEmptyMeProfilePipelinePerf();
    const total_route_ms = Math.round(devPerfNow() - tRoute0);
    logRoutePerf({
      route: "/api/me/profile",
      total_ms: total_route_ms,
      db_ms: 0,
      cache_hit: 1,
      auth_ms: Math.round(requireAuthMs),
      serialize_ms: json_payload_serialize_probe_ms,
        prod_profile_response_cache_lookup_ms,
    });
    finalizeMeProfileGetPerfLog(
      {
        auth_session_ms: Math.round(requireAuthMs),
        profile_query_ms: 0,
        store_query_ms: 0,
        badge_query_ms: 0,
        supabase_query_ms: 0,
        payload_build_ms: 0,
        quota_ms: Math.round(quotaMs),
        sync_session_ms: Math.round(syncSessionMs),
        total_route_ms,
        api_total_wall_ms: total_route_ms,
        api_handler_only_ms: Math.max(0, total_route_ms - Math.round(requireAuthMs) - Math.round(quotaMs)),
        api_compile_ms: 0,
        api_render_ms,
        next_dev_compile_detected: 0,
        route_client_ms: 0,
        get_user_ms: 0,
        profile_pipeline_ms: 0,
        profile_pipeline_total_ms: 0,
        dev_profile_cache_hit: 0,
        profile_singleflight_hit: 0,
        profile_cache_ttl_ms: PROFILE_ROUTE_PIPELINE_COALESCE_MS,
        get_user_call_count: 0,
        profile_query_call_count: 0,
        profile_response_cache_hit: 1,
        profile_response_cache_ttl_ms: PROFILE_PROD_RESPONSE_CACHE_TTL_MS,
        profile_response_cache_age_ms: responseCacheAgeMs,
        profile_response_cache_lookup_ms: prod_profile_response_cache_lookup_ms,
        profile_response_cache_store_ms: 0,
        json_payload_serialize_probe_ms,
        sync_prefetch_profile_ms: Math.round(syncPhase.sync_prefetch_profile_ms ?? 0),
        sync_profiles_update_ms: Math.round(syncPhase.sync_profiles_update_ms ?? 0),
        sync_registry_ms: Math.round(syncPhase.sync_registry_ms ?? 0),
        sync_cookie_ms: Math.round(syncPhase.sync_cookie_ms ?? 0),
        sync_profiles_update_skipped: syncTel.sync_profiles_update_skipped,
        sync_profiles_update_executed: syncTel.sync_profiles_update_executed,
        sync_registry_sync_skipped: syncTel.sync_registry_sync_skipped,
        sync_registry_sync_executed: syncTel.sync_registry_sync_executed,
        sync_last_login_age_ms: syncTel.sync_last_login_age_ms,
        sync_same_session_id: syncTel.sync_same_session_id,
        sync_same_device_info: syncTel.sync_same_device_info,
        ...syncTelemetryPerfNumbers(syncTel),
        profile_fetch_attempt_count: 0,
        profile_fetch_fallback_count: 0,
        profile_fetch_total_ms: 0,
        ...extractEnsureProfileNumericPhases(emptyPerf),
      },
      {
        profile_select_columns: "(profile_response_cache_prod)",
        profile_pipeline_steps: buildProfilePipelineStepsJson(emptyPerf),
        slowest_profile_step: "none",
        slowest_profile_step_ms: 0,
        profile_response_cache_reason: "hit_prod_ttl",
        profile_response_cache_key: prodProfilePeek.cache_key,
        profile_response_cache_bypass_reason: "",
        sync_touch_reason: syncTel.sync_touch_reason,
        ...syncTelemetryPerfExtras(syncTel),
        profile_fetch_mode: mode,
        ensure_profile_result: emptyPerf.ensure_profile_result || "n/a",
        compile_vs_render_note:
          "route_handler_does_not_measure_webpack_compile_ms; compare_total_route_ms_dev_vs_npm_start",
      },
      instanceMeta,
    );
    return applyMeProfileServerTiming(res, authOnlyTiming);
  }

  const tRespPeek0 = devPerfNow();
  const responseCachePeek = bypassRouteCache
    ? ({
        hit: false as const,
        reason: "miss" as const,
        cache_key: `${userId.trim()}\0${mode}`,
      })
    : peekMeProfileGetResponseCacheDetailed(userId, mode);
  const profile_response_cache_lookup_ms = Math.round(devPerfNow() - tRespPeek0);
  const profileResponseCacheBypassReason = bypassRouteCache
    ? "bypass_query"
    : responseCachePeek.hit
      ? ""
      : responseCachePeek.reason;
  const profileResponseCacheKey = responseCachePeek.cache_key;

  if (responseCachePeek.hit) {
    const responseCacheAgeMs = Math.round(Date.now() - responseCachePeek.storedAt);
    const syncTel = emptySyncTelemetry();
    const body = { ok: true, profile: responseCachePeek.profile };
    let json_payload_serialize_probe_ms = 0;
    if (process.env.NODE_ENV === "development") {
      const j0 = devPerfNow();
      JSON.stringify(body);
      json_payload_serialize_probe_ms = Math.round(devPerfNow() - j0);
    }
    const r0 = devPerfNow();
    const res = NextResponse.json(body);
    const api_render_ms = Math.round(devPerfNow() - r0);
    const syncPhase: Partial<
      Record<
        "sync_prefetch_profile_ms" | "sync_profiles_update_ms" | "sync_registry_ms" | "sync_cookie_ms",
        number
      >
    > = {};
    const sync0 = devPerfNow();
    try {
      await syncActiveSessionForUser(userId, res, {
        rotate: false,
        sessionMeta: buildRequestSessionMeta(request),
        loginIdentifier: responseCachePeek.profile.auth_login_email ?? responseCachePeek.profile.email ?? null,
        request,
        existingProfile: responseCachePeek.profile,
        touchProfileThrottleSeconds: ME_PROFILE_GET_SESSION_TOUCH_THROTTLE_SEC,
        devSyncPhaseMs: syncPhase,
        syncTelemetry: syncTel,
        deferBlockingDbWrites: true,
      });
    } catch {
      /* 세션 쿠키 동기 실패는 본문 응답에 영향 없음 */
    }
    const syncSessionMs = devPerfNow() - sync0;
    const emptyPerf = createEmptyMeProfilePipelinePerf();
    const total_route_ms = Math.round(devPerfNow() - tRoute0);
    setProfileResponseCache(userId, mode, responseCachePeek.profile);
    logRoutePerf({
      route: "/api/me/profile",
      total_ms: total_route_ms,
      db_ms: 0,
      cache_hit: 1,
      auth_ms: Math.round(requireAuthMs),
      serialize_ms: json_payload_serialize_probe_ms,
    });
    finalizeMeProfileGetPerfLog(
      {
        auth_session_ms: Math.round(requireAuthMs),
        profile_query_ms: 0,
        store_query_ms: 0,
        badge_query_ms: 0,
        supabase_query_ms: 0,
        payload_build_ms: 0,
        quota_ms: Math.round(quotaMs),
        sync_session_ms: Math.round(syncSessionMs),
        total_route_ms,
        api_total_wall_ms: total_route_ms,
        api_handler_only_ms: Math.max(0, total_route_ms - Math.round(requireAuthMs) - Math.round(quotaMs)),
        api_compile_ms: 0,
        api_render_ms,
        next_dev_compile_detected: 0,
        route_client_ms: 0,
        get_user_ms: 0,
        profile_pipeline_ms: 0,
        profile_pipeline_total_ms: 0,
        dev_profile_cache_hit: 0,
        profile_singleflight_hit: 0,
        profile_cache_ttl_ms: PROFILE_ROUTE_PIPELINE_COALESCE_MS,
        get_user_call_count: 0,
        profile_query_call_count: 0,
        profile_response_cache_hit: 1,
        profile_response_cache_ttl_ms: ME_PROFILE_RESPONSE_CACHE_TTL_MS,
        profile_response_cache_age_ms: responseCacheAgeMs,
        profile_response_cache_lookup_ms,
        profile_response_cache_store_ms: 0,
        json_payload_serialize_probe_ms,
        sync_prefetch_profile_ms: Math.round(syncPhase.sync_prefetch_profile_ms ?? 0),
        sync_profiles_update_ms: Math.round(syncPhase.sync_profiles_update_ms ?? 0),
        sync_registry_ms: Math.round(syncPhase.sync_registry_ms ?? 0),
        sync_cookie_ms: Math.round(syncPhase.sync_cookie_ms ?? 0),
        sync_profiles_update_skipped: syncTel.sync_profiles_update_skipped,
        sync_profiles_update_executed: syncTel.sync_profiles_update_executed,
        sync_registry_sync_skipped: syncTel.sync_registry_sync_skipped,
        sync_registry_sync_executed: syncTel.sync_registry_sync_executed,
        sync_last_login_age_ms: syncTel.sync_last_login_age_ms,
        sync_same_session_id: syncTel.sync_same_session_id,
        sync_same_device_info: syncTel.sync_same_device_info,
        ...syncTelemetryPerfNumbers(syncTel),
        profile_fetch_attempt_count: 0,
        profile_fetch_fallback_count: 0,
        profile_fetch_total_ms: 0,
        ...extractEnsureProfileNumericPhases(emptyPerf),
      },
      {
        profile_select_columns: "(response_route_cache)",
        profile_pipeline_steps: buildProfilePipelineStepsJson(emptyPerf),
        slowest_profile_step: "none",
        slowest_profile_step_ms: 0,
        profile_response_cache_reason: "hit",
        profile_response_cache_key: profileResponseCacheKey,
        profile_response_cache_bypass_reason: profileResponseCacheBypassReason,
        sync_touch_reason: syncTel.sync_touch_reason,
        ...syncTelemetryPerfExtras(syncTel),
        profile_fetch_mode: mode,
        ensure_profile_result: emptyPerf.ensure_profile_result || "n/a",
        compile_vs_render_note:
          "route_handler_does_not_measure_webpack_compile_ms; compare_total_route_ms_dev_vs_npm_start",
      },
      instanceMeta,
    );
    return applyMeProfileServerTiming(res, authOnlyTiming);
  }

  const cached =
    bypassRouteCache || mode === "lite" ? undefined : peekMeProfileGetRouteCache(userId);
  if (cached !== undefined) {
    const body = { ok: true, profile: cached };
    let json_payload_serialize_probe_ms = 0;
    if (process.env.NODE_ENV === "development") {
      const j0 = devPerfNow();
      JSON.stringify(body);
      json_payload_serialize_probe_ms = Math.round(devPerfNow() - j0);
    }
    const r0 = devPerfNow();
    const res = NextResponse.json(body);
    const api_render_ms = Math.round(devPerfNow() - r0);
    const syncTel = emptySyncTelemetry();
    const syncPhase: Partial<
      Record<
        "sync_prefetch_profile_ms" | "sync_profiles_update_ms" | "sync_registry_ms" | "sync_cookie_ms",
        number
      >
    > = {};
    const sync0 = devPerfNow();
    if (cached) {
      try {
        await syncActiveSessionForUser(userId, res, {
          rotate: false,
          sessionMeta: buildRequestSessionMeta(request),
          loginIdentifier: cached.auth_login_email ?? cached.email ?? null,
          request,
          existingProfile: cached,
          touchProfileThrottleSeconds: ME_PROFILE_GET_SESSION_TOUCH_THROTTLE_SEC,
          devSyncPhaseMs: syncPhase,
          syncTelemetry: syncTel,
          deferBlockingDbWrites: true,
        });
      } catch {
        /* 세션 쿠키 동기 실패는 본문 응답에 영향 없음 — 기존 POST ensure 와 동일 */
      }
    }
    const syncSessionMs = devPerfNow() - sync0;
    const emptyPerf = createEmptyMeProfilePipelinePerf();
    const total_route_ms = Math.round(devPerfNow() - tRoute0);
    if (cached) {
      setProfileResponseCache(userId, mode, cached);
    }
    logRoutePerf({
      route: "/api/me/profile",
      total_ms: total_route_ms,
      db_ms: 0,
      cache_hit: cached ? 1 : 0,
      auth_ms: Math.round(requireAuthMs),
      serialize_ms: json_payload_serialize_probe_ms,
    });
    finalizeMeProfileGetPerfLog(
      {
        auth_session_ms: Math.round(requireAuthMs),
        profile_query_ms: 0,
        store_query_ms: 0,
        badge_query_ms: 0,
        supabase_query_ms: 0,
        payload_build_ms: 0,
        quota_ms: Math.round(quotaMs),
        sync_session_ms: Math.round(syncSessionMs),
        total_route_ms,
        api_total_wall_ms: total_route_ms,
        api_handler_only_ms: Math.max(0, total_route_ms - Math.round(requireAuthMs) - Math.round(quotaMs)),
        api_compile_ms: 0,
        api_render_ms,
        next_dev_compile_detected: 0,
        route_client_ms: 0,
        get_user_ms: 0,
        profile_pipeline_ms: 0,
        profile_pipeline_total_ms: 0,
        dev_profile_cache_hit: 1,
        profile_singleflight_hit: 0,
        profile_cache_ttl_ms: PROFILE_ROUTE_PIPELINE_COALESCE_MS,
        get_user_call_count: 0,
        profile_query_call_count: 0,
        profile_response_cache_hit: 0,
        profile_response_cache_ttl_ms: ME_PROFILE_RESPONSE_CACHE_TTL_MS,
        profile_response_cache_age_ms: 0,
        profile_response_cache_lookup_ms,
        profile_response_cache_store_ms: 0,
        json_payload_serialize_probe_ms,
        sync_prefetch_profile_ms: Math.round(syncPhase.sync_prefetch_profile_ms ?? 0),
        sync_profiles_update_ms: Math.round(syncPhase.sync_profiles_update_ms ?? 0),
        sync_registry_ms: Math.round(syncPhase.sync_registry_ms ?? 0),
        sync_cookie_ms: Math.round(syncPhase.sync_cookie_ms ?? 0),
        sync_profiles_update_skipped: syncTel.sync_profiles_update_skipped,
        sync_profiles_update_executed: syncTel.sync_profiles_update_executed,
        sync_registry_sync_skipped: syncTel.sync_registry_sync_skipped,
        sync_registry_sync_executed: syncTel.sync_registry_sync_executed,
        sync_last_login_age_ms: syncTel.sync_last_login_age_ms,
        sync_same_session_id: syncTel.sync_same_session_id,
        sync_same_device_info: syncTel.sync_same_device_info,
        ...syncTelemetryPerfNumbers(syncTel),
        profile_fetch_attempt_count: 0,
        profile_fetch_fallback_count: 0,
        profile_fetch_total_ms: 0,
        ...extractEnsureProfileNumericPhases(emptyPerf),
      },
      {
        profile_select_columns: "(dev_route_cache)",
        profile_pipeline_steps: buildProfilePipelineStepsJson(emptyPerf),
        slowest_profile_step: "none",
        slowest_profile_step_ms: 0,
        profile_response_cache_reason: "bypass_dev_route_cache_branch",
        profile_response_cache_key: profileResponseCacheKey,
        profile_response_cache_bypass_reason: profileResponseCacheBypassReason || "n/a",
        sync_touch_reason: syncTel.sync_touch_reason,
        ...syncTelemetryPerfExtras(syncTel),
        profile_fetch_mode: mode,
        ensure_profile_result: emptyPerf.ensure_profile_result || "n/a",
        compile_vs_render_note:
          "route_handler_does_not_measure_webpack_compile_ms; compare_total_route_ms_dev_vs_npm_start",
      },
      instanceMeta,
    );
    return applyMeProfileServerTiming(res, authOnlyTiming);
  }

  if (!cookieAuth.supabase) {
    return applyMeProfileServerTiming(serviceUnavailable("supabase not configured"), authOnlyTiming);
  }

  const serviceSb = tryCreateSupabaseServiceClient();
  const pipelineFlightKey = `${userId.trim()}\0${mode}`;
  let profileSingleflightHit = 0;
  const existingFlight = ME_PROFILE_PIPELINE_INFLIGHT.get(pipelineFlightKey);
  let flightPromise: Promise<MeProfilePipelineFlight>;
  if (existingFlight) {
    profileSingleflightHit = 1;
    flightPromise = existingFlight;
  } else {
    const routeSb = cookieAuth.supabase;
    const claimsOnly = cookieAuth.claimsOnly === true;
    const cookieUser = cookieAuth.user;
    flightPromise = (async (): Promise<MeProfilePipelineFlight> => {
      const profileFetchMetrics = createEmptyProfileFetchMetrics();
      const pipelineStepMs = createEmptyMeProfilePipelinePerf();
      const getUserTiming = { ms: 0, callCount: cookieUser ? 1 : 0 };
      /**
       * 감사 F2 — claims-only 쿠키면 `getUser()` 를 기다리지 않고 시작만 해서 파이프라인(행 조회·관리자 소속)과
       * 동시에 돈다. null(위조·만료·다른 id)이면 기존과 같이 `supabaseUser=null` → SNS 식별 단계만 생략.
       */
      const supabaseUserPromise: Promise<User | null> | undefined = claimsOnly
        ? (async () => {
            getUserTiming.callCount = 1;
            const g0 = devPerfNow();
            const {
              data: { user },
            } = await routeSb.auth.getUser();
            getUserTiming.ms = devPerfNow() - g0;
            return user?.id === userId ? user : null;
          })()
        : undefined;
      const pipe0 = devPerfNow();
      const profile = await runMeProfileReadPipeline({
        authUserId: userId,
        supabaseUser: claimsOnly ? null : cookieUser,
        supabaseUserPromise,
        /** 감사 F3 — 빠른 경로의 getUser 대기·provider 식별자 보존 쓰기는 응답 뒤로 */
        deferAfterResponse: supabaseUserPromise ? (task) => after(task) : undefined,
        routeSb,
        serviceSb,
        profileFetchMetrics,
        profileSelectMode: mode,
        pipelineStepMs,
      });
      const getUserDeferred = pipelineStepMs.ensure_deferred_after_response === 1;
      return {
        profile,
        profilePipelineMs: devPerfNow() - pipe0,
        profileFetchMetrics,
        pipelineStepMs,
        getUserMs: getUserDeferred ? 0 : getUserTiming.ms,
        getUserCallCount: getUserTiming.callCount,
        getUserDeferred,
      };
    })();
    ME_PROFILE_PIPELINE_INFLIGHT.set(pipelineFlightKey, flightPromise);
    void flightPromise.finally(() => {
      ME_PROFILE_PIPELINE_INFLIGHT.delete(pipelineFlightKey);
    });
  }

  const flight = await flightPromise;
  const { profile, profilePipelineMs, profileFetchMetrics, pipelineStepMs } = flight;
  /** 합류 요청(singleflight)은 자기 getUser 를 부르지 않는다 */
  const getUserMs = profileSingleflightHit ? 0 : flight.getUserMs;
  const getUserCallCount = profileSingleflightHit ? 0 : flight.getUserCallCount;
  const getUserDeferred = profileSingleflightHit ? false : flight.getUserDeferred;

  if (mode === "full") {
    setMeProfileGetRouteCache(userId, profile);
  }
  let profile_response_cache_store_ms = 0;
  if (profile) {
    const st0 = devPerfNow();
    setMeProfileGetResponseCache(userId, mode, profile);
    profile_response_cache_store_ms = Math.round(devPerfNow() - st0);
  }

  const syncTelMain = emptySyncTelemetry();
  const body = { ok: true, profile };
  let json_payload_serialize_probe_ms = 0;
  if (process.env.NODE_ENV === "development") {
    const j0 = devPerfNow();
    JSON.stringify(body);
    json_payload_serialize_probe_ms = Math.round(devPerfNow() - j0);
  }
  const r0 = devPerfNow();
  const res = NextResponse.json(body);
  const api_render_ms = Math.round(devPerfNow() - r0);
  const syncPhase: Partial<
    Record<
      "sync_prefetch_profile_ms" | "sync_profiles_update_ms" | "sync_registry_ms" | "sync_cookie_ms",
      number
    >
  > = {};
  const sync0 = devPerfNow();
  if (profile) {
    try {
      await syncActiveSessionForUser(userId, res, {
        rotate: false,
        sessionMeta: buildRequestSessionMeta(request),
        loginIdentifier: profile.auth_login_email ?? profile.email ?? null,
        request,
        existingProfile: profile,
        touchProfileThrottleSeconds: ME_PROFILE_GET_SESSION_TOUCH_THROTTLE_SEC,
        devSyncPhaseMs: syncPhase,
        syncTelemetry: syncTelMain,
        deferBlockingDbWrites: true,
      });
    } catch {
      /* 세션 쿠키 동기 실패는 본문 응답에 영향 없음 — 기존 POST ensure 와 동일 */
    }
  }
  const syncSessionMs = devPerfNow() - sync0;

  const m = profileFetchMetrics;
  const selCols =
    m.profileSelectColumns.trim() || (profile ? "(pipeline_no_fetch_metrics)" : "(null)");

  const slow = slowestProfilePipelineStep(pipelineStepMs);

  const total_route_ms = Math.round(devPerfNow() - tRoute0);
  if (profile) {
    setProfileResponseCache(userId, mode, profile);
  }
  logRoutePerf({
    route: "/api/me/profile",
    total_ms: total_route_ms,
    db_ms: Math.round(profilePipelineMs),
    cache_hit: 0,
    auth_ms: Math.round(requireAuthMs),
    serialize_ms: json_payload_serialize_probe_ms,
  });
  finalizeMeProfileGetPerfLog(
    {
      auth_session_ms: Math.round(requireAuthMs),
      route_client_ms: 0,
      get_user_ms: Math.round(getUserMs),
      profile_pipeline_ms: Math.round(profilePipelineMs),
      profile_pipeline_total_ms: Math.round(pipelineStepMs.pipeline_total_ms),
      quota_ms: Math.round(quotaMs),
      sync_session_ms: Math.round(syncSessionMs),
      supabase_query_ms: Math.round(profilePipelineMs),
      profile_query_ms: Math.round(profilePipelineMs),
      store_query_ms: 0,
      badge_query_ms: 0,
      payload_build_ms: Math.round(profilePipelineMs),
      total_route_ms,
      api_total_wall_ms: total_route_ms,
      api_handler_only_ms: Math.max(0, total_route_ms - Math.round(requireAuthMs) - Math.round(quotaMs)),
      api_compile_ms: 0,
      api_render_ms,
      next_dev_compile_detected: 0,
      dev_profile_cache_hit: 0,
      profile_singleflight_hit: profileSingleflightHit,
      profile_cache_ttl_ms: PROFILE_ROUTE_PIPELINE_COALESCE_MS,
      get_user_call_count: getUserCallCount,
      profile_query_call_count: m.profileQueryCallCount,
      profile_response_cache_hit: 0,
      profile_response_cache_ttl_ms: ME_PROFILE_RESPONSE_CACHE_TTL_MS,
      profile_response_cache_age_ms: 0,
      profile_response_cache_lookup_ms,
      profile_response_cache_store_ms,
      json_payload_serialize_probe_ms,
      ensure_user_profile_ms: Math.round(pipelineStepMs.ensure_user_profile_ms),
      ...extractEnsureProfileNumericPhases(pipelineStepMs),
      profile_row_fetch_ms: Math.round(pipelineStepMs.profile_row_fetch_ms),
      profile_row_normalize_ms: Math.round(pipelineStepMs.profile_row_normalize_ms),
      profile_row_fallback_ms: Math.round(pipelineStepMs.profile_row_fallback_ms),
      profile_quota_ms: Math.round(pipelineStepMs.profile_quota_ms),
      profile_session_sync_ms: Math.round(pipelineStepMs.profile_session_sync_ms),
      profile_payload_build_ms: Math.round(pipelineStepMs.profile_payload_build_ms),
      profile_extra_store_badge_ms: Math.round(pipelineStepMs.profile_extra_store_badge_ms),
      profile_extra_settings_ms: Math.round(pipelineStepMs.profile_extra_settings_ms),
      profile_rls_or_postgrest_wait_ms: Math.round(pipelineStepMs.profile_rls_or_postgrest_wait_ms),
      sync_prefetch_profile_ms: Math.round(syncPhase.sync_prefetch_profile_ms ?? 0),
      sync_profiles_update_ms: Math.round(syncPhase.sync_profiles_update_ms ?? 0),
      sync_registry_ms: Math.round(syncPhase.sync_registry_ms ?? 0),
      sync_cookie_ms: Math.round(syncPhase.sync_cookie_ms ?? 0),
      sync_profiles_update_skipped: syncTelMain.sync_profiles_update_skipped,
      sync_profiles_update_executed: syncTelMain.sync_profiles_update_executed,
      sync_registry_sync_skipped: syncTelMain.sync_registry_sync_skipped,
      sync_registry_sync_executed: syncTelMain.sync_registry_sync_executed,
      sync_last_login_age_ms: syncTelMain.sync_last_login_age_ms,
      sync_same_session_id: syncTelMain.sync_same_session_id,
      sync_same_device_info: syncTelMain.sync_same_device_info,
      ...syncTelemetryPerfNumbers(syncTelMain),
      profile_fetch_attempt_count: m.profile_fetch_attempt_count,
      profile_fetch_fallback_count: m.profile_fetch_fallback_count,
      profile_fetch_schema_retry_count: m.profile_fetch_schema_retry_count,
      profile_fetch_total_ms: Math.round(m.profile_fetch_total_ms),
      profile_fetch_first_success_ms: Math.round(m.profile_fetch_first_success_ms),
      profile_fetch_last_attempt_ms: Math.round(m.profile_fetch_last_attempt_ms),
    },
    {
      profile_select_columns: selCols,
      profile_pipeline_steps: buildProfilePipelineStepsJson(pipelineStepMs),
      slowest_profile_step: slow.step,
      slowest_profile_step_ms: Math.round(slow.ms),
      profile_response_cache_reason: "miss_pipeline_branch",
      profile_response_cache_key: profileResponseCacheKey,
      profile_response_cache_bypass_reason: profileResponseCacheBypassReason || "n/a",
      sync_touch_reason: profile ? syncTelMain.sync_touch_reason : "no_profile_after_pipeline",
      ...syncTelemetryPerfExtras(syncTelMain),
      profile_fetch_mode: mode,
      profile_fetch_last_schema_error_snippet: m.profile_fetch_last_schema_error_snippet || "",
      profile_fetch_first_attempt_ok:
        m.profile_fetch_attempt_count === 1 &&
        m.profile_fetch_fallback_count === 0 &&
        m.profile_fetch_schema_retry_count === 0
          ? "yes"
          : "no",
      compile_vs_render_note:
        "route_handler_does_not_measure_webpack_compile_ms; compare_total_route_ms_dev_vs_npm_start",
      ensure_profile_result: pipelineStepMs.ensure_profile_result || "n/a",
      ...ensureProfileDiagForDevPerf(pipelineStepMs),
      get_user_deferred: getUserDeferred ? 1 : 0,
      profile_admin_lookup_ms: Math.round(pipelineStepMs.profile_admin_lookup_ms),
    },
    instanceMeta,
  );
  return applyMeProfileServerTiming(res, {
    auth: requireAuthMs,
    getuser: getUserMs,
    getuserDeferred: getUserDeferred,
    profile: pipelineStepMs.profile_row_fetch_ms,
    admin: pipelineStepMs.profile_admin_lookup_ms,
  });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;

  clearMeProfileGetRouteCache(auth.userId);
  clearMeProfileResponseCachesForUser(auth.userId);
  clearProfileResponseCacheForUser(auth.userId);

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return profileError("invalid_request", 400);
  }

  const parsed = parsePatchBody(raw);
  if (!parsed.ok) {
    return profileError(parsed.error, 400);
  }

  const existingCompletionRow = await fetchProfileCompletionRow(auth.userId);
  const expectedForPatch = parseProfilePatchExpected(raw);

  if ("avatar_url" in parsed.patch) {
    const nextAvatar = (parsed.patch.avatar_url as string | null) ?? null;
    /**
     * D1 — 본인 사진·기본 그림·빈 값·현재 값 그대로만 허용 (DB 트리거와 같은 규칙).
     * 현재 값을 못 읽었으면 expected 를 현재 값으로 본다 — UPDATE 가 DB=expected 조건이라 위조해도 저장되지 않는다.
     */
    const currentAvatar = existingCompletionRow?.avatar_url ?? expectedForPatch.avatar_url ?? null;
    if (
      !isAllowedMemberAvatarUrl({
        ownerUserId: auth.userId,
        url: nextAvatar,
        currentUrl: currentAvatar,
        storageOrigin: resolveMemberAvatarStorageOrigin(),
      })
    ) {
      return NextResponse.json(
        { ok: false, error: "avatar_url_not_allowed", code: "avatar_url_not_allowed" },
        { status: 400 }
      );
    }
  }

  const profileTexts = await changedProfileFilterTexts(auth.userId, {
    nickname: parsed.patch.nickname,
    bio: parsed.patch.bio,
  });
  if (profileTexts.length > 0) {
    const filtered = await guardBannedWords({
      userId: auth.userId,
      surface: "profile",
      texts: profileTexts,
      acceptLanguage: req.headers.get("accept-language"),
    });
    if (!filtered.ok) {
      return NextResponse.json({ ok: false, error: filtered.code, code: filtered.code }, { status: filtered.status });
    }
  }

  applyProfileCompletedFromMergedRow(parsed.patch, existingCompletionRow);

  const serviceSb = tryCreateSupabaseServiceClient();
  if (serviceSb && typeof parsed.patch.nickname === "string") {
    const taken = await isMemberNicknameTaken(serviceSb, auth.userId, parsed.patch.nickname);
    if (taken) {
      return profileError("nickname_taken", 409);
    }
  }

  const row = {
    ...parsed.patch,
    updated_at: new Date().toISOString(),
  };
  const conditions = expectedConditionsForPatch(parsed.patch, expectedForPatch);

  let writeSb: ProfileWriteClient | null = serviceSb;
  if (!writeSb) {
    const routeSb = await createSupabaseRouteHandlerClient();
    if (!routeSb) {
      return serviceUnavailable("supabase not configured");
    }
    const {
      data: { user },
    } = await routeSb.auth.getUser();
    if (!user?.id || user.id !== auth.userId) {
      return serviceUnavailable("id-login save needs SUPABASE_SERVICE_ROLE_KEY");
    }
    writeSb = routeSb;
  }

  const runUpdate = (attemptRow: Record<string, unknown>) =>
    applyExpectedConditions(
      writeSb.from("profiles").update(attemptRow).eq("id", auth.userId),
      conditions
    )
      .select(PROFILE_PATCH_RETURN_COLUMNS)
      .maybeSingle();

  let warning: string | undefined;
  let { data, error } = await runUpdate(row);
  if (
    error &&
    isMissingProfileAddressColumnError(error.message ?? "") &&
    rowHasOptionalProfileAddressFields(row)
  ) {
    const second = await runUpdate(omitProfileAddressFields(row));
    data = second.data;
    error = second.error;
    if (!error) {
      /** 경고도 코드만 — 화면 `profile_edit_warn_location_not_saved` */
      console.error("[me/profile PATCH] address columns missing — location not saved");
      warning = "profile_location_not_saved";
    }
  }
  if (error) {
    const code = mapProfileDbError(error.message ?? "");
    return profileError(code, code === "nickname_taken" ? 409 : 500);
  }
  if (!data) {
    if (conditions.length > 0) {
      const { data: exists } = await writeSb.from("profiles").select("id").eq("id", auth.userId).maybeSingle();
      if (exists) {
        /** 기대값 불일치 — 다른 곳에서 먼저 변경됨. 오래된 화면 값으로 덮어쓰지 않는다. */
        return profileError(PROFILE_CONFLICT_ERROR_CODE, 409);
      }
    }
    return profileError("profile_not_found", 409);
  }
  if ("avatar_url" in parsed.patch) {
    /**
     * 새 URL 이 DB 에 반영된 뒤에만 이전 파일 정리.
     * 기대값 조건이 있으면 UPDATE 직전 DB 값 = expected 이므로 그것을 이전 값으로 쓴다(경합 시 다른 사진 삭제 방지).
     */
    const avatarCondition = conditions.find((c) => c.column === "avatar_url");
    /**
     * D-11: 기대값 조건 없이 저장한 경우(오래된 화면 등)는 이전 파일을 지우지 않는다 — 저장 전에 읽은 값이
     * 그 사이 바뀐 현재 사진일 수 있어, 현재 파일을 지워 사진이 사라지던 경쟁을 막는다(남는 옛 파일은 해롭지 않음).
     */
    const previousAvatar = avatarCondition ? avatarCondition.value : null;
    // 이전 값이 본인 프로필 폴더 원본일 때만 삭제 — 다른 회원·게시글 사진은 절대 지우지 않는다(D1).
    const removed = diffRemovedImageUrls([previousAvatar], [parsed.patch.avatar_url as string | null]).filter(
      (url) => {
        const parsedUrl = parseSupabasePublicObjectUrl(url);
        return (
          parsedUrl?.bucket === POST_IMAGES_BUCKET &&
          isOwnProfileAvatarStoragePath(auth.userId, parsedUrl.path)
        );
      }
    );
    if (removed.length > 0) {
      const removal = await removeCanonicalImagesFromPublicUrls({
        sb: writeSb,
        urls: removed,
        context: "me/profile/avatar-replace",
      });
      if (removal.failed.length > 0) {
        console.error("[me/profile PATCH] avatar storage cleanup partial failure", removal.failed);
      }
    }
  }
  return NextResponse.json(warning ? { ok: true, warning, profile: data } : { ok: true, profile: data });
}
