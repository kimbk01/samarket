/**
 * 어드민 마켓 최종 감사 B3 (docs/audit/admin-trade-market-final-audit-2026-12-02.md §5·§7) — 거래 채팅 신고 건수.
 * 예전: 처리 대기 RPC 1번 + 채팅 신고 큐를 100줄씩 최대 50번 읽기. 지금: DB 함수 `admin_chat_report_period_counts` 1번.
 * 상태 묶음은 DB 에 고정하지 않고 TS 계약(`chatReportRawStatuses`)을 원천별로 넘긴다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  loadTradeChatReportCounts,
  TRADE_CHAT_REPORT_PERIOD_COUNTS_RPC,
} from "@/lib/admin/trade-admin/trade-chat-report-counts";
import { CHAT_REPORT_SOURCES, chatReportRawStatuses } from "@/lib/admin/chat-admin/admin-chat-report-queue-model";

const ROOT = path.resolve(__dirname, "../../../..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");

type RpcCall = { fn: string; args: Record<string, unknown> };
function fakeSb(result: { data: unknown; error: unknown }) {
  const calls: RpcCall[] = [];
  return {
    calls,
    sb: {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args });
        return result;
      },
      from: () => {
        throw new Error("from() 를 부르면 안 된다 — 표 직접 읽기 없음");
      },
    } as never,
  };
}

const PERIOD = { fromIso: "2026-11-26T16:00:00.000Z", toIso: "2026-12-02T16:00:00.000Z" };

describe("최종 감사 B3 — 거래 채팅 신고 = DB 함수 1번", () => {
  it("호출 1번 · domain=trade · 기간 [from, to) · 원천별 처리 대기/처리됨 상태 = TS 계약", async () => {
    const { sb, calls } = fakeSb({ data: { open: 2, received: 5, processed: 3 }, error: null });
    const got = await loadTradeChatReportCounts(sb, PERIOD);
    expect(got).toEqual({ open: 2, received: 5, processed: 3 });
    expect(calls).toHaveLength(1);
    expect(calls[0].fn).toBe(TRADE_CHAT_REPORT_PERIOD_COUNTS_RPC);
    expect(calls[0].fn).toBe("admin_chat_report_period_counts");
    const args = calls[0].args;
    expect(args).toMatchObject({ p_domain: "trade", p_from: PERIOD.fromIso, p_to: PERIOD.toIso });
    for (const src of CHAT_REPORT_SOURCES) {
      expect((args.p_open_statuses as Record<string, string[]>)[src]).toEqual(chatReportRawStatuses(src, "open"));
      expect((args.p_handled_statuses as Record<string, string[]>)[src]).toEqual([
        ...(chatReportRawStatuses(src, "resolved") ?? []),
        ...(chatReportRawStatuses(src, "dismissed") ?? []),
      ]);
    }
    // 옛 거래 채팅 처리됨 = 조치함·반려 (큐 화면 처리 시각과 같은 정의)
    expect((args.p_handled_statuses as Record<string, string[]>).trade_chat).toEqual(["actioned", "dismissed"]);
  });

  it("기간 없음(전체) = null 그대로 넘김", async () => {
    const { sb, calls } = fakeSb({ data: { open: 0, received: 0, processed: 0 }, error: null });
    await loadTradeChatReportCounts(sb, { fromIso: null, toIso: null });
    expect(calls[0].args).toMatchObject({ p_from: null, p_to: null });
  });

  it("실패 = 셋 다 null (0 으로 채우지 않음)", async () => {
    const { sb } = fakeSb({ data: null, error: { message: "denied" } });
    expect(await loadTradeChatReportCounts(sb, PERIOD)).toEqual({ open: null, received: null, processed: null });
  });

  it("구조 확인 — 큐 페이지 RPC·페이지 반복이 남아 있지 않다", () => {
    const src = read("lib/admin/trade-admin/trade-chat-report-counts.ts");
    expect(src).not.toContain("admin_chat_report_queue_page");
    expect(src).not.toContain("CHAT_REPORT_QUEUE_RPC");
    expect(src).not.toMatch(/for\s*\(/);
    // DB 함수는 상태를 인자로 받는다(하드코딩 없음) — 마이그레이션 정의 확인
    const sql = read("supabase/migrations/20271202260000_admin_trade_market_final.sql");
    expect(sql).toContain(
      "create or replace function public.admin_chat_report_period_counts(\n  p_domain text, p_from timestamptz, p_to timestamptz, p_open_statuses jsonb, p_handled_statuses jsonb\n)"
    );
  });
});
