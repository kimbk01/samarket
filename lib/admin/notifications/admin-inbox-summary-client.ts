/**
 * 2026-11-22 관리자 폴링 한 요청으로 — 작업 대기 수 폴러(`AdminStorePointPendingProvider`)가 받은 알림 요약을 함께 받아
 * 헤더 받은 알림 아이콘(`AdminInboxLink`)에 넘긴다. 아이콘은 자기 75초 폴링을 하지 않는다.
 * 요약은 75초에 1번만 함께 받는다(작업 대기 수가 Realtime 으로 더 자주 갱신돼도 요약 계산이 늘지 않게).
 */
import { NOTIFICATION_SYNC_POLL_MS } from "@/lib/notifications/notification-events";

export const ADMIN_INBOX_SUMMARY_EVENT = "dibay:admin-inbox-summary";

export type AdminInboxSummaryView = { unread: number; failed: boolean };

type Payload = {
  ok?: boolean;
  unread?: number;
  delivery?: { outboxDead?: number; pushDead?: number; unavailable?: boolean };
};

let last: { view: AdminInboxSummaryView; at: number } | null = null;

/** 응답 모양 → 아이콘 표시값(이전 `AdminInboxLink.load` 와 같은 판정) */
export function adminInboxSummaryViewFromPayload(json: Payload | null | undefined, resOk = true): AdminInboxSummaryView {
  if (!resOk || !json || !json.ok) return { unread: last?.view.unread ?? 0, failed: true };
  const d = json.delivery;
  return {
    unread: Math.max(0, Math.floor(Number(json.unread) || 0)),
    failed: Boolean(d && (d.unavailable || (d.outboxDead ?? 0) > 0 || (d.pushDead ?? 0) > 0)),
  };
}

export function isAdminInboxSummaryDue(nowMs: number = Date.now()): boolean {
  return !last || nowMs - last.at >= NOTIFICATION_SYNC_POLL_MS - 5_000;
}

export function peekAdminInboxSummary(): AdminInboxSummaryView | null {
  return last?.view ?? null;
}

/**
 * 감사 SD14 (2026-12-03) — 한 탭에서 받은 알림을 읽으면 그 탭이 다시 받은 요약을 같은 브라우저의 다른 관리자 탭에도
 * 바로 넘긴다(예전엔 다른 탭은 다음 75초 확인 때 반영). 받은 탭은 다시 넘기지 않는다(되돌이 없음).
 */
export const ADMIN_INBOX_SUMMARY_CHANNEL = "samarket:admin-inbox-summary";
let crossTab: BroadcastChannel | null = null;

function dispatchLocal(view: AdminInboxSummaryView): void {
  window.dispatchEvent(new CustomEvent<AdminInboxSummaryView>(ADMIN_INBOX_SUMMARY_EVENT, { detail: view }));
}

function ensureCrossTab(): BroadcastChannel | null {
  if (crossTab || typeof window === "undefined" || typeof BroadcastChannel !== "function") return crossTab;
  try {
    crossTab = new BroadcastChannel(ADMIN_INBOX_SUMMARY_CHANNEL);
    crossTab.addEventListener("message", (ev: MessageEvent) => {
      const d = ev.data as { v?: number; view?: AdminInboxSummaryView; at?: number } | null;
      if (!d || d.v !== 1 || !d.view || typeof d.view.unread !== "number") return;
      const at = typeof d.at === "number" ? d.at : Date.now();
      if (last && last.at > at) return;
      /** 정상 조회 결과만 넘어오므로 발송 실패 표시(서버 상태)도 그대로 받는다 */
      last = { view: { unread: d.view.unread, failed: d.view.failed === true }, at };
      dispatchLocal(last.view);
    });
  } catch {
    crossTab = null;
  }
  return crossTab;
}

/**
 * opts.fetchOk=false — 조회 자체가 실패해 예전 숫자를 다시 내는 경우. 이 탭에만 표시하고 다른 탭에는 보내지 않는다
 * (다른 탭의 최신 숫자를 예전 숫자로 덮지 않게 · 재감사 7). 서버가 알려 준 발송 실패(failed)는 정상 조회라 보낸다.
 */
export function publishAdminInboxSummary(
  view: AdminInboxSummaryView,
  nowMs: number = Date.now(),
  opts: { fetchOk?: boolean } = {}
): void {
  last = { view, at: nowMs };
  if (typeof window !== "undefined") {
    dispatchLocal(view);
    if (opts.fetchOk === false) return;
    try {
      ensureCrossTab()?.postMessage({ v: 1, view, at: nowMs });
    } catch {
      /* ignore */
    }
  }
}

export function resetAdminInboxSummaryForTests(): void {
  last = null;
  try {
    crossTab?.close();
  } catch {
    /* ignore */
  }
  crossTab = null;
}
