/**
 * 잠긴 채 들어온 관리자 운영 알림을 소리 없이 놓친 건수 (Owner 2026-12-04 「허용했는데 새로고침하면 계속 뜬다」).
 *
 * 판정(`ingestAdminOpsSound`)이 「재생 시도 → 막힘」을 받으면 1 늘리고, 셸 띠(`AdminOpsSoundBanner`)는 0 보다 클 때
 * 허용 기억이 있어도 띠를 다시 보이고 탭 제목을 깜빡인다(건수가 늘 때마다 다시 깜빡임). 잠금이 풀리면 셸이 0 으로 되돌린다.
 *
 * 재감사 v2 §1-3 (PR #876 결함): 소리는 담당 탭에서만 나므로 놓침도 담당 탭에서만 생겼다 — 관리자가 보고 있는 탭이
 * 담당이 아니면 띠도 제목 깜빡임도 없었다. 그래서 놓침·지움을 담당 소식 채널(`ADMIN_OPS_LEADER_STATE_CHANNEL`,
 * BroadcastChannel)로 같은 브라우저의 모든 관리자 탭에 전한다. 받은 탭은 다시 보내지 않는다(되돌이 없음).
 * 어느 탭이든 잠금이 풀리면 모든 탭의 놓침을 지운다.
 */
import { ADMIN_OPS_LEADER_STATE_CHANNEL } from "@/lib/admin/sound/admin-ops-sound-channels";

type MissedMsg = { v: 1; type: "sound-missed" } | { v: 1; type: "sound-missed-clear" };

let missedCount = 0;
const listeners = new Set<(count: number) => void>();

const defaultCreateChannel = (name: string): BroadcastChannel | null => {
  try {
    return typeof BroadcastChannel === "function" ? new BroadcastChannel(name) : null;
  } catch {
    return null;
  }
};
let createChannel: (name: string) => BroadcastChannel | null = defaultCreateChannel;
/** undefined = 아직 열지 않음 · null = 이 브라우저엔 채널 없음 */
let channel: BroadcastChannel | null | undefined;

function emit(): void {
  for (const l of [...listeners]) l(missedCount);
}

function onMessage(ev: MessageEvent): void {
  const d = ev.data as Partial<MissedMsg> | null;
  if (!d || d.v !== 1) return;
  if (d.type === "sound-missed") {
    missedCount += 1;
    emit();
  } else if (d.type === "sound-missed-clear") {
    if (missedCount === 0) return;
    missedCount = 0;
    emit();
  }
}

function ensureChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  if (typeof window === "undefined") return null;
  channel = createChannel(ADMIN_OPS_LEADER_STATE_CHANNEL);
  channel?.addEventListener("message", onMessage);
  return channel;
}

function post(msg: MissedMsg): void {
  try {
    ensureChannel()?.postMessage(msg);
  } catch {
    /* ignore */
  }
}

export function markAdminOpsSoundMissed(): void {
  missedCount += 1;
  emit();
  post({ v: 1, type: "sound-missed" });
}

/** 잠금이 풀림 — 이 탭과 다른 모든 관리자 탭의 놓침을 지운다 */
export function clearAdminOpsSoundMissed(): void {
  post({ v: 1, type: "sound-missed-clear" });
  if (missedCount === 0) return;
  missedCount = 0;
  emit();
}

export function getAdminOpsSoundMissedCount(): number {
  return missedCount;
}

/** 구독하면 채널을 연다 — 셸 띠는 모든 관리자 탭에 붙어 있어 모든 탭이 다른 탭의 놓침을 받는다 */
export function subscribeAdminOpsSoundMissed(listener: (count: number) => void): () => void {
  ensureChannel();
  listeners.add(listener);
  listener(missedCount);
  return () => {
    listeners.delete(listener);
  };
}

/** @internal vitest — 채널 만들기를 바꾼다(가짜 BroadcastChannel). 없으면 기본값. */
export function __resetAdminOpsSoundMissedForTests(opts?: { createChannel?: (name: string) => BroadcastChannel | null }): void {
  missedCount = 0;
  listeners.clear();
  try {
    channel?.removeEventListener("message", onMessage);
    channel?.close();
  } catch {
    /* ignore */
  }
  channel = undefined;
  createChannel = opts?.createChannel ?? defaultCreateChannel;
}
