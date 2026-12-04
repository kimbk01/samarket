"use client";

/**
 * 플랫폼 운영 › 기획 프로모션 — 캠페인 화면 하나 (플랫폼 감사 v3 §3-5 · Owner 「권장안대로 진행」 2026-12-02).
 * 거름: 제목·매장 검색 · 상태(진행/예정/종료/숨김 · 홈 숫자 칸의 3일 안에 끝남) · 종류 — 서버 쪽 거름·쪽 넘김.
 * 열: 매장 · 제목 · 종류 · 기간 · 상태 · [수정] / 등록·수정 = 오른쪽 서랍(매장 이름 검색 선택).
 * 평점 정책·스냅샷·공개 API 진단은 매장 심사 상세와 중복이라 지웠다.
 */

import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import Link from "next/link";
import { Suspense, useCallback, useEffect, useState } from "react";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminGuardedButton } from "@/components/admin/ui/AdminGuardedButton";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminToneBadge, type AdminTone } from "@/components/admin/ui/AdminToneBadge";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminCard } from "@/components/admin/AdminCard";
import { AdminConfigAuditHistoryPanel } from "@/components/admin/delivery/AdminConfigAuditHistoryPanel";
import {
  AdminStoreDiscoveryCampaignDrawer,
  type AdminDiscoveryCampaignRow,
} from "@/components/admin/stores/AdminStoreDiscoveryCampaignWriterPanel";
import { useAdminWriteGuard } from "@/components/admin/access/use-admin-route-access";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { useAdminListQuery } from "@/lib/admin/list-query/use-admin-list-query";
import {
  r5DeliveryStatusLabel,
  STORE_DISCOVERY_CAMPAIGN_TYPE_NAMESPACE,
} from "@/lib/admin/status-labels/r5-delivery-status-labels";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type CampaignRow = AdminDiscoveryCampaignRow;

const STATUS_FILTERS = ["active", "upcoming", "expired", "inactive", "ending_soon"] as const;

const STATE_LABEL: Record<CampaignRow["computed_state"], MessageKey> = {
  active: "admin_store_discovery_state_active",
  upcoming: "admin_store_discovery_state_upcoming",
  expired: "admin_store_discovery_state_expired",
  inactive: "admin_store_discovery_state_inactive",
};

const STATE_TONE: Record<CampaignRow["computed_state"], AdminTone> = {
  active: "success",
  upcoming: "progress",
  expired: "neutral",
  inactive: "waiting",
};

const FILTER_FIELD =
  "h-10 rounded-ui-rect border border-[var(--admin-console-border)] bg-[var(--admin-console-surface)] px-2.5 text-[16px] text-[var(--admin-console-fg)]";
const FILTER_LABEL = "flex flex-col gap-1 text-[12px] font-medium text-[var(--admin-console-muted)]";

export function AdminStoreDiscoveryControlPage() {
  return (
    <Suspense fallback={null}>
      <AdminStoreDiscoveryControlPageInner />
    </Suspense>
  );
}

function AdminStoreDiscoveryControlPageInner() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const writeGuard = useAdminWriteGuard("/admin/store-discovery");
  const lq = useAdminListQuery<"type">({ statuses: STATUS_FILTERS, extras: ["type"] });
  const typeLabel = (v: string) => r5DeliveryStatusLabel(STORE_DISCOVERY_CAMPAIGN_TYPE_NAMESPACE, v, ko);

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [total, setTotal] = useState(0);
  const toast = useAdminToast();
  const [drawer, setDrawer] = useState<{ mode: "create" | "edit"; row: CampaignRow | null } | null>(null);
  const qs = lq.apiQueryString;

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch(`/api/admin/store-discovery/campaigns?${qs}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        campaigns?: CampaignRow[];
        total?: number;
      };
      if (!res.ok || !json.ok) {
        // 실패해도 직전 목록은 지우지 않는다 (§8-5).
        setErr(res.status === 403 ? "forbidden" : json.error ?? "campaigns_load_error");
        return;
      }
      setCampaigns(json.campaigns ?? []);
      setTotal(Number(json.total) || 0);
    } catch {
      setErr("network_error");
    } finally {
      setLoading(false);
    }
  }, [qs]);

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refreshKey 는 같은 조건 다시 불러오기 포함
  }, [lq.refreshKey]);

  const openCreate = () => {
    if (!writeGuard.allowed) return;
    setDrawer({ mode: "create", row: null });
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4 p-4">
      <AdminPageHeader titleKey="admin_menu_store_promo_control" descriptionKey="admin_store_discovery_desc_v3" />

      <Link
        href="/admin/stores-home-shelves"
        className="block rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[13px] font-medium text-sam-primary hover:bg-sam-app"
      >
        {t("admin_store_discovery_shelf_link")}
      </Link>

      <div className="flex flex-wrap items-center gap-2">
        <AdminGuardedButton guardPath="/admin/store-discovery" showReason variant="primary" onClick={openCreate}>
          {adminCta("create", ko)}
        </AdminGuardedButton>
        <AdminActionButton variant="secondary" onClick={lq.refresh}>
          {adminCta("refresh", ko)}
        </AdminActionButton>
      </div>

      <AdminFilterBar
        ko={ko}
        draft={lq.draft}
        onDraftChange={lq.setDraft}
        onSubmit={lq.submit}
        onReset={lq.reset}
        pending={loading}
        showPeriod={false}
        searchPlaceholder={t("admin_store_discovery_search_placeholder")}
        status={{
          value: lq.query.status,
          onChange: lq.setStatus,
          label: t("admin_store_discovery_filter_status"),
          options: [
            { value: "", label: t("admin_store_discovery_filter_all") },
            { value: "active", label: t("admin_store_discovery_state_active") },
            { value: "upcoming", label: t("admin_store_discovery_state_upcoming") },
            { value: "expired", label: t("admin_store_discovery_state_expired") },
            { value: "inactive", label: t("admin_store_discovery_state_inactive") },
            { value: "ending_soon", label: t("admin_store_discovery_state_ending_soon") },
          ],
        }}
      >
        <label className={FILTER_LABEL}>
          {t("admin_store_discovery_campaigns_field_type")}
          <select
            className={FILTER_FIELD}
            value={lq.query.extras.type ?? ""}
            onChange={(e) => lq.setExtra("type", e.target.value)}
          >
            <option value="">{t("admin_store_discovery_filter_all")}</option>
            <option value="promo">{typeLabel("promo")}</option>
            <option value="event">{typeLabel("event")}</option>
          </select>
        </label>
      </AdminFilterBar>

      <AdminCard>
        {err ? (
          <div className="mb-2">
            <AdminErrorState ko={ko} code={err} onRetry={lq.refresh} />
          </div>
        ) : null}
        {loading && campaigns.length === 0 ? (
          <AdminLoadingState ko={ko} label={t("admin_store_discovery_campaigns_loading")} />
        ) : campaigns.length === 0 ? (
          err ? null : <AdminEmptyState ko={ko} message={t("admin_store_discovery_empty_v3")} />
        ) : (
          <AdminManagementTableViewport frame="none">
            <table className="min-w-full text-left text-[13px]">
              <thead className="text-sam-muted">
                <tr>
                  <th className="px-2 py-1 font-medium">{t("admin_store_discovery_campaigns_col_store")}</th>
                  <th className="px-2 py-1 font-medium">{t("admin_store_discovery_campaigns_col_title")}</th>
                  <th className="px-2 py-1 font-medium">{t("admin_store_discovery_campaigns_col_type")}</th>
                  <th className="px-2 py-1 font-medium">{t("admin_store_discovery_col_period")}</th>
                  <th className="px-2 py-1 font-medium">{t("admin_store_discovery_campaigns_col_state")}</th>
                  <th className="px-2 py-1 font-medium" />
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => (
                  <tr key={c.id} className="border-t border-sam-border/70 text-sam-fg">
                    <td className="px-2 py-1.5 font-medium">
                      {c.store_name ?? t("admin_store_discovery_store_unnamed")}
                    </td>
                    <td className="px-2 py-1.5">{c.title}</td>
                    <td className="px-2 py-1.5">{typeLabel(c.campaign_type)}</td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      {formatAdminManilaDateTime(c.start_at)} ~ {formatAdminManilaDateTime(c.end_at)}
                    </td>
                    <td className="px-2 py-1.5">
                      <AdminToneBadge tone={STATE_TONE[c.computed_state]}>
                        {t(STATE_LABEL[c.computed_state])}
                      </AdminToneBadge>
                    </td>
                    <td className="whitespace-nowrap px-2 py-1.5">
                      <AdminActionButton
                        variant="ghost"
                        size="sm"
                        onClick={() => setDrawer({ mode: "edit", row: c })}
                      >
                        {adminCta("edit", ko)}
                      </AdminActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
        {campaigns.length > 0 ? (
          <AdminPagination
            ko={ko}
            page={lq.query.page}
            size={lq.query.size}
            total={total}
            onPageChange={lq.setPage}
            onSizeChange={lq.setSize}
            disabled={loading}
          />
        ) : null}
        {/* DEF-40: 기획 프로모션 생성·수정 감사 기록 */}
        <div className="mt-4 border-t border-sam-border-soft pt-3">
          <AdminConfigAuditHistoryPanel scope="discovery" limit={20} refreshToken={campaigns.length} />
        </div>
      </AdminCard>

      <AdminStoreDiscoveryCampaignDrawer
        open={drawer != null}
        mode={drawer?.mode ?? "create"}
        row={drawer?.row ?? null}
        canWrite={writeGuard.allowed}
        onClose={() => setDrawer(null)}
        onSaved={(m) => {
          toast.success(m);
          lq.refresh();
        }}
      />
    </div>
  );
}
