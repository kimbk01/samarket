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
import { translate } from "@/lib/i18n/messages";

export const DELIVERY_RECENT_ACTIVITY_LIMIT = 10;
export const DELIVERY_RECENT_ACTIVITY_TARGET_TYPES = ["store", "store_order"] as const;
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
  return mapAuditAction(action, lang === "ko");
}

/** 순수 변환 — 감사 행 + 이름 표 → 화면 행 (시험용으로 분리). */
export function buildDeliveryRecentActivityItems(
  rows: readonly AuditRow[],
  lookups: {
    storeNames: ReadonlyMap<string, string>;
    orders: ReadonlyMap<string, { orderNo: string }>;
    actorLabels: ReadonlyMap<string, string>;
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
    .in("target_type", [...DELIVERY_RECENT_ACTIVITY_TARGET_TYPES]);
  for (const p of QA_ACTION_PATTERNS) q = q.not("action", "like", p);
  const { data, error } = await q
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(DELIVERY_RECENT_ACTIVITY_LIMIT);
  if (error) return { ok: false, error: error.message || "query_failed" };
  const rows = (data ?? []) as AuditRow[];
  if (rows.length === 0) return { ok: true, items: [] };

  const idsOf = (type: string) =>
    [...new Set(rows.filter((r) => r.target_type === type).map((r) => String(r.target_id ?? "").trim()).filter(Boolean))];
  const storeIds = idsOf("store");
  const orderIds = idsOf("store_order");

  const [storesRes, ordersRes, actorLabels] = await Promise.all([
    storeIds.length
      ? sb.from("stores").select("id, store_name").in("id", storeIds)
      : Promise.resolve({ data: [] as unknown[], error: null }),
    orderIds.length
      ? sb.from("store_orders").select("id, order_no").in("id", orderIds)
      : Promise.resolve({ data: [] as unknown[], error: null }),
    loadActorLabels(
      sb,
      rows.map((r) => String(r.actor_id ?? ""))
    ),
  ]);
  if (storesRes.error) return { ok: false, error: storesRes.error.message || "stores_failed" };
  if (ordersRes.error) return { ok: false, error: ordersRes.error.message || "orders_failed" };

  const storeNames = new Map<string, string>();
  for (const s of (storesRes.data ?? []) as Array<{ id: string; store_name?: string | null }>) {
    storeNames.set(String(s.id), String(s.store_name ?? "").trim());
  }
  const orders = new Map<string, { orderNo: string }>();
  for (const o of (ordersRes.data ?? []) as Array<{ id: string; order_no?: string | null }>) {
    orders.set(String(o.id), { orderNo: String(o.order_no ?? "").trim() });
  }
  return { ok: true, items: buildDeliveryRecentActivityItems(rows, { storeNames, orders, actorLabels }) };
}
