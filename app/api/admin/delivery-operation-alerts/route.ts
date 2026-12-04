import { NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { manilaTodayStartUtcIso } from "@/lib/admin/metrics/manila-period";
import { deliveryListRange, parseDeliveryListPageIfRequested } from "@/lib/admin/delivery-list/delivery-list-page";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { isMissingRpcError } from "@/lib/admin/is-missing-rpc-error";
import { DELIVERY_ALERT_ADMIN_ACTIONABLE } from "@/lib/admin/admin-ops-actionable-status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function dedupeStrings(ids: Iterable<unknown>): string[] {
  const s = new Set<string>();
  for (const x of ids) {
    const v = String(x ?? "").trim();
    if (v) s.add(v);
  }
  return [...s];
}

/** 요약 숫자 — 조회 실패 = null (화면 「—」), 0 으로 바꾸지 않는다 (감사 E-2). */
export type DeliveryAlertSummary = {
  mine_open: number | null;
  unassigned_open: number | null;
  escalated_active: number | null;
  today_resolved_mine: number | null;
  avg_handle_minutes_today_mine: number | null;
};

type CountRes = { count?: number | null; error?: { message?: string; code?: string } | null };

function countOrNull(r: CountRes): number | null {
  if (r?.error) return null;
  return typeof r?.count === "number" && Number.isFinite(r.count) ? r.count : 0;
}

function numOrNull(v: unknown): number | null {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * 감사 C-9 — 요약 5개를 DB 함수 1번으로 (`admin_delivery_alert_summary`).
 * 함수가 아직 없으면(42883·PGRST202) 예전 조회 5번으로 대체한다.
 */
async function loadAlertSummary(sbAny: any, uid: string, todayIso: string): Promise<DeliveryAlertSummary> {
  // 「미처리」 = 목록 기본 탭·처리 대기 칸과 같은 상태 (재감사 v2 §3 · DB 20271204210000)
  const rpc = await sbAny.rpc("admin_delivery_alert_summary", {
    p_admin: uid,
    p_today_start: todayIso,
    p_open_statuses: [...DELIVERY_ALERT_ADMIN_ACTIONABLE],
  });
  if (!rpc.error && rpc.data && typeof rpc.data === "object") {
    const d = rpc.data as Record<string, unknown>;
    return {
      mine_open: numOrNull(d.mine_open),
      unassigned_open: numOrNull(d.unassigned_open),
      escalated_active: numOrNull(d.escalated_active),
      today_resolved_mine: numOrNull(d.today_resolved_mine),
      avg_handle_minutes_today_mine: numOrNull(d.avg_handle_minutes_today_mine),
    };
  }
  if (rpc.error && !isMissingRpcError(rpc.error)) {
    console.error("[/api/admin/delivery-operation-alerts GET] summary", String(rpc.error.message ?? "").slice(0, 240));
    return { mine_open: null, unassigned_open: null, escalated_active: null, today_resolved_mine: null, avg_handle_minutes_today_mine: null };
  }
  const [mineOpenRes, unassignedOpenRes, escalatedRes, todayResolvedRes, avgRowsRes] = await Promise.all([
    sbAny
      .from("delivery_operation_alert_events")
      .select("id", { count: "exact", head: true })
      .eq("assigned_admin_id", uid)
      .in("event_status", [...DELIVERY_ALERT_ADMIN_ACTIONABLE]),
    sbAny
      .from("delivery_operation_alert_events")
      .select("id", { count: "exact", head: true })
      .is("assigned_admin_id", null)
      .in("event_status", [...DELIVERY_ALERT_ADMIN_ACTIONABLE]),
    sbAny
      .from("delivery_operation_alert_events")
      .select("id", { count: "exact", head: true })
      .gt("escalation_count", 0)
      .in("event_status", [...DELIVERY_ALERT_ADMIN_ACTIONABLE]),
    sbAny
      .from("delivery_operation_alert_events")
      .select("id", { count: "exact", head: true })
      .eq("resolved_by", uid)
      .eq("event_status", "resolved")
      .gte("resolved_at", todayIso),
    sbAny
      .from("delivery_operation_alert_events")
      .select("first_triggered_at, resolved_at")
      .eq("resolved_by", uid)
      .eq("event_status", "resolved")
      .gte("resolved_at", todayIso)
      .limit(400),
  ]);
  let avg: number | null = null;
  if (!avgRowsRes.error) {
    const avgRows = (avgRowsRes.data ?? []) as { first_triggered_at?: string; resolved_at?: string }[];
    let sumMin = 0;
    let n = 0;
    for (const row of avgRows) {
      const a = Date.parse(String(row.first_triggered_at ?? ""));
      const b = Date.parse(String(row.resolved_at ?? ""));
      if (Number.isFinite(a) && Number.isFinite(b) && b >= a) {
        sumMin += (b - a) / 60000;
        n += 1;
      }
    }
    avg = n > 0 ? Math.round(sumMin / n) : null;
  }
  return {
    mine_open: countOrNull(mineOpenRes),
    unassigned_open: countOrNull(unassignedOpenRes),
    escalated_active: countOrNull(escalatedRes),
    today_resolved_mine: countOrNull(todayResolvedRes),
    avg_handle_minutes_today_mine: avg,
  };
}

/**
 * GET: 룰 + 이벤트 + 요약 + 배정 필터.
 * - `limit`/`offset` 이 있으면 이벤트 서버 페이지(R7): 20/50/100 · `events_total`(count exact) — 고정 상한(120/300) 없음.
 * - 없으면 예전 응답(`events_limit`, 기본 120·최대 300) 그대로.
 */
export async function GET(req: Request) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ error: "server_config" }, { status: 500 });
  }

  const sp = new URL(req.url).searchParams;
  const page = parseDeliveryListPageIfRequested(sp);
  const limitRaw = Number(sp.get("events_limit") ?? "120");
  const limit = page ? page.limit : Number.isFinite(limitRaw) ? Math.min(300, Math.max(10, Math.floor(limitRaw))) : 120;
  const statusFilter = sp.get("event_status")?.trim() ?? "open";
  const assignmentFilter = sp.get("assignment")?.trim() ?? "all";
  const uid = admin.userId;
  const sbAny = sb as any;
  /** V3-14: 「오늘」 = 마닐라 자정(PHT 00:00) — 서버 TZ 자정 아님. */
  const todayIso = manilaTodayStartUtcIso();

  const rulesSelect = sbAny
    .from("delivery_operation_alert_rules")
    .select(
      "id, rule_key, rule_name, target_type, threshold_minutes, warning_level, repeat_minutes, is_active, escalation_level, escalate_after_minutes, max_escalation_level, notify_admin, auto_action_enabled, auto_action_type, auto_action_delay_minutes, auto_action_min_escalation_count, auto_action_requires_approval, updated_at"
    )
    .order("rule_key", { ascending: true });

  let evQ = sbAny
    .from("delivery_operation_alert_events")
    .select(
      [
        "id",
        "rule_id",
        "order_id",
        "store_id",
        "severity",
        "event_status",
        "first_triggered_at",
        "last_triggered_at",
        "acknowledged_at",
        "resolved_at",
        "assigned_admin_id",
        "assigned_at",
        "assignment_note",
        "escalation_count",
        "escalated_at",
        "handling_note",
        "acknowledge_note",
        "resolve_note",
        "mute_note",
        "repeat_fire_count",
      ].join(", "),
      page ? { count: "exact" } : undefined
    )
    .order("last_triggered_at", { ascending: false });
  evQ = page ? evQ.order("id", { ascending: false }).range(...deliveryListRange(page)) : evQ.limit(limit);

  if (statusFilter === "open") {
    evQ = evQ.in("event_status", [...DELIVERY_ALERT_ADMIN_ACTIONABLE]);
  } else if (statusFilter !== "all") {
    evQ = evQ.eq("event_status", statusFilter);
  }

  if (assignmentFilter === "mine") {
    evQ = evQ.eq("assigned_admin_id", uid);
  } else if (assignmentFilter === "unassigned") {
    evQ = evQ.is("assigned_admin_id", null);
  }

  const summaryQueries = loadAlertSummary(sbAny, uid, todayIso);

  const [rulesRes, eventsRes, summaryRes] = await Promise.all([rulesSelect, evQ, summaryQueries]);

  if (rulesRes.error) {
    return internalErrorResponse("rules_fetch_failed", "[/api/admin/delivery-operation-alerts GET]", rulesRes.error, 500);
  }
  if (eventsRes.error) {
    const msg = String(eventsRes.error.message ?? "");
    if (/delivery_operation_alert_events|does not exist|column/i.test(msg)) {
      return NextResponse.json(
        { error: "schema_missing", hint: "Apply migration delivery_alert_assignment_escalation" },
        { status: 503 }
      );
    }
    return internalErrorResponse("events_fetch_failed", "[/api/admin/delivery-operation-alerts GET]", msg, 500);
  }

  const rules = (rulesRes.data ?? []) as Record<string, unknown>[];
  const ruleById = new Map<string, Record<string, unknown>>();
  for (const r of rules) {
    const id = String(r.id ?? "");
    if (id) ruleById.set(id, r);
  }

  const eventsRaw = (eventsRes.data ?? []) as Record<string, unknown>[];
  const storeIds = dedupeStrings(eventsRaw.map((e) => e.store_id));
  const orderIds = dedupeStrings(eventsRaw.map((e) => e.order_id));
  const adminIds = dedupeStrings(eventsRaw.map((e) => e.assigned_admin_id));

  const [storesRes, ordersRes, profilesRes] = await Promise.all([
    storeIds.length
      ? sbAny.from("stores").select("id, store_name").in("id", storeIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    orderIds.length
      ? sbAny.from("store_orders").select("id, order_no").in("id", orderIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    adminIds.length
      ? sbAny.from("profiles").select("id, nickname, username").in("id", adminIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);

  const storeNameById = new Map<string, string>();
  for (const row of (storesRes.data ?? []) as { id?: string; store_name?: string | null }[]) {
    const id = String(row.id ?? "");
    if (id) storeNameById.set(id, String(row.store_name ?? ""));
  }
  const orderNoById = new Map<string, string>();
  for (const row of (ordersRes.data ?? []) as { id?: string; order_no?: string | null }[]) {
    const id = String(row.id ?? "");
    if (id) orderNoById.set(id, String(row.order_no ?? ""));
  }
  const adminLabelById = new Map<string, string>();
  for (const row of (profilesRes.data ?? []) as {
    id?: string;
    nickname?: string | null;
    username?: string | null;
  }[]) {
    const id = String(row.id ?? "");
    if (!id) continue;
    const label = String(row.nickname ?? row.username ?? id).trim().slice(0, 40) || id.slice(0, 8);
    adminLabelById.set(id, label);
  }

  const events = eventsRaw.map((e) => {
    const rid = String(e.rule_id ?? "");
    const oid = String(e.order_id ?? "");
    const sid = String(e.store_id ?? "");
    const aid = String(e.assigned_admin_id ?? "");
    return {
      ...e,
      rule: ruleById.get(rid) ?? null,
      store_name: sid ? storeNameById.get(sid) ?? "" : "",
      order_no: oid ? orderNoById.get(oid) ?? "" : "",
      assigned_label: aid ? adminLabelById.get(aid) ?? aid.slice(0, 8) : "",
    };
  });

  return NextResponse.json({
    rules,
    events,
    summary: summaryRes,
    ...(page ? { events_total: eventsRes.count ?? events.length, limit: page.limit, offset: page.offset } : {}),
    query: { events_limit: limit, event_status: statusFilter, assignment: assignmentFilter },
  });
}
