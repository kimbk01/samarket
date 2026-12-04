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
 *  - 처음 보는 행: 숫자는 다시 읽는다(대기에서 빠졌을 수 있음). 이전 상태를 모르므로 소리는 바로 내지 않고,
 *    대기 상태로 처음 보이면 「다시 대기 후보」로 두어 다음 종 조회 숫자로 판정한다(`createOpsReopenDetector` · 재감사 v2 §6-1).
 *  - 상태 그대로: 다른 칸만 바뀐 것 → 다시 읽지 않는다(SD12).
 *  - 상태 바뀜: 다시 읽고, 처리 끝남 → 대기로 돌아왔으면 소리(SD10).
 *
 * 재감사 v2 §6-2: 기억은 탭(모듈) 단위로 한 벌 — 담당 교대·권한 재조회로 구독을 다시 붙여도 이어진다(`sharedOpsStatusTracker`).
 * 다시 대기 식별값은 행의 updated_at(운영 DB: stores 에 있음), 없는 표(신고 3종 — updated_at 칸 없음, 운영 조회 2026-12-04)는
 * 탭 수명 동안 줄지 않는 순번을 쓴다 — 구독을 다시 붙여도 1부터 다시 세지 않는다. 오래된 행부터 2,000개까지만 기억한다.
 */
export type OpsStatusChange =
  | { kind: "first_seen" }
  | { kind: "unchanged" }
  | { kind: "changed"; previous: string; reopenKey: string };

export const OPS_STATUS_TRACKER_MAX = 2_000;

export function createOpsStatusTracker(opts: { max?: number } = {}) {
  const max = Math.max(1, opts.max ?? OPS_STATUS_TRACKER_MAX);
  const last = new Map<string, string>();
  let seq = 0;
  const put = (key: string, status: string) => {
    /** 최근에 쓴 행을 맨 뒤로 — 넘치면 가장 오래 안 본 행부터 잊는다 */
    last.delete(key);
    last.set(key, status);
    while (last.size > max) {
      const oldest = last.keys().next().value;
      if (oldest === undefined) break;
      last.delete(oldest);
    }
  };
  return {
    seen(key: string, status: string): void {
      put(key, status);
    },
    update(key: string, status: string, updatedAt?: string | null): OpsStatusChange {
      const prev = last.get(key);
      put(key, status);
      if (prev === undefined) return { kind: "first_seen" };
      if (prev === status) return { kind: "unchanged" };
      seq += 1;
      const at = typeof updatedAt === "string" ? updatedAt.trim() : "";
      return { kind: "changed", previous: prev, reopenKey: at ? `u${at}` : `s${seq}` };
    },
    size(): number {
      return last.size;
    },
  };
}

export type OpsStatusTracker = ReturnType<typeof createOpsStatusTracker>;
let sharedTracker: OpsStatusTracker | null = null;

/** 탭(모듈) 단위 한 벌 — 구독을 다시 붙여도 같은 기억 (재감사 v2 §6-2) */
export function sharedOpsStatusTracker(): OpsStatusTracker {
  sharedTracker ??= createOpsStatusTracker();
  return sharedTracker;
}

/** @internal vitest */
export function __resetSharedOpsStatusTrackerForTests(): void {
  sharedTracker = null;
  sharedEventDedupe = null;
}

/** 종 조회 결과의 칸 1개 (`AdminActionQueueCategoryResult` 중 판정에 쓰는 것만) */
export type OpsCategoryCount = { key: string; count: number | null };

export type OpsReopenCandidate<Row> = { table: string; rowId: string; reopenKey: string; row: Row };

/**
 * 재감사 v2 §6-1 — 탭을 열기 전에 처리된 행이 다시 대기가 되면(매장 재신청·커뮤니티 신고 재오픈), 이 탭은 이전 상태를
 * 몰라 「처음 보는 행」이 된다. 이전 상태는 종 조회 숫자로 채운다:
 *  - 후보 등록 때 그 표의 대기 수(직전 종 조회 결과)를 기준으로 잡는다.
 *  - 등록 뒤에 시작한 종 조회 결과에서 대기 수가 (그 사이 새 INSERT 수보다) 늘었으면 = 대기 밖에 있던 행이 대기로 들어옴 → 소리.
 *  - 늘지 않았으면 = 원래 대기였던 행의 다른 칸 수정 → 소리 없음.
 * 소리 자체는 실시간 UPDATE(정식 발생 1건, 행 id)가 요청하고 숫자는 거름으로만 쓴다(HARD LOCK 7·8 — 조회만으로 울리지 않음).
 * 표 → 칸은 처리 대기 레지스트리 `sources` 로 정한다(`tableCategories`).
 */
export const OPS_REOPEN_CANDIDATE_TTL_MS = 60_000;

/**
 * `tableCategories(table, row)` — 이 행이 세어지는 처리 대기 칸. 신고 표처럼 한 표가 대상 종류별로 여러 칸에 나뉘면
 * 행의 대상 칸으로 고른다(신고 대상 등록부) — 표 전체 칸 합으로 보면 다른 칸의 변화가 섞인다.
 */
export function createOpsReopenDetector<Row>(opts: { tableCategories: (table: string, row?: Row) => readonly string[] }) {
  const counts = new Map<string, number | null>();
  let observedAny = false;
  type Pending = OpsReopenCandidate<Row> & { keys: readonly string[]; baseline: number; registeredAt: number; inserts: number };
  const pending: Pending[] = [];

  const keysCount = (keys: readonly string[]): number | null => {
    let sum = 0;
    let known = false;
    for (const k of keys) {
      const c = counts.get(k);
      if (typeof c === "number") {
        sum += c;
        known = true;
      }
    }
    return known ? sum : null;
  };

  return {
    /** 처음 보는 행이 대기 상태로 왔다 — 다음 종 조회로 판정 */
    register(candidate: OpsReopenCandidate<Row>, now: number = Date.now()): boolean {
      if (!observedAny) return false;
      const keys = [...opts.tableCategories(candidate.table, candidate.row)].sort();
      const baseline = keysCount(keys);
      if (baseline == null) return false;
      if (pending.some((p) => p.table === candidate.table && p.rowId === candidate.rowId && p.reopenKey === candidate.reopenKey)) {
        return false;
      }
      pending.push({ ...candidate, keys, baseline, registeredAt: now, inserts: 0 });
      return true;
    },
    /** 새 대기 행 INSERT — 같은 칸을 세는 후보의 늘어난 수에서 뺀다 */
    noteInsert(table: string, row?: Row): void {
      const insertKeys = new Set(opts.tableCategories(table, row));
      for (const p of pending) if (p.table === table && p.keys.some((k) => insertKeys.has(k))) p.inserts += 1;
    },
    /**
     * 종 조회 결과 1건. startedAt = 그 조회를 시작한 시각(같은 브라우저 시계).
     * 돌려준 후보만 「다시 대기」 — 호출부가 소리·안내를 낸다.
     */
    observe(categories: readonly OpsCategoryCount[], startedAt: number, now: number = Date.now()): OpsReopenCandidate<Row>[] {
      for (const c of categories) counts.set(c.key, typeof c.count === "number" ? c.count : null);
      observedAny = true;
      const confirmed: OpsReopenCandidate<Row>[] = [];
      const byTable = new Map<string, Pending[]>();
      for (let i = pending.length - 1; i >= 0; i--) {
        const p = pending[i];
        if (now - p.registeredAt > OPS_REOPEN_CANDIDATE_TTL_MS) {
          pending.splice(i, 1);
          continue;
        }
        /** 후보보다 먼저 시작한 조회는 그 변경을 담지 못했을 수 있다 — 다음 조회를 기다린다 */
        if (startedAt < p.registeredAt) continue;
        pending.splice(i, 1);
        const bucket = `${p.table}|${p.keys.join(",")}`;
        const list = byTable.get(bucket) ?? [];
        list.unshift(p);
        byTable.set(bucket, list);
      }
      for (const list of byTable.values()) {
        const nowCount = keysCount(list[0].keys);
        if (nowCount == null) continue;
        const first = list[0];
        const rise = nowCount - first.baseline - first.inserts;
        const n = Math.min(Math.max(0, rise), list.length);
        for (let i = 0; i < n; i++) {
          const { table: t, rowId, reopenKey, row } = list[i];
          confirmed.push({ table: t, rowId, reopenKey, row });
        }
      }
      return confirmed;
    },
    pendingCount(): number {
      return pending.length;
    },
  };
}

/**
 * 같은 실시간 변경을 두 번 처리하지 않는다 — 재감사 v2 §6-6(교대 중 옛·새 담당 채널이 겹침)·§6-5(재연결 뒤 놓친 행 받기).
 * INSERT 는 표·행 id, 그 밖은 commit_timestamp 까지 본다(같은 행의 다른 변경은 다른 키). 키를 만들 수 없으면 거르지 않는다.
 */
export function realtimeEventDedupeKey(routeKey: string, payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const p = payload as { eventType?: unknown; new?: unknown; old?: unknown; commit_timestamp?: unknown };
  const table = routeKey.split(":")[0] ?? "";
  const row = (p.new && typeof p.new === "object" ? p.new : p.old && typeof p.old === "object" ? p.old : null) as
    | { id?: unknown }
    | null;
  const id = row?.id != null ? String(row.id).trim() : "";
  if (!table || !id) return null;
  const eventType = String(p.eventType ?? "");
  if (eventType === "INSERT") return `${table}:INSERT:${id}`;
  const ts = typeof p.commit_timestamp === "string" ? p.commit_timestamp : "";
  return ts ? `${table}:${eventType}:${id}:${ts}` : null;
}

export function createRealtimeEventDedupe(max = OPS_STATUS_TRACKER_MAX) {
  const seen = new Set<string>();
  return {
    /** 처음이면 true(처리), 이미 본 것이면 false */
    first(key: string | null): boolean {
      if (!key) return true;
      if (seen.has(key)) return false;
      seen.add(key);
      while (seen.size > max) {
        const oldest = seen.values().next().value;
        if (oldest === undefined) break;
        seen.delete(oldest);
      }
      return true;
    },
  };
}

let sharedEventDedupe: ReturnType<typeof createRealtimeEventDedupe> | null = null;
export function sharedRealtimeEventDedupe(): ReturnType<typeof createRealtimeEventDedupe> {
  sharedEventDedupe ??= createRealtimeEventDedupe();
  return sharedEventDedupe;
}

/** 실시간 행의 상태 칸 (`admin-ops-sound-decision` 의 rowStatus 와 같은 순서 — stores 는 approval_status). */
export function opsRowStatus(row: Record<string, unknown> | null | undefined): string {
  if (!row) return "";
  return String(row.status ?? row.approval_status ?? row.event_status ?? "").trim();
}
