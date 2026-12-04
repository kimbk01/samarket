import { NextRequest, NextResponse } from "next/server";
import { requireAdminReadFor } from "@/lib/admin/access/require-admin-read-for";
import { requireSuperAdmin } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { adminServerTranslator } from "@/lib/i18n/admin-server-language";
import {
  deliveryReleaseGateManualCheckLabel,
  isRetiredDeliveryReleaseGateManualCheck,
} from "@/lib/admin/delivery-release-gate/manual-check-labels";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type GateStatus = "pass" | "warn" | "fail" | "needs_check";

type GateItem = {
  key: string;
  status: GateStatus;
  title: string;
  description: string;
  howTo: string;
  links: { label: string; href: string }[];
  checked_at?: string | null;
  /** 기술 정보 (DB 함수명·마이그레이션·원문 오류) — 화면은 접힌 「기술 정보」에만 표시한다. */
  tech?: string | null;
};

type ManualRow = {
  key: string;
  label: string;
  checked: boolean;
  checked_at: string | null;
  checked_by: string | null;
  note: string | null;
  updated_at: string | null;
};

function statusRank(s: GateStatus): number {
  // worse is larger
  if (s === "fail") return 3;
  if (s === "warn") return 2;
  if (s === "needs_check") return 1;
  return 0;
}

function overallFrom(items: GateItem[]): "READY" | "WARNING" | "BLOCKED" {
  const worst = Math.max(0, ...items.map((x) => statusRank(x.status)));
  if (worst >= 3) return "BLOCKED";
  if (worst >= 2) return "WARNING";
  return "READY";
}

function nowIso() {
  return new Date().toISOString();
}

async function tryCount(sbAny: any, query: any): Promise<number | null> {
  try {
    const { count, error } = await query;
    if (error) return null;
    return typeof count === "number" && Number.isFinite(count) ? count : 0;
  } catch {
    return null;
  }
}

async function loadManual(sbAny: any): Promise<ManualRow[] | null> {
  const { data, error } = await sbAny
    .from("delivery_release_gate_manual_checks")
    .select("key, label, checked, checked_at, checked_by, note, updated_at")
    .order("key", { ascending: true });
  if (error) {
    const msg = String(error.message ?? "");
    if (/does not exist|schema cache/i.test(msg)) return null;
    return null;
  }
  // 폐지된 수동 체크(주문별 지급 흐름)는 뺀다 — 감사 v3 5절 (DB 행은 그대로)
  return ((data ?? []) as ManualRow[]).filter((m) => !isRetiredDeliveryReleaseGateManualCheck(m.key));
}

export async function GET() {
  // 재감사 v2 §4-3: 읽기 = 이 API 를 부르는 화면(/admin/delivery-release-gate · 최고관리자)과 같은 판정
  const admin = await requireAdminReadFor("/api/admin/delivery-release-gate");
  if (!admin.ok) return admin.response;

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: "server_config" }, { status: 503 });
  }
  const sbAny = sb as any;
  const tx = await adminServerTranslator();

  // ─── Auto checks (best-effort, no full scan) ──────────────────────────────
  const items: GateItem[] = [];

  // 1) PG version + capability/runtime (from existing RPC/table)
  let pgVersionNum: number | null = null;
  let supportsPgCron = false;
  let supportsPubCols = false;
  let capsCheckedAt: string | null = null;

  // 감사 C-14 — 서로 기다릴 필요 없는 조회 8개를 한 번에 시작한다 (예전: 순서대로 8번 대기)
  const [capRes, bucketRes, healthRes, killRes, failedCount, pendingCount, unresolvedCount, manual] = await Promise.all([
    sbAny.rpc("detect_platform_runtime_capabilities", { p_force: false }),
    sb.storage.getBucket("delivery-proofs"),
    sbAny.rpc("admin_delivery_operations_health"),
    sbAny
      .from("delivery_auto_actions_runtime_settings")
      .select("delivery_auto_actions_enabled, updated_at")
      .eq("singleton", 1)
      .maybeSingle(),
    tryCount(
      sbAny,
      sbAny.from("delivery_operation_alert_actions").select("id", { head: true, count: "exact" }).eq("action_status", "failed")
    ),
    tryCount(
      sbAny,
      sbAny
        .from("delivery_operation_alert_actions")
        .select("id", { head: true, count: "exact" })
        .eq("action_status", "pending_approval")
    ),
    tryCount(
      sbAny,
      sbAny
        .from("delivery_operation_alert_events")
        .select("id", { head: true, count: "exact" })
        .in("event_status", ["open", "acknowledged"])
    ),
    loadManual(sbAny),
  ]);
  if (!capRes.error && capRes.data) {
    const c = capRes.data as Record<string, unknown>;
    pgVersionNum = typeof c.pg_version_num === "number" ? c.pg_version_num : Number(c.pg_version_num ?? NaN);
    supportsPgCron = c.supports_pg_cron === true;
    supportsPubCols = c.supports_publication_column_filter === true;
    capsCheckedAt = typeof c.checked_at === "string" ? c.checked_at : null;
  }

  items.push({
    key: "pg_version",
    status: pgVersionNum ? "pass" : "warn",
    title: tx("admin_api_delivery_gate_pg_version_title"),
    description: pgVersionNum ? tx("admin_api_delivery_gate_pg_version_value", { v: String(pgVersionNum) }) : tx("admin_api_delivery_gate_no_capability"),
    howTo: tx("admin_api_delivery_gate_pg_version_how"),
    links: [
      { label: tx("admin_api_delivery_gate_link_system_status"), href: "/admin/runtime-health" },
      { label: tx("admin_api_delivery_gate_link_ops_console"), href: "/admin/ops-console" },
    ],
    checked_at: capsCheckedAt,
  });

  items.push({
    key: "pg_cron_status",
    status: supportsPgCron ? "pass" : "warn",
    title: tx("admin_api_delivery_gate_pg_cron_title"),
    description: supportsPgCron ? tx("admin_api_delivery_gate_pg_cron_present") : tx("admin_api_delivery_gate_pg_cron_missing"),
    howTo: tx("admin_api_delivery_gate_pg_cron_how"),
    links: [{ label: tx("admin_api_delivery_gate_link_delivery_ops"), href: "/admin/delivery-operations" }],
    checked_at: capsCheckedAt,
  });

  items.push({
    key: "publication_column_filter_support",
    status: supportsPubCols ? "pass" : "warn",
    title: tx("admin_api_delivery_gate_pub_cols_title"),
    description: supportsPubCols ? tx("admin_api_delivery_gate_supported") : tx("admin_api_delivery_gate_pub_cols_unsupported"),
    howTo: tx("admin_api_delivery_gate_pub_cols_how"),
    links: [{ label: tx("admin_api_delivery_gate_link_system_status"), href: "/admin/runtime-health" }],
    checked_at: capsCheckedAt,
  });

  // 2) delivery-proofs private
  {
    // 감사 v2 (2026-12-01): `from("storage.buckets")` 는 public 스키마로 조회돼 늘 실패(「확인 불가」 고정)했다 → Storage API 로 조회.
    const { data, error } = bucketRes;
    if (error || !data) {
      // 감사 T-17 — 원문은 서버 기록에만
      if (error) console.error("[admin delivery-release-gate] bucket", String(error.message ?? "").slice(0, 240));
      items.push({
        key: "delivery_proofs_bucket_private",
        status: "warn",
        title: tx("admin_api_delivery_gate_bucket_title"),
        description: tx("admin_dipick_final_c_gate_bucket_lookup_failed"),
        howTo: tx("admin_api_delivery_gate_bucket_how"),
        links: [{ label: tx("admin_api_delivery_gate_orders_link"), href: "/admin/stores/orders" }],
      });
    } else {
      const isPublic = data?.public === true;
      items.push({
        key: "delivery_proofs_bucket_private",
        status: isPublic ? "fail" : "pass",
        title: tx("admin_api_delivery_gate_bucket_title"),
        description: isPublic ? tx("admin_api_delivery_gate_bucket_public") : tx("admin_api_delivery_gate_bucket_private"),
        howTo: tx("admin_api_delivery_gate_bucket_fix_how"),
        links: [{ label: tx("admin_api_delivery_gate_link_ops_console"), href: "/admin/ops-console" }],
        checked_at: typeof data?.updated_at === "string" ? data.updated_at : null,
      });
    }
  }

  // 3) Required RPC existence (lightweight): rely on endpoints’ 503 hints via minimal function calls
  {
    const { error } = healthRes;
    if (error) console.error("[admin delivery-release-gate] ops health", String(error.message ?? "").slice(0, 240));
    items.push({
      key: "rpc_admin_delivery_operations_health",
      status: error ? "fail" : "pass",
      title: tx("admin_api_delivery_gate_ops_health_title"),
      description: error ? tx("admin_api_delivery_gate_ops_health_failed") : tx("admin_api_delivery_gate_ok"),
      howTo: error ? tx("admin_api_delivery_gate_ops_health_how") : "—",
      tech: [
        "rpc admin_delivery_operations_health",
        "migration 20260516120000_delivery_operations_recovery_center",
        error ? "error rpc_failed" : null,
      ]
        .filter(Boolean)
        .join(" · "),
      links: [{ label: tx("admin_api_delivery_gate_link_delivery_ops"), href: "/admin/delivery-operations" }],
    });
  }

  // 4) Auto actions kill switch status (existing table)
  {
    const { data, error } = killRes;

    if (error) {
      console.error("[admin delivery-release-gate] kill switch", String(error.message ?? "").slice(0, 240));
      items.push({
        key: "auto_actions_kill_switch",
        status: "warn",
        title: tx("admin_api_delivery_gate_kill_switch_title"),
        description: tx("admin_dipick_final_c_gate_settings_lookup_failed"),
        howTo: tx("admin_api_delivery_gate_kill_switch_migrate_how"),
        links: [{ label: tx("admin_api_delivery_gate_link_auto_actions"), href: "/admin/delivery-auto-actions" }],
      });
    } else {
      const enabled = data?.delivery_auto_actions_enabled === true;
      items.push({
        key: "auto_actions_kill_switch",
        status: enabled ? "pass" : "warn",
        title: tx("admin_api_delivery_gate_kill_switch_title"),
        description: enabled ? tx("admin_api_delivery_gate_enabled") : tx("admin_api_delivery_gate_kill_switch_disabled"),
        howTo: tx("admin_api_delivery_gate_kill_switch_how"),
        links: [{ label: tx("admin_api_delivery_gate_link_auto_actions"), href: "/admin/delivery-auto-actions" }],
        checked_at: typeof data?.updated_at === "string" ? data.updated_at : null,
      });
    }
  }

  // 5) Backlogs (counts only)
  {
    const failed = failedCount;
    const pending = pendingCount;
    items.push({
      key: "auto_action_backlog",
      status: failed != null && failed > 0 ? "warn" : "pass",
      title: tx("admin_api_delivery_gate_backlog_title"),
      description:
        failed == null || pending == null ? tx("admin_api_delivery_gate_count_failed_check") : tx("admin_api_delivery_gate_backlog_value", { failed: String(failed), pending: String(pending) }),
      howTo: tx("admin_api_delivery_gate_backlog_how"),
      links: [{ label: tx("admin_api_delivery_gate_link_auto_actions"), href: "/admin/delivery-auto-actions" }],
    });
  }

  {
    const unresolved = unresolvedCount;
    items.push({
      key: "unresolved_alerts",
      status: unresolved != null && unresolved > 0 ? "warn" : "pass",
      title: tx("admin_api_delivery_gate_unresolved_title"),
      description: unresolved == null ? tx("admin_api_delivery_gate_count_failed") : tx("admin_api_delivery_gate_unresolved_count", { n: String(unresolved) }),
      howTo: tx("admin_api_delivery_gate_unresolved_how"),
      links: [{ label: tx("admin_api_delivery_gate_link_alerts"), href: "/admin/delivery-alerts" }],
    });
  }

  // 6) Realtime proof-media exclusion cannot be fully auto-verified from app without WS capture.
  // We mark it as needs_check and rely on manual checks below.
  items.push({
    key: "ws_payload_no_proof_media",
    status: "needs_check",
    title: tx("admin_api_delivery_gate_ws_title"),
    description: tx("admin_api_delivery_gate_ws_desc"),
    howTo: tx("admin_api_delivery_gate_ws_how"),
    links: [{ label: tx("admin_api_delivery_gate_link_ops_console"), href: "/admin/ops-console" }],
  });

  // ─── Manual checks ─────────────────────────────────────────────────────────
  // manual = 위 Promise.all 에서 함께 읽음
  const manualItems: GateItem[] =
    manual?.map((m) => ({
      key: `manual:${m.key}`,
      status: m.checked ? "pass" : "needs_check",
      title: deliveryReleaseGateManualCheckLabel(m.key, m.label, tx),
      description: m.note ? tx("admin_api_delivery_gate_manual_note", { note: m.note }) : tx("admin_api_delivery_gate_manual_needed"),
      howTo: tx("admin_api_delivery_gate_manual_how"),
      links: [{ label: tx("admin_api_delivery_gate_link_ops_console"), href: "/admin/ops-console" }],
      checked_at: m.checked_at,
    })) ?? [];

  const all = [...items, ...manualItems];

  return NextResponse.json({
    ok: true,
    generated_at: nowIso(),
    gate: {
      overall: overallFrom(all),
      items,
      // 화면 이름 = key 기준 카탈로그 문구 (감사 v3 5절 A안) — 모르는 key 는 DB label
      manual: (manual ?? []).map((m) => ({ ...m, label: deliveryReleaseGateManualCheckLabel(m.key, m.label, tx) })),
    },
  });
}

export async function PATCH(req: NextRequest) {
  const admin = await requireSuperAdmin();
  if (!admin.ok) return admin.response;

  let body: {
    key?: string;
    checked?: boolean;
    note?: string | null;
  };
  try {
    body = (await req.json()) as any;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const key = String(body.key ?? "").trim();
  if (!key) return NextResponse.json({ ok: false, error: "missing_key" }, { status: 400 });
  if (isRetiredDeliveryReleaseGateManualCheck(key)) {
    return NextResponse.json({ ok: false, error: "retired_check" }, { status: 400 });
  }
  if (typeof body.checked !== "boolean") return NextResponse.json({ ok: false, error: "checked_required" }, { status: 400 });

  let sb: ReturnType<typeof getSupabaseServer>;
  try {
    sb = getSupabaseServer();
  } catch {
    return NextResponse.json({ ok: false, error: "server_config" }, { status: 503 });
  }
  const sbAny = sb as any;

  const noteRaw = typeof body.note === "string" ? body.note.trim().slice(0, 2000) : "";
  const patch: Record<string, unknown> = {
    checked: body.checked,
    checked_at: body.checked ? nowIso() : null,
    checked_by: body.checked ? admin.actor.userId : null,
    note: noteRaw ? noteRaw : null,
  };

  const { data, error } = await sbAny
    .from("delivery_release_gate_manual_checks")
    .update(patch)
    .eq("key", key)
    .select("key, label, checked, checked_at, checked_by, note, updated_at")
    .maybeSingle();

  if (error) {
    const msg = String(error.message ?? "");
    if (/does not exist|schema cache/i.test(msg)) {
      return NextResponse.json(
        { ok: false, error: "schema_missing_manual_checks", hint: "Apply migration delivery_release_gate_manual_checks" },
        { status: 503 }
      );
    }
    return internalErrorResponse("save_failed", "[/api/admin/delivery-release-gate PATCH]", msg, 500);
  }
  if (!data) return NextResponse.json({ ok: false, error: "row_missing" }, { status: 404 });

  await appendAdminRouteAudit(admin.sb, req, {
    actorId: admin.actor.userId,
    targetType: "delivery_release_gate_manual_check",
    targetId: key,
    action: "delivery_release_gate.manual_check",
    after: { key, checked: body.checked, note: patch.note },
  });

  return NextResponse.json({ ok: true, row: data });
}

