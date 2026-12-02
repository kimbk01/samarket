import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  CHAT_REPORT_SOURCES,
  chatReportRawStatuses,
  type ChatReportSource,
} from "@/lib/admin/chat-admin/admin-chat-report-queue-model";

/**
 * 마켓 대시보드 「거래 채팅 신고」 건수 — 추가 감사 F2 (2026-12-02) · 최종 감사 B3 (2026-12-02).
 * 거래 신고 화면 「거래 채팅」 탭과 같은 원천·같은 조건: 채팅 신고 큐 합치기 단일 정의(`admin_chat_report_queue_union`) · domain=trade.
 * DB 함수 `admin_chat_report_period_counts` 1번으로 처리 대기(기간 무관)·기간 접수·기간 처리를 함께 센다
 * (예전: 처리 대기 1번 + 큐 전체를 100줄씩 최대 50번 읽기).
 * 상태 묶음은 DB 에 고정하지 않고 TS 계약(`chatReportRawStatuses`)을 원천별로 넘긴다 — 큐 화면 「처리 대기」 탭·처리 시각과 같은 정의.
 */
export const TRADE_CHAT_REPORT_PERIOD_COUNTS_RPC = "admin_chat_report_period_counts";

export type TradeChatReportCounts = { open: number | null; received: number | null; processed: number | null };

/** 원천별 원시 상태 — open = 처리 대기, handled = 처리됨(조치·반려). 처리 시각 정규화는 큐(`mapChatReportQueueRpcRow`)와 같다. */
export function tradeChatReportCountArgs(period: { fromIso: string | null; toIso: string | null }) {
  const bySource = (pick: (src: ChatReportSource) => string[]) =>
    Object.fromEntries(CHAT_REPORT_SOURCES.map((src) => [src, pick(src)]));
  return {
    p_domain: "trade",
    p_from: period.fromIso ?? null,
    p_to: period.toIso ?? null,
    p_open_statuses: bySource((src) => chatReportRawStatuses(src, "open") ?? []),
    p_handled_statuses: bySource((src) => [
      ...(chatReportRawStatuses(src, "resolved") ?? []),
      ...(chatReportRawStatuses(src, "dismissed") ?? []),
    ]),
  };
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 실패 = 셋 다 null (화면 「확인 불가」, 0 과 구분) */
export async function loadTradeChatReportCounts(
  sb: SupabaseClient,
  period: { fromIso: string | null; toIso: string | null }
): Promise<TradeChatReportCounts> {
  try {
    const { data, error } = await sb.rpc(TRADE_CHAT_REPORT_PERIOD_COUNTS_RPC, tradeChatReportCountArgs(period));
    if (error || !data || typeof data !== "object") return { open: null, received: null, processed: null };
    const d = data as Record<string, unknown>;
    return { open: num(d.open), received: num(d.received), processed: num(d.processed) };
  } catch {
    return { open: null, received: null, processed: null };
  }
}
