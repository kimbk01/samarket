/**
 * 어드민 마켓 v2 구현 후 추가 감사 F2·F6 (2026-12-02).
 * F2 — (옮김) 최종 감사 B3 이후 `trade-final-w3-chat-report-counts.test.ts`.
 * F6 — 운영 기록에 남지만 「기타」로 보이던 조치 9종에 이름.
 */
import "@/lib/i18n/admin-catalog";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => null }));

import { tradeAuditActionKnown } from "@/components/admin/trade/audit/TradeAuditPage";
import { translate } from "@/lib/i18n/messages";

/* F2 (채팅 신고 큐 페이지 읽기) 시험은 최종 감사 B3 에서 DB 함수 1번으로 바뀌어 `trade-final-w3-chat-report-counts.test.ts` 로 옮김 */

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
