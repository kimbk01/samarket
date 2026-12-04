/**
 * 어드민 감사 5단계 재감사 결함 (2026-12-03) — 읽기 쪽.
 * ① 제재 기록 「처리」 칸 번역 (원장별 · 모르는 코드는 「기타 처리」 + 코드) · 광고 줄 처리/사유 칸 분리
 * ④ 재무 관제 미납 목록 = store_commission_ledger_page(p_state='outstanding') 미납 정의 · 오래된 순 · 합계는 함수 summary
 * ⑤ 회원 제재 API — 내부 오류 원문을 응답에 싣지 않음 · 신고 1,000건 넘으면 「일부」 표시
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { translate, type MessageKey } from "@/lib/i18n/messages";
import { mapSanctionLedgerAdEventRow, type SanctionLedgerSource } from "@/lib/admin-reports/admin-sanction-ledger-query";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

vi.mock("@/lib/finance/today-summary/load-finance-today-summary", () => ({
  loadFinanceTodaySummary: async () => ({ day: "2026-12-03", cashInMinor: 0, cashOutMinor: 0, coinEarned: 0, coinConverted: 0, unavailable: false }),
}));
vi.mock("@/lib/stores/commission/load-store-commission-ledger", async (orig) => {
  const actual = await orig<Record<string, unknown>>();
  return { ...actual, loadStorePlatformPayable: async () => null };
});
const requireAdminPermission = vi.fn();
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: (...a: unknown[]) => requireAdminPermission(...a),
}));
const loadSanctionLedgerCursorPage = vi.fn();
vi.mock("@/lib/admin-reports/admin-sanction-ledger-unified.server", () => ({
  loadSanctionLedgerCursorPage: (...a: unknown[]) => loadSanctionLedgerCursorPage(...a),
}));

beforeEach(() => vi.clearAllMocks());

describe("① 제재 기록 「처리」 칸 — 두 화면이 같은 번역 함수", () => {
  const cases: Array<[SanctionLedgerSource, string]> = [
    ["sanctions", "warning"],
    ["sanctions", "trade_restriction:chat"],
    ["sanctions", "community_restriction:comment"],
    ["sanctions", "temp_suspend"],
    ["user_moderation_events", "warn"],
    ["user_moderation_events", "suspend"],
    ["user_moderation_events", "restore"],
    ["user_moderation_events", "purge"],
    ["moim_sanctions", "unlist"],
    ["moim_sanctions", "warn"],
    ["moim_sanctions", "block"],
    ["moim_sanctions", "content_hide"],
    ["moim_sanctions", "user_restrict"],
    ["report_actions", "resolve"],
    ["report_actions", "trade_restriction"],
    ["report_actions", "account_suspend"],
  ];

  it.each(cases)("%s · %s → ko·en 번역 (코드가 그대로 나오지 않음)", async (source, code) => {
    const { formatSanctionLedgerAction } = await import("@/lib/admin-reports/sanction-ledger-action-label");
    for (const lang of ["ko", "en"] as const) {
      const t = (k: MessageKey, v?: Record<string, string | number>) => translate(lang, k, v);
      const out = formatSanctionLedgerAction(t, source, code);
      expect(out.unknownCode).toBeNull();
      expect(out.text).toBeTruthy();
      expect(out.text).not.toBe(code);
      // 코드 모양(snake_case · 종류:범위)이 화면 문자열에 남지 않는다
      expect(out.text).not.toMatch(/[a-z]+_[a-z]+|[a-z]:[a-z]/);
    }
  });

  it("광고 줄: 처리 = 광고 제재 종료(번역) · 사유 코드는 사유 칸", async () => {
    const { formatSanctionLedgerAction, SANCTION_LEDGER_AD_ACTION, sanctionLedgerReasonText } = await import(
      "@/lib/admin-reports/sanction-ledger-action-label"
    );
    const row = mapSanctionLedgerAdEventRow(
      { id: "e1", ad_kind: "feed_member", ad_id: "ad1", reason_code: "false_ad", memo: null, admin_id: "a1", report_id: null, created_at: "2026-12-03T00:00:00Z" },
      () => null
    );
    expect(row.action_type).toBe(SANCTION_LEDGER_AD_ACTION);
    expect(row.reason_code).toBe("false_ad");
    const t = (k: MessageKey, v?: Record<string, string | number>) => translate("ko", k, v);
    const out = formatSanctionLedgerAction(t, "ad_sanction_events", row.action_type);
    expect(out.unknownCode).toBeNull();
    expect(out.text).not.toContain("false_ad");
    expect(out.text).not.toContain(SANCTION_LEDGER_AD_ACTION);
    // 사유 칸 = 광고 사유 번역 (코드 원문 아님)
    expect(sanctionLedgerReasonText(t, row)).toBe(translate("ko", "ads_sanction_reason_false_ad"));
  });

  it("모르는 코드 → 「기타 처리」 + 코드는 따로 (원문을 본문으로 쓰지 않음)", async () => {
    const { formatSanctionLedgerAction } = await import("@/lib/admin-reports/sanction-ledger-action-label");
    for (const lang of ["ko", "en"] as const) {
      const t = (k: MessageKey, v?: Record<string, string | number>) => translate(lang, k, v);
      const out = formatSanctionLedgerAction(t, "sanctions", "mystery_kind");
      expect(out.text).toBe(translate(lang, "admin_sanction_ledger_action_other" as MessageKey));
      expect(out.unknownCode).toBe("mystery_kind");
      const moim = formatSanctionLedgerAction(t, "moim_sanctions", "new_level");
      expect(moim.unknownCode).toBe("new_level");
    }
  });

  it("새 키는 ko·en 모두 있다", async () => {
    for (const k of [
      "admin_sanction_ledger_action_other",
      "admin_sanction_ledger_action_scope",
      "admin_sanction_ledger_ad_sanction_end",
      "admin_sanction_ledger_scope_chat",
    ]) {
      expect(translate("ko", k as MessageKey)).toBeTruthy();
      expect(translate("en", k as MessageKey)).toBeTruthy();
    }
  });

  it("두 화면 모두 공용 함수를 쓰고 자체 표·코드 그대로 표시가 없다 (구조 확인)", () => {
    const ledger = read("components/admin/reports/AdminSanctionLedgerPage.tsx");
    const panel = read("components/admin/users/AdminMemberSanctionsPanel.tsx");
    for (const src of [ledger, panel]) {
      expect(src).toContain("SanctionLedgerActionLabel");
      expect(src).not.toContain("EXTRA_ACTION_LABEL");
      expect(src).not.toContain("messageKeyForReportAction");
    }
  });
});

/**
 * 미납 의무 표만 실제처럼 거르고(gt·neq) 정렬(order created_at)·자르기(limit) · 다른 표는 빈 결과.
 * RPC 는 실제 함수처럼 **최근 순** 줄 + 전체 합계를 돌려준다.
 */
type Obl = { id: string; store_id: string; order_id: string; fee_outstanding_minor: number; adjustment_status: string; created_at: string };
function financeFakeSb(obligations: Obl[]) {
  const fromCalls: string[] = [];
  const outstandingDef = (r: Obl) => r.adjustment_status !== "review_required" && r.fee_outstanding_minor > 0;
  const from = vi.fn((t: string) => {
    fromCalls.push(t);
    const filters: Array<(r: Obl) => boolean> = [];
    let asc: boolean | null = null;
    let lim = Infinity;
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "range", "gte", "lt", "or", "is", "not"]) chain[m] = vi.fn(() => chain);
    chain.gt = (c: keyof Obl, v: number) => (filters.push((r) => Number(r[c]) > v), chain);
    chain.neq = (c: keyof Obl, v: unknown) => (filters.push((r) => r[c] !== v), chain);
    chain.order = (c: string, o?: { ascending?: boolean }) => (c === "created_at" && asc === null && (asc = o?.ascending !== false), chain);
    chain.limit = (n: number) => ((lim = n), chain);
    chain.then = (resolve: (v: unknown) => unknown) => {
      if (t !== "store_sale_fee_obligations") return resolve({ data: [], error: null, count: 0 });
      let rows = obligations.filter((r) => filters.every((f) => f(r)));
      if (asc !== null) rows = [...rows].sort((x, y) => (asc ? 1 : -1) * x.created_at.localeCompare(y.created_at));
      return resolve({ data: rows.slice(0, lim), error: null });
    };
    return chain;
  });
  const rpc = vi.fn(async (name: string, args?: Record<string, unknown>) => {
    if (name !== "store_commission_ledger_page") return { data: null, error: null };
    const out = obligations.filter(outstandingDef);
    // 함수 순서 = created_at 최신 순 · id (store_commission_ledger_page) · offset·limit 그대로
    const recent = [...out].sort((x, y) => y.created_at.localeCompare(x.created_at) || x.id.localeCompare(y.id));
    const off = Number(args?.p_offset ?? 0);
    return {
      data: {
        total: out.length,
        rows: recent.slice(off, off + Number(args?.p_limit ?? 100)).map((r) => ({ ...r, store_name: r.store_id })),
        summary: {
          count: out.length,
          net_commission_minor: 0,
          fee_paid_minor: 0,
          fee_outstanding_minor: out.reduce((n, r) => n + r.fee_outstanding_minor, 0),
        },
      },
      error: null,
    };
  });
  return { sb: { from, rpc }, fromCalls };
}

describe("④ 재무 관제 미납 목록 = 함수의 미납 정의 · 오래된 순 (2차 재감사)", () => {
  // 최근 미납 44건(s-new) 뒤 맨 끝에 가장 오래된 매장(s-old) · 더 오래된 검토 필요 행(제외 대상)
  const rows = (): Obl[] => [
    ...Array.from({ length: 44 }, (_, i) => ({
      id: `n${i}`,
      store_id: "s-new",
      order_id: `on${i}`,
      fee_outstanding_minor: 10,
      adjustment_status: "none",
      created_at: `2026-12-${String(2 + (i % 2)).padStart(2, "0")}T${String(i % 24).padStart(2, "0")}:00:00Z`,
    })),
    { id: "rv", store_id: "s-review", order_id: "orv", fee_outstanding_minor: 999, adjustment_status: "review_required", created_at: "2026-10-01T00:00:00Z" },
    { id: "paid", store_id: "s-paid", order_id: "opd", fee_outstanding_minor: 0, adjustment_status: "none", created_at: "2026-10-02T00:00:00Z" },
    { id: "old", store_id: "s-old", order_id: "o-old", fee_outstanding_minor: 70, adjustment_status: "none", created_at: "2026-11-01T00:00:00Z" },
  ];

  it("미납 41건 이상 · 가장 오래된 매장이 맨 뒤여도 목록에 나오고, 가장 오래된 날·대표 주문이 실제 값", async () => {
    const { sb, fromCalls } = financeFakeSb(rows());
    const { loadFinanceControlPlane } = await import("@/lib/admin/finance-control-plane/load-finance-control-plane");
    const model = await loadFinanceControlPlane(sb as never);
    const old = model.obligations.rows.find((r) => r.storeId === "s-old");
    expect(old).toBeTruthy();
    expect(old!.at).toBe("2026-11-01T00:00:00Z");
    expect(old!.meta).toContain("o-old");
    // 미납 정의 그대로: 검토 필요·남은 금액 0 은 목록에 없음
    expect(model.obligations.rows.some((r) => r.storeId === "s-review" || r.storeId === "s-paid")).toBe(false);
    // 합계 = 함수 합계 (44×10 + 70)
    expect(model.obligations.outstandingMinor).toBe(510);
    // 재감사 v2 §3: 미납 줄도 같은 함수로만 읽는다 — 합계 1번 + 가장 오래된 40줄(끝에서 offset) 1번 · 원천 표 직접 읽기 0
    expect(fromCalls.filter((t) => t === "store_sale_fee_obligations")).toHaveLength(0);
    const ledgerCalls = sb.rpc.mock.calls.filter((c) => c[0] === "store_commission_ledger_page");
    expect(ledgerCalls).toHaveLength(2);
    expect(ledgerCalls[0]![1]).toMatchObject({ p_state: "outstanding", p_store_ids: null, p_limit: 1 });
    expect(ledgerCalls[1]![1]).toMatchObject({ p_state: "outstanding", p_store_ids: null, p_limit: 40, p_offset: 5 });
  });
});

describe("⑤ 회원 제재 API", () => {
  const UID = "11111111-1111-4111-8111-111111111111";
  function reportsSb(n: number, error: { message: string } | null = null) {
    const b: Record<string, unknown> = {};
    let lim = Infinity;
    for (const m of ["select", "eq", "order"]) b[m] = () => b;
    b.limit = (x: number) => ((lim = x), b);
    b.then = (resolve: (v: unknown) => unknown) =>
      resolve(
        error
          ? { data: null, error }
          : { data: Array.from({ length: Math.min(n, lim) }, (_, i) => ({ id: `r${i}` })), error: null }
      );
    return { from: () => b };
  }
  const call = async () => {
    const { GET } = await import("@/app/api/admin/users/[id]/sanctions/route");
    return GET(new NextRequest(`https://x.test/api/admin/users/${UID}/sanctions?limit=20&cursor=`), {
      params: Promise.resolve({ id: UID }),
    });
  };

  it("오류 원문(DB 메시지)을 응답에 싣지 않는다", async () => {
    requireAdminPermission.mockResolvedValue({ ok: true, sb: reportsSb(3), actor: {} });
    loadSanctionLedgerCursorPage.mockRejectedValue(new Error('relation "secret_table" does not exist'));
    const res = await call();
    expect(res.status).toBe(500);
    const j = (await res.json()) as { error?: string };
    expect(j.error).toBe("member_sanctions_load_failed");
    expect(JSON.stringify(j)).not.toContain("secret_table");
  });

  it("신고 조회 오류 원문도 싣지 않는다", async () => {
    requireAdminPermission.mockResolvedValue({ ok: true, sb: reportsSb(0, { message: "permission denied for secret_x" }), actor: {} });
    const res = await call();
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret_x");
  });

  it("이 회원 대상 신고가 1,000건을 넘으면 「일부」 표시 (예고 없이 자르지 않음)", async () => {
    requireAdminPermission.mockResolvedValue({ ok: true, sb: reportsSb(1500), actor: {} });
    loadSanctionLedgerCursorPage.mockResolvedValue({ rows: [], total: 0, nextCursor: null, excludedSources: [], partial: false });
    const j = (await (await call()).json()) as { reportsCapped?: boolean; partial?: boolean };
    expect(j.reportsCapped).toBe(true);
    expect(j.partial).toBe(true);
    const passed = loadSanctionLedgerCursorPage.mock.calls[0]![4] as { reportIds: string[] };
    expect(passed.reportIds).toHaveLength(1000);
  });

  it("1,000건 이하면 「일부」 아님", async () => {
    requireAdminPermission.mockResolvedValue({ ok: true, sb: reportsSb(5), actor: {} });
    loadSanctionLedgerCursorPage.mockResolvedValue({ rows: [], total: 0, nextCursor: null, excludedSources: [], partial: false });
    const j = (await (await call()).json()) as { reportsCapped?: boolean; partial?: boolean };
    expect(j.reportsCapped).toBe(false);
    expect(j.partial).toBe(false);
  });

  it("회원 상세 탭이 「일부」 안내를 보인다 (구조 확인)", () => {
    const panel = read("components/admin/users/AdminMemberSanctionsPanel.tsx");
    expect(panel).toContain("reportsCapped");
    expect(panel).toContain("admin_member_sanctions_reports_capped");
    expect(translate("ko", "admin_member_sanctions_reports_capped" as MessageKey)).toBeTruthy();
    expect(translate("en", "admin_member_sanctions_reports_capped" as MessageKey)).toBeTruthy();
  });
});
