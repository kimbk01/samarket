/**
 * Active-call heartbeat PATCH + stale cleanup (CUT1 Terminal Writer SSOT).
 *
 * Heartbeat never mutates terminal status.
 * Stale end MUST call updateCommunityMessengerCallSession — never SQL direct UPDATE.
 * Presence predicate: canEndActiveCallForPresenceStale (both-stale AND only).
 *
 * Shadow lease: HB may provisionally extend party *_presence_lease_until.
 * That is secondary/compat observation — NOT lease-capability proof.
 * leaseTerminationEligible is logged only; NEVER used for Production end this CUT.
 *
 * @see CALL_TERMINAL_SESSION_WRITER
 */
import { resolveServiceSupabaseForApi } from "@/lib/supabase/resolve-service-supabase-for-api";
import {
  CALL_SERVER_HEARTBEAT_ENDED_REASON,
  CALL_SERVER_HEARTBEAT_STALE_MS,
  type CallSessionHeartbeatRow,
} from "@/lib/call/call-server-heartbeat";
import {
  CALL_MEDIA_NEVER_CONNECTED_ENDED_REASON,
  canEndActiveCallForPresenceStale,
  evaluateActiveCallPresenceDetail,
  isActiveCallMediaNeverConnected,
  shadowPresenceLeaseUntilIso,
} from "@/lib/call/call-active-presence";
import type { CommunityMessengerCallSession } from "@/lib/community-messenger/types";
import {
  isCallVideoUpgradeColumnMissingError,
  resolveCallVideoUpgradeAvailable,
} from "@/lib/community-messenger/call-video-upgrade-policy";

/** 영상 전환 칸 포함 조회(설계 §4-4). 칸이 아직 없으면(DB 미적용·스키마 캐시 지연) 아래 예전 목록으로 1회 다시 읽는다. */
const HEARTBEAT_SESSION_SELECT =
  "id, initiator_user_id, recipient_user_id, status, call_kind, session_mode, caller_video_upgrade_capable, callee_video_upgrade_capable";
const HEARTBEAT_SESSION_SELECT_LEGACY = "id, initiator_user_id, recipient_user_id, status";

function trimText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function messengerUserIdsEqual(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = trimText(a);
  const right = trimText(b);
  return left.length > 0 && left === right;
}

function nowIso(): string {
  return new Date().toISOString();
}

export type CallSessionHeartbeatPurpose = "active" | "native_lease";

export function resolveCallSessionHeartbeatMutation(purpose?: CallSessionHeartbeatPurpose): {
  purpose: CallSessionHeartbeatPurpose | "legacy_compat";
  writeHeartbeat: boolean;
  writeLease: boolean;
} {
  const resolved =
    purpose === "active" || purpose === "native_lease" ? purpose : "legacy_compat";
  return {
    purpose: resolved,
    writeHeartbeat: resolved !== "native_lease",
    writeLease: resolved !== "active",
  };
}

/** PATCH action=heartbeat — live active session only */
export async function heartbeatCommunityMessengerCallSession(input: {
  userId: string;
  sessionId: string;
  reconnecting?: boolean;
  /**
   * Explicit Native capability signal (Cookie PATCH from Native*CallApi).
   * First successful Native renew with this true establishes lease capability for the party.
   * WebView HB MUST omit / leave false — never infer capability from non-null lease.
   * Does NOT flip Production end authority (still legacy_hb).
   */
  nativePresenceCapable?: boolean;
  /**
   * Semantic split for native calls:
   * - active: production heartbeat only
   * - native_lease: shadow lease only
   * - omitted: legacy compatibility, writes both as before
   */
  heartbeatPurpose?: CallSessionHeartbeatPurpose;
  /**
   * 음성→영상 전환 지원 앱 표시(새 네이티브 앱만 true). 세션에 저장하고 응답으로 양쪽 가능 여부를 돌려준다.
   * docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §4-4
   */
  videoUpgradeCapable?: boolean;
}): Promise<{
  ok: boolean;
  session?: CommunityMessengerCallSession;
  error?: string;
  /** 성공 시만. 서버 통화 종류(상대가 영상으로 바꿨는지 맞추기용). */
  callKind?: string;
  /** 성공 시만. 1:1 양쪽 앱 모두 전환 가능 + 서버 긴급 끄기 아님. */
  videoUpgradeAvailable?: boolean;
}> {
  const sessionId = trimText(input.sessionId);
  const userId = trimText(input.userId);
  if (!sessionId || !userId) return { ok: false, error: "session_required" };

  const sb = resolveServiceSupabaseForApi();
  if (!sb) return { ok: false, error: "db_unavailable" };

  // 칸이 없을 때 조회 오류를 「행 없음」으로 삼키면 모든 통화 heartbeat 가 not_found 가 되어 90초 뒤 정리 cron 이
  // 통화를 끊는다 — 칸 없음 오류일 때만 예전 목록으로 다시 읽는다(오류 경로에서만 요청 1회 추가).
  let capabilityColumnsReady = true;
  const first = await (sb as any)
    .from("community_messenger_call_sessions")
    .select(HEARTBEAT_SESSION_SELECT)
    .eq("id", sessionId)
    .maybeSingle();
  let row = first.data;
  if (first.error && isCallVideoUpgradeColumnMissingError(first.error)) {
    capabilityColumnsReady = false;
    console.warn("[cm-call-video-upgrade] capability_columns_missing", { sessionId, phase: "select" });
    const legacy = await (sb as any)
      .from("community_messenger_call_sessions")
      .select(HEARTBEAT_SESSION_SELECT_LEGACY)
      .eq("id", sessionId)
      .maybeSingle();
    row = legacy.data;
  }

  if (!row) return { ok: false, error: "not_found" };
  if (row.status !== "active") return { ok: false, error: "not_live" };

  const isCaller = messengerUserIdsEqual(row.initiator_user_id, userId);
  const isCallee = messengerUserIdsEqual(row.recipient_user_id, userId);
  if (!isCaller && !isCallee) return { ok: false, error: "forbidden" };

  const ts = nowIso();
  const shadowLeaseUntil = shadowPresenceLeaseUntilIso();
  const nativeCapable = input.nativePresenceCapable === true;
  const { purpose, writeHeartbeat, writeLease } = resolveCallSessionHeartbeatMutation(
    input.heartbeatPurpose,
  );
  const videoUpgradeCapable = input.videoUpgradeCapable === true && capabilityColumnsReady;
  const patch: Record<string, string | boolean | null> = {
    reconnecting_since: input.reconnecting ? ts : null,
  };
  if (isCaller) {
    if (writeHeartbeat) patch.caller_last_heartbeat_at = ts;
    if (writeLease) patch.caller_presence_lease_until = shadowLeaseUntil;
  }
  if (isCallee) {
    if (writeHeartbeat) patch.callee_last_heartbeat_at = ts;
    if (writeLease) patch.callee_presence_lease_until = shadowLeaseUntil;
  }
  // 전환 가능 표시는 켜기만 한다(같은 통화 중 꺼지지 않음). 같은 UPDATE 1회에 포함 — 요청 수 변화 없음.
  if (videoUpgradeCapable) {
    if (isCaller) patch.caller_video_upgrade_capable = true;
    if (isCallee) patch.callee_video_upgrade_capable = true;
  }
  if (nativeCapable) {
    // Capability signal received — LEASE CUTOVER still NO; legacy_hb Production end preserved.
    console.info("[cm-call-presence-native-capable]", {
      sessionId,
      party: isCaller ? "caller" : "callee",
      purpose,
      productionAuthority: "legacy_hb",
      leaseCutover: false,
    });
  }

  let { error } = await (sb as any)
    .from("community_messenger_call_sessions")
    .update(patch)
    .eq("id", sessionId)
    .eq("status", "active");

  // 조회는 됐는데 쓰기에서 칸 없음(스키마 캐시 지연) — 전환 칸만 빼고 heartbeat 는 반드시 기록한다.
  if (error && videoUpgradeCapable && isCallVideoUpgradeColumnMissingError(error)) {
    capabilityColumnsReady = false;
    console.warn("[cm-call-video-upgrade] capability_columns_missing", { sessionId, phase: "update" });
    delete patch.caller_video_upgrade_capable;
    delete patch.callee_video_upgrade_capable;
    ({ error } = await (sb as any)
      .from("community_messenger_call_sessions")
      .update(patch)
      .eq("id", sessionId)
      .eq("status", "active"));
  }

  if (error) return { ok: false, error: "update_failed" };

  /**
   * F8-1 (docs/audit/supabase-request-surge-2026-11-18/f8-call-session-route-plan-2026-11-19.md · Owner 「승인」 2026-11-19):
   * 성공 뒤 통화 정보를 다시 조립하지 않는다(통화·참가자·프로필 조회 2~3회). 하트비트 응답 본문은 어느 클라이언트도
   * 성공 시 읽지 않는다 — 웹 `call-server-heartbeat-client.ts` `ok` 만 · Android `NativeVoiceCallApi` 상태 코드·실패 `error` 만 ·
   * iOS `patchAsync` 본문 무시. 실패 응답 형태는 그대로.
   * 영상 전환(설계 §4-4): 이미 읽은 행으로 계산한 두 값만 덧붙인다 — 추가 조회 없음. 구버전 앱은 읽지 않는다.
   */
  return {
    ok: true,
    callKind: typeof row.call_kind === "string" ? row.call_kind : undefined,
    videoUpgradeAvailable:
      capabilityColumnsReady &&
      resolveCallVideoUpgradeAvailable({
        row,
        isCaller,
        selfCapableNow: videoUpgradeCapable,
      }),
  };
}

async function endStaleCallSessionWithPeerNotify(
  row: CallSessionHeartbeatRow,
  clientEndedReason: string = CALL_SERVER_HEARTBEAT_ENDED_REASON,
): Promise<boolean> {
  const sid = trimText(row.id);
  const initiator = trimText(row.initiator_user_id);
  if (!sid || !initiator) return false;

  // CUT1: sole terminal writer for heartbeat-stale — updateCommunityMessengerCallSession
  const { updateCommunityMessengerCallSession } = await import("@/lib/community-messenger/service");
  const result = await updateCommunityMessengerCallSession({
    userId: initiator,
    sessionId: sid,
    action: "end",
    clientEndedReason,
  });
  return result.ok;
}

/**
 * Cron/job — end active sessions when
 * ① Presence SSOT = STALE (both peers stale) → heartbeat_timeout, or
 * ② 1:1 통화가 수락 후 30초 지나도 미디어 연결 0(고스트) → failed_network (설계 S4).
 */
export async function cleanupStaleActiveCommunityMessengerCallSessions(): Promise<{ ended: number }> {
  const sb = resolveServiceSupabaseForApi();
  if (!sb) return { ended: 0 };

  // heartbeat 가 비어 있는 행은 ① 에서 UNKNOWN(종료 안 함)이라 조회 조건에서 빼지 않는다 — ② 대상 포함.
  const { data: rows } = await (sb as any)
    .from("community_messenger_call_sessions")
    .select(
      "id, status, session_mode, initiator_user_id, recipient_user_id, answered_at, connected_at, ended_at, caller_last_heartbeat_at, callee_last_heartbeat_at, caller_presence_lease_until, callee_presence_lease_until",
    )
    .eq("status", "active");

  let ended = 0;
  const nowMs = Date.now();
  for (const row of (rows ?? []) as Array<
    CallSessionHeartbeatRow & {
      status?: string | null;
      session_mode?: string | null;
      connected_at?: string | null;
      ended_at?: string | null;
      caller_presence_lease_until?: string | null;
      callee_presence_lease_until?: string | null;
    }
  >) {
    if (isActiveCallMediaNeverConnected(row, nowMs)) {
      const ok = await endStaleCallSessionWithPeerNotify(row, CALL_MEDIA_NEVER_CONNECTED_ENDED_REASON);
      if (ok) ended += 1;
      continue;
    }
    const presenceRow = {
      status: row.status ?? "active",
      answered_at: row.answered_at,
      ended_at: row.ended_at ?? null,
      caller_last_heartbeat_at: row.caller_last_heartbeat_at,
      callee_last_heartbeat_at: row.callee_last_heartbeat_at,
      caller_presence_lease_until: row.caller_presence_lease_until ?? null,
      callee_presence_lease_until: row.callee_presence_lease_until ?? null,
    };
    const detail = evaluateActiveCallPresenceDetail(presenceRow, nowMs);
    // Shadow compare only — leaseTerminationEligible MUST NOT drive end this CUT.
    console.info("[cm-call-presence-shadow]", {
      sessionId: row.id,
      productionAuthority: detail.productionAuthority,
      legacyPresence: detail.legacyPresence,
      leaseEvaluation: detail.leaseEvaluation,
      leasePresence: detail.leasePresence,
      leaseTerminationEligible: detail.leaseTerminationEligible,
    });
    if (!canEndActiveCallForPresenceStale(presenceRow, nowMs)) {
      continue;
    }
    const ok = await endStaleCallSessionWithPeerNotify(row);
    if (ok) ended += 1;
  }
  return { ended };
}

/** Exported for SQL cron mirror — same cutoff semantics */
export function callSessionHeartbeatStaleCutoffIso(nowMs: number = Date.now()): string {
  return new Date(nowMs - CALL_SERVER_HEARTBEAT_STALE_MS).toISOString();
}
