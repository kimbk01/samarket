/**
 * `/admin` 첫 HTML용 대시보드 시드 — API overview 와 같은 출처·캐시.
 * 실패하면 null (클라가 다시 읽음). 서버 전용 — 클라이언트 컴포넌트를 import 하지 않는다.
 */
import "server-only";

import { requireAdminApiActor } from "@/lib/admin/require-admin-permission";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { parseAdminDashboardTab, type AdminDashboardTabId } from "@/lib/admin/metrics/registry";
import {
  parseAdminDashboardPeriod,
  resolveAdminDashboardPeriod,
  type AdminDashboardPeriod,
} from "@/lib/admin/metrics/dashboard-period";
import {
  parseAdminDashboardParts,
  type AdminDashboardBandTile,
  type AdminDashboardMetricValue,
  type AdminDashboardNoticesPayload,
  type AdminDashboardOverviewPayload,
  type AdminDashboardPendingPayload,
  type AdminDashboardRecentPayload,
  type AdminDashboardTrendPayload,
} from "@/lib/admin/metrics/dashboard-overview-contract";
import { buildAdminDashboardOverview } from "@/lib/admin/metrics/build-admin-dashboard-overview";
import { createAdminDashboardSources } from "@/lib/admin/metrics/load-admin-dashboard-sources";
import { withAdminDashboardSourceCache } from "@/lib/admin/metrics/admin-dashboard-source-cache";

const SEED_PARTS = "band,metrics,trend,pending,recent,notices";

export type AdminDashboardPageSeed = {
  tab: AdminDashboardTabId;
  period: AdminDashboardPeriod;
  band: AdminDashboardBandTile[];
  tabData: Partial<
    Record<
      AdminDashboardTabId,
      {
        metrics: AdminDashboardMetricValue[];
        shortcuts: NonNullable<AdminDashboardOverviewPayload["shortcuts"]>;
        trend: AdminDashboardTrendPayload | null;
        pending: AdminDashboardPendingPayload | null;
        denied?: boolean;
      }
    >
  >;
  recent: AdminDashboardRecentPayload | null;
  notices: AdminDashboardNoticesPayload | null;
  generatedAt: string | null;
};

export async function loadAdminDashboardPageInitial(input: {
  tabRaw?: string | string[] | null;
  periodRaw?: string | string[] | null;
}): Promise<AdminDashboardPageSeed | null> {
  const gate = await requireAdminApiActor();
  if (!gate.ok) return null;

  const tab = parseAdminDashboardTab(Array.isArray(input.tabRaw) ? input.tabRaw[0] : input.tabRaw ?? null);
  const period = parseAdminDashboardPeriod(
    Array.isArray(input.periodRaw) ? input.periodRaw[0] : input.periodRaw ?? null
  );
  const now = new Date();
  const range = resolveAdminDashboardPeriod(period, now);
  const scope = { isSuperAdmin: gate.actor.isSuperAdmin, permissions: gate.actor.permissions };

  try {
    const payload = await buildAdminDashboardOverview({
      tab,
      parts: parseAdminDashboardParts(SEED_PARTS),
      range,
      now,
      actor: { role: gate.actor.role, permissions: gate.actor.permissions },
      sources: withAdminDashboardSourceCache(
        createAdminDashboardSources({
          sb: gate.sb,
          storesSb: tryGetSupabaseForStores(),
          notesSb: tryCreateSupabaseServiceClient(),
          scope,
          range,
          now,
        }),
        { scope, range }
      ),
    });
    if (!payload.ok) return null;

    const denied = payload.denied === true;
    return {
      tab,
      period,
      band: payload.band ?? [],
      tabData: {
        [tab]: {
          metrics: payload.metrics ?? [],
          shortcuts: payload.shortcuts ?? [],
          trend: denied ? null : (payload.trend ?? null),
          pending: denied ? null : (payload.pending ?? null),
          denied,
        },
      },
      recent: payload.recent ?? null,
      notices: payload.notices ?? null,
      generatedAt: payload.generatedAt ?? null,
    };
  } catch {
    return null;
  }
}
