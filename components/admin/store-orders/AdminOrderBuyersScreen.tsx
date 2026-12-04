"use client";

/**
 * 주문 고객 (`/admin/stores/orders/buyers`) — DIPICK 어드민 감사 v2 주문-4 · 시안 시트 7.
 * 구분 칩(주문한 고객 · 최근 7일 주문 · 취소·환불 있음) + 기간 + 닉네임·아이디 검색, 서버 페이지.
 * 줄을 누르면 고객별 주문(`/admin/stores/orders/by-buyer/{id}`), 「회원 상세」 = `/admin/users/{id}`.
 * 데이터 = `GET /api/admin/store-orders/buyers` (읽기 전용 RPC). 상태는 URL 에 둔다.
 */
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { OpsPeriodFilter } from "@/components/admin/store-orders/AdminOrderOpsParts";
import { normalizeAdminListPageSize, type AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { memberOrdersByBuyerHref } from "@/lib/admin-users/member-deep-links";
import {
  ADMIN_ORDER_BUYERS_PAGE_SIZE,
  ADMIN_ORDER_BUYERS_TABS,
  adminBuyerMemberHref,
  adminOrderBuyersQueryToParams,
  parseAdminOrderBuyersQuery,
  type AdminOrderBuyerRow,
  type AdminOrderBuyersQuery,
  type AdminOrderBuyersTab,
} from "@/lib/admin/store-orders/admin-store-order-buyers-contract";
import type { MessageKey } from "@/lib/i18n/messages";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

const TAB_LABEL_KEY: Record<AdminOrderBuyersTab, MessageKey> = {
  all: "admin_dv2_orders_buyers_tab_all",
  recent_7d: "admin_dv2_orders_buyers_tab_recent_7d",
  cancel_refund: "admin_dv2_orders_buyers_tab_cancel_refund",
};

const TH = "px-3 py-2 text-left sam-text-helper font-semibold text-sam-muted whitespace-nowrap";
const TH_N = `${TH} text-right`;
const TD = "px-3 py-2.5 align-top";
const TD_N = `${TD} text-right tabular-nums`;

type ApiResult = {
  ok?: boolean;
  error?: string;
  asOf?: string;
  total?: number;
  tabCounts?: Partial<Record<AdminOrderBuyersTab, number>>;
  rows?: AdminOrderBuyerRow[];
};

export function AdminOrderBuyersScreen() {
  const { t, language } = useI18n();
  const ko = language === "ko";
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const listKey = searchParams.toString();
  const applied = useMemo(() => parseAdminOrderBuyersQuery(new URLSearchParams(listKey)), [listKey]);
  const [draftQ, setDraftQ] = useState(applied.q);
  useEffect(() => setDraftQ(applied.q), [applied.q]);

  const [rows, setRows] = useState<AdminOrderBuyerRow[]>([]);
  const [total, setTotal] = useState(0);
  const [tabCounts, setTabCounts] = useState<Partial<Record<AdminOrderBuyersTab, number>>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ code: string; status?: number } | null>(null);
  const [reload, setReload] = useState(0);

  // 최종 감사 N-6: 고객별 주문 화면도 같은 기간으로 연다(목록 주문 수 = 다음 화면 주문 수).
  const buyerOrdersHref = useCallback(
    (buyerUserId: string) => {
      const p = new URLSearchParams({ period: applied.period });
      if (applied.period === "custom") {
        if (applied.fromDay) p.set("from", applied.fromDay);
        if (applied.toDay) p.set("to", applied.toDay);
      }
      return `${memberOrdersByBuyerHref(buyerUserId)}?${p.toString()}`;
    },
    [applied.fromDay, applied.period, applied.toDay]
  );

  // 같은 조건에서 페이지만 넘길 때는 첫 조회 시각(as_of)을 유지한다 — 조건이 바뀌면 새 시각.
  const asOfRef = useRef<{ key: string; asOf: string } | null>(null);
  const conditionKey = adminOrderBuyersQueryToParams({ ...applied, page: 1, pageSize: ADMIN_ORDER_BUYERS_PAGE_SIZE }).toString();

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const asOf = applied.page > 1 && asOfRef.current?.key === conditionKey ? asOfRef.current.asOf : null;
    const qs = adminOrderBuyersQueryToParams({ ...applied, asOf }, { withAsOf: true });
    // 기본 기간도 서버에 명시 (주소창에는 기본값을 쓰지 않는다)
    qs.set("period", applied.period);
    fetch(`/api/admin/store-orders/buyers?${qs.toString()}`, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json().catch(() => null)) as ApiResult | null;
        if (!alive) return;
        if (!res.ok || !json?.ok) {
          setError({ code: res.status === 403 ? "forbidden" : json?.error || "load_failed", status: res.status });
          if (res.status === 403 || json?.error === "rpc_missing") {
            setRows([]);
            setTotal(0);
            setTabCounts({});
          }
          return;
        }
        setRows(json.rows ?? []);
        setTotal(Number(json.total) || 0);
        setTabCounts(json.tabCounts ?? {});
        if (json.asOf) asOfRef.current = { key: conditionKey, asOf: json.asOf };
      })
      .catch(() => {
        if (alive) setError({ code: "network_error" });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [applied, conditionKey, reload]);

  const go = useCallback(
    (next: Partial<AdminOrderBuyersQuery>) => {
      const q = { ...applied, page: 1, ...next };
      const qs = adminOrderBuyersQueryToParams(q).toString();
      router.push(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [applied, pathname, router]
  );

  const onReset = () => {
    setDraftQ("");
    router.push(pathname, { scroll: false });
  };
  const isFiltered = Boolean(applied.q) || applied.tab !== "all";
  const fmt = (iso: string | null) => (iso ? formatAdminManilaDateTime(iso) : "—");

  return (
    <div className="space-y-4 p-4 md:p-6" data-admin-order-buyers="1">
      {/* 헤더 표준 — 제목 = 메뉴명 「주문 고객」 */}
      <AdminPageHeader titleKey="admin_menu_delivery_order_buyers" descriptionKey="admin_dv2_orders_buyers_desc" />
      <div className="flex justify-end">
        <AdminActionButton variant="secondary" disabled={loading} onClick={() => setReload((n) => n + 1)} data-cta="refresh">
          {adminCta("refresh", ko)}
        </AdminActionButton>
      </div>

      <AdminTabs
        tabs={ADMIN_ORDER_BUYERS_TABS.map((id) => ({ id, label: t(TAB_LABEL_KEY[id]), count: tabCounts[id] ?? null }))}
        ariaLabel={t("admin_dv2_orders_buyers_tabs_aria")}
        value={applied.tab}
        syncUrl={false}
        onChange={(id) => go({ tab: id as AdminOrderBuyersTab })}
      />

      <AdminFilterBar
        ko={ko}
        draft={{ q: draftQ, from: "", to: "" }}
        onDraftChange={(p) => {
          if (p.q !== undefined) setDraftQ(p.q);
        }}
        onSubmit={() => go({ q: draftQ.trim() })}
        onReset={onReset}
        pending={loading}
        showPeriod={false}
        searchPlaceholder={t("admin_dv2_orders_buyers_search")}
      >
        <OpsPeriodFilter
          period={applied.period}
          fromDay={applied.fromDay ?? ""}
          toDay={applied.toDay ?? ""}
          ko={ko}
          onChange={(n) => go({ period: n.period, fromDay: n.fromDay || null, toDay: n.toDay || null })}
        />
      </AdminFilterBar>

      {error?.code === "rpc_missing" ? (
        <p className="rounded-ui-rect border border-sam-warning/30 bg-sam-warning-soft px-3 py-2 sam-text-body text-sam-fg" role="status">
          {t("admin_dv2_orders_buyers_not_ready")}
        </p>
      ) : error ? (
        <AdminErrorState ko={ko} code={error.code} httpStatus={error.status} onRetry={() => setReload((n) => n + 1)} />
      ) : null}

      <section className="rounded-ui-rect border border-sam-border bg-sam-surface p-3" aria-busy={loading}>
        {loading && rows.length === 0 ? (
          <AdminLoadingState ko={ko} />
        ) : rows.length === 0 && !error ? (
          <AdminEmptyState ko={ko} message={t("admin_dv2_orders_buyers_empty")} onReset={isFiltered ? onReset : undefined} />
        ) : rows.length === 0 ? null : (
          <AdminManagementTableViewport frame="none">
            <table className="w-full min-w-[860px] border-collapse sam-text-body">
              <thead>
                <tr className="border-b border-sam-border bg-sam-app">
                  <th className={TH}>{t("admin_dv2_orders_buyers_col_customer")}</th>
                  <th className={TH}>{t("admin_dv2_orders_buyers_col_first_order")}</th>
                  <th className={TH}>{t("admin_dv2_orders_buyers_col_last_order")}</th>
                  <th className={TH_N}>{t("admin_dv2_orders_buyers_col_orders")}</th>
                  <th className={TH_N}>{t("admin_dv2_orders_buyers_col_paid")}</th>
                  <th className={TH_N}>{t("admin_dv2_orders_buyers_col_cancelled")}</th>
                  <th className={TH_N}>{t("admin_dv2_orders_buyers_col_refunded")}</th>
                  <th className={TH_N}>{t("admin_dv2_orders_buyers_col_reviews")}</th>
                  <th className={TH}>{t("admin_dv2_orders_buyers_col_open")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const ordersHref = buyerOrdersHref(r.buyer_user_id);
                  return (
                    <tr
                      key={r.buyer_user_id}
                      className="cursor-pointer border-b border-sam-border/70 last:border-0 hover:bg-sam-app"
                      data-admin-order-buyer-row={r.buyer_user_id}
                      onClick={() => router.push(ordersHref)}
                    >
                      <td className={TD}>
                        <Link href={ordersHref} className="font-medium text-signature underline" onClick={(e) => e.stopPropagation()}>
                          {r.buyer_label || formatAdminShortId(r.buyer_user_id)}
                        </Link>
                        {r.username && r.username !== r.buyer_label ? (
                          <div className="mt-0.5 sam-text-xxs text-sam-muted">@{r.username}</div>
                        ) : null}
                      </td>
                      <td className={`${TD} tabular-nums text-sam-muted`}>{fmt(r.first_order_at)}</td>
                      <td className={`${TD} tabular-nums text-sam-muted`}>{fmt(r.last_order_at)}</td>
                      <td className={TD_N}>{formatAdminNumber(r.order_count)}</td>
                      <td className={TD_N}>{formatAdminNumber(r.paid_amount)}</td>
                      <td className={TD_N}>{formatAdminNumber(r.cancelled_count)}</td>
                      <td className={TD_N}>{formatAdminNumber(r.refunded_count)}</td>
                      <td className={TD_N}>{formatAdminNumber(r.review_count)}</td>
                      <td className={TD}>
                        <div className="flex flex-wrap gap-x-2 gap-y-1 whitespace-nowrap">
                          <Link href={ordersHref} className="text-signature underline" onClick={(e) => e.stopPropagation()}>
                            {t("admin_dv2_orders_buyers_open_orders")}
                          </Link>
                          <Link
                            href={adminBuyerMemberHref(r.buyer_user_id)}
                            className="text-signature underline"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {t("admin_dv2_orders_buyers_open_member")}
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </AdminManagementTableViewport>
        )}
        {rows.length > 0 ? (
          <AdminPagination
            ko={ko}
            page={applied.page}
            size={normalizeAdminListPageSize(applied.pageSize, ADMIN_ORDER_BUYERS_PAGE_SIZE as AdminListPageSize)}
            total={total}
            disabled={loading}
            onPageChange={(p) => go({ page: p })}
            onSizeChange={(size) => go({ pageSize: size })}
          />
        ) : null}
      </section>

      <p className="sam-text-xxs text-sam-meta">{t("admin_dv2_orders_buyers_paid_note")}</p>
    </div>
  );
}
