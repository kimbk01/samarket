/**
 * 관리자 운영 알림음 판정 — 감사 SD1·SD2·SD6·SD7·SD8·SD10 (docs/audit/admin-full-audit-2026-12-03.md §5-1).
 *
 * 회원 GATE 2(`notification-sound-decision.ts`)는 그대로 두고, 관리자 운영 알림만 여기서 정한다.
 * - 울리는 탭 = 관리자 담당 탭 1개(`admin-ops-sound-leader`). 담당 탭이면 **숨어 있거나 다른 앱을 보고 있어도 울린다**(SD2).
 *   (회원 판정은 「보이고 포커스」를 먼저 봐서 담당이 숨으면 아무 탭도 울리지 않았다 — SD1)
 * - 회원용 「앱 안 알림음 끄기」·통화 중 차단은 관리자 운영 알림에 걸지 않는다(SD7·SD8). 관리자 개인 설정은 호출부
 *   (`allowAdminOpsSoundAfterPreference`)가 먼저 거른다.
 * - 같은 건은 1번(행 id 기준), 긴급(배달 경고)은 2.5초 묶음에서 빼서 항상 울린다(SD6).
 * - 다시 대기로 돌아온 건(UPDATE)은 호출부가 `${id}:reopen:${updated_at}` 처럼 새 식별값을 준다(SD10).
 * - 헤더 「알림음 끄기」(`admin-alarm-muted`)가 켜져 있으면 긴급(배달 경고)까지 울리지 않는다(마무리 R1 보완 — 1단계 설계에
 *   「긴급은 끌 수 없음」 규칙이 없고 「관리자 설정만 따름」이라 관리자가 끈 값을 따른다). 꺼진 동안 온 건은 처리된 것으로 보고
 *   다시 켜도 뒤늦게 울리지 않는다. 저장값은 재생 때마다 읽어 담당 탭이 바뀌어도 같은 값을 본다.
 */
import {
  ADMIN_SOUND_BURST_WINDOW_MS,
  classifyAdminSoundSource,
  isAdminSoundEligible,
} from "@/lib/notifications/admin-notification-sound-policy";
import { resolveAdminOpsSoundEventKey } from "@/lib/admin/admin-ops-sound-event-key";
import { traceAdminSound } from "@/lib/notifications/admin-notification-sound-trace";
import { isAdminOpsLeaderNow } from "@/lib/admin/sound/admin-ops-sound-leader";
import { playAdminOpsSound } from "@/lib/admin/sound/admin-sound-player";
import { isAdminAlarmMuted } from "@/lib/admin-ui-prefs";
import { markAdminOpsSoundMissed } from "@/lib/admin/sound/admin-ops-sound-missed";

export type AdminOpsSoundReason =
  | "PLAY"
  | "SKIP_NO_IDENTITY"
  | "SKIP_ALREADY_CONSUMED"
  | "SKIP_NOT_LEADER"
  | "SKIP_ADMIN_INFORMATIONAL"
  | "SKIP_MUTED_BY_ADMIN"
  | "SKIP_COALESCED";

export type AdminOpsSoundDecision = { action: "PLAY" | "SKIP"; reason: AdminOpsSoundReason; soundKey: string };

const MAX_CONSUMED = 800;
const consumed = new Set<string>();
let lastNonCriticalPlayAt = 0;
/** 다른 탭이 중계해 준 신호를 처리하는 중 — 소리는 신호를 직접 받은 담당 탭이 낸다(교대 순간 2번 울림 방지 · 재감사 4) */
let relayedDepth = 0;
let playImpl: (eventKey: string) => unknown = (k) => playAdminOpsSound(k);

function trim(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function markConsumed(key: string): void {
  while (consumed.size >= MAX_CONSUMED) {
    const first = consumed.values().next().value;
    if (first === undefined) break;
    consumed.delete(first);
  }
  consumed.add(key);
}

/** 소리를 낼지 정한다(재생 없음). */
export function decideAdminOpsSound(input: {
  sourceTable: string;
  canonicalEventId: string;
  isLeader?: boolean;
  now?: number;
}): AdminOpsSoundDecision {
  const table = trim(input.sourceTable);
  const id = trim(input.canonicalEventId);
  const soundKey = `${table}:${id}`;
  if (!table || !id) return { action: "SKIP", reason: "SKIP_NO_IDENTITY", soundKey };
  if (consumed.has(soundKey)) return { action: "SKIP", reason: "SKIP_ALREADY_CONSUMED", soundKey };
  markConsumed(soundKey);
  if (!isAdminSoundEligible(table)) return { action: "SKIP", reason: "SKIP_ADMIN_INFORMATIONAL", soundKey };
  if (isAdminAlarmMuted()) return { action: "SKIP", reason: "SKIP_MUTED_BY_ADMIN", soundKey };
  const leader = relayedDepth > 0 ? false : (input.isLeader ?? isAdminOpsLeaderNow());
  if (!leader) return { action: "SKIP", reason: "SKIP_NOT_LEADER", soundKey };
  if (classifyAdminSoundSource(table) !== "CRITICAL") {
    const now = input.now ?? Date.now();
    if (now - lastNonCriticalPlayAt < ADMIN_SOUND_BURST_WINDOW_MS) {
      return { action: "SKIP", reason: "SKIP_COALESCED", soundKey };
    }
    lastNonCriticalPlayAt = now;
  }
  return { action: "PLAY", reason: "PLAY", soundKey };
}

/**
 * 관리자 운영 알림 1건 — 판정 후 담당 탭이면 재생.
 * 재생을 시도했는데 브라우저가 막았으면(잠긴 채 알림이 옴) 「놓침」을 올린다 — 셸이 허용 기억이 있어도 띠를 다시 보이고 탭 제목을 깜빡인다.
 */
export function ingestAdminOpsSound(input: {
  sourceTable: string;
  canonicalEventId: string;
}): AdminOpsSoundDecision {
  const decision = decideAdminOpsSound(input);
  traceAdminSound("DECISION", {
    action: decision.action,
    reason: decision.reason,
    soundKey: decision.soundKey,
    sourceTable: input.sourceTable,
    canonicalEventId: input.canonicalEventId,
  });
  if (decision.action === "PLAY") {
    void Promise.resolve(playImpl(resolveAdminOpsSoundEventKey(input.sourceTable))).then(
      (result) => {
        if (result === "blocked") markAdminOpsSoundMissed();
      },
      () => {}
    );
  }
  return decision;
}

/** 중계로 받은 신호의 처리 함수를 이 안에서 부른다(동기). 안에서 나는 소리 판정은 「담당 아님」으로 건너뛴다. */
export function runAsRelayedAdminOpsSignal(fn: () => void): void {
  relayedDepth += 1;
  try {
    fn();
  } finally {
    relayedDepth -= 1;
  }
}

/** @internal vitest */
export function __resetAdminOpsSoundRuntimeForTests(opts?: { play?: (eventKey: string) => unknown }): void {
  consumed.clear();
  lastNonCriticalPlayAt = 0;
  relayedDepth = 0;
  playImpl = opts?.play ?? ((k) => playAdminOpsSound(k));
}
