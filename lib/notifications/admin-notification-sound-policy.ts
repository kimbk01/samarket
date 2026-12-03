/**
 * Admin ops sound classification — GATE 2.
 * Badge/count stays on /api/admin/admin-bell. Sound uses row PK + this class only.
 *
 * DO NOT: treat dashboard KPI refresh as sound. DO NOT ring every pending count.
 *
 * 2026-12-03 감사 SD11 (docs/audit/admin-full-audit-2026-12-03.md §5-1 · 결정 10): `store_orders`·`inquiry_threads` 제거 —
 * 관리자 실시간 구독에 없어 설정이 효과가 없었고(처리 대기 레지스트리도 store_orders soundEligible=false),
 * 처리가 필요한 주문은 배달 경고(`delivery_operation_alert_events`, CRITICAL)로 이미 울린다. 모든 주문마다 울리면 소음.
 */

export type AdminSoundClass = "CRITICAL" | "ACTION_REQUIRED" | "INFORMATIONAL" | "SILENT";

export const ADMIN_SOUND_BURST_WINDOW_MS = 2_500;

const ACTIONABLE_TABLES = new Set([
  "store_point_charge_requests",
  "point_charge_requests",
  "feed_ad_requests",
  "reports",
  "store_reports",
  "community_reports",
  "stores",
  "member_admin_note_threads",
  "platform_admin_inquiries",
  // Phase 3 A1 — customer PUBLIC message (new case seed + follow-ups); see admin-ops-sound-decision.
  "support_messages",
  // N-13 — Cash 충전 승인 대기 (registry cash_charges: RT_REQUIRED + soundEligible)
  "business_cash_charge_requests",
]);

export function classifyAdminSoundSource(sourceTable: string): AdminSoundClass {
  const table = sourceTable.trim();
  if (table === "delivery_operation_alert_events") return "CRITICAL";
  if (ACTIONABLE_TABLES.has(table)) return "ACTION_REQUIRED";
  return "INFORMATIONAL";
}

export function isAdminSoundEligible(sourceTable: string): boolean {
  const cls = classifyAdminSoundSource(sourceTable);
  return cls === "CRITICAL" || cls === "ACTION_REQUIRED";
}
