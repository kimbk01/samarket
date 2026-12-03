"use client";

/**
 * 감사 로그 — store order audit records in operator wording, paged on the server.
 * State lives in the URL (category · q · period · page); the order number opens the shared detail modal,
 * and Back returns here with the same filters. QA records (D8) appear only under their own category.
 */
import { useCanOpenAdminRoute } from "@/components/admin/access/use-admin-route-access";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { normalizeAdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { AdminOrderAuditTable } from "@/components/admin/store-orders/AdminOrderAuditTable";
import {
  AdminOrderDetailModal,
  useAdminOrderDetailParam,
  withoutAdminOrderModalParams,
} from "@/components/admin/store-orders/AdminOrderDetailModal";
import { OpsPeriodFilter } from "@/components/admin/store-orders/AdminOrderOpsParts";
import { ADMIN_AUDIT_CATEGORY_LABEL } from "@/lib/admin/store-orders/admin-store-order-audit-labels";
import { ADMIN_STORE_ORDER_STATUS_LABEL_KEYS } from "@/lib/admin/store-orders/admin-store-order-status-labels";
import {
  ADMIN_AUDIT_FILTER_CATEGORIES,
  ADMIN_ORDER_AUDIT_ORDER_MATCH_LIMIT,
  ADMIN_ORDER_AUDIT_PAGE_SIZE,
  adminOrderAuditQueryToParams,
  parseAdminOrderAuditQuery,
  type AdminAuditFilterCategory,
  type AdminOrderAuditPageRow,
  type AdminOrderAuditQuery,
} from "@/lib/admin/store-orders/load-admin-store-order-audit";
import type { StoreOrderStatus } from "@/lib/stores/order-status-transitions";


export function AdminOrderAuditLogsScreen() {
  const { t, language } = useI18n();
  /** 어드민 감사 2단계 PM4 — 감사 기록은 최고관리자만 열 수 있어, 열 수 없는 관리자에게는 링크를 숨긴다 */
  const canOpenAuditLogs = useCanOpenAdminRoute("/admin/audit-logs");
  const ko = language === "ko";
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const modal = useAdminOrderDetailParam();

  const listKey = withoutAdminOrderModalParams(searchParams.toString());
  const applied = useMemo(() => parseAdminOrderAuditQuery(new URLSearchParams(listKey)), [listKey]);
  const [draftQ, setDraftQ] = useState(applied.q);
  useEffect(() => setDraftQ(applied.q), [applied.q]);

  const [rows, setRows] = useState<AdminOrderAuditPageRow[]>([]);
  const [total, setTotal] = useState(0);
  /** 주문번호 일부 검색이 상한을 넘음 (주문-5) — 잘린 결과 대신 안내. */
  const [orderMatchesOverLimit, setOrderMatchesOverLimit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string; status?: number } | null>(null);
  const [reload, setReload] = useState(0);

  const statusLabel = useCallback(
    (s: string) => {
      const key = ADMIN_STORE_ORDER_STATUS_LABEL_KEYS[s as StoreOrderStatus];
      // 재감사 D-7: 모르는 상태값은 영어 원문 대신 「알 수 없는 상태」
      return key ? t(key) : s ? t("admin_delivery_orders_unknown_status") : "—";
    },
    [t]
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fetch(`/api/admin/store-orders/audit?${adminOrderAuditQueryToParams(applied).toString()}`, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
          total?: number;
          rows?: AdminOrderAuditPageRow[];
          order_matches_over_limit?: boolean;
        } | null;
        if (!alive) return;
        if (!res.ok || !json?.ok) {
          // 실패해도 직전 목록은 지우지 않는다 (§8-5).
          setError({ code: res.status === 403 ? "forbidden" : json?.error || "load_failed", status: res.status });
          if (res.status === 403) {
            setRows([]);
            setTotal(0);
          }
          return;
        }
        setRows(json.rows ?? []);
        setTotal(Number(json.total) || 0);
        setOrderMatchesOverLimit(json.order_matches_over_limit === true);
      })
      .catch(() => {
        if (!alive) return;
        setError({ code: "network_error" });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [applied, reload]);

  const go = useCallback(
    (next: Partial<AdminOrderAuditQuery>) => {
      const q = { ...applied, page: 1, ...next };
      const qs = adminOrderAuditQueryToParams(q).toString();
      router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [applied, pathname, router]
  );

  const onSubmit = () => go({ q: draftQ.trim() });
  const onReset = () => {
    setDraftQ("");
    router.push(pathname, { scroll: false });
  };
  const isFiltered = applied.category !== "all" || Boolean(applied.q) || applied.period !== "all";

  const catLabel = (c: AdminAuditFilterCategory) =>
    c === "all" ? (t("admin_store_orders_all_no_qa")) : ko ? ADMIN_AUDIT_CATEGORY_LABEL[c].ko : ADMIN_AUDIT_CATEGORY_LABEL[c].en;

  return (
    <div className="space-y-4 p-4 md:p-6" data-admin-order-audit="1">
      {/* 헤더 표준 — 제목 = 메뉴명 「주문 처리 기록」 */}
      <AdminPageHeader
        titleKey="admin_menu_delivery_logs"
        description={
          t("admin_store_orders_records_left_store_orders_record")
        }
      />
      <div className="flex justify-end">
        <AdminActionButton variant="secondary" disabled={loading} onClick={() => setReload((n) => n + 1)} data-cta="refresh">
          {adminCta("refresh", ko)}
        </AdminActionButton>
      </div>

      <AdminTabs
        tabs={ADMIN_AUDIT_FILTER_CATEGORIES.map((c) => ({ id: c, label: catLabel(c) }))}
        ariaLabel={t("admin_store_orders_category")}
        value={applied.category}
        syncUrl={false}
        onChange={(c) => go({ category: c as (typeof ADMIN_AUDIT_FILTER_CATEGORIES)[number] })}
      />

      <AdminFilterBar
        ko={ko}
        draft={{ q: draftQ, from: "", to: "" }}
        onDraftChange={(p) => {
          if (p.q !== undefined) setDraftQ(p.q);
        }}
        onSubmit={onSubmit}
        onReset={onReset}
        pending={loading}
        showPeriod={false}
        searchPlaceholder={t("admin_store_orders_order_number")}
      >
        <OpsPeriodFilter
          period={applied.period}
          fromDay={applied.fromDay ?? ""}
          toDay={applied.toDay ?? ""}
          ko={ko}
          onChange={(n) => go({ period: n.period, fromDay: n.fromDay || null, toDay: n.toDay || null })}
        />
      </AdminFilterBar>

      {error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.status} onRetry={() => setReload((n) => n + 1)} />
      ) : null}

      <section className="rounded-ui-rect border border-sam-border bg-sam-surface p-3" aria-busy={loading}>
        {loading && rows.length === 0 ? (
          <AdminLoadingState ko={ko} />
        ) : orderMatchesOverLimit && !error ? (
          <p className="px-2 py-6 text-center sam-text-body text-sam-muted" data-admin-order-audit-over-limit="1">
            {t("admin_dv2_orders_audit_partial_many", { limit: ADMIN_ORDER_AUDIT_ORDER_MATCH_LIMIT })}
          </p>
        ) : rows.length === 0 && !error ? (
          <AdminEmptyState ko={ko} onReset={isFiltered ? onReset : undefined} />
        ) : rows.length === 0 ? null : (
          <AdminOrderAuditTable rows={rows} statusLabel={statusLabel} onOpenOrder={(id) => modal.openOrder(id, "history")} />
        )}
        {rows.length > 0 ? (
          <AdminPagination
            ko={ko}
            page={applied.page}
            size={normalizeAdminListPageSize(applied.pageSize, ADMIN_ORDER_AUDIT_PAGE_SIZE)}
            total={total}
            disabled={loading}
            onPageChange={(p) => go({ page: p })}
            onSizeChange={(size) => go({ pageSize: size })}
          />
        ) : null}
      </section>

      {canOpenAuditLogs ? (
        <p className="sam-text-xxs text-sam-meta">
          {t("admin_store_orders_all_other_activity_records")}
          <Link href="/admin/audit-logs" className="text-signature underline">
            {t("admin_store_orders_admin_activity_log")}
          </Link>
        </p>
      ) : null}

      <AdminOrderDetailModal orderId={modal.orderId} section={modal.section} onClose={modal.closeOrder} onChanged={() => setReload((n) => n + 1)} />
    </div>
  );
}

