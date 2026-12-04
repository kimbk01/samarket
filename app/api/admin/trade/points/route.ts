/**
 * GET /api/admin/trade/points — 거래 관련 포인트 원장 (거래 Admin 설계 v2 §G-2). 읽기 전용.
 * 공용 원장(point_ledger) 하나를 거래 기준으로 거른다 — 거래 전용 원장은 없다.
 * 유형: promotion_order(거래 홍보 주문 — 차감·보류·확정·해제·환급) · trade_post_ad(이전 거래 광고) ·
 *       admin_manual(마켓에서 지급·회수한 줄 = related_id `trade:` 시작 · 재감사 v2 G-3) ·
 *       admin_manual_unscoped(영역 표시 없는 관리자 지급 줄 — 그 전 기록·공통 지급. 「전체」에는 넣지 않음)
 * query: userId · type(위 유형 중 하나) · entryType · period=today|7d|30d|custom|all (+from,to, 마닐라) ·
 *        limit(20/50/100, 그 외 50) · offset
 * → { ok, total, limit, offset, period, sums: { count, amountIn, amountOut } | null, rows: [{ id, createdAt, userId,
 *      userNickname, entryType, amount, balanceAfter, relatedType, relatedId, description, actorType, actorId,
 *      actorNickname }] }
 */
import { adminPointBucketsFromSumsByKind } from "@/lib/admin/points/admin-point-ledger-bucket-sums";
import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { parseTradeAdminListPage } from "@/lib/admin/trade-admin/trade-admin-list-page";
import {
  communityAdminUuidOrNull,
  parseCommunityAdminPeriodFromSearch,
} from "@/lib/admin/community-admin/community-admin-period";
import {
  communityPeriodError,
  communityReadError,
  loadCommunityProfileBriefs,
} from "@/lib/admin/community-admin/community-admin-read-server";
import {
  TRADE_ADMIN_MANUAL_ID_PREFIX,
  TRADE_POINT_RPC_TYPES,
  isTradePointLedgerType,
  ledgerSums,
  ledgerSumsByKind,
  mergeTradeLedgerPage,
  type TradeLedgerRow,
} from "@/lib/admin/trade-admin/trade-point-ledger-scope";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type LedgerRow = TradeLedgerRow;

/** 관리자 지급 줄을 한 번에 읽는 최대 수 — 넘으면 오류(잘린 합계를 보여 주지 않는다) */
const MANUAL_ROW_CAP = 5000;
const MANUAL_PAGE = 1000;
/** 원장 목록 RPC 1회 최대 줄 수 (DB 함수가 100 으로 자른다) */
const RPC_PAGE_MAX = 100;
const LEDGER_COLS = "id, user_id, entry_type, amount, balance_after, related_type, related_id, description, actor_type, actor_id, created_at";

type RpcPage = {
  total?: number;
  sums?: { count?: number; amount_in?: number; amount_out?: number } | null;
  sums_by_kind?: unknown;
  rows?: LedgerRow[];
};

export async function GET(req: NextRequest) {
  const gate = await requireTradeAdmin();
  if (!gate.ok) return gate.response;
  const sp = req.nextUrl.searchParams;
  const period = parseCommunityAdminPeriodFromSearch(sp, { defaultPeriod: "30d" });
  if (!period.ok) return communityPeriodError(period.error);
  const { limit, offset } = parseTradeAdminListPage(sp);

  const userRaw = sp.get("userId");
  const userId = userRaw ? communityAdminUuidOrNull(userRaw) : null;
  if (userRaw && !userId) return communityReadError("invalid_user_id", 400);
  const typeRaw = String(sp.get("type") ?? "").trim();
  if (typeRaw && !isTradePointLedgerType(typeRaw)) {
    return communityReadError("invalid_type", 400);
  }
  const entryType = String(sp.get("entryType") ?? "").trim().replace(/[^a-z_]/g, "").slice(0, 40) || null;

  const sb = gate.sb;
  const emptyPeriod = {
    period: period.period,
    from: period.fromDate,
    to: period.toDate,
    fromIso: period.fromIso,
    toIso: period.toIso,
  };

  // R7: 유형(홍보 주문 = 거래 홍보 주문에 연결된 원장 행 · D-30 보류·확정·해제 포함)·회원·원장 종류·기간 →
  // 정렬·페이지·합계를 DB 한 번에 (커뮤니티 원장과 같은 RPC · p_domain='trade').
  // G-3: 관리자 지급 줄(admin_manual)은 RPC 가 영역을 못 가려 여기서 직접 읽는다(마켓 = related_id `trade:` 시작).
  const rpcBase = {
    p_domain: "trade",
    p_user_id: userId,
    p_entry_type: entryType,
    p_from: period.fromIso ?? null,
    p_to: period.toIso ?? null,
  };
  const callRpc = async (types: readonly string[], lim: number, off: number) =>
    sb.rpc("admin_point_ledger_domain_page", { ...rpcBase, p_related_types: [...types], p_limit: lim, p_offset: off });

  const loadManual = async (scope: "trade" | "unscoped"): Promise<{ ok: true; rows: LedgerRow[] } | { ok: false; error: string; status: number }> => {
    const build = () => {
      let q = sb
        .from("point_ledger")
        .select(LEDGER_COLS, { count: "exact" })
        .eq("related_type", "admin_manual");
      q =
        scope === "trade"
          ? q.like("related_id", `${TRADE_ADMIN_MANUAL_ID_PREFIX}%`)
          : q.or(`related_id.is.null,related_id.not.like."${TRADE_ADMIN_MANUAL_ID_PREFIX}*"`);
      if (userId) q = q.eq("user_id", userId);
      if (entryType) q = q.eq("entry_type", entryType);
      if (period.fromIso) q = q.gte("created_at", period.fromIso);
      if (period.toIso) q = q.lt("created_at", period.toIso);
      return q.order("created_at", { ascending: false }).order("id", { ascending: false });
    };
    // 서버 최대 행 수(기본 1000)에 잘리지 않게 1000행씩 읽는다 (재검토 2-5). 전체가 상한을 넘으면 잘린 합계를 보여 주지 않고 실패.
    const rows: LedgerRow[] = [];
    for (let from = 0; from < MANUAL_ROW_CAP; from += MANUAL_PAGE) {
      const { data, error, count } = await build().range(from, Math.min(from + MANUAL_PAGE, MANUAL_ROW_CAP) - 1);
      if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin trade points]", error), status: 500 };
      if ((count ?? 0) > MANUAL_ROW_CAP) return { ok: false, error: "ledger_too_large", status: 500 };
      const got = (data ?? []) as unknown as LedgerRow[];
      rows.push(...got);
      if (got.length < MANUAL_PAGE || rows.length >= (count ?? 0)) break;
    }
    return { ok: true, rows };
  };

  let rows: LedgerRow[];
  let count: number;
  let sums: { count: number; amountIn: number; amountOut: number } | null;
  let sumsByKind: unknown;

  if (typeRaw === "admin_manual" || typeRaw === "admin_manual_unscoped") {
    const manual = await loadManual(typeRaw === "admin_manual" ? "trade" : "unscoped");
    if (!manual.ok) return communityReadError(manual.error, manual.status);
    rows = manual.rows.slice(offset, offset + limit);
    count = manual.rows.length;
    sums = ledgerSums(manual.rows);
    sumsByKind = ledgerSumsByKind(manual.rows);
  } else if (typeRaw) {
    const { data, error } = await callRpc([typeRaw], limit, offset);
    if (error) return communityReadError(error.message, 500);
    const res = (data ?? {}) as RpcPage;
    rows = Array.isArray(res.rows) ? res.rows : [];
    count = Number(res.total ?? 0);
    sums = res.sums
      ? { count: Number(res.sums.count ?? 0), amountIn: Number(res.sums.amount_in ?? 0), amountOut: Number(res.sums.amount_out ?? 0) }
      : null;
    sumsByKind = res.sums_by_kind;
  } else {
    // 전체 = 홍보 주문·이전 광고(RPC) + 마켓 관리자 지급 줄 — 병합 순서는 mergeTradeLedgerPage
    const manual = await loadManual("trade");
    if (!manual.ok) return communityReadError(manual.error, manual.status);
    const windowStart = Math.max(0, offset - manual.rows.length);
    const windowEnd = offset + limit;
    const window: LedgerRow[] = [];
    let res: RpcPage = {};
    for (let off = windowStart; off < windowEnd; off += RPC_PAGE_MAX) {
      const { data, error } = await callRpc(TRADE_POINT_RPC_TYPES, Math.min(RPC_PAGE_MAX, windowEnd - off), off);
      if (error) return communityReadError(error.message, 500);
      res = (data ?? {}) as RpcPage;
      const part = Array.isArray(res.rows) ? res.rows : [];
      window.push(...part);
      if (part.length < Math.min(RPC_PAGE_MAX, windowEnd - off)) break;
    }
    rows = mergeTradeLedgerPage({ window, windowStart, manual: manual.rows, offset, limit });
    const manualSums = ledgerSums(manual.rows);
    count = Number(res.total ?? 0) + manual.rows.length;
    sums = res.sums
      ? {
          count: Number(res.sums.count ?? 0) + manualSums.count,
          amountIn: Number(res.sums.amount_in ?? 0) + manualSums.amountIn,
          amountOut: Number(res.sums.amount_out ?? 0) + manualSums.amountOut,
        }
      : null;
    sumsByKind = Array.isArray(res.sums_by_kind) ? [...res.sums_by_kind, ...ledgerSumsByKind(manual.rows)] : res.sums_by_kind;
  }

  // 조건 합계 칸별(충전·지급·사용·회수·보류 중) — 같은 1회 호출의 sums_by_kind (실기 A-7 FAIL · 20271104140000)
  const buckets = adminPointBucketsFromSumsByKind(sumsByKind);
  const people = await loadCommunityProfileBriefs(sb, [...rows.map((r) => r.user_id), ...rows.map((r) => r.actor_id)]);
  const nick = (id: string | null | undefined) => {
    const p = id ? people.get(id) : undefined;
    return p?.nickname ?? p?.username ?? null;
  };

  return NextResponse.json({
    ok: true,
    total: count,
    limit,
    offset,
    period: emptyPeriod,
    sums,
    buckets,
    promoOrderIdCapped: false,
    rows: rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      userId: r.user_id,
      userNickname: nick(r.user_id),
      entryType: r.entry_type,
      amount: r.amount,
      balanceAfter: r.balance_after,
      relatedType: r.related_type,
      relatedId: r.related_id,
      description: r.description,
      actorType: r.actor_type,
      actorId: r.actor_id ?? null,
      actorNickname: nick(r.actor_id),
    })),
  });
}
