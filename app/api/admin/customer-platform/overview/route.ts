import { NextResponse } from "next/server";
import { requireAdminApiActor } from "@/lib/admin/require-admin-permission";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadAdminActionQueueCounts } from "@/lib/admin/admin-action-queue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/admin/customer-platform/overview
 *
 * Action Queue = same ADMIN ACTION QUEUE SSOT as /api/admin/admin-bell
 * (same permission scope → same total). Cards render from `action_queue.categories`.
 * 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01): 「모니터링」(공지 수·옛 쪽지 누계·캠페인 누계) 제거 —
 * 각 원래 메뉴(공지관리·이전 문의 기록·푸시·알림 발송)에 있다.
 */
export async function GET() {
  const gate = await requireAdminApiActor();
  if (!gate.ok) return gate.response;

  const storesSb = tryGetSupabaseForStores();
  const notesSb = tryCreateSupabaseServiceClient();

  const counts = await loadAdminActionQueueCounts({
    storesSb,
    notesSb,
    permissionScope: { isSuperAdmin: gate.actor.isSuperAdmin, permissions: gate.actor.permissions },
  });

  return NextResponse.json({
    ok: true,
    action_queue: {
      support_actionable: counts.support_actionable,
      member_inquiry_open: counts.member_inquiry_open,
      store_inquiry_open: counts.store_inquiry_open,
      platform_inquiry_open: counts.platform_inquiry_open,
      member_charge_pending: counts.user_charges,
      /** CUT E — Cash top-up (AST-005). Do not map AST-002 store_charges here. */
      cash_charge_pending: counts.cash_charges,
      /** @deprecated alias — same as cash_charge_pending (Cash queue UI). */
      store_charge_pending: counts.cash_charges,
      /** AST-002 archive observability only — not Action Center Cash. */
      legacy_store_point_charge_pending: counts.store_charges,
      feed_ad_pending: counts.feed_ad_requests,
      delivery_ad_ops_pending: counts.delivery_ad_ops,
      store_applications_pending: counts.store_applications,
      reports_pending: counts.by_category.reports,
      delivery_alerts: counts.delivery_alerts,
      community_reports_pending: counts.community_reports,
      /** Same SSOT total as Admin Bell */
      total: counts.total,
      total_complete: counts.total_complete,
      categories: counts.categories,
      unavailable: counts.unavailable,
    },
  });
}
