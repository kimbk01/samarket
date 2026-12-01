"use client";

import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminActionQueueGroupedList } from "@/components/admin/action-queue/AdminActionQueueGroupedList";
import { useAdminStorePointPendingCount } from "@/components/admin/store-points/AdminStorePointPendingProvider";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";

/**
 * 「전체 처리 대기함」 (`/admin/customer-platform`) — 상단 종 목적지 (CUT J `#action-queue`).
 * 시스템·플랫폼 운영 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」):
 * - 고객지원 「전체 처리 대기함」(/admin/order-notifications)과 같은 카드 화면이 둘이던 것을 이 화면 하나로.
 * - 「모니터링」(공지 수·옛 쪽지 누계·푸시 캠페인 누계)은 각 원래 메뉴(공지관리·이전 문의 기록·푸시·알림 발송)에 있어 뺐다.
 * 숫자 원본 = 종과 같은 응답(provider) 하나 — 이 화면에서 따로 불러오지 않는다.
 */
export function CustomerPlatformDashboardPage() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const { adminBellCount, queueCategories, queueTotalComplete, queueLoadState, refresh } =
    useAdminStorePointPendingCount();
  const loading = queueLoadState === "loading";
  /** 첫 요청부터 실패(받은 항목 0개) — 0·「없음」으로 보이지 않게 확인 불가 */
  const loadFailed = queueLoadState === "error" && queueCategories.length === 0;

  return (
    <div className="sam-page-stack">
      <AdminPageHeader titleKey="admin_menu_cp_dashboard" descriptionKey="admin_cp_queue_desc" />

      <section id="action-queue" className="space-y-3 scroll-mt-20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="sam-text-body font-semibold text-sam-fg tabular-nums" data-testid="admin-cp-action-queue-total">
            {t("admin_cp_queue_total")}{" "}
            {loading
              ? "…"
              : loadFailed
                ? t("admin_queue_card_unavailable")
                : `${formatAdminNumber(adminBellCount)}${queueTotalComplete ? "" : "+"}`}
          </p>
          <AdminActionButton size="sm" disabled={loading} onClick={() => void refresh()}>
            {adminCta("refresh", ko)}
          </AdminActionButton>
        </div>
        {!queueTotalComplete ? (
          <p className="sam-text-helper text-sam-warning" role="status">
            {t("admin_cp_action_queue_incomplete")}
          </p>
        ) : null}
        {queueLoadState === "error" && !loadFailed ? (
          <p className="sam-text-helper text-sam-warning" role="status">
            {t("admin_cp_action_queue_stale")}
          </p>
        ) : null}
        <AdminActionQueueGroupedList categories={queueCategories} loading={loading} loadFailed={loadFailed} />
      </section>
    </div>
  );
}
