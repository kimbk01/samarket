import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CHAT_REPORT_QUEUE_RPC, chatReportQueueRpcArgs, mapChatReportQueueRpcRow } from "@/lib/admin-chat-reports/list-chat-report-queue";
import { parseChatReportQueueQuery } from "@/lib/admin/chat-admin/admin-chat-report-queue-model";

/**
 * 마켓 대시보드 「거래 채팅 신고」 건수 — 추가 감사 F2 (2026-12-02).
 * 거래 신고 화면 「거래 채팅」 탭과 같은 원천·같은 조건: 채팅 신고 큐 RPC(`admin_chat_report_queue_page`) · domain=trade.
 * - 처리 대기 = status open 의 total (기간 무관)
 * - 기간 접수·처리 = 전체를 페이지로 읽어 created_at·처리 시각이 [from, to) 인 줄 수 (RPC 에 기간 조건이 없다)
 */
/** RPC 가 한 번에 최대 100줄만 돌려준다 (LEAST(100, p_limit)) */
const PAGE = 100;
/** 기간 접수 계산이 읽는 최대 페이지 — 넘으면 「확인 불가」(null) */
const MAX_PAGES = 50;

type RpcPayload = { total?: unknown; rows?: unknown };

function argsFor(status: "open" | "all", page: { limit: number; offset: number }) {
  const q = parseChatReportQueueQuery(
    new URLSearchParams({ status, domain: "trade", ...(status === "all" ? { sort: "newest" } : {}) })
  );
  return chatReportQueueRpcArgs(q, page);
}

/* eslint-disable @typescript-eslint/no-explicit-any -- rpc */
export async function loadTradeChatReportOpenCount(sb: SupabaseClient): Promise<number | null> {
  const { data, error } = await (sb as any).rpc(CHAT_REPORT_QUEUE_RPC, argsFor("open", { limit: 1, offset: 0 }));
  if (error) return null;
  const total = Number((data as RpcPayload | null)?.total);
  return Number.isFinite(total) ? total : null;
}

/**
 * 기간 접수·기간 처리 — 거래 방 채팅 신고 전체를 최신 순으로 읽어 센다.
 * 처리 시각은 큐 화면과 같은 정규화(`mapChatReportQueueRpcRow` 의 handledAt).
 * 전체가 `MAX_PAGES × PAGE` 줄을 넘으면 둘 다 「확인 불가」(null).
 */
export async function loadTradeChatReportPeriodCounts(
  sb: SupabaseClient,
  period: { fromIso: string | null; toIso: string | null }
): Promise<{ received: number | null; processed: number | null }> {
  const fromMs = period.fromIso ? Date.parse(period.fromIso) : Number.NEGATIVE_INFINITY;
  const toMs = period.toIso ? Date.parse(period.toIso) : Number.POSITIVE_INFINITY;
  const inRange = (iso: string | null | undefined) => {
    const at = Date.parse(String(iso ?? ""));
    return Number.isFinite(at) && at >= fromMs && at < toMs;
  };
  let received = 0;
  let processed = 0;
  for (let i = 0; i < MAX_PAGES; i++) {
    const { data, error } = await (sb as any).rpc(CHAT_REPORT_QUEUE_RPC, argsFor("all", { limit: PAGE, offset: i * PAGE }));
    if (error) return { received: null, processed: null };
    const raw = (Array.isArray((data as RpcPayload | null)?.rows) ? (data as RpcPayload).rows : []) as unknown[];
    for (const r of raw) {
      const row = mapChatReportQueueRpcRow(r as Parameters<typeof mapChatReportQueueRpcRow>[0]);
      if (!row) continue;
      if (inRange(row.createdAt)) received += 1;
      if (inRange(row.handledAt)) processed += 1;
    }
    if (raw.length < PAGE) return { received, processed };
  }
  return { received: null, processed: null };
}
/* eslint-enable @typescript-eslint/no-explicit-any */
