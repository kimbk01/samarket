/**
 * DIPICK 대시보드 「최근 활동」 — 관리자 작업 기록(`audit_logs`, actor_type=admin) 중 매장·매장 주문 최근 10건.
 * DIPICK 어드민 감사 v2 매장-2 (Owner 「구현 승인」 2026-12-02). 읽기 전용 · 새 DB 객체 없음.
 *
 * 화면(`AdminDomainDashboardShell`)의 제목 칸은 한 언어 문자열이라 언어와 무관한 「대상」(매장 이름·주문 번호)을 넣고,
 * 「내용 · 처리자」는 `metaKo`/`metaEn` 로 언어별로 넣는다. 시험 기록(`fin_ssot_*`·`phase_d_*`)은 뺀다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdminDomainRecentItem } from "@/lib/admin/domain-dashboard/types";
import { mapAuditAction } from "@/lib/admin-business/store-audit-action-labels";
import { describeStoreOrderAudit } from "@/lib/admin/store-orders/admin-store-order-audit-labels";
import { loadActorLabels } from "@/lib/admin-business/load-store-hub-summary";
import { businessCcBackToStoreHref } from "@/lib/admin-business/business-control-center-links";
import { translate, type MessageKey } from "@/lib/i18n/messages";

export const DELIVERY_RECENT_ACTIVITY_LIMIT = 10;
/**
 * M-3 (DIPICK 최종 감사) — 수수료 정책(`store_fee_policy`)·감면(`store_fee_relief`)·정산 기준(`admin_setting` 중
 * `store_cash_order_gate` 만) 관리자 작업도 넣는다. 수수료 환불 결정은 `store_order` 대상으로 이미 들어온다.
 * 대상 종류는 각 기록 작성처(`auditAdminFeePolicyWrite`·`/api/admin/fee-reliefs`·`store-commission-ledger/gate`)에서 확인.
 */
export const DELIVERY_RECENT_ACTIVITY_TARGET_TYPES = [
  "store",
  "store_order",
  "store_fee_policy",
  "store_fee_relief",
] as const;
const CASH_ORDER_GATE_TARGET = { type: "admin_setting", id: "store_cash_order_gate" } as const;

/** 수수료·감면·정산 기준 기록 이름 — 모르는 종류는 「기타 기록」. */
const FEE_ACTION_LABEL_KEYS: Record<string, MessageKey> = {
  "store_fee_policy.create": "admin_dfb_recent_fee_policy_create",
  "store_fee_policy.update": "admin_dfb_recent_fee_policy_update",
  "store_fee_policy.archive": "admin_dfb_recent_fee_policy_archive",
  "store_fee_policy.supersede": "admin_dfb_recent_fee_policy_supersede",
  "store_fee_relief.create": "admin_dfb_recent_fee_relief_create",
  "store_fee_relief.change_end": "admin_dfb_recent_fee_relief_change_end",
  "store_fee_relief.stop": "admin_dfb_recent_fee_relief_stop",
  "store_fee_relief.cancel": "admin_dfb_recent_fee_relief_cancel",
  "store_cash_order_gate.update": "admin_dfb_recent_cash_order_gate_update",
};

function isCashOrderGateRow(r: { target_type: string | null; target_id: string | null }): boolean {
  return r.target_type === CASH_ORDER_GATE_TARGET.type && String(r.target_id ?? "") === CASH_ORDER_GATE_TARGET.id;
}
const QA_ACTION_PATTERNS = ["fin_ssot_%", "phase_d_%"] as const;

type AuditRow = {
  id: string;
  created_at: string | null;
  action: string | null;
  actor_id: string | null;
  target_type: string | null;
  target_id: string | null;
};

export type DeliveryRecentActivityResult = { ok: true; items: AdminDomainRecentItem[] } | { ok: false; error: string };

function actorText(lang: "ko" | "en", label: string | null): string {
  return label
    ? `${translate(lang, "admin_r4a_actor_admin")} · ${label}`
    : translate(lang, "admin_r4a_actor_unknown_admin");
}

function actionText(lang: "ko" | "en", row: AuditRow): string {
  const action = String(row.action ?? "");
  if (row.target_type === "store_order") return describeStoreOrderAudit({ action }, lang === "ko").label;
  if (row.target_type === "store_fee_policy" || row.target_type === "store_fee_relief" || isCashOrderGateRow(row)) {
    return translate(lang, FEE_ACTION_LABEL_KEYS[action] ?? "admin_dfb_audit_other_record");
  }
  return mapAuditAction(action, lang === "ko");
}

/** 순수 변환 — 감사 행 + 이름 표 → 화면 행 (시험용으로 분리). */
export function buildDeliveryRecentActivityItems(
  rows: readonly AuditRow[],
  lookups: {
    storeNames: ReadonlyMap<string, string>;
    orders: ReadonlyMap<string, { orderNo: string }>;
    actorLabels: ReadonlyMap<string, string>;
    /** 수수료 정책 이름 (정책 번호 → 이름) */
    feePolicyNames?: ReadonlyMap<string, string>;
    /** 감면 이름 (감면 번호 → 이름) */
    feeReliefNames?: ReadonlyMap<string, string>;
  }
): AdminDomainRecentItem[] {
  return rows.map((r) => {
    const targetId = String(r.target_id ?? "").trim();
    const actor = r.actor_id ? lookups.actorLabels.get(String(r.actor_id)) ?? null : null;
    let title = "";
    let href: string | undefined;
    if (r.target_type === "store_order") {
      title = lookups.orders.get(targetId)?.orderNo || "";
      href = targetId ? `/admin/stores/orders/${encodeURIComponent(targetId)}` : undefined;
    } else if (r.target_type === "store_fee_policy") {
      title = lookups.feePolicyNames?.get(targetId) || "";
      href = "/admin/store-fee-policies?tab=history";
    } else if (r.target_type === "store_fee_relief") {
      title = lookups.feeReliefNames?.get(targetId) || "";
      href = "/admin/store-fee-reliefs";
    } else if (isCashOrderGateRow(r)) {
      title = "";
      href = "/admin/store-settlements";
    } else {
      title = lookups.storeNames.get(targetId) || "";
      href = targetId ? businessCcBackToStoreHref(targetId) : undefined;
    }
    return {
      id: String(r.id),
      title,
      metaKo: `${actionText("ko", r)} · ${actorText("ko", actor)}`,
      metaEn: `${actionText("en", r)} · ${actorText("en", actor)}`,
      href,
      at: r.created_at ?? null,
    };
  });
}

export async function loadDeliveryRecentAdminActivity(sb: SupabaseClient): Promise<DeliveryRecentActivityResult> {
  let q = sb
    .from("audit_logs")
    .select("id, created_at, action, actor_id, target_type, target_id")
    .eq("actor_type", "admin")
    .or(
      `target_type.in.(${DELIVERY_RECENT_ACTIVITY_TARGET_TYPES.join(",")}),` +
        `and(target_type.eq.${CASH_ORDER_GATE_TARGET.type},target_id.eq.${CASH_ORDER_GATE_TARGET.id})`
    );
  for (const p of QA_ACTION_PATTERNS) q = q.not("action", "like", p);
  const { data, error } = await q
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(DELIVERY_RECENT_ACTIVITY_LIMIT);
  if (error) {
    console.error("[delivery recent activity]", error.message);
    return { ok: false, error: "query_failed" };
  }
  const rows = (data ?? []) as AuditRow[];
  if (rows.length === 0) return { ok: true, items: [] };

  const idsOf = (type: string) =>
    [...new Set(rows.filter((r) => r.target_type === type).map((r) => String(r.target_id ?? "").trim()).filter(Boolean))];
  const storeIds = idsOf("store");
  const orderIds = idsOf("store_order");
  const policyIds = idsOf("store_fee_policy");
  const reliefIds = idsOf("store_fee_relief");

  const [storesRes, ordersRes, policiesRes, reliefsRes, actorLabels] = await Promise.all([
    storeIds.length
      ? sb.from("stores").select("id, store_name").in("id", storeIds)
      : Promise.resolve({ data: [] as unknown[], error: null }),
    orderIds.length
      ? sb.from("store_orders").select("id, order_no").in("id", orderIds)
      : Promise.resolve({ data: [] as unknown[], error: null }),
    policyIds.length
      ? sb.from("store_fee_policies").select("id, policy_name").in("id", policyIds)
      : Promise.resolve({ data: [] as unknown[], error: null }),
    reliefIds.length
      ? sb.from("store_fee_reliefs").select("id, name_ko, name_en").in("id", reliefIds)
      : Promise.resolve({ data: [] as unknown[], error: null }),
    loadActorLabels(
      sb,
      rows.map((r) => String(r.actor_id ?? ""))
    ),
  ]);
  if (storesRes.error) return { ok: false, error: "stores_failed" };
  if (ordersRes.error) return { ok: false, error: "orders_failed" };
  // 이름 조회 실패는 제목만 비우고 기록 줄은 그대로 보여 준다(내용·처리자는 기록 자체에서 나온다).
  if (policiesRes.error) console.error("[delivery recent activity] fee policy names", policiesRes.error.message);
  if (reliefsRes.error) console.error("[delivery recent activity] fee relief names", reliefsRes.error.message);

  const storeNames = new Map<string, string>();
  for (const s of (storesRes.data ?? []) as Array<{ id: string; store_name?: string | null }>) {
    storeNames.set(String(s.id), String(s.store_name ?? "").trim());
  }
  const orders = new Map<string, { orderNo: string }>();
  for (const o of (ordersRes.data ?? []) as Array<{ id: string; order_no?: string | null }>) {
    orders.set(String(o.id), { orderNo: String(o.order_no ?? "").trim() });
  }
  const feePolicyNames = new Map<string, string>();
  for (const p of (policiesRes.error ? [] : policiesRes.data ?? []) as Array<{ id: string; policy_name?: string | null }>) {
    feePolicyNames.set(String(p.id), String(p.policy_name ?? "").trim());
  }
  const feeReliefNames = new Map<string, string>();
  for (const r of (reliefsRes.error ? [] : reliefsRes.data ?? []) as Array<{
    id: string;
    name_ko?: string | null;
    name_en?: string | null;
  }>) {
    feeReliefNames.set(String(r.id), String(r.name_ko ?? "").trim() || String(r.name_en ?? "").trim());
  }
  return {
    ok: true,
    items: buildDeliveryRecentActivityItems(rows, { storeNames, orders, actorLabels, feePolicyNames, feeReliefNames }),
  };
}
