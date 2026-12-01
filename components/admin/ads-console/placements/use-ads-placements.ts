"use client";

/**
 * 자리·순서 · 광고 현황 자리 지도가 함께 쓰는 읽기 (`GET /api/admin/ads-console/placements`).
 */
import { useCallback, useEffect, useState } from "react";
import type { MessageKey } from "@/lib/i18n/messages";
import type { AdsConsoleStatus } from "@/lib/admin/ads-console/types";
import type { PlacementsModel, PlacementTargetView } from "@/lib/admin/ads-console/placements/placement-model";
import type { PlacementSpot } from "@/lib/admin/ads-console/placements/placement-registry";

export type AdsPlacementsState = {
  data: PlacementsModel | null;
  error: { code: string; status?: number } | null;
  loading: boolean;
  reload: () => Promise<void>;
};

export function useAdsPlacements(): AdsPlacementsState {
  const [data, setData] = useState<PlacementsModel | null>(null);
  const [error, setError] = useState<{ code: string; status?: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/ads-console/placements", { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & Partial<PlacementsModel>;
      if (!res.ok || !j.ok || !Array.isArray(j.spots)) {
        setError({ code: j.error ?? "load_failed", status: res.status });
        return;
      }
      setData({ at: j.at ?? "", spots: j.spots, checks: j.checks ?? [], homeRevision: j.homeRevision ?? null });
    } catch {
      setError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, loading, reload };
}

const STATUS_KEY: Readonly<Record<AdsConsoleStatus, MessageKey>> = {
  draft: "ads_v4_c_status_draft",
  pending: "ads_v4_c_status_pending",
  scheduled: "ads_v4_c_status_scheduled",
  live: "ads_v4_c_status_live",
  paused: "ads_v4_c_status_paused",
  ended: "ads_v4_c_status_ended",
  rejected: "ads_v4_c_status_rejected",
  deleted: "ads_v4_c_status_deleted",
};

export function placementStatusKey(s: AdsConsoleStatus): MessageKey {
  return STATUS_KEY[s];
}

const SURFACE_KEYS: Readonly<Record<string, MessageKey>> = {
  HOME: "ads_v4_c_surface_HOME",
  COMMUNITY: "ads_v4_c_surface_COMMUNITY",
  TRADE: "ads_v4_c_surface_TRADE",
  DELIVERY: "ads_v4_c_surface_DELIVERY",
  MYPAGE: "ads_v4_c_surface_MYPAGE",
  TRADE_HOME: "ads_v4_c_surface_TRADE_HOME",
  COMMUNITY_HOME: "ads_v4_c_surface_COMMUNITY_HOME",
  STORES_HOME_FEED: "ads_v4_c_target_home",
};

/** 대상 이름 — 화면 키는 카탈로그, 주제·카테고리·업종은 DB 이름 */
export function placementTargetLabel(
  tgt: Pick<PlacementTargetView, "key" | "label" | "labelKey">,
  t: (k: MessageKey, vars?: Record<string, string | number>) => string
): string {
  if (tgt.labelKey) return t(tgt.labelKey);
  const sk = SURFACE_KEYS[tgt.key];
  if (sk) return t(sk);
  return tgt.label || tgt.key || t("ads_v4_c_target_all");
}

/** 규격 줄 조각 (그림 · 넘김 · 최대 · 순서) */
export function placementSpecParts(
  spot: PlacementSpot,
  t: (k: MessageKey, vars?: Record<string, string | number>) => string,
  orderName: string,
  max: number | null
): string[] {
  const out: string[] = [];
  const img = spot.image;
  if (img.kind === "post") out.push(t("ads_v4_c_spec_post_as_is"));
  else if (img.kind === "store_card") out.push(t("ads_v4_c_spec_store_card"));
  else {
    if (img.ratioLabel) out.push(img.ratioLabel);
    if (img.minWidth && img.minHeight) out.push(t("ads_v4_c_spec_min", { w: img.minWidth, h: img.minHeight }));
    if (img.minLongEdge) out.push(t("ads_v4_c_spec_long_edge", { n: img.minLongEdge }));
  }
  if (spot.perView.perSlot) out.push(t("ads_v4_c_spec_per_slot", { n: spot.perView.perSlot }));
  else if (spot.perView.visible > 1) out.push(t("ads_v4_c_spec_visible", { n: spot.perView.visible }));
  if (spot.perView.rotateMs) out.push(t("ads_v4_c_spec_rotate", { n: Math.round(spot.perView.rotateMs / 1000) }));
  if (max == null) out.push(t("ads_v4_c_spec_max_none"));
  else out.push(spot.max.per === "target" ? t("ads_v4_c_spec_max_each", { n: max }) : t("ads_v4_c_spec_max", { n: max }));
  out.push(t("ads_v4_c_spec_order", { mode: orderName }));
  return out;
}
