/**
 * 광고 어드민 C2 — 결제·환불 내역 서버 읽기 (읽기 전용 · service role).
 * 두 원장(point_ledger · business_cash_ledger)을 서버에서 거르고 세어(count exact) 시각순으로 합쳐 한 페이지를 만든다.
 * 거름식(POINT_AD_BASE_OR · CASH_AD_ENTRY_KINDS)은 광고 행 부분 색인(20271201130000 `point_ledger_ad_created_id_idx` ·
 * `business_cash_ledger_ad_created_id_idx`)의 조건과 같은 식이다 — 페이지·건수 모두 광고 행만 훑는다(원장 전체 훑기 아님).
 * 거름식을 바꾸면 색인 조건도 같은 PR 에서 바꾼다.
 * 쓰기 없음. 표·열 근거는 `payments-model.ts` 머리말.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadFeedAdCaptureHoldAmounts } from "@/lib/admin/ads-console/c2/payments-capture-holds-server";
import {
  CASH_AD_ENTRY_KINDS,
  POINT_AD_BASE_OR,
  cashAdRef,
  cashProductKindToAdKind,
  cashTypeHasRows,
  classifyCashLedgerRow,
  classifyPointLedgerRow,
  withFeedAdCaptureAmount,
  mergeAdPaymentRows,
  phtDayStartIso,
  pointAdRef,
  pointAdRefOfHold,
  pointTypeOrFilter,
  type AdPaymentCurrencyFilter,
  type AdPaymentRow,
  type AdPaymentType,
} from "@/lib/admin/ads-console/c2/payments-model";

/** 합친 페이지를 만들려면 두 원장에서 offset+limit 개씩 읽는다 — 너무 깊은 페이지는 막는다 */
export const AD_PAYMENTS_MAX_WINDOW = 2000;

export type AdPaymentsQuery = {
  currency: AdPaymentCurrencyFilter;
  type: AdPaymentType | null;
  from: string | null;
  to: string | null;
  limit: number;
  offset: number;
};

export type AdPaymentsPage = {
  rows: AdPaymentRow[];
  total: number;
  pointTotal: number;
  cashTotal: number;
  limit: number;
  offset: number;
};

type PointRow = {
  id: string;
  user_id: string;
  entry_type: string;
  amount: number;
  related_type: string;
  related_id: string;
  created_at: string;
};
type CashRow = {
  id: string;
  store_id: string;
  entry_kind: string;
  direction: string;
  amount_minor: number;
  related_type: string;
  related_id: string;
  idempotency_key: string | null;
  meta: unknown;
  created_at: string;
};

async function readPoint(sb: SupabaseClient, q: AdPaymentsQuery, window: number) {
  let query = sb
    .from("point_ledger")
    .select("id, user_id, entry_type, amount, related_type, related_id, created_at", { count: "exact" })
    .or(POINT_AD_BASE_OR);
  if (q.type) query = query.or(pointTypeOrFilter(q.type));
  const from = phtDayStartIso(q.from);
  const to = phtDayStartIso(q.to, 1);
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lt("created_at", to);
  const { data, error, count } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(0, window - 1);
  if (error) throw new Error(error.message || "point_ledger_read_failed");
  return { rows: (data ?? []) as PointRow[], count: count ?? 0 };
}

async function readCash(sb: SupabaseClient, q: AdPaymentsQuery, window: number) {
  if (q.type && !cashTypeHasRows(q.type)) return { rows: [] as CashRow[], count: 0 };
  let query = sb
    .from("business_cash_ledger")
    .select("id, store_id, entry_kind, direction, amount_minor, related_type, related_id, idempotency_key, meta, created_at", {
      count: "exact",
    });
  if (q.type === "deduct") query = query.in("entry_kind", ["AD_SPEND", "PARTNER_SPEND"]);
  else if (q.type === "partial_refund") query = query.in("entry_kind", ["AD_REFUND", "PARTNER_REFUND"]).eq("meta->>reason", "operator_end");
  else if (q.type === "refund")
    query = query.in("entry_kind", ["AD_REFUND", "PARTNER_REFUND"]).or("meta->>reason.is.null,meta->>reason.neq.operator_end");
  else query = query.in("entry_kind", [...CASH_AD_ENTRY_KINDS]);
  const from = phtDayStartIso(q.from);
  const to = phtDayStartIso(q.to, 1);
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lt("created_at", to);
  const { data, error, count } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(0, window - 1);
  if (error) throw new Error(error.message || "business_cash_ledger_read_failed");
  return { rows: (data ?? []) as CashRow[], count: count ?? 0 };
}

const uniq = (xs: Array<string | null | undefined>) => [...new Set(xs.filter((x): x is string => Boolean(x && /^[0-9a-fA-F-]{36}$/.test(x))))];

/** 페이지 행만 광고 연결·이름을 푼다 (원장 한 번씩 더 읽기 · 읽기 전용) */
async function hydrate(sb: SupabaseClient, pointsRaw: PointRow[], cashes: CashRow[]): Promise<AdPaymentRow[]> {
  // 회원 배너 확정 행(금액 0) = 짝 보류 금액으로 보인다 — 목록에 「차감 0P」 줄이 생기던 결함(광고 감사 2026-12-01)
  const captureHolds = await loadFeedAdCaptureHoldAmounts(sb, pointsRaw);
  const points = pointsRaw.map((r) => withFeedAdCaptureAmount(r, captureHolds));
  const pRefs = points.map((r) => pointAdRef(r));
  // release:/compensate:<보류 표 id> → 보류 표(feed_ad_point_holds.request_id · promotion_point_holds.promotion_order_id)로
  // (광고 상세 `loadAdsConsolePointMoney` 와 같은 표 · 같은 열)
  const feedHoldIds = uniq(pRefs.map((x) => (x?.by === "hold" && x.relatedType !== "promotion_order" ? x.holdId : null)));
  const promoHoldIds = uniq(pRefs.map((x) => (x?.by === "hold" && x.relatedType !== "feed_ad_request" ? x.holdId : null)));
  const [feedHolds, promoHolds] = await Promise.all([
    feedHoldIds.length
      ? sb.from("feed_ad_point_holds").select("id, request_id").in("id", feedHoldIds)
      : Promise.resolve({ data: [] }),
    promoHoldIds.length
      ? sb.from("promotion_point_holds").select("id, promotion_order_id").in("id", promoHoldIds)
      : Promise.resolve({ data: [] }),
  ]);
  const feedHoldRequest = new Map<string, string>();
  for (const h of (feedHolds.data ?? []) as Array<{ id: string; request_id: string | null }>) {
    if (h.request_id) feedHoldRequest.set(String(h.id), String(h.request_id));
  }
  const promotionHoldOrder = new Map<string, string>();
  for (const h of (promoHolds.data ?? []) as Array<{ id: string; promotion_order_id: string | null }>) {
    if (h.promotion_order_id) promotionHoldOrder.set(String(h.id), String(h.promotion_order_id));
  }
  const resolved = pRefs.map((x) => (x?.by === "hold" ? pointAdRefOfHold(x, feedHoldRequest, promotionHoldOrder) : x));

  const orderIds = uniq(resolved.map((x) => (x?.by === "promotion_order" ? x.orderId : null)));
  const campaignIds = uniq(resolved.map((x) => (x?.by === "feed_campaign" ? x.campaignId : null)));
  const cRefs = cashes.map((r) => cashAdRef(r));
  const fundingIds = uniq(cRefs.map((x) => (x && "fundingId" in x ? x.fundingId : null)));
  const userIds = uniq(points.map((r) => r.user_id));
  const storeIds = uniq(cashes.map((r) => r.store_id));

  const [orders, campaigns, fundings, profiles, stores] = await Promise.all([
    orderIds.length ? sb.from("point_promotion_orders").select("id, domain").in("id", orderIds) : Promise.resolve({ data: [] }),
    campaignIds.length ? sb.from("feed_ad_campaigns").select("id, request_id").in("id", campaignIds) : Promise.resolve({ data: [] }),
    fundingIds.length
      ? sb.from("delivery_ad_canonical_bc_fundings").select("id, product_kind, application_id").in("id", fundingIds)
      : Promise.resolve({ data: [] }),
    userIds.length ? sb.from("profiles").select("id, nickname").in("id", userIds) : Promise.resolve({ data: [] }),
    storeIds.length ? sb.from("stores").select("id, store_name").in("id", storeIds) : Promise.resolve({ data: [] }),
  ]);
  const orderDomain = new Map(((orders.data ?? []) as Array<{ id: string; domain: string | null }>).map((o) => [o.id, o.domain]));
  const campaignRequest = new Map(
    ((campaigns.data ?? []) as Array<{ id: string; request_id: string | null }>).map((c) => [c.id, c.request_id])
  );
  const funding = new Map(
    ((fundings.data ?? []) as Array<{ id: string; product_kind: string; application_id: string }>).map((f) => [f.id, f])
  );
  const nick = new Map(((profiles.data ?? []) as Array<{ id: string; nickname: string | null }>).map((p) => [p.id, p.nickname]));
  const storeName = new Map(((stores.data ?? []) as Array<{ id: string; store_name: string | null }>).map((s) => [s.id, s.store_name]));

  const pointRows: AdPaymentRow[] = [];
  points.forEach((r, i) => {
    const type = classifyPointLedgerRow(r);
    if (!type) return;
    const ref = resolved[i];
    let adKind: string | null = null;
    let adId: string | null = null;
    if (ref?.by === "promotion_order") {
      const d = orderDomain.get(ref.orderId);
      adKind = d === "community" ? "community_promotion" : d === "trade" ? "trade_promotion" : null;
      adId = adKind ? ref.orderId : null;
    } else if (ref?.by === "feed_request") {
      adKind = "feed_member";
      adId = ref.requestId;
    } else if (ref?.by === "feed_campaign") {
      const req = campaignRequest.get(ref.campaignId);
      if (req) {
        adKind = "feed_member";
        adId = req;
      }
    }
    pointRows.push({
      id: `p:${r.id}`,
      at: r.created_at,
      currency: "POINT",
      type,
      signedAmount: Number(r.amount) || 0,
      subjectType: "member",
      subjectId: r.user_id,
      subjectName: String(nick.get(r.user_id) ?? "").trim() || null,
      adKind,
      adId,
    });
  });

  const cashRows: AdPaymentRow[] = [];
  cashes.forEach((r, i) => {
    const type = classifyCashLedgerRow(r);
    if (!type) return;
    let ref = cRefs[i];
    if (ref && "fundingId" in ref) {
      const f = funding.get(ref.fundingId);
      ref = f ? { productKind: f.product_kind, applicationId: f.application_id } : null;
    }
    const adKind = ref && "productKind" in ref ? cashProductKindToAdKind(ref.productKind) : null;
    const amt = Math.abs(Number(r.amount_minor) || 0);
    cashRows.push({
      id: `c:${r.id}`,
      at: r.created_at,
      currency: "BUSINESS_CASH",
      type,
      signedAmount: r.direction === "debit" ? -amt : amt,
      subjectType: "store",
      subjectId: r.store_id,
      subjectName: String(storeName.get(r.store_id) ?? "").trim() || null,
      adKind,
      adId: adKind && ref && "applicationId" in ref ? ref.applicationId : null,
    });
  });
  return mergeAdPaymentRows(pointRows, cashRows);
}

export async function loadAdPaymentsPage(sb: SupabaseClient, q: AdPaymentsQuery): Promise<AdPaymentsPage> {
  const window = Math.min(AD_PAYMENTS_MAX_WINDOW, q.offset + q.limit);
  const wantPoint = q.currency !== "cash";
  const wantCash = q.currency !== "point";
  const [p, c] = await Promise.all([
    wantPoint ? readPoint(sb, q, window) : Promise.resolve({ rows: [] as PointRow[], count: 0 }),
    wantCash ? readCash(sb, q, window) : Promise.resolve({ rows: [] as CashRow[], count: 0 }),
  ]);
  // 시각순으로 합친 뒤 이 페이지 칸만 남긴다 (각 원장에서 window 개씩 읽었으므로 합친 앞쪽 window 개는 정확)
  const head = [
    ...p.rows.map((r) => ({ at: r.created_at, id: `p:${r.id}`, src: "p" as const, r })),
    ...c.rows.map((r) => ({ at: r.created_at, id: `c:${r.id}`, src: "c" as const, r })),
  ]
    .sort((x, y) => (x.at === y.at ? (x.id < y.id ? 1 : -1) : x.at < y.at ? 1 : -1))
    .slice(q.offset, q.offset + q.limit);
  const rows = await hydrate(
    sb,
    head.filter((h) => h.src === "p").map((h) => h.r as PointRow),
    head.filter((h) => h.src === "c").map((h) => h.r as CashRow)
  );
  return {
    rows,
    total: p.count + c.count,
    pointTotal: p.count,
    cashTotal: c.count,
    limit: q.limit,
    offset: q.offset,
  };
}
