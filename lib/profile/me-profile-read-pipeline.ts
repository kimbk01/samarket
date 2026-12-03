import type { SupabaseClient, User } from "@supabase/supabase-js";
import { ensureAuthProfileRow } from "@/lib/auth/member-access";
import { ensureAutoDibayIdAssigned } from "@/lib/auth/assign-auto-dibay-id.server";
import {
  createEnsureUserProfileMetrics,
  ensureUserProfile,
  meProfileEnsureDeferrableWithoutUser,
  type EnsureUserProfileMetrics,
} from "@/lib/auth/ensure-user-profile";
import { ensureProfileForUserId } from "@/lib/profile/ensure-profile-for-user-id";
import { fetchProfileRowSafe, type ProfileFetchMetrics } from "@/lib/profile/fetch-profile-row-safe";
import type { ProfileRow } from "@/lib/profile/types";
import { withDefaultAvatar } from "@/lib/profile/default-avatar";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { devPerfNow } from "@/lib/dev/dev-api-perf-log";
import { resolveTrustScoreAuthority } from "@/lib/trust/trust-score-ssot";
import { readMemberTrustSnapshotPercent } from "@/lib/trust/member-trust-read";
import { hasActiveAdminMembershipOrLegacyRole } from "@/lib/admin/admin-membership";

/** `runMeProfileReadPipeline` 단계별 벽시계(ms) — `[dev-api-perf]` 합산용 + `ensureUserProfile` 세부 */
export type MeProfilePipelinePerf = EnsureUserProfileMetrics & {
  pipeline_total_ms: number;
  ensure_user_profile_ms: number;
  profile_row_fetch_ms: number;
  profile_row_normalize_ms: number;
  profile_row_fallback_ms: number;
  profile_quota_ms: number;
  profile_session_sync_ms: number;
  profile_payload_build_ms: number;
  profile_extra_store_badge_ms: number;
  profile_extra_settings_ms: number;
  profile_rls_or_postgrest_wait_ms: number;
  /** 관리자 소속 조회(`hasActiveAdminMembershipOrLegacyRole`) 벽시계 — 병렬 모드에서는 시작~완료 */
  profile_admin_lookup_ms: number;
  /** 1 = 빠른 경로 `ensureUserProfile`(getUser 포함)을 응답 뒤(`after()`)로 미룸 */
  ensure_deferred_after_response: 0 | 1;
};

export function createEmptyMeProfilePipelinePerf(): MeProfilePipelinePerf {
  return {
    ...createEnsureUserProfileMetrics(),
    pipeline_total_ms: 0,
    ensure_user_profile_ms: 0,
    profile_row_fetch_ms: 0,
    profile_row_normalize_ms: 0,
    profile_row_fallback_ms: 0,
    profile_quota_ms: 0,
    profile_session_sync_ms: 0,
    profile_payload_build_ms: 0,
    profile_extra_store_badge_ms: 0,
    profile_extra_settings_ms: 0,
    profile_rls_or_postgrest_wait_ms: 0,
    profile_admin_lookup_ms: 0,
    ensure_deferred_after_response: 0,
  };
}

/**
 * Canonical Client Admin fact — active admin_memberships ONLY.
 * Shared by every successful pipeline return (serviceSb and RLS-only).
 */
async function attachCanonicalPrivilegedAdmin(
  profile: ProfileRow | null,
  sb: SupabaseClient,
  authUserId: string,
  perf?: MeProfilePipelinePerf
): Promise<ProfileRow | null> {
  if (!profile) return null;
  const t0 = devPerfNow();
  const privilegedAdmin = await hasActiveAdminMembershipOrLegacyRole(sb, authUserId).catch(
    () => false
  );
  if (perf) perf.profile_admin_lookup_ms += devPerfNow() - t0;
  return { ...profile, privilegedAdmin };
}

/** serviceSb 경로 `ensureUserProfile(existingProfileRow)` 1회 — 즉시·응답 뒤 공용 */
async function runServiceEnsureUserProfile(
  writeSb: SupabaseClient,
  supabaseUser: User,
  existingProfileRow: ProfileRow | null,
  perf: MeProfilePipelinePerf | undefined
): Promise<void> {
  const ensureM = createEnsureUserProfileMetrics();
  const t0 = devPerfNow();
  try {
    const outcome = await ensureUserProfile(writeSb, supabaseUser, {
      metrics: ensureM,
      existingProfileRow,
    });
    if (outcome.duplicateWarning && process.env.NODE_ENV !== "production") {
      console.warn("[me-profile-read-pipeline] duplicate profile candidate", {
        userId: supabaseUser.id,
        candidates: outcome.duplicateCandidates,
      });
    }
  } catch {
    /* ensureUserProfile 실패는 아래 ensureProfileForUserId 가 보강 */
  } finally {
    if (perf) {
      perf.ensure_user_profile_ms += devPerfNow() - t0;
      Object.assign(perf, ensureM);
    }
  }
}

/**
 * 내 프로필 조회 단일 서버 파이프라인.
 *
 * - `serviceSb` 가 있으면 **선 fetch** 후 `ensureUserProfile` 에 읽은 행을 넘겨
 *   정상 기존 사용자는 `ensureAuthProfileRow` heavy 경로를 생략한다.
 * - `serviceSb` 가 없으면(RLS-only) 기존처럼 **ensure 선행** 후 fetch 한다.
 * - 모든 성공 반환 전에 membership-derived `privilegedAdmin` 을 attach 한다.
 */
export async function runMeProfileReadPipeline(args: {
  authUserId: string;
  /** `getUser()` 로 검증된 사용자. 없으면(테스트 쿠키 등) SNS 식별 단계만 생략한다. */
  supabaseUser: User | null;
  /**
   * GET /api/me/profile (쿠키 claims-only) — 호출처가 이미 시작한 `getUser()` 결과 promise.
   * 주면 `supabaseUser` 대신 쓰고, serviceSb 경로에서 프로필 행·관리자 소속 조회와 **동시에** 진행한다.
   * null 로 풀리면 `supabaseUser=null` 과 같다(SNS 식별 단계만 생략).
   */
  supabaseUserPromise?: Promise<User | null>;
  /**
   * 응답 뒤 실행 예약(`after()` from next/server). `supabaseUserPromise` 와 함께 줄 때만,
   * 읽은 행이 `meProfileEnsureDeferrableWithoutUser` 이면 getUser 대기·provider 식별자 보존 쓰기를 여기로 미룬다.
   */
  deferAfterResponse?: (task: () => Promise<void>) => void;
  routeSb: SupabaseClient;
  serviceSb: SupabaseClient | null;
  /** GET /api/me/profile 계측 — `fetchProfileRowSafe` PostgREST 왕복만 집계 */
  profileFetchMetrics?: ProfileFetchMetrics;
  /** `lite=1` 시 첫 select 컬럼 축소(폴백 시 full 체인) */
  profileSelectMode?: "full" | "lite";
  /** 단계별 ms 누적 — `pipeline_total_ms` 는 종료 시 덮어씀 */
  pipelineStepMs?: MeProfilePipelinePerf;
}): Promise<ProfileRow | null> {
  const {
    authUserId,
    supabaseUser: supabaseUserArg,
    supabaseUserPromise,
    deferAfterResponse,
    routeSb,
    serviceSb,
    profileFetchMetrics: m,
    profileSelectMode = "full",
    pipelineStepMs: perf,
  } = args;
  const writeSb = serviceSb ?? routeSb;
  const tPipeline0 = devPerfNow();
  const selectMode = profileSelectMode;

  const finalizePerf = (profile: ProfileRow | null) => {
    if (!perf) return;
    perf.pipeline_total_ms = devPerfNow() - tPipeline0;
    if (m) {
      perf.profile_row_fetch_ms = m.profile_row_fetch_wall_ms;
      perf.profile_row_normalize_ms = m.profile_row_merge_optional_wall_ms;
      perf.profile_rls_or_postgrest_wait_ms = m.profile_row_fetch_wall_ms;
    }
    void profile;
  };

  if (serviceSb && supabaseUserPromise) {
    return runServiceParallelPipeline({
      authUserId,
      supabaseUserPromise,
      deferAfterResponse,
      serviceSb,
      writeSb,
      m,
      selectMode,
      perf,
      finalizePerf,
    });
  }

  const supabaseUser = supabaseUserPromise ? await supabaseUserPromise : supabaseUserArg;

  if (serviceSb) {
    let profile = await fetchProfileRowSafe(serviceSb, authUserId, m, selectMode);
    if (supabaseUser) {
      await runServiceEnsureUserProfile(writeSb, supabaseUser, profile, perf);
    }
    if (!profile) {
      profile = await fetchProfileRowSafe(serviceSb, authUserId, m, selectMode);
    }
    if (!profile) {
      const tfb = devPerfNow();
      profile = await ensureProfileForUserId(serviceSb, authUserId);
      if (perf) perf.profile_row_fallback_ms += devPerfNow() - tfb;
    }
    if (!profile) {
      profile = await fetchProfileRowSafe(serviceSb, authUserId, m, selectMode);
    }
    if (profile && serviceSb && !profile.dibay_id?.trim()) {
      await ensureAutoDibayIdAssigned(serviceSb, authUserId).catch(() => null);
      profile = (await fetchProfileRowSafe(serviceSb, authUserId, m, selectMode)) ?? profile;
    }
    profile = await attachCanonicalPrivilegedAdmin(profile, serviceSb, authUserId, perf);
    finalizePerf(profile);
    return profile;
  }

  if (supabaseUser) {
    const ensureM = createEnsureUserProfileMetrics();
    const t0 = devPerfNow();
    try {
      const outcome = await ensureUserProfile(writeSb, supabaseUser, { metrics: ensureM });
      if (outcome.duplicateWarning && process.env.NODE_ENV !== "production") {
        console.warn("[me-profile-read-pipeline] duplicate profile candidate", {
          userId: supabaseUser.id,
          candidates: outcome.duplicateCandidates,
        });
      }
    } catch {
      /* ensureUserProfile 실패는 아래 ensureAuthProfileRow·ensureProfileForUserId 가 보강 */
    } finally {
      if (perf) {
        perf.ensure_user_profile_ms += devPerfNow() - t0;
        Object.assign(perf, ensureM);
      }
    }
  }

  let profile = await fetchProfileRowSafe(routeSb, authUserId, m, selectMode);
  if (!profile) {
    const svc = tryCreateSupabaseServiceClient();
    if (svc) {
      if (supabaseUser) {
        try {
          const tfb = devPerfNow();
          await ensureAuthProfileRow(svc, supabaseUser);
          if (perf) perf.profile_row_fallback_ms += devPerfNow() - tfb;
        } catch {
          const tfb = devPerfNow();
          await ensureProfileForUserId(svc, authUserId);
          if (perf) perf.profile_row_fallback_ms += devPerfNow() - tfb;
        }
      } else {
        const tfb = devPerfNow();
        await ensureProfileForUserId(svc, authUserId);
        if (perf) perf.profile_row_fallback_ms += devPerfNow() - tfb;
      }
      profile = await fetchProfileRowSafe(routeSb, authUserId, m, selectMode);
      if (!profile) profile = await fetchProfileRowSafe(svc, authUserId, m, selectMode);
    } else if (supabaseUser) {
      try {
        const tfb = devPerfNow();
        await ensureAuthProfileRow(routeSb, supabaseUser);
        if (perf) perf.profile_row_fallback_ms += devPerfNow() - tfb;
      } catch {
        /* INSERT-only 도 막혔다면 다음 GET 에서 다시 시도 */
      }
      profile = await fetchProfileRowSafe(routeSb, authUserId, m, selectMode);
    }
  }
  if (profile) {
    const assignSb = tryCreateSupabaseServiceClient();
    if (assignSb && !profile.dibay_id?.trim()) {
      await ensureAutoDibayIdAssigned(assignSb, authUserId).catch(() => null);
      profile =
        (await fetchProfileRowSafe(assignSb, authUserId, m, selectMode)) ??
        (await fetchProfileRowSafe(routeSb, authUserId, m, selectMode)) ??
        profile;
    }
  }
  profile = await attachCanonicalPrivilegedAdmin(profile, writeSb, authUserId, perf);
  if (profile?.id) {
    const snapSb = tryCreateSupabaseServiceClient() ?? writeSb;
    /* snapshot unavailable → null — keep bridge trust_score */
    const pct = await readMemberTrustSnapshotPercent(snapSb as never, profile.id);
    if (pct != null) {
      profile = { ...profile, trust_score: pct };
    }
  }
  finalizePerf(profile);
  return profile;
}

/**
 * serviceSb + 병렬 getUser 경로 (GET /api/me/profile claims-only).
 *
 * 순서 계약은 기존 serviceSb 경로와 같다 — 행 조회 → ensureUserProfile(읽은 행) → 행 없음 폴백 체인 →
 * dibay_id 보강 → privilegedAdmin attach. 다른 점은 두 가지뿐:
 * 1. 관리자 소속 조회를 행 조회와 **동시에 시작**(getUser 는 호출처가 이미 시작)하고 attach 때 결과만 쓴다.
 * 2. 읽은 행이 `meProfileEnsureDeferrableWithoutUser` 이고 dibay_id 보강(재조회)이 없으면
 *    getUser 대기 + ensureUserProfile(빠른 경로 = provider 식별자 보존 쓰기)을 `deferAfterResponse` 로 미룬다.
 *    그 외(행 없음·신규·연결·빈 행·email 없는 행)는 지금처럼 응답 전에 getUser 를 기다려 실행한다.
 */
async function runServiceParallelPipeline(args: {
  authUserId: string;
  supabaseUserPromise: Promise<User | null>;
  deferAfterResponse?: (task: () => Promise<void>) => void;
  serviceSb: SupabaseClient;
  writeSb: SupabaseClient;
  m: ProfileFetchMetrics | undefined;
  selectMode: "full" | "lite";
  perf: MeProfilePipelinePerf | undefined;
  finalizePerf: (profile: ProfileRow | null) => void;
}): Promise<ProfileRow | null> {
  const {
    authUserId,
    supabaseUserPromise,
    deferAfterResponse,
    serviceSb,
    writeSb,
    m,
    selectMode,
    perf,
    finalizePerf,
  } = args;

  const tAdmin0 = devPerfNow();
  const adminPromise: Promise<boolean> = hasActiveAdminMembershipOrLegacyRole(serviceSb, authUserId)
    .catch(() => false)
    .then((v) => {
      if (perf) perf.profile_admin_lookup_ms += devPerfNow() - tAdmin0;
      return v;
    });
  /* 미대기 분기(응답 뒤로 미룸)에서도 거부가 처리되지 않은 채 남지 않게 */
  void supabaseUserPromise.catch(() => undefined);

  let profile = await fetchProfileRowSafe(serviceSb, authUserId, m, selectMode);

  const canDefer =
    deferAfterResponse != null &&
    profile != null &&
    Boolean(profile.dibay_id?.trim()) &&
    meProfileEnsureDeferrableWithoutUser(profile, authUserId);

  if (canDefer) {
    const rowForEnsure = profile;
    if (perf) perf.ensure_deferred_after_response = 1;
    deferAfterResponse!(async () => {
      const user = await supabaseUserPromise.catch(() => null);
      if (!user) return;
      await runServiceEnsureUserProfile(writeSb, user, rowForEnsure, undefined);
    });
  } else {
    const supabaseUser = await supabaseUserPromise;
    if (supabaseUser) {
      await runServiceEnsureUserProfile(writeSb, supabaseUser, profile, perf);
    }
  }

  if (!profile) {
    profile = await fetchProfileRowSafe(serviceSb, authUserId, m, selectMode);
  }
  if (!profile) {
    const tfb = devPerfNow();
    profile = await ensureProfileForUserId(serviceSb, authUserId);
    if (perf) perf.profile_row_fallback_ms += devPerfNow() - tfb;
  }
  if (!profile) {
    profile = await fetchProfileRowSafe(serviceSb, authUserId, m, selectMode);
  }
  if (profile && !profile.dibay_id?.trim()) {
    await ensureAutoDibayIdAssigned(serviceSb, authUserId).catch(() => null);
    profile = (await fetchProfileRowSafe(serviceSb, authUserId, m, selectMode)) ?? profile;
  }
  if (!profile) {
    finalizePerf(null);
    return null;
  }
  const privilegedAdmin = await adminPromise;
  profile = { ...profile, privilegedAdmin };
  finalizePerf(profile);
  return profile;
}

/** POST /api/auth/profile/ensure 과 동일 형태의 `profile` 객체 (하위 호환). */
export function profileRowToEnsureApiPayload(row: ProfileRow) {
  const temp = resolveTrustScoreAuthority({
    trust_score: row.trust_score,
    manner_score: row.manner_score,
  });
  return {
    id: row.id,
    email: row.email ?? "",
    display_name: row.nickname ?? row.display_name ?? "user",
    nickname: row.nickname ?? "user",
    avatar_url: withDefaultAvatar(row.avatar_url),
    username: row.username,
    profile_completed: row.profile_completed === true,
    role: row.role,
    status: row.status,
    member_type: row.member_type,
    phone: row.phone,
    phone_country_code: row.phone_country_code ?? "+63",
    phone_number: row.phone_number ?? null,
    phone_verified: row.phone_verified === true,
    phone_verified_at: row.phone_verified_at ?? null,
    phone_verification_status: row.phone_verification_status,
    provider: row.provider ?? row.auth_provider ?? null,
    auth_provider: row.auth_provider,
    privilegedAdmin: row.privilegedAdmin === true,
    temperature: typeof temp === "number" && Number.isFinite(temp) ? temp : 50,
    terms_accepted_at: row.terms_accepted_at ?? null,
    terms_version: row.terms_version ?? null,
    privacy_accepted_at: row.privacy_accepted_at ?? null,
    privacy_version: row.privacy_version ?? null,
  };
}
