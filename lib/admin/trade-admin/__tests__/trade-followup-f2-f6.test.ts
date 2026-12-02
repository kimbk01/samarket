/**
 * 어드민 마켓 v2 구현 후 추가 감사 F2·F6 (2026-12-02).
 * F2 — 대시보드 거래 신고에 거래 채팅 신고(채팅 신고 큐 domain=trade)를 같은 조건으로 센다.
 * F6 — 운영 기록에 남지만 「기타」로 보이던 조치 9종에 이름.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => null }));

import {
  loadTradeChatReportOpenCount,
  loadTradeChatReportPeriodCounts,
} from "@/lib/admin/trade-admin/trade-chat-report-counts";
import { tradeAuditActionKnown } from "@/components/admin/trade/audit/TradeAuditPage";
import { translate } from "@/lib/i18n/messages";

type RpcArgs = Record<string, unknown>;
function fakeRpc(pages: (args: RpcArgs) => { rows?: unknown[]; total?: number } | { error: string }) {
  const calls: RpcArgs[] = [];
  return {
    calls,
    sb: {
      rpc: async (fn: string, args: RpcArgs) => {
        calls.push({ fn, ...args });
        const r = pages(args);
        return "error" in r ? { data: null, error: { message: r.error } } : { data: r, error: null };
      },
    } as never,
  };
}

const row = (created: string, handled: string | null, source = "trade_report") => ({
  id: created,
  source,
  created_at: created,
  handled_at: handled,
  raw_status: handled ? "resolved" : "pending",
  target_type: "chat_room",
  target_id: "r1",
  room_id: "r1",
});

describe("F2 거래 채팅 신고 건수", () => {
  it("처리 대기 = 채팅 신고 큐 RPC · domain=trade · status open 의 total", async () => {
    const { sb, calls } = fakeRpc(() => ({ rows: [], total: 3 }));
    expect(await loadTradeChatReportOpenCount(sb)).toBe(3);
    expect(calls[0]).toMatchObject({ fn: "admin_chat_report_queue_page", p_domain: "trade", p_limit: 1 });
    expect(calls[0].p_statuses).not.toBeNull();
  });

  it("RPC 실패면 0 이 아니라 null", async () => {
    const { sb } = fakeRpc(() => ({ error: "denied" }));
    expect(await loadTradeChatReportOpenCount(sb)).toBeNull();
    expect(await loadTradeChatReportPeriodCounts(sb, { fromIso: null, toIso: null })).toEqual({ received: null, processed: null });
  });

  it("기간 접수·처리 = 페이지를 끝까지 넘기며 [from, to) 안의 접수 시각·처리 시각을 센다", async () => {
    // 100줄(가득 찬 페이지) + 2줄 — 첫 페이지만 읽으면 기간 안 2건을 놓친다
    const page1 = Array.from({ length: 100 }, (_, i) => row(`2026-12-0${(i % 2) + 3}T00:00:00Z`, null));
    const page2 = [row("2026-11-27T01:00:00Z", "2026-11-28T00:00:00Z"), row("2026-11-20T00:00:00Z", "2026-11-27T05:00:00Z")];
    const { sb, calls } = fakeRpc((a) => ({ rows: Number(a.p_offset) === 0 ? page1 : page2, total: 102 }));
    const got = await loadTradeChatReportPeriodCounts(sb, { fromIso: "2026-11-26T16:00:00Z", toIso: "2026-12-02T16:00:00Z" });
    expect(got).toEqual({ received: 1, processed: 2 });
    expect(calls.map((c) => c.p_offset)).toEqual([0, 100]);
    expect(calls[0]).toMatchObject({ p_domain: "trade", p_statuses: null, p_limit: 100 });
  });
});

describe("F6 운영 기록 조치 이름", () => {
  const t = (k: never, vars?: Record<string, string | number>) => translate("ko", k, vars);
  it.each([
    "transaction_review.delete_by_trade_revert",
    "trade_post.sale_stage_inquiry",
    "trade_post.sale_stage_reserved",
    "trade_post.sale_stage_completed",
    "post.hide",
    "post.restore",
    "post.mark_sold",
    "post.status.active",
    "post.status.reserved",
  ])("%s → 「기타」가 아닌 이름", (action) => {
    const label = tradeAuditActionKnown(t as never, action);
    expect(label).toBeTruthy();
    expect(label).not.toMatch(/^admin_/);
  });
});
