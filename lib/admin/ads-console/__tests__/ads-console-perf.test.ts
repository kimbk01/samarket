/**
 * 광고 콘솔 성능 결함 (독립 감사 3394dae9b · 2026-12-01) — 한 건 원장 함수 · 감사 기록 색인 · 돈 기록 경계 · 이벤트 INLINE 표시.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADS_CONSOLE_AUDIT_TARGET_TYPES,
  loadAdsConsoleCashMoney,
  loadAdsConsoleHistory,
  loadAdsConsolePointMoney,
  loadAdsConsoleRow,
} from "@/lib/admin/ads-console/server/load-ads-console";
import { ADS_CONSOLE_EVENT_INLINE_NOT_SERVED, adsConsoleRowFromLedger } from "@/lib/admin/ads-console/list-model";

type Call = { kind: "rpc" | "from"; name: string; args?: unknown; ops: Array<[string, unknown[]]> };

function fakeSb(handlers: {
  rpc?: (name: string, args: unknown) => { data: unknown; error: { code?: string; message: string } | null };
  table?: (name: string, ops: Array<[string, unknown[]]>) => { data: unknown; error: { message: string } | null };
}) {
  const calls: Call[] = [];
  const chain = (call: Call, resolve: () => unknown) => {
    const b: Record<string, unknown> = {};
    for (const op of ["select", "eq", "in", "or", "order", "limit", "range", "not", "gte", "lt"]) {
      b[op] = (...a: unknown[]) => {
        call.ops.push([op, a]);
        return b;
      };
    }
    b.then = (ok: (v: unknown) => unknown) => ok(resolve());
    return b;
  };
  const sb = {
    rpc(name: string, args: unknown) {
      const call: Call = { kind: "rpc", name, args, ops: [] };
      calls.push(call);
      return chain(call, () => handlers.rpc?.(name, args) ?? { data: [], error: null });
    },
    from(name: string) {
      const call: Call = { kind: "from", name, ops: [] };
      calls.push(call);
      return chain(call, () => handlers.table?.(name, call.ops) ?? { data: [], error: null });
    },
  };
  return { sb: sb as never, calls };
}

const AD = "aaaaaaaa-0000-4000-8000-000000000001";
const USER = "bbbbbbbb-0000-4000-8000-000000000001";
const STORE = "cccccccc-0000-4000-8000-000000000001";
const LEDGER_ROW = {
  kind: "trade_promotion",
  source_id: AD,
  status_tab: "live",
  advertiser_type: "member",
  advertiser_id: USER,
  pay_currency: "POINT",
};

describe("한 건 읽기 = 한 건 원장 함수 (전체 원장 계산 없음)", () => {
  it("admin_ads_ledger_row(p_kind, p_id) 를 부르고 전체 함수는 부르지 않는다", async () => {
    const { sb, calls } = fakeSb({ rpc: () => ({ data: [LEDGER_ROW], error: null }) });
    const row = await loadAdsConsoleRow(sb, "trade_promotion", AD);
    expect(row?.id).toBe(AD);
    expect(calls.map((c) => c.name)).toEqual(["admin_ads_ledger_row"]);
    expect(calls[0]!.args).toMatchObject({ p_kind: "trade_promotion", p_id: AD });
  });
  it("함수가 아직 운영 DB 에 없으면(PGRST202) 예전 전체 함수 + 거름으로", async () => {
    const { sb, calls } = fakeSb({
      rpc: (name) =>
        name === "admin_ads_ledger_row"
          ? { data: null, error: { code: "PGRST202", message: "missing" } }
          : { data: [LEDGER_ROW], error: null },
    });
    const row = await loadAdsConsoleRow(sb, "trade_promotion", AD);
    expect(row?.id).toBe(AD);
    expect(calls.map((c) => c.name)).toEqual(["admin_ads_ledger_row", "admin_ads_ledger_rows"]);
  });
  it("다른 오류는 그대로 실패 (예전 경로로 숨기지 않는다)", async () => {
    const { sb } = fakeSb({ rpc: () => ({ data: null, error: { code: "57014", message: "timeout" } }) });
    await expect(loadAdsConsoleRow(sb, "trade_promotion", AD)).rejects.toThrow("timeout");
  });
});

describe("이력 = audit_logs_target_idx (target_type, target_id)", () => {
  it("target_type 목록과 target_id 를 함께 건다 · 광고 감사 종류를 모두 담는다", async () => {
    const { sb, calls } = fakeSb({});
    await loadAdsConsoleHistory(sb, [AD]);
    const ops = calls[0]!.ops;
    const typeIn = ops.find(([op, a]) => op === "in" && a[0] === "target_type");
    expect(typeIn).toBeTruthy();
    for (const t of [
      "ad:feed_event",
      "ad:delivery_banner",
      "ad:popup_owner",
      "ad:intro",
      "ad:feed_request",
      "feed_ad_request",
      "feed_ad_campaign",
      "community_promotion_order",
      "trade_promotion_order",
      "platform_popup_campaign",
      "platform_popup_owner_request",
      "advertising:feed_banner",
      "delivery_ad_banner",
    ]) {
      expect(ADS_CONSOLE_AUDIT_TARGET_TYPES).toContain(t);
    }
    expect(ops.some(([op, a]) => op === "in" && a[0] === "target_id")).toBe(true);
  });
});

describe("돈 기록 — 광고주로 먼저 좁히고, 앞 와일드카드 LIKE 없음", () => {
  it("포인트: user_id 로 좁히고 실제 쓰는 related_id 꼴만", async () => {
    const { sb, calls } = fakeSb({
      table: (name) =>
        name === "feed_ad_point_holds"
          ? { data: [{ id: "dddddddd-0000-4000-8000-000000000001" }], error: null }
          : name === "point_ledger"
            ? { data: [{ created_at: "t", entry_type: "ad_hold", amount: -500, related_type: "promotion_order", related_id: `hold:${AD}` }], error: null }
            : { data: [], error: null },
    });
    const money = await loadAdsConsolePointMoney(sb, [AD], USER);
    expect(money).toEqual([{ at: "t", entryType: "ad_hold", amount: -500, currency: "point" }]);
    const pl = calls.find((c) => c.name === "point_ledger")!;
    expect(pl.ops).toContainEqual(["eq", ["user_id", USER]]);
    const or = String(pl.ops.find(([op]) => op === "or")?.[1][0] ?? "");
    expect(or).not.toMatch(/like\.\*|like\."\*/);
    expect(or).toContain(`"hold:${AD}"`);
    expect(or).toContain(`"feed-ad-end-refund:${AD}"`);
    expect(or).toContain(`"release:dddddddd-0000-4000-8000-000000000001"`);
    expect(or).toContain(`related_id.like."renew:${AD}:*"`);
  });
  it("포인트: 광고주 회원을 모르면 읽지 않는다", async () => {
    const { sb, calls } = fakeSb({});
    expect(await loadAdsConsolePointMoney(sb, [AD], null)).toEqual([]);
    expect(calls).toHaveLength(0);
  });
  it("Cash: 매장으로 좁히고 결제 화면과 같은 광고 연결 규칙 (차감 = related_id · 환급 = meta.campaign_id · 펀딩 id)", async () => {
    const FUND = "eeeeeeee-0000-4000-8000-000000000001";
    const { sb, calls } = fakeSb({
      table: (name) =>
        name === "business_cash_ledger"
          ? {
              data: [
                { created_at: "t3", entry_kind: "AD_REFUND", direction: "credit", amount_minor: 100, related_type: "delivery_ad_canonical_bc_fundings", related_id: FUND, idempotency_key: null, meta: {} },
                { created_at: "t2", entry_kind: "AD_REFUND", direction: "credit", amount_minor: 200, related_type: "x", related_id: "y", idempotency_key: null, meta: { campaign_id: AD, product_kind: "banner" } },
                { created_at: "t1", entry_kind: "AD_SPEND", direction: "debit", amount_minor: 1000, related_type: "banner", related_id: AD, idempotency_key: null, meta: {} },
                { created_at: "t0", entry_kind: "AD_SPEND", direction: "debit", amount_minor: 999, related_type: "banner", related_id: "other", idempotency_key: null, meta: {} },
              ],
              error: null,
            }
          : name === "delivery_ad_canonical_bc_fundings"
            ? { data: [{ id: FUND }], error: null }
            : { data: [], error: null },
    });
    const money = await loadAdsConsoleCashMoney(sb, [AD], STORE);
    expect(money.map((m) => [m.at, m.entryType, m.amount, m.currency])).toEqual([
      ["t3", "ad_refund", 100, "cash"],
      ["t2", "ad_refund", 200, "cash"],
      ["t1", "ad_purchase", -1000, "cash"],
    ]);
    const bc = calls.find((c) => c.name === "business_cash_ledger")!;
    expect(bc.ops).toContainEqual(["eq", ["store_id", STORE]]);
  });
});

describe("이벤트 INLINE 피드 배너 (feed_event) = 앱 미노출 → 「종료 · 노출 안 함」", () => {
  it("원장이 live 로 줘도 화면 상태는 ended · 사유 event_inline_not_served", () => {
    const row = adsConsoleRowFromLedger({ kind: "feed_event", source_id: AD, status_tab: "live", ops: "live" });
    expect(row).toMatchObject({ status: "ended", endedReason: ADS_CONSOLE_EVENT_INLINE_NOT_SERVED, ops: "ended" });
  });
  it("삭제 행은 삭제 그대로", () => {
    const row = adsConsoleRowFromLedger({ kind: "feed_event", source_id: AD, status_tab: "deleted", deleted: true });
    expect(row?.status).toBe("deleted");
  });
});

describe("마이그레이션 20271201130000 — 한 건 함수 · 배열 제한 함수 · 결제 부분 색인", () => {
  const sql = readFileSync(path.join(process.cwd(), "supabase/migrations/20271201130000_ads_console_perf.sql"), "utf8");
  it("ASCII 만 (함수 본문 포함)", () => {
    expect(/[^\x00-\x7f]/.test(sql)).toBe(false);
  });
  it("원천 표마다 id·종류로 먼저 좁히고 최종 행은 (kind, source_id) 하나", () => {
    expect(sql).toContain("WHERE x.id = p_id AND p_kind IN ('delivery_banner', 'delivery_sponsored')");
    expect(sql).toContain("WHERE r.id = p_id AND p_kind = 'feed_member'");
    expect(sql).toContain("WHERE c.id = p_id AND p_kind IN ('feed_member', 'feed_admin', 'feed_event')");
    expect(sql).toContain("WHERE o.id = p_id AND p_kind IN ('trade_promotion', 'community_promotion')");
    expect(sql).toContain("JOIN public.point_ledger l ON l.user_id = fl.uid");
    expect(sql).toContain("WHERE u.kind = p_kind AND u.source_id = p_id;");
    expect(sql).toContain("'event_inline_not_served'");
    expect(sql).not.toContain("LIKE 'renew:%'");
  });
  it("권한 = service_role 만", () => {
    expect(sql).toContain(
      "REVOKE ALL ON FUNCTION public.admin_ads_ledger_row(text, uuid, uuid[], text, timestamptz) FROM PUBLIC, anon, authenticated;"
    );
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.admin_ads_ledger_row(text, uuid, uuid[], text, timestamptz) TO service_role;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.ad_advertiser_any_restricted(text[], uuid[]) TO service_role;");
  });
  it("결제 부분 색인 조건 = 결제 화면 거름식", () => {
    expect(sql).toContain("point_ledger_ad_created_id_idx");
    expect(sql).toContain("business_cash_ledger_ad_created_id_idx");
  });
});
