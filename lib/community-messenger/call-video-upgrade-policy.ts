/**
 * 음성 통화 중 영상 전환(레거시 앱 방식) — 서버 판정 SSOT.
 * 설계: docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §4-4 (Owner 「설계대로 진행」·「1단계 진행해」 2026-11-30)
 *
 * - 새 앱은 heartbeat 에 `videoUpgradeCapable: true` 를 실어 「이 앱은 상대 영상을 받을 수 있다」를 알린다.
 * - 서버는 세션 칸(caller/callee_video_upgrade_capable)에 저장하고, heartbeat 응답에 전환 가능 여부를 돌려준다.
 * - 양쪽 모두 가능할 때만 앱의 영상 버튼이 켜진다(구버전 상대 = 회색).
 * - 긴급 끄기: 아래 값을 false 로 바꿔 웹 배포 1회 → 모든 앱이 「전환 불가」를 받는다(앱 재설치 불필요).
 */
export const CM_CALL_VIDEO_UPGRADE_SERVER_ENABLED = true;

export type CallVideoUpgradeCapabilityRow = {
  session_mode?: string | null;
  caller_video_upgrade_capable?: boolean | null;
  callee_video_upgrade_capable?: boolean | null;
};

/**
 * 이번 heartbeat 를 반영한 뒤 기준으로 1:1 통화 양쪽이 모두 전환 가능한지.
 * `selfCapableNow` = 이번 요청이 보낸 값(저장 직후라 row 에는 아직 없을 수 있음).
 */
export function resolveCallVideoUpgradeAvailable(input: {
  row: CallVideoUpgradeCapabilityRow;
  isCaller: boolean;
  selfCapableNow: boolean;
  serverEnabled?: boolean;
}): boolean {
  const enabled = input.serverEnabled ?? CM_CALL_VIDEO_UPGRADE_SERVER_ENABLED;
  if (!enabled) return false;
  if ((input.row.session_mode ?? "direct") !== "direct") return false;
  const callerCapable =
    input.row.caller_video_upgrade_capable === true || (input.isCaller && input.selfCapableNow);
  const calleeCapable =
    input.row.callee_video_upgrade_capable === true || (!input.isCaller && input.selfCapableNow);
  return callerCapable && calleeCapable;
}

/**
 * 영상 전환 칸이 아직 없을 때(DB 미적용·PostgREST 스키마 캐시 지연)의 오류인지.
 * 42703 = Postgres undefined_column, PGRST204 = PostgREST 「칸을 스키마 캐시에서 못 찾음」.
 */
export function isCallVideoUpgradeColumnMissingError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: unknown; message?: unknown };
  const code = typeof e.code === "string" ? e.code : "";
  if (code === "42703" || code === "PGRST204") return true;
  const message = typeof e.message === "string" ? e.message : "";
  return /video_upgrade_capable/.test(message) && /(does not exist|could not find)/i.test(message);
}
