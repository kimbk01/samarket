/**
 * 광고 감사 2026-12-01 — 목록 쪽 DIPICK 배너·매장 홍보 행에 판(lifecycle_status·updated_at)을 붙인다.
 * 목록·묶음 조치(일시중지·종료)가 화면이 본 판을 보내 「그 사이 다른 관리자가 바꿈」을 막는다(공통 조치 API DEF-6).
 * 쿼리는 표마다 1번(이 쪽 행만).
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AdsConsoleRow } from "@/lib/admin/ads-console/types";
import { STORE_BANNER_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-banner-ad-campaign-authority";
import { STORE_PAID_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-paid-ad-campaign-authority";

export async function attachAdsConsoleDeliveryVersions<T extends AdsConsoleRow>(
  sb: SupabaseClient,
  rows: readonly T[]
): Promise<T[]> {
  const byTable: Record<string, string[]> = { banner: [], sponsored: [] };
  for (const r of rows) {
    if (r.kind === "delivery_banner") byTable.banner!.push(r.id);
    if (r.kind === "delivery_sponsored") byTable.sponsored!.push(r.id);
  }
  const versions = new Map<string, { lifecycle: string; updatedAt: string }>();
  const load = async (table: string, ids: string[]) => {
    if (!ids.length) return;
    const { data, error } = await sb.from(table).select("id, lifecycle_status, updated_at").in("id", ids);
    // 읽기 실패 = 판 없음 → 묶음 조치가 그 행에서 400(판 필요)로 멈춘다(덮어쓰지 않음)
    if (error) {
      console.error("[ads-console list] delivery version read", error.message);
      return;
    }
    for (const v of (data ?? []) as { id?: string; lifecycle_status?: string; updated_at?: string }[]) {
      if (v.id && v.lifecycle_status && v.updated_at) versions.set(String(v.id), { lifecycle: v.lifecycle_status, updatedAt: v.updated_at });
    }
  };
  await Promise.all([load(STORE_BANNER_AD_CAMPAIGN_TABLE, byTable.banner!), load(STORE_PAID_AD_CAMPAIGN_TABLE, byTable.sponsored!)]);
  if (!versions.size) return [...rows];
  return rows.map((r) =>
    r.kind === "delivery_banner" || r.kind === "delivery_sponsored" ? { ...r, version: versions.get(r.id) ?? null } : r
  );
}
