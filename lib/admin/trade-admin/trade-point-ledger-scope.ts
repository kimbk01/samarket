/**
 * 마켓 포인트 원장 범위 — 재감사 v2 G-3 (docs/audit/admin-trade-market-audit-2026-12-02.md §4 G-3).
 *
 * 확인한 사실(코드 · 2026-12-02):
 * - 관리자 지급·회수 RPC `admin_adjust_user_points(p_user_id, p_delta, p_description, p_actor_id, p_idempotency_key)` 는
 *   원장에 `related_type='admin_manual'`, `related_id = p_idempotency_key`, `idempotency_key = p_idempotency_key` 로 쓴다
 *   (supabase/migrations/20270521120600_community_admin_m7_admin_point_adjust.sql). 영역(마켓·커뮤니티) 칸은 없다.
 * - 원장 목록 RPC `admin_point_ledger_domain_page` 는 admin_manual 을 영역 없이 전부 넣는다 → 마켓 원장에 다른 곳 지급이 섞였다.
 *
 * DB 변경 없이: 마켓 지급·회수 경로(`/api/admin/trade/points/adjust`)가 멱등 키 앞에 `trade:` 를 붙여 기록하고
 * (= related_id 가 `trade:` 로 시작), 마켓 원장은 그 줄만 「관리자 지급(마켓)」으로 본다.
 * 그 전 줄(영역 표시 없음)은 「영역 없음」 거름에서만 보인다.
 */
import type { AdminPointSumsByKindRow } from "@/lib/admin/points/admin-point-ledger-bucket-sums";

export const TRADE_ADMIN_MANUAL_ID_PREFIX = "trade:";

/** 화면 유형 거름 값 — admin_manual = 마켓에서 지급·회수한 줄, admin_manual_unscoped = 영역 표시 없는 관리자 지급 줄 */
export const TRADE_POINT_LEDGER_TYPES = ["promotion_order", "trade_post_ad", "admin_manual", "admin_manual_unscoped"] as const;
export type TradePointLedgerType = (typeof TRADE_POINT_LEDGER_TYPES)[number];

/** RPC 로 읽는 마켓 고유 유형 (관리자 지급 줄은 RPC 가 영역을 못 가려 따로 읽는다) */
export const TRADE_POINT_RPC_TYPES = ["promotion_order", "trade_post_ad"] as const;

export function isTradePointLedgerType(v: unknown): v is TradePointLedgerType {
  return typeof v === "string" && (TRADE_POINT_LEDGER_TYPES as readonly string[]).includes(v);
}

/** 마켓 지급·회수 멱등 키 — 앞에 `trade:` (이미 붙어 있으면 그대로). 빈 값은 빈 값(처리기가 거부). */
export function tradeAdjustIdempotencyKey(raw: unknown): string {
  const key = String(raw ?? "").trim();
  if (!key) return "";
  return key.startsWith(TRADE_ADMIN_MANUAL_ID_PREFIX) ? key : `${TRADE_ADMIN_MANUAL_ID_PREFIX}${key}`;
}

/** 관리자 지급 줄이 마켓에서 기록한 것인지 */
export function isTradeScopedAdminManual(relatedId: unknown): boolean {
  return typeof relatedId === "string" && relatedId.startsWith(TRADE_ADMIN_MANUAL_ID_PREFIX);
}

export type TradeLedgerRow = {
  id: string;
  user_id: string | null;
  entry_type: string | null;
  amount: number | null;
  balance_after: number | null;
  related_type: string | null;
  related_id: string | null;
  description: string | null;
  actor_type: string | null;
  actor_id?: string | null;
  created_at: string;
};

/** 원장 정렬(최신 먼저: created_at desc, id desc) — 음수면 a 가 먼저 */
export function compareLedgerNewestFirst(a: Pick<TradeLedgerRow, "created_at" | "id">, b: Pick<TradeLedgerRow, "created_at" | "id">): number {
  const ta = Date.parse(a.created_at);
  const tb = Date.parse(b.created_at);
  if (Number.isFinite(ta) && Number.isFinite(tb) && ta !== tb) return tb - ta;
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? 1 : -1;
}

/**
 * 「전체」 페이지 = RPC 줄(R, 정렬·페이지는 DB) + 마켓 관리자 지급 줄(M, 전부 읽음) 병합.
 * R 은 [windowStart, windowStart + window.length) 구간만 받는다. windowStart = max(0, offset − |M|),
 * 구간 끝 = offset + limit 이면 병합 순위 [offset, offset+limit) 에 드는 R 은 모두 구간 안에 있다.
 * 구간 앞쪽보다 새 M 줄은 순위가 offset 보다 작아 페이지 밖, 구간 뒤쪽보다 오래된 M 줄은 offset+limit 이상이라 페이지 밖.
 */
export function mergeTradeLedgerPage(args: {
  window: TradeLedgerRow[];
  windowStart: number;
  manual: TradeLedgerRow[];
  offset: number;
  limit: number;
}): TradeLedgerRow[] {
  const { window, windowStart, offset, limit } = args;
  const manual = [...args.manual].sort(compareLedgerNewestFirst);
  if (window.length === 0 && windowStart > 0) return [];
  const ranked: { rank: number; row: TradeLedgerRow }[] = [];
  window.forEach((row, i) => {
    const newerManual = manual.filter((m) => compareLedgerNewestFirst(m, row) < 0).length;
    ranked.push({ rank: windowStart + i + newerManual, row });
  });
  manual.forEach((row, j) => {
    const newerWindow = window.filter((w) => compareLedgerNewestFirst(w, row) < 0).length;
    ranked.push({ rank: j + windowStart + newerWindow, row });
  });
  return ranked
    .filter((x) => x.rank >= offset && x.rank < offset + limit)
    .sort((x, y) => x.rank - y.rank)
    .map((x) => x.row);
}

/** 읽은 줄 → `sums_by_kind` 와 같은 모양 (칸별 합계 함수에 그대로 넣는다) */
export function ledgerSumsByKind(rows: TradeLedgerRow[]): AdminPointSumsByKindRow[] {
  const groups = new Map<string, { entry_type: string; related_type: string; amount_in: number; amount_out: number; count: number }>();
  for (const r of rows) {
    const et = String(r.entry_type ?? "").trim().toLowerCase();
    const rt = String(r.related_type ?? "");
    const k = `${et}|${rt}`;
    const g = groups.get(k) ?? { entry_type: et, related_type: rt, amount_in: 0, amount_out: 0, count: 0 };
    const amt = Math.trunc(Number(r.amount ?? 0) || 0);
    if (amt >= 0) g.amount_in += amt;
    else g.amount_out += amt;
    g.count += 1;
    groups.set(k, g);
  }
  return [...groups.values()].map((g) => ({ ...g, hold_captured: false }));
}

export function ledgerSums(rows: TradeLedgerRow[]): { count: number; amountIn: number; amountOut: number } {
  let amountIn = 0;
  let amountOut = 0;
  for (const r of rows) {
    const amt = Math.trunc(Number(r.amount ?? 0) || 0);
    if (amt >= 0) amountIn += amt;
    else amountOut += amt;
  }
  return { count: rows.length, amountIn, amountOut };
}
