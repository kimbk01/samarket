/**
 * GET /api/admin/store-orders/export — CSV (UTF-8 BOM)
 * `view=ops&screen=…`: the order-ops screen filters (`admin_store_order_ops_page`, every page at one `as_of`).
 * `view=list`: the 1단계 list filters (same RPC, every page at one `as_of`).
 * Otherwise: legacy limit-based export.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import {
  ADMIN_STORE_ORDERS_MAX_PAGE_SIZE,
  parseAdminStoreOrdersQuery,
} from "@/lib/admin/store-orders/admin-store-orders-contract";
import { loadAdminStoreOrdersPage } from "@/lib/admin/store-orders/load-admin-store-orders-page";
import {
  ADMIN_ORDER_OPS_MAX_PAGE_SIZE,
  ADMIN_ORDER_OPS_SCREENS,
  parseAdminOrderOpsQuery,
  type AdminOrderOpsRow,
  type AdminOrderOpsScreen,
} from "@/lib/admin/store-orders/admin-store-order-ops-contract";
import { loadAdminOrderOpsPage } from "@/lib/admin/store-orders/load-admin-store-order-ops";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { storeOrderRejectReasonForDisplay } from "@/lib/stores/store-order-reject-reason-text";
import { translate } from "@/lib/i18n/messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function csvEscape(s: string) {
  const t = String(s ?? "");
  if (/[",\n\r]/.test(t)) return `"${t.replace(/"/g, '""')}"`;
  return t;
}

/** Hard cap for one CSV download (rows). */
const LIST_EXPORT_MAX_ROWS = 20_000;

function csvResponse(lines: string[], truncated = false) {
  return new NextResponse("\uFEFF" + lines.join("\n"), {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="store-orders-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "no-store",
      ...(truncated ? { "X-Export-Truncated": "1" } : {}),
    },
  });
}

/** 최종 감사 M-2: 줄 상한에서 잘리면 말없이 끝내지 않고 마지막에 안내 줄을 붙인다. */
function truncationLine(sp: URLSearchParams): string {
  const lang = sp.get("lang") === "en" ? "en" : "ko";
  return csvEscape(translate(lang, "admin_dfa_export_truncated", { n: LIST_EXPORT_MAX_ROWS.toLocaleString("en-US") }));
}

async function exportListView(
  sb: NonNullable<ReturnType<typeof tryGetSupabaseForStores>>,
  sp: URLSearchParams
) {
  const base = parseAdminStoreOrdersQuery(sp);
  const header = [
    "order_no",
    "store_name",
    "buyer",
    "items",
    "total_amount",
    "payment_amount",
    "fulfillment_type",
    "order_status",
    "payment_status",
    "commission_state",
    "integrity_flags",
    "created_at",
    "completed_at",
  ];
  const lines = [header.join(",")];
  let asOf: string | null = base.asOf;
  // 잘림 판정 = 조건에 맞는 전체 수(같은 as_of)가 내보낸 줄보다 많을 때.
  let total = 0;
  let exported = 0;
  for (let page = 1; (page - 1) * ADMIN_STORE_ORDERS_MAX_PAGE_SIZE < LIST_EXPORT_MAX_ROWS; page += 1) {
    const out = await loadAdminStoreOrdersPage(sb, {
      ...base,
      page,
      pageSize: ADMIN_STORE_ORDERS_MAX_PAGE_SIZE,
      asOf,
    });
    if (!out.ok) {
      return NextResponse.json(
        { ok: false, error: out.error },
        { status: out.error === "rpc_missing" ? 503 : 500 }
      );
    }
    asOf = out.result.asOf;
    total = out.result.total;
    exported += out.result.rows.length;
    for (const r of out.result.rows) {
      lines.push(
        [
          r.order_no,
          r.store_name,
          r.buyer_label,
          r.first_title ? `${r.first_title}${r.line_count > 1 ? ` +${r.line_count - 1}` : ""}` : "",
          String(r.total_amount),
          String(r.payment_amount),
          r.fulfillment_type,
          r.order_status,
          r.payment_status,
          r.commission_state ?? "",
          r.integrity_flags.join("|"),
          r.created_at,
          r.completed_at ?? "",
        ]
          .map(csvEscape)
          .join(",")
      );
    }
    if (out.result.rows.length < ADMIN_STORE_ORDERS_MAX_PAGE_SIZE) break;
  }
  const truncated = total > exported;
  if (truncated) lines.push(truncationLine(sp));
  return csvResponse(lines, truncated);
}

/** Same fields the cancellations / refunds list shows (requester · reason · requested · decider · result · reject reason · gift). */
function opsRequestCells(r: AdminOrderOpsRow, isCancel: boolean): string[] {
  const pending = r.order_status === (isCancel ? "cancel_requested" : "refund_requested");
  const result = pending ? "pending" : isCancel ? (r.cancel_request_status ?? "direct_cancel") : r.order_status;
  const closedAt = pending ? null : isCancel ? (r.cancel_decided_at ?? r.cancelled_at) : r.refunded_at;
  return [
    (isCancel ? r.cancel_requested_role : r.refund_requested_role) ?? "",
    (isCancel ? r.cancel_reason : r.refund_reason) ?? "",
    (isCancel ? r.cancel_requested_at : r.refund_requested_at) ?? "",
    pending ? "store" : (r.decided_role ?? ""),
    result,
    closedAt ?? "",
    isCancel ? (storeOrderRejectReasonForDisplay(r.cancel_rejected_reason) ?? "") : "",
    r.gift_amount > 0 ? (r.gift_reversed ? "1" : "0") : "",
  ];
}

async function exportOpsView(sb: NonNullable<ReturnType<typeof tryGetSupabaseForStores>>, sp: URLSearchParams) {
  const screen = sp.get("screen") as AdminOrderOpsScreen;
  if (!(ADMIN_ORDER_OPS_SCREENS as readonly string[]).includes(screen)) {
    return NextResponse.json({ ok: false, error: "invalid_screen" }, { status: 400 });
  }
  const base = parseAdminOrderOpsQuery(screen, sp);
  // 최종 감사 M-1: 취소·환불 요청 화면은 목록에 보이는 요청 정보도 함께 내보낸다.
  const requestScreen = screen === "cancellations" || screen === "refunds";
  const isCancel = screen === "cancellations";
  const requestHeader = requestScreen
    ? ["requested_by", "request_reason", "requested_at", "decided_by", "request_result", "closed_at", "reject_reason", "gift_reversed"]
    : [];
  const header = [
    "order_no",
    "store_name",
    "buyer",
    "items",
    "order_amount",
    "coupon_discount",
    "gift_amount",
    "customer_paid",
    "payment_method",
    "payment_status",
    "fulfillment_type",
    "order_status",
    "commission_state",
    "money_mismatch",
    "created_at",
    "basis_at",
    "completed_at",
    ...requestHeader,
  ];
  const lines = [header.join(",")];
  let asOf: string | null = base.asOf;
  // 잘림 판정 = 조건에 맞는 전체 수(같은 as_of)가 내보낸 줄보다 많을 때.
  let total = 0;
  let exported = 0;
  for (let page = 1; (page - 1) * ADMIN_ORDER_OPS_MAX_PAGE_SIZE < LIST_EXPORT_MAX_ROWS; page += 1) {
    const out = await loadAdminOrderOpsPage(sb, { ...base, page, pageSize: ADMIN_ORDER_OPS_MAX_PAGE_SIZE, asOf });
    if (!out.ok) {
      return NextResponse.json({ ok: false, error: out.error }, { status: out.error === "rpc_missing" ? 503 : 500 });
    }
    asOf = out.result.asOf;
    total = out.result.total;
    exported += out.result.rows.length;
    for (const r of out.result.rows) {
      lines.push(
        [
          r.order_no,
          r.store_name,
          r.buyer_label,
          r.first_title ? `${r.first_title}${r.line_count > 1 ? ` +${r.line_count - 1}` : ""}` : "",
          String(r.total_amount),
          String(r.discount_amount),
          String(r.gift_amount),
          String(r.payment_amount),
          r.buyer_payment_method ?? "",
          r.payment_status,
          r.fulfillment_type,
          r.order_status,
          r.commission_state ?? "",
          r.money_mismatch ? "1" : "",
          r.created_at,
          r.basis_at,
          r.completed_at ?? "",
          ...(requestScreen ? opsRequestCells(r, isCancel) : []),
        ]
          .map(csvEscape)
          .join(",")
      );
    }
    if (out.result.rows.length < ADMIN_ORDER_OPS_MAX_PAGE_SIZE) break;
  }
  const truncated = total > exported;
  if (truncated) lines.push(truncationLine(sp));
  return csvResponse(lines, truncated);
}

export async function GET(req: NextRequest) {
  // v4 W1 API-07 — 구매자 연락처·주소(PII) 조회 = `business` 권한 키.
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const sp = req.nextUrl.searchParams;
  if (sp.get("view") === "list") return exportListView(sb, sp);
  if (sp.get("view") === "ops") return exportOpsView(sb, sp);

  const orderId = sp.get("order_id")?.trim();
  const orderNo = sp.get("order_no")?.trim();
  const storeIdFilter = sp.get("store_id")?.trim();
  const buyerUserIdFilter = sp.get("buyer_user_id")?.trim();
  const paymentStatus = sp.get("payment_status")?.trim();
  const orderStatus = sp.get("order_status")?.trim();
  const limit = Math.min(Math.max(Number(sp.get("limit")) || 500, 1), 2000);

  let q = sb
    .from("store_orders")
    .select(
      "id, order_no, buyer_user_id, store_id, total_amount, discount_amount, amount_before_gift, gift_redemption_amount, platform_funded_amount, payment_amount, payment_status, order_status, fulfillment_type, community_messenger_room_id, created_at"
    )
    .order("created_at", { ascending: false })
    .limit(limit);

  if (orderId) q = q.eq("id", orderId);
  if (orderNo) q = q.ilike("order_no", `%${orderNo}%`);
  if (storeIdFilter) q = q.eq("store_id", storeIdFilter);
  if (buyerUserIdFilter) q = q.eq("buyer_user_id", buyerUserIdFilter);
  if (paymentStatus) q = q.eq("payment_status", paymentStatus);
  if (orderStatus) q = q.eq("order_status", orderStatus);

  const { data: list, error } = await q;
  if (error) {
    return internalErrorResponse("load_failed", "[/api/admin/store-orders/export GET]", error, 500);
  }

  const rows = list ?? [];
  const storeIds = [...new Set(rows.map((r) => r.store_id as string))];
  const names: Record<string, string> = {};
  if (storeIds.length) {
    const { data: stores } = await sb.from("stores").select("id, store_name").in("id", storeIds);
    for (const s of stores ?? []) names[s.id as string] = (s.store_name as string) ?? "";
  }

  const header = [
    "id",
    "order_no",
    "store_id",
    "store_name",
    "buyer_user_id",
    "total_amount",
    "discount_amount",
    "amount_before_gift",
    "gift_redemption_amount",
    "customer_remaining_payment",
    "merchant_revenue_amount",
    "payment_status",
    "order_status",
    "fulfillment_type",
    "community_messenger_room_id",
    "created_at",
  ];
  const lines = [
    header.join(","),
    ...rows.map((r) =>
      [
        csvEscape(r.id as string),
        csvEscape(r.order_no as string),
        csvEscape(r.store_id as string),
        csvEscape(names[r.store_id as string] ?? ""),
        csvEscape(r.buyer_user_id as string),
        csvEscape(String(r.total_amount ?? "")),
        csvEscape(String(r.discount_amount ?? "")),
        csvEscape(String(r.amount_before_gift ?? "")),
        csvEscape(String(r.gift_redemption_amount ?? "")),
        csvEscape(String(r.payment_amount ?? "")),
        csvEscape(
          String(
            Math.max(
              0,
              Math.round(Number(r.payment_amount) || 0) +
                Math.round(Number(r.gift_redemption_amount) || 0) +
                Math.round(Number(r.platform_funded_amount) || 0)
            )
          )
        ),
        csvEscape(r.payment_status as string),
        csvEscape(r.order_status as string),
        csvEscape(r.fulfillment_type as string),
        csvEscape(String(r.community_messenger_room_id ?? "")),
        csvEscape(r.created_at as string),
      ].join(",")
    ),
  ];
  return csvResponse(lines);
}
