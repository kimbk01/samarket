import {
  CM_ROOM_PREFETCH_COOLDOWN_MS,
  isRoomPrefetchInflight,
  markRoomPrefetchAttempt,
  markRoomPrefetchComplete,
  wasRoomPrefetchRecentlySuccessful,
} from "@/lib/community-messenger/room/cm-bootstrap-scheduling";
import {
  logCmPrefetchSkip,
  wasRoomForegroundBootstrapRecentlySuccessful,
} from "@/lib/community-messenger/room/cm-room-bootstrap-lock";
import {
  getActiveOpeningRoomId,
  shouldSkipRoomPrefetchDuringEntry,
} from "@/lib/community-messenger/room/cm-room-entry-priority-mode";
import {
  isRoomSnapshotCurrentForListActivity,
  isRoomSnapshotFresh,
  prefetchCommunityMessengerRoomSnapshot,
} from "@/lib/community-messenger/room-snapshot-cache";
import { prefetchTrace } from "@/lib/community-messenger/prefetch-dev-trace";
import { isConstrainedNetwork, scheduleWhenBrowserIdle } from "@/lib/ui/network-policy";
import { isMessengerDegradeMode } from "@/lib/community-messenger/degrade-mode";

const MAX_QUEUE = 120;
/**
 * 목록 위 N개 묶음 넣기(예전 28개)는 없앴다 — 줄에는 화면에 보인 줄·손가락이 닿은 방만 들어온다
 * (설계 `docs/audit/app-resume-hub-flicker-design-2026-12-04.md` 2-5 · Owner 「승인, 구현」 2026-12-04).
 */
/**
 * `requestIdleCallback` 타임아웃 — 너무 길면 첫 가시 행 프리패치·리스트 시드가 늦게 돌아가 방 탭이 “늦게 워밍”됨.
 * 900ms → 400ms: idle 이 오래 안 와도 프리패치가 더 빨리 시작되도록(여전히 idle 스케줄·동시 2개 제한).
 */
export const MESSENGER_ROOM_PREFETCH_IDLE_TIMEOUT_MS = 400;
/** 동시에 실행되는 `prefetchCommunityMessengerRoomSnapshot` 최대 개수 — 초과 시 큐 대기 */
export const MESSENGER_ROOM_PREFETCH_MAX_CONCURRENCY = 2;
const MAX_CONCURRENCY = MESSENGER_ROOM_PREFETCH_MAX_CONCURRENCY;

type QueuedPrefetch = { id: string; score: number; listLastMessageAt: string | null };
const queue: QueuedPrefetch[] = [];
let running = 0;
let idleScheduled = false;

/** `lastMessageAt` 등으로 최근 활동 방을 앞에 두어 HIT 비율을 올린다 */
export function messengerRoomPrefetchPriorityScore(lastMessageAt: string | null | undefined): number {
  const t = lastMessageAt ? Date.parse(lastMessageAt) : NaN;
  return Number.isFinite(t) ? t : 0;
}

function drain() {
  idleScheduled = false;
  if (running >= MAX_CONCURRENCY) return;
  if (queue.length === 0) return;
  while (running < MAX_CONCURRENCY && queue.length > 0) {
    const next = queue.shift()!;
    const id = next.id;
    running += 1;
    prefetchTrace("drain_start_job", {
      roomIdSuffix: id.slice(-8),
      priorityScore: next.score,
      runningAfterStart: running,
      queueRemaining: queue.length,
      maxConcurrency: MAX_CONCURRENCY,
    });
    if (running > MAX_CONCURRENCY) {
      // eslint-disable-next-line no-console
      console.warn("[cm_prefetch] invariant broken: running > MAX_CONCURRENCY", running);
    }
    void prefetchCommunityMessengerRoomSnapshot(id, { listLastMessageAt: next.listLastMessageAt })
      .catch(() => false)
      .finally(() => {
        running -= 1;
        prefetchTrace("drain_job_done", { runningAfterDone: running, queueRemaining: queue.length });
        if (queue.length > 0) scheduleDrain();
      });
  }
}

function scheduleDrain() {
  if (idleScheduled) return;
  idleScheduled = true;
  scheduleWhenBrowserIdle(() => drain(), MESSENGER_ROOM_PREFETCH_IDLE_TIMEOUT_MS);
}

/**
 * 리스트에서 아직 들어가지 않은 방을 백그라운드로 프리패치해서
 * 첫 진입 시 "불러오는 중" 체감을 줄인다.
 */
export function enqueueRoomPrefetch(
  roomId: string,
  priorityScore = 0,
  /** A2: 목록 행의 마지막 메시지 시각 — 받아 둔 데이터가 이 이후 것이면 다시 받지 않는다 */
  listLastMessageAt: string | null = null
): void {
  if (typeof window === "undefined") return;
  if (isMessengerDegradeMode()) return;
  if (isConstrainedNetwork()) return;
  const id = String(roomId ?? "").trim();
  if (!id) return;
  if (shouldSkipRoomPrefetchDuringEntry(id)) {
    const active = getActiveOpeningRoomId();
    logCmPrefetchSkip({
      roomId: id,
      reason: active === id ? "active_room_opening" : "room_entry_priority",
    });
    prefetchTrace("enqueue_skip_room_entry_priority", { roomIdSuffix: id.slice(-8) });
    return;
  }
  if (isRoomSnapshotCurrentForListActivity(id, listLastMessageAt)) {
    prefetchTrace("enqueue_skip_unchanged_since_list", { roomIdSuffix: id.slice(-8) });
    return;
  }
  if (isRoomSnapshotFresh(id)) {
    prefetchTrace("enqueue_skip_ttl_fresh", { roomIdSuffix: id.slice(-8) });
    return;
  }
  if (wasRoomPrefetchRecentlySuccessful(id)) {
    prefetchTrace("enqueue_skip_recent_success", { roomIdSuffix: id.slice(-8), cooldownMs: CM_ROOM_PREFETCH_COOLDOWN_MS });
    return;
  }
  if (wasRoomForegroundBootstrapRecentlySuccessful(id)) {
    logCmPrefetchSkip({ roomId: id, reason: "foreground_recent_success" });
    prefetchTrace("enqueue_skip_foreground_recent_success", { roomIdSuffix: id.slice(-8) });
    return;
  }
  if (isRoomPrefetchInflight(id)) {
    prefetchTrace("enqueue_skip_inflight", { roomIdSuffix: id.slice(-8) });
    return;
  }
  const existingIdx = queue.findIndex((x) => x.id === id);
  if (existingIdx >= 0) {
    if (priorityScore <= queue[existingIdx].score) {
      prefetchTrace("enqueue_skip_lower_priority", { roomIdSuffix: id.slice(-8), priorityScore });
      return;
    }
    queue.splice(existingIdx, 1);
  }
  queue.push({ id, score: priorityScore, listLastMessageAt });
  queue.sort((a, b) => b.score - a.score);
  prefetchTrace("enqueue", { roomIdSuffix: id.slice(-8), priorityScore, queueLen: queue.length, running });
  // 상한 유지 — 우선순위 낮은 항목부터 제거
  while (queue.length > MAX_QUEUE) {
    queue.pop();
  }
  scheduleDrain();
}

