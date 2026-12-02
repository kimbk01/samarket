/**
 * 광고 어드민 C2 — 결제·환불 내역 (설계 plan.html v3 §4 「결제·환불 내역」 · §3 돈 용어).
 * 광고로 움직인 포인트·Cash 만: 차감 · 보류 · 보류 해제 · 환불 · 환급 · 유료 연장.
 * 순수 함수(분류·거름 문자열·광고 연결 키) — 서버 조회는 `payments-server.ts`.
 *
 * 표·열 근거 (마이그레이션 원문):
 * - `point_ledger` (20260409103000): id, user_id, entry_type, amount, balance_after, related_type, related_id, description, created_at
 *   광고 entry_type: ad_hold · ad_hold_release · ad_purchase · ad_refund · ad_charge · promotion_extend (lib/types/point.ts)
 *   옛 상위노출 결제 = spend/refund + related_type promotion_order (20270522120400)
 *   related_id 규칙: hold:<id> · capture:<id> · release:<보류 표 id> · compensate:<보류 표 id> · hold_insert_fail_release:<신청 id>
 *   (보류 표 id = feed_ad_point_holds.id(20271127110000 · 20271105100000) · promotion_point_holds.id(20270522120400) — 포인트 원장 id 아님)
 *   · renew:<캠페인 id>:<키> · renew-refund:<캠페인 id>:<키> · feed-ad-end-refund:<캠페인 id> (20271105100000) · 주문 id
 * - `business_cash_ledger` (20261201300000 · 20261202125000): id, store_id, entry_kind, direction, amount_minor,
 *   related_type, related_id, idempotency_key, meta, created_at
 *   AD_SPEND/PARTNER_SPEND: related_type = product_kind(banner·store_sponsored·platform_popup·partner), related_id = 신청(캠페인) id
 *   AD_REFUND: related_type delivery_ad_canonical_bc_fundings(related_id = 펀딩 id) · meta.reason operator_end = 남은 기간 환급
 */

export type AdPaymentType = "deduct" | "hold" | "hold_release" | "refund" | "partial_refund" | "paid_extend";
export const AD_PAYMENT_TYPES: readonly AdPaymentType[] = [
  "deduct",
  "hold",
  "hold_release",
  "refund",
  "partial_refund",
  "paid_extend",
] as const;

export function isAdPaymentType(v: unknown): v is AdPaymentType {
  return typeof v === "string" && (AD_PAYMENT_TYPES as readonly string[]).includes(v);
}

export type AdPaymentCurrencyFilter = "all" | "point" | "cash";

export const POINT_AD_ENTRY_TYPES = [
  "ad_hold",
  "ad_hold_release",
  "ad_purchase",
  "ad_refund",
  "ad_charge",
  "promotion_extend",
] as const;
/** 옛 결제(spend/refund)가 광고였는지 — related_type 으로만 */
export const POINT_AD_RELATED_TYPES = ["promotion_order", "feed_ad_request", "trade_post_ad", "ad_application", "promoted_item"] as const;
export const CASH_AD_ENTRY_KINDS = ["AD_SPEND", "AD_REFUND", "PARTNER_SPEND", "PARTNER_REFUND"] as const;

/** PostgREST or() 문자열 — 광고 포인트 원장 전체 */
export const POINT_AD_BASE_OR = `entry_type.in.(${POINT_AD_ENTRY_TYPES.join(",")}),and(entry_type.in.(spend,refund),related_type.in.(${POINT_AD_RELATED_TYPES.join(",")}))`;

/**
 * 광고 감사 2026-12-01: 회원 배너는 신청 때 `ad_hold` 로 돈을 빼고, 승인 때 `ad_purchase` `capture:<신청 id>` 행을 **금액 0**으로 남긴다.
 * 그 확정 행은 짝이 되는 보류(`hold:<신청 id>`) 금액으로 센다 — 예전에는 0 으로 세어 「이번 달 합계」 나감이 빠졌다(11월 순수입 −7,976P vs 실제 +24P).
 */
export function feedAdCaptureRequestIdOf(r: { entry_type: string; related_id: string; amount: number }): string | null {
  if (String(r.entry_type ?? "") !== "ad_purchase") return null;
  const rid = String(r.related_id ?? "");
  if (!rid.startsWith("capture:")) return null;
  if (Math.abs(Number(r.amount) || 0) !== 0) return null;
  const id = rid.slice("capture:".length).trim();
  return id || null;
}

/** 확정 행 금액 보정 — 짝 보류 금액(차감이라 음수)으로. 짝이 없으면 그대로(0) */
export function withFeedAdCaptureAmount<T extends { entry_type: string; related_id: string; amount: number }>(
  r: T,
  holdAmountByRequest: ReadonlyMap<string, number>
): T {
  const id = feedAdCaptureRequestIdOf(r);
  if (!id) return r;
  const hold = holdAmountByRequest.get(id);
  if (hold == null || !Number.isFinite(hold) || hold === 0) return r;
  return { ...r, amount: -Math.abs(hold) };
}

/** 포인트 원장 한 행 → 종류 (광고 아님 = null) */
export function classifyPointLedgerRow(r: { entry_type: string; related_type: string; related_id: string }): AdPaymentType | null {
  const et = String(r.entry_type ?? "");
  const rt = String(r.related_type ?? "");
  const rid = String(r.related_id ?? "");
  switch (et) {
    case "ad_hold":
      return "hold";
    case "ad_hold_release":
      return "hold_release";
    case "ad_purchase":
      return rid.startsWith("renew:") ? "paid_extend" : "deduct";
    case "ad_charge":
      return "deduct";
    case "promotion_extend":
      return "paid_extend";
    case "ad_refund":
      return rid.startsWith("feed-ad-end-refund:") ? "partial_refund" : "refund";
    case "spend":
      return (POINT_AD_RELATED_TYPES as readonly string[]).includes(rt) ? "deduct" : null;
    case "refund":
      // 상위노출 운영 종료 = 남은 기간 비례 (20270522120400 `v_refund`) → 환급
      if (rt === "promotion_order") return "partial_refund";
      return (POINT_AD_RELATED_TYPES as readonly string[]).includes(rt) ? "refund" : null;
    default:
      return null;
  }
}

/** 종류 거름 → 포인트 원장 or() 문자열 (classifyPointLedgerRow 와 같은 규칙) */
export function pointTypeOrFilter(type: AdPaymentType): string {
  const related = `related_type.in.(${POINT_AD_RELATED_TYPES.join(",")})`;
  switch (type) {
    case "hold":
      return "entry_type.eq.ad_hold";
    case "hold_release":
      return "entry_type.eq.ad_hold_release";
    case "deduct":
      return `entry_type.eq.ad_charge,and(entry_type.eq.ad_purchase,related_id.not.like."renew:*"),and(entry_type.eq.spend,${related})`;
    case "paid_extend":
      return `entry_type.eq.promotion_extend,and(entry_type.eq.ad_purchase,related_id.like."renew:*")`;
    case "refund":
      return `and(entry_type.eq.ad_refund,related_id.not.like."feed-ad-end-refund:*"),and(entry_type.eq.refund,related_type.in.(${POINT_AD_RELATED_TYPES.filter((t) => t !== "promotion_order").join(",")}))`;
    case "partial_refund":
      return `and(entry_type.eq.ad_refund,related_id.like."feed-ad-end-refund:*"),and(entry_type.eq.refund,related_type.eq.promotion_order)`;
  }
}

/** Cash 원장 한 행 → 종류 */
export function classifyCashLedgerRow(r: { entry_kind: string; meta?: unknown }): AdPaymentType | null {
  const k = String(r.entry_kind ?? "");
  if (k === "AD_SPEND" || k === "PARTNER_SPEND") return "deduct";
  if (k === "AD_REFUND" || k === "PARTNER_REFUND") {
    const reason = String(((r.meta ?? {}) as { reason?: unknown }).reason ?? "");
    return reason === "operator_end" ? "partial_refund" : "refund";
  }
  return null;
}

/** Cash 원장에 없는 종류 (보류·보류 해제·유료 연장 — Cash 광고는 신청 때 바로 차감) */
export function cashTypeHasRows(type: AdPaymentType): boolean {
  return type === "deduct" || type === "refund" || type === "partial_refund";
}

/** 광고 상세 연결 — 원장 related 칸에서 바로 알 수 있는 키 (나머지는 서버가 한 번 더 읽어 푼다) */
export type PointAdRef =
  | { by: "promotion_order"; orderId: string }
  | { by: "feed_request"; requestId: string }
  | { by: "feed_campaign"; campaignId: string }
  /** release:/compensate:<보류 표 id> — 보류 표(feed_ad_point_holds · promotion_point_holds)에서 신청·주문 id 를 읽어 푼다 */
  | { by: "hold"; holdId: string; relatedType: string }
  | null;

export function pointAdRef(r: { related_type: string; related_id: string }): PointAdRef {
  const rt = String(r.related_type ?? "");
  const rid = String(r.related_id ?? "").trim();
  if (!rid) return null;
  const after = (p: string) => rid.slice(p.length).split(":")[0] ?? "";
  if (rid.startsWith("release:") || rid.startsWith("compensate:")) {
    const id = rid.startsWith("release:") ? after("release:") : after("compensate:");
    return id ? { by: "hold", holdId: id, relatedType: rt } : null;
  }
  if (rt === "promotion_order") {
    for (const p of ["hold:", "capture:"]) if (rid.startsWith(p)) return after(p) ? { by: "promotion_order", orderId: after(p) } : null;
    return { by: "promotion_order", orderId: rid.split(":")[0]! };
  }
  if (rt === "feed_ad_request") {
    for (const p of ["hold:", "capture:", "hold_insert_fail_release:"]) {
      if (rid.startsWith(p)) return after(p) ? { by: "feed_request", requestId: after(p) } : null;
    }
    for (const p of ["renew:", "renew-refund:", "feed-ad-end-refund:"]) {
      if (rid.startsWith(p)) return after(p) ? { by: "feed_campaign", campaignId: after(p) } : null;
    }
    return { by: "feed_request", requestId: rid.split(":")[0]! };
  }
  return null;
}

/** Cash 상품 종류 → 광고 종류 (impl-spec §1 표) */
export function cashProductKindToAdKind(productKind: string): "delivery_banner" | "delivery_sponsored" | "popup_owner" | null {
  switch (String(productKind ?? "")) {
    case "banner":
      return "delivery_banner";
    case "store_sponsored":
      return "delivery_sponsored";
    case "platform_popup":
      return "popup_owner";
    default:
      return null;
  }
}

/** Cash 원장 → (상품 종류, 신청 id). 환불 행은 멱등 키 `bc_refund:<kind>:<id>` 또는 meta 로, 아니면 펀딩 id 로 서버가 푼다. */
export function cashAdRef(r: {
  entry_kind: string;
  related_type: string;
  related_id: string;
  idempotency_key?: string | null;
  meta?: unknown;
}): { productKind: string; applicationId: string } | { fundingId: string } | null {
  const k = String(r.entry_kind ?? "");
  if (k === "AD_SPEND" || k === "PARTNER_SPEND") {
    const id = String(r.related_id ?? "").trim();
    return id ? { productKind: String(r.related_type ?? ""), applicationId: id } : null;
  }
  const meta = (r.meta ?? {}) as { campaign_id?: unknown; product_kind?: unknown };
  if (meta.campaign_id && meta.product_kind) {
    return { productKind: String(meta.product_kind), applicationId: String(meta.campaign_id) };
  }
  const key = String(r.idempotency_key ?? "");
  const m = key.match(/^bc_refund:([a-z_]+):([0-9a-fA-F-]{36})/);
  if (m) return { productKind: m[1]!, applicationId: m[2]! };
  if (String(r.related_type ?? "") === "delivery_ad_canonical_bc_fundings" && r.related_id) {
    return { fundingId: String(r.related_id) };
  }
  return null;
}

/** PHT 날짜(YYYY-MM-DD) → UTC ISO. to 는 다음 날 0시(미만) */
export function phtDayStartIso(day: string | null | undefined, addDays = 0): string | null {
  const s = String(day ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const t = Date.parse(`${s}T00:00:00+08:00`);
  if (!Number.isFinite(t)) return null;
  return new Date(t + addDays * 86_400_000).toISOString();
}

/** 한 행 (화면·API 공용) */
export type AdPaymentRow = {
  id: string;
  at: string;
  currency: "POINT" | "BUSINESS_CASH";
  type: AdPaymentType;
  /** 포인트 = 개수 · Cash = minor. 부호 = 광고주 잔액 기준 (+ 들어옴 · − 나감) */
  signedAmount: number;
  subjectType: "member" | "store";
  subjectId: string;
  subjectName: string | null;
  adKind: string | null;
  adId: string | null;
};

/** 두 원장을 시각 내림차순으로 합친다 (같은 시각이면 id 로 고정) */
export function mergeAdPaymentRows(a: readonly AdPaymentRow[], b: readonly AdPaymentRow[]): AdPaymentRow[] {
  return [...a, ...b].sort((x, y) => (x.at === y.at ? (x.id < y.id ? 1 : -1) : x.at < y.at ? 1 : -1));
}

/** 회원 포인트 내역 · 매장 Cash 내역 이동 주소 (기존 바로 가기와 같은 화면 — ad-ledger-presentation) */
export function adPaymentSubjectHref(row: Pick<AdPaymentRow, "subjectType" | "subjectId">): string {
  const id = encodeURIComponent(row.subjectId);
  return row.subjectType === "member" ? `/admin/points/ledger?q=${id}` : `/admin/finance/transactions?wallet=CASH&storeId=${id}`;
}

/** 보류 표 → 광고 연결 (보류 표 행 하나 · 피드 배너 = request_id · 상위노출 = promotion_order_id) */
export function pointAdRefOfHold(
  ref: { holdId: string; relatedType: string },
  feedHoldRequest: ReadonlyMap<string, string>,
  promotionHoldOrder: ReadonlyMap<string, string>
): PointAdRef {
  const feedReq = feedHoldRequest.get(ref.holdId);
  const order = promotionHoldOrder.get(ref.holdId);
  if (ref.relatedType === "feed_ad_request") return feedReq ? { by: "feed_request", requestId: feedReq } : null;
  if (ref.relatedType === "promotion_order") return order ? { by: "promotion_order", orderId: order } : null;
  if (feedReq) return { by: "feed_request", requestId: feedReq };
  if (order) return { by: "promotion_order", orderId: order };
  return null;
}
