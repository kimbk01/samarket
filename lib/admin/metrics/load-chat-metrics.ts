/**
 * 채팅 지표 값 로더 (서버 전용) — `chat-metrics.ts` 정의를 실제 값으로 채운다.
 * 관리자 읽기 전용 head COUNT 만 수행한다 (고객 hot-path 쿼리 없음). 실패 = null (「확인 불가」).
 * `only` = 이 지표 id 만 센다 (통합 대시보드 /admin 채팅 지표 — 같은 함수·같은 조건, 필요한 COUNT 만 실행).
 * 생략하면 전부 (채팅 대시보드 /admin/messenger).
 */
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { loadAdminActionQueueCounts } from "@/lib/admin/admin-action-queue";
import { adminDomainCountExact } from "@/lib/admin/domain-dashboard/count-exact";
import { CHAT_DOMAINS } from "@/lib/chat-domain/chat-domain";
import {
  CHAT_CALL_FAILED_REASON_PREFIX,
  CHAT_CALL_STATUSES_7D,
  CHAT_METRIC_DEFINITIONS,
  CHAT_PUSH_EVENT_GROUP_KEYS,
  CHAT_PUSH_EVENT_GROUPS,
  CHAT_REPORT_OPEN_STATUSES,
  CHAT_REPORT_TARGET_TYPES,
  CHAT_ROOM_STATE_KEYS,
  chatActiveWindowFromIso,
  chatIdleCutoffIso,
  chatRiskWindowFromIso,
  chatStuckRingingBeforeIso,
  resolveChatDirectMetric,
  resolveChatQueueMetric,
  type ChatMetricId,
  type ChatMetricValue,
  type ChatPushEventGroup,
  type ChatRoomStateKey,
} from "@/lib/admin/metrics/chat-metrics";
import { internalErrorCode } from "@/lib/security/internal-error-code";

/** 유형별 방 숫자 — DB 함수 `admin_messenger_room_counts` 1회 (재감사 v2 §5-5). 삭제된 방은 `deleted` 에만. */
export type MessengerRoomCountRow = {
  active_7d: number;
  archived: number;
  blocked: number;
  idle_90d: number;
  total: number;
  deleted: number;
};
export type MessengerRoomCounts = Record<(typeof CHAT_DOMAINS)[number], MessengerRoomCountRow>;

export type ChatMetricsSnapshot = {
  values: ReadonlyMap<ChatMetricId, ChatMetricValue>;
  sectionErrors: string[];
  /** 방 칸을 하나라도 셌으면 그 결과(상태 표 「전체」 열·삭제 그룹 수도 같은 값), 실패 = null, 안 셌으면 undefined */
  roomCounts?: MessengerRoomCounts | null;
};

/**
 * 방 상태·90일 미사용·전체·삭제 수를 유형별로 한 번에 센다 (예전: 칸마다 count exact — /admin/messenger 21회).
 * 판정은 예전 거름과 같다: 삭제 안 된 방만 · active_7d = active ∧ 마지막 메시지 ≥ 7일 창 시작 · idle_90d = 마지막 메시지 < 90일 기준.
 */
export async function loadMessengerRoomCounts(
  sb: SupabaseClient,
  now: Date = new Date()
): Promise<MessengerRoomCounts | null> {
  try {
    const { data, error } = await (sb as any).rpc("admin_messenger_room_counts", {
      p_active_from: chatActiveWindowFromIso(now),
      p_idle_cutoff: chatIdleCutoffIso(now),
    });
    if (error || !data || typeof data !== "object") return null;
    const raw = data as Record<string, Partial<Record<keyof MessengerRoomCountRow, unknown>>>;
    const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    return Object.fromEntries(
      CHAT_DOMAINS.map((d) => {
        const r = raw[d] ?? {};
        return [
          d,
          {
            active_7d: n(r.active_7d),
            archived: n(r.archived),
            blocked: n(r.blocked),
            idle_90d: n(r.idle_90d),
            total: n(r.total),
            deleted: n(r.deleted),
          },
        ];
      })
    ) as MessengerRoomCounts;
  } catch {
    return null;
  }
}

export type LoadChatMetricsOptions = {
  /** 이 지표만 센다 — 없으면 전부 */
  only?: readonly ChatMetricId[];
};

export async function loadChatMetrics(
  sb: SupabaseClient,
  now: Date = new Date(),
  opts: LoadChatMetricsOptions = {}
): Promise<ChatMetricsSnapshot> {
  const sectionErrors: string[] = [];
  const wanted = opts.only ? new Set<ChatMetricId>(opts.only) : null;
  const want = (id: ChatMetricId) => !wanted || wanted.has(id);
  const defs = CHAT_METRIC_DEFINITIONS.filter((d) => want(d.id));
  const skip = Promise.resolve(null);
  const sbAny = sb as any;
  const activeFrom = chatActiveWindowFromIso(now);
  const riskFrom = chatRiskWindowFromIso(now);
  const stuckBefore = chatStuckRingingBeforeIso(now);

  const head = (table: string) => sbAny.from(table).select("id", { count: "exact", head: true });
  const count = (table: string, f: (q: any) => any) => adminDomainCountExact(() => f(head(table)));
  const calls = (f: (q: any) => any) => count("community_messenger_call_sessions", f);

  const pushFailed = (group: ChatPushEventGroup) =>
    count("notification_deliveries", (q) => {
      const g = CHAT_PUSH_EVENT_GROUPS[group];
      const base = q.eq("status", "failed").gte("created_at", riskFrom);
      return g.prefix ? base.like("event_type", `${g.prefix}%`) : base.in("event_type", [...g.eventTypes]);
    });

  const roomStateKeys = CHAT_DOMAINS.flatMap((d) => CHAT_ROOM_STATE_KEYS.map((s) => [d, s] as const));

  const wantsRooms =
    roomStateKeys.some(([d, st]) => want(`chat.rooms.${d}.${st}`)) || CHAT_DOMAINS.some((d) => want(`chat.rooms_idle_90d.${d}`));

  const [queueRes, tradeChatReports, tradeRoomReports, push, callFailed, callStuck, roomCounts, calls7d] =
    await Promise.all([
      defs.some((d) => d.source.kind === "queue")
        ? loadAdminActionQueueCounts({ storesSb: sbAny, notesSb: sbAny }).catch((e: unknown) => {
            sectionErrors.push(`action_queue:${internalErrorCode("load_failed", "[load-chat-metrics]", e)}`);
            return null;
          })
        : skip,
      want("chat.reports_open.trade_chat")
        ? count("chat_reports", (q) => q.in("status", [...CHAT_REPORT_OPEN_STATUSES.trade_chat]))
        : skip,
      want("chat.reports_open.trade_report")
        ? count("reports", (q) =>
            q.in("target_type", [...CHAT_REPORT_TARGET_TYPES]).in("status", [...CHAT_REPORT_OPEN_STATUSES.trade_report])
          )
        : skip,
      Promise.all(CHAT_PUSH_EVENT_GROUP_KEYS.map((g) => (want(`chat.push_failed_24h.${g}`) ? pushFailed(g) : skip))),
      want("chat.call_failed_24h")
        ? calls((q) => q.like("ended_reason", `${CHAT_CALL_FAILED_REASON_PREFIX}%`).gte("created_at", riskFrom))
        : skip,
      want("chat.call_stuck_ringing") ? calls((q) => q.eq("status", "ringing").lt("created_at", stuckBefore)) : skip,
      /** 방 칸 16개(유형 × 상태 3 + 90일 미사용) = DB 함수 1회 */
      wantsRooms ? loadMessengerRoomCounts(sb, now) : Promise.resolve(undefined),
      Promise.all(
        CHAT_CALL_STATUSES_7D.map((s) =>
          want(`chat.calls_7d.${s}`) ? calls((q) => q.eq("status", s).gte("created_at", activeFrom)) : skip
        )
      ),
    ]);

  const direct: Partial<Record<ChatMetricId, number | null>> = {
    "chat.reports_open.trade_chat": tradeChatReports,
    "chat.reports_open.trade_report": tradeRoomReports,
    "chat.call_failed_24h": callFailed,
    "chat.call_stuck_ringing": callStuck,
  };
  CHAT_PUSH_EVENT_GROUP_KEYS.forEach((g, i) => {
    direct[`chat.push_failed_24h.${g}`] = push[i];
  });
  roomStateKeys.forEach(([d, st]: readonly [(typeof CHAT_DOMAINS)[number], ChatRoomStateKey]) => {
    if (want(`chat.rooms.${d}.${st}`)) direct[`chat.rooms.${d}.${st}`] = roomCounts ? roomCounts[d][st] : null;
  });
  CHAT_CALL_STATUSES_7D.forEach((s, i) => {
    direct[`chat.calls_7d.${s}`] = calls7d[i];
  });
  CHAT_DOMAINS.forEach((d) => {
    if (want(`chat.rooms_idle_90d.${d}`)) direct[`chat.rooms_idle_90d.${d}`] = roomCounts ? roomCounts[d].idle_90d : null;
  });

  const values = new Map<ChatMetricId, ChatMetricValue>();
  for (const def of defs) {
    const v =
      def.source.kind === "queue"
        ? resolveChatQueueMetric(def, queueRes?.categories ?? null)
        : resolveChatDirectMetric(def, direct[def.id]);
    if (v.value == null && !v.forbidden) sectionErrors.push(`${def.id}:unavailable`);
    values.set(def.id, v);
  }
  return { values, sectionErrors, ...(roomCounts !== undefined ? { roomCounts } : {}) };
}
