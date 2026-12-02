"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminErrorState } from "@/components/admin/ui/AdminStateViews";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import type { MessageKey } from "@/lib/i18n/messages";

/**
 * 플랫폼 운영 홈 = 「처리할 일」 숫자 5칸 (플랫폼 감사 v3 §3-0 · Owner 「권장안대로 진행」 2026-12-02).
 * 사이드바를 복사하던 링크 카드는 지웠다. 숫자는 `GET /api/admin/platform-promotion/todo-counts`(head-count 만) —
 * 칸을 누르면 같은 조건으로 거른 목록으로 간다. 볼 권한이 없거나 셀 수 없는 칸은 「—」.
 * (예전 [새 이벤트] 버튼은 권한과 상관없이 켜져 있어 지웠다 — 이벤트 등록은 이벤트 목록의 권한 판정 버튼으로)
 */
type TodoCountKey =
  | "ownerRequestsPending"
  | "couponsPending"
  | "giftApplicationsPending"
  | "eventsLive"
  | "discoveryEndingSoon";

export const PROMOTION_TODO_TILES: readonly { key: TodoCountKey; label: MessageKey; href: string }[] = [
  {
    key: "ownerRequestsPending",
    label: "admin_pv3_hub_owner_requests_pending",
    href: "/admin/platform-event-owner-requests?status=pending",
  },
  { key: "couponsPending", label: "admin_pv3_hub_coupons_pending", href: "/admin/store-coupon-control?tab=list&status=pending" },
  {
    key: "giftApplicationsPending",
    label: "admin_pv3_hub_gift_applications_pending",
    href: "/admin/gift-certificates?tab=applications&status=pending",
  },
  { key: "eventsLive", label: "admin_pv3_hub_events_live", href: "/admin/platform-events?status=live" },
  { key: "discoveryEndingSoon", label: "admin_pv3_hub_discovery_ending_soon", href: "/admin/store-discovery?status=ending_soon" },
];

type Counts = Partial<Record<TodoCountKey, number | null>>;

export function AdminPromotionLandingClient() {
  const { t, safeT, language } = useI18n();
  const ko = language !== "en";
  const [counts, setCounts] = useState<Counts | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string; httpStatus?: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/platform-promotion/todo-counts", { credentials: "same-origin" });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; counts?: Counts; at?: string; error?: string };
      if (!res.ok || !json.ok || !json.counts) {
        setError({ code: json.error || "load_failed", httpStatus: res.status });
        return;
      }
      setCounts(json.counts);
      setAt(json.at ?? null);
    } catch {
      setError({ code: "network_error" });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4 p-4" data-admin-promotion-landing="1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[16px] font-semibold">{t("admin_menu_promotion_home")}</h1>
          <p className="mt-1 max-w-2xl text-sm text-sam-muted" data-admin-promotion-workspace-purpose="1">
            {safeT("admin_pv3_hub_desc")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {at ? <span className="text-[12px] text-sam-muted">{formatAdminManilaDateTime(at)} PHT</span> : null}
          <AdminActionButton variant="secondary" size="sm" disabled={loading} onClick={() => void load()}>
            {adminCta("refresh", ko)}
          </AdminActionButton>
        </div>
      </div>

      {error ? <AdminErrorState ko={ko} code={error.code} httpStatus={error.httpStatus} onRetry={() => void load()} /> : null}

      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-admin-promotion-todo="1">
        {PROMOTION_TODO_TILES.map((tile) => {
          const value = counts?.[tile.key];
          const shown = typeof value === "number" ? formatAdminNumber(value) : "—";
          return (
            <li key={tile.key}>
              <Link
                href={tile.href}
                data-admin-promotion-todo-tile={tile.key}
                className="block rounded-ui-rect border border-sam-border bg-sam-surface p-4 hover:bg-sam-fg/5"
              >
                <span className="block text-[13px] text-sam-muted">{t(tile.label)}</span>
                <span className="mt-1 block text-[20px] font-semibold text-sam-fg">{loading && !counts ? "…" : shown}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <p className="text-[12px] text-sam-muted">{t("admin_pv3_hub_tile_hint")}</p>
    </div>
  );
}
