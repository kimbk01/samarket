/**
 * 관리자 운영 실시간 신호 탭 사이 중계 — 감사 SD13 (docs/audit/admin-full-audit-2026-12-03.md §5-1).
 *
 * 담당 탭(`admin-ops-sound-leader`) 1개만 Supabase 실시간 채널(표 24개)을 열고, 받은 신호를 같은 브라우저의
 * 다른 관리자 탭에 그대로 넘긴다. 다른 탭은 같은 처리 함수로 받아 숫자·토스트·고객센터 콘솔을 갱신한다
 * (소리는 담당 탭만 — 판정이 담당 여부를 본다). 탭 N개 = 채널 N개였던 것을 1개로 줄인다.
 * BroadcastChannel 이 없는 브라우저는 모든 탭이 담당(`admin-ops-sound-leader` 의 대체 동작)이라 중계가 필요 없다.
 */

export const ADMIN_OPS_RELAY_CHANNEL = "samarket:admin-ops-relay";

/** senderLeader = 보낸 탭이 그 순간 담당이었는가. 아니었으면(교대 순간) 지금 담당인 받는 탭이 소리를 낸다(재감사 B). */
export type AdminOpsRelayMessage = { v: 1; key: string; payload: unknown; senderLeader: boolean };

export type AdminOpsRelay = {
  post: (key: string, payload: unknown, senderLeader: boolean) => void;
  listen: (onMessage: (msg: AdminOpsRelayMessage) => void) => () => void;
  close: () => void;
};

export function openAdminOpsRelay(
  create: (name: string) => BroadcastChannel | null = (name) => {
    try {
      return typeof BroadcastChannel === "function" ? new BroadcastChannel(name) : null;
    } catch {
      return null;
    }
  }
): AdminOpsRelay {
  const bc = create(ADMIN_OPS_RELAY_CHANNEL);
  return {
    post(key, payload, senderLeader) {
      if (!bc) return;
      try {
        bc.postMessage({ v: 1, key, payload, senderLeader } satisfies AdminOpsRelayMessage);
      } catch {
        /* 복제할 수 없는 값 — 중계만 건너뛴다(이 탭 처리는 그대로) */
      }
    },
    listen(onMessage) {
      if (!bc) return () => {};
      const handler = (ev: MessageEvent) => {
        const d = ev.data as Partial<AdminOpsRelayMessage> | null;
        if (!d || d.v !== 1 || typeof d.key !== "string") return;
        onMessage({ v: 1, key: d.key, payload: d.payload, senderLeader: d.senderLeader !== false });
      };
      bc.addEventListener("message", handler);
      return () => bc.removeEventListener("message", handler);
    },
    close() {
      try {
        bc?.close();
      } catch {
        /* ignore */
      }
    },
  };
}

/**
 * 신호를 받을 때마다 「이 행의 마지막 상태」와 비교한다 — 감사 SD10·SD12.
 * 운영 DB 확인(2026-12-03): reports·store_reports·community_reports·stores 는 REPLICA IDENTITY DEFAULT 라
 * 실시간 UPDATE 의 이전 행에 id 만 온다. 그래서 이전 상태는 이 탭이 본 마지막 값으로 판정한다.
 *  - 처음 보는 행: 숫자는 다시 읽고(대기에서 빠졌을 수 있음) 소리는 내지 않는다(이전 상태를 모름).
 *  - 상태 그대로: 다른 칸만 바뀐 것 → 다시 읽지 않는다(SD12).
 *  - 상태 바뀜: 다시 읽고, 처리 끝남 → 대기로 돌아왔으면 소리(SD10).
 */
export type OpsStatusChange =
  | { kind: "first_seen" }
  | { kind: "unchanged" }
  | { kind: "changed"; previous: string; reopenSeq: number };

export function createOpsStatusTracker() {
  const last = new Map<string, string>();
  const reopenSeq = new Map<string, number>();
  return {
    seen(key: string, status: string): void {
      last.set(key, status);
    },
    update(key: string, status: string): OpsStatusChange {
      const prev = last.get(key);
      last.set(key, status);
      if (prev === undefined) return { kind: "first_seen" };
      if (prev === status) return { kind: "unchanged" };
      const seq = (reopenSeq.get(key) ?? 0) + 1;
      reopenSeq.set(key, seq);
      return { kind: "changed", previous: prev, reopenSeq: seq };
    },
  };
}

/** 실시간 행의 상태 칸 (`admin-ops-sound-decision` 의 rowStatus 와 같은 순서 — stores 는 approval_status). */
export function opsRowStatus(row: Record<string, unknown> | null | undefined): string {
  if (!row) return "";
  return String(row.status ?? row.approval_status ?? row.event_status ?? "").trim();
}
