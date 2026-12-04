"use client";

/**
 * 관리자 주문 운영 — one screen component, four independent pages (each with its own URL, scope,
 * tabs, filters, columns and CTAs; v3 design §4/§6):
 *   list (주문 목록) · exceptions (주문 액션) · cancellations (취소 요청) · refunds (환불 요청)
 * Data: GET /api/admin/store-orders/ops (rows + total + tab counts, one RPC) and …/ops/summary.
 * Every order number opens the shared detail modal (`?order=`), so the list behind it never reloads.
 *
 * CTA: 조회 = apply the form → page 1, new snapshot · 새로고침 = same filters/page, new snapshot ·
 * 초기화 = screen defaults. A failed request keeps the previous result and shows the error (never 0 rows).
 * Return: list state lives in the URL; the scroll position is kept per URL in sessionStorage.
 */
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";
import { storeOrderRejectReasonForDisplay } from "@/lib/stores/store-order-reject-reason-text";
import { formatFinanceAmount } from "@/lib/finance/presentation";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { AdminFilterBar } from "@/components/admin/ui/AdminFilterBar";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { normalizeAdminListPageSize, type AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { adminStatusLabel } from "@/lib/admin/status-labels/delivery-status-labels";
import type { MessageKey } from "@/lib/i18n/messages";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { adminOperatorErrorMessage } from "@/lib/admin/operator-ux/operator-labels";
import { CommissionStateChip, type CommissionLang } from "@/components/stores/commission/StoreCommissionLedgerParts";
import {
  AdminOrderDetailModal,
  useAdminOrderDetailParam,
  withoutAdminOrderModalParams,
} from "@/components/admin/store-orders/AdminOrderDetailModal";
import {
  elapsedSince,
  OPS_INPUT,
  OpsPeriodFilter,
  OpsSummaryPanel,
  type OpsSummaryCard,
} from "@/components/admin/store-orders/AdminOrderOpsParts";
import {
  ADMIN_ORDER_OPS_BASIS_LABEL,
  ADMIN_ORDER_OPS_PAGE_SIZE,
  ADMIN_ORDER_OPS_PATH,
  ADMIN_ORDER_OPS_PAYMENT_METHODS,
  ADMIN_ORDER_OPS_PERIOD_LABEL,
  ADMIN_ORDER_OPS_SCREEN,
  adminOrderExceptionReason,
  adminOrderOpsQueryToParams,
  adminOrderOpsSettlementsHref,
  adminOrderOpsTab,
  parseAdminOrderOpsQuery,
  type AdminOrderOpsPageResult,
  type AdminOrderOpsPaymentMethod,
  type AdminOrderOpsPeriod,
  type AdminOrderOpsQuery,
  type AdminOrderOpsRow,
  type AdminOrderOpsScreen as Screen,
} from "@/lib/admin/store-orders/admin-store-order-ops-contract";
import {
  ADMIN_CANCEL_REQUEST_STATUS_LABEL,
  ADMIN_ORDER_REQUESTER_LABEL,
  representativeItemLabel,
  toRequester,
} from "@/lib/admin/store-orders/admin-store-order-detail-contract";
import {
  ADMIN_STORE_ORDERS_FULFILLMENT_LABEL,
  ADMIN_STORE_ORDERS_FULFILLMENT_TYPES,
  ADMIN_STORE_ORDERS_PAYMENT_LABEL,
  ADMIN_STORE_ORDERS_PAYMENT_STATUSES,
  adminStoreOrderStatusChipClass,
  type AdminStoreOrdersFulfillment,
  type AdminStoreOrdersPaymentStatus,
} from "@/lib/admin/store-orders/admin-store-orders-contract";
import { ADMIN_STORE_ORDER_STATUS_LABEL_KEYS } from "@/lib/admin/store-orders/admin-store-order-status-labels";
import { formatManilaDateTime } from "@/lib/stores/commission/store-commission-ledger-query";
import { formatBuyerPaymentDisplay } from "@/lib/stores/payment-methods-config";
import { STORE_ORDER_STATUS_LIST, type StoreOrderStatus } from "@/lib/stores/order-status-transitions";
import { formatMoneyPhp } from "@/lib/utils/format";
import { catalogPair } from "@/lib/i18n/catalog-pair";

type Form = {
  q: string;
  orderStatus: StoreOrderStatus | "";
  paymentStatus: AdminStoreOrdersPaymentStatus | "";
  paymentMethod: AdminOrderOpsPaymentMethod | "";
  fulfillment: AdminStoreOrdersFulfillment | "";
  mismatchOnly: boolean;
  period: AdminOrderOpsPeriod;
  fromDay: string;
  toDay: string;
};

type LoadMode = "query" | "refresh" | "page";

const formFromQuery = (q: AdminOrderOpsQuery): Form => ({
  q: q.q ?? "",
  orderStatus: q.orderStatus ?? "",
  paymentStatus: q.paymentStatus ?? "",
  paymentMethod: q.paymentMethod ?? "",
  fulfillment: q.fulfillment ?? "",
  mismatchOnly: q.mismatchOnly,
  period: q.period,
  fromDay: q.fromDay ?? "",
  toDay: q.toDay ?? "",
});

const applyForm = (q: AdminOrderOpsQuery, f: Form): AdminOrderOpsQuery => ({
  ...q,
  q: f.q.trim() || null,
  orderStatus: f.orderStatus || null,
  paymentStatus: f.paymentStatus || null,
  paymentMethod: f.paymentMethod || null,
  fulfillment: f.fulfillment || null,
  mismatchOnly: f.mismatchOnly,
  period: f.period,
  fromDay: f.period === "custom" ? f.fromDay || null : null,
  toDay: f.period === "custom" ? f.toDay || null : null,
  page: 1,
  asOf: null,
});

/** Page title = the admin menu label of each screen (admin-menu.ts key → message key). */
const ADMIN_ORDER_OPS_TITLE_KEY: Record<Screen, MessageKey> = {
  list: "admin_menu_delivery_order_list",
  exceptions: "admin_menu_store_orders_action_queue",
  cancellations: "admin_menu_delivery_cancel",
  refunds: "admin_menu_delivery_refund",
};

const PAYMENT_METHOD_LABEL: Record<AdminOrderOpsPaymentMethod, { ko: string; en: string }> = {
  cod: catalogPair("admin_cod"),
  gcash: catalogPair("admin_points_payment_gcash"),
  bank_transfer: catalogPair("admin_points_payment_bank_transfer"),
  cash: catalogPair("admin_stores_settlements_payout_method_cash"),
  other: catalogPair("admin_menu_bottom_icon_cat_misc"),
  none: catalogPair("admin_not_recorded"),
};

const SUMMARY_OPEN_KEY = "dibay:admin-order-ops:summary-open";
const SCROLL_KEY = (k: string) => `dibay:admin-order-ops:scroll:${k}`;

export function AdminOrderOpsScreen({
  screen,
  fixed,
  heading,
}: {
  screen: Screen;
  /** by-store / by-buyer pages: a fixed filter that the form cannot clear. */
  fixed?: { storeId?: string; buyerUserId?: string; label?: string };
  /** 고객별 주문 (DIPICK 감사 v2 주문-4): 제목 「○○ 님 주문」 + 회원 상세 링크. 없으면 메뉴명 제목. */
  heading?: { title: string; link?: { href: string; label: string } };
}) {
  const { t, language } = useI18n();
  const lang: CommissionLang = language === "ko" ? "ko" : "en";
  const ko = lang === "ko";
  const cfg = ADMIN_ORDER_OPS_SCREEN[screen];
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // The list is keyed on the URL minus the modal params — opening a detail never reloads it.
  const listKey = withoutAdminOrderModalParams(searchParams.toString());
  const modal = useAdminOrderDetailParam();

  const withFixed = useCallback(
    (q: AdminOrderOpsQuery): AdminOrderOpsQuery => ({
      ...q,
      // 화면 페이지 크기는 표준 20/50/100 만 (API 는 대시보드·CSV 호출자 때문에 1..200 을 그대로 받는다).
      pageSize: normalizeAdminListPageSize(q.pageSize, ADMIN_ORDER_OPS_PAGE_SIZE as AdminListPageSize),
      storeId: fixed?.storeId ?? q.storeId,
      buyerUserId: fixed?.buyerUserId ?? q.buyerUserId,
    }),
    [fixed?.buyerUserId, fixed?.storeId]
  );

  const [applied, setApplied] = useState<AdminOrderOpsQuery>(() => withFixed(parseAdminOrderOpsQuery(screen, new URLSearchParams(listKey))));
  const [form, setForm] = useState<Form>(() => formFromQuery(applied));
  const [result, setResult] = useState<AdminOrderOpsPageResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<LoadMode | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const lastUrlRef = useRef<string>(listKey);

  const [summary, setSummary] = useState<Record<string, unknown> | null>(null);
  /** 주문 목록 only: same period, processing-date basis (cancel event time / refunded_at) — never the created cohort. */
  const [procSummary, setProcSummary] = useState<{ cancel: Record<string, unknown> | null; refund: Record<string, unknown> | null } | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(true);
  useEffect(() => {
    try {
      const v = window.localStorage.getItem(SUMMARY_OPEN_KEY);
      if (v === "0") setSummaryOpen(false);
    } catch {
      /* storage unavailable — default open */
    }
  }, []);
  const toggleSummary = () =>
    setSummaryOpen((o) => {
      try {
        window.localStorage.setItem(SUMMARY_OPEN_KEY, o ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !o;
    });

  const statusLabel = useCallback(
    (s: string) => {
      const key = ADMIN_STORE_ORDER_STATUS_LABEL_KEYS[s as StoreOrderStatus];
      // 재감사 D-7: 모르는 상태값은 영어 원문 대신 「알 수 없는 상태」
      return key ? t(key) : s ? t("admin_delivery_orders_unknown_status") : "—";
    },
    [t]
  );

  const errorText = useCallback(
    (code: string) => {
      if (code === "forbidden") return t("admin_store_orders_you_do_not_have_permission");
      if (code === "network_error") return t("admin_store_orders_network_error");
      if (code === "rpc_missing")
        return t("admin_store_orders_feature_not_ready_yet_contact");
      if (code === "load_failed") return t("admin_store_orders_failed_load");
      return t("admin_store_orders_failed_load_detail", { detail: adminOperatorErrorMessage(code, ko) });
    },
    [ko, t]
  );

  // 최종 감사 C-13: 늦게 온 요약 응답이 새 조건의 요약을 덮지 않게 — 앞 요청 취소 + 순서 번호.
  const summaryAbortRef = useRef<AbortController | null>(null);
  const summarySeqRef = useRef(0);
  useEffect(() => () => summaryAbortRef.current?.abort(), []);

  const loadSummary = useCallback(
    async (q: AdminOrderOpsQuery) => {
      if (!cfg.summaryScope) return;
      summaryAbortRef.current?.abort();
      const ac = new AbortController();
      summaryAbortRef.current = ac;
      const seq = ++summarySeqRef.current;
      const current = () => seq === summarySeqRef.current && !ac.signal.aborted;
      setSummaryLoading(true);
      setSummaryError(null);
      const p = new URLSearchParams({ scope: cfg.summaryScope });
      if (q.period !== "all") p.set("period", q.period);
      if (q.period === "custom") {
        if (q.fromDay) p.set("from", q.fromDay);
        if (q.toDay) p.set("to", q.toDay);
      }
      if (q.storeId) p.set("store_id", q.storeId);
      const fetchScope = async (scope: string) => {
        p.set("scope", scope);
        const res = await fetch(`/api/admin/store-orders/ops/summary?${p.toString()}`, {
          credentials: "include",
          cache: "no-store",
          signal: ac.signal,
        });
        const j = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; summary?: Record<string, unknown> };
        if (res.status === 401 || res.status === 403) throw new Error("forbidden");
        if (!res.ok || j.ok !== true) throw new Error(typeof j.error === "string" ? j.error : "load_failed");
        return j.summary ?? null;
      };
      try {
        if (cfg.summaryScope === "orders") {
          // 최종 감사 C-5: 요약 3종을 요청 1번으로 (서버가 DB 함수 없으면 3번 호출로 돌아간다).
          const all = (await fetchScope("all")) as { orders?: Record<string, unknown>; cancel?: Record<string, unknown>; refund?: Record<string, unknown> } | null;
          if (!current()) return;
          setSummary(all?.orders ?? null);
          setProcSummary({ cancel: all?.cancel ?? null, refund: all?.refund ?? null });
        } else {
          const one = await fetchScope(cfg.summaryScope);
          if (!current()) return;
          setSummary(one);
        }
      } catch (e) {
        if (!current()) return;
        const msg = e instanceof Error ? e.message : "network_error";
        setSummaryError(errorText(msg === "Failed to fetch" ? "network_error" : msg));
      } finally {
        if (current()) setSummaryLoading(false);
      }
    },
    [cfg.summaryScope, errorText]
  );

  const load = useCallback(
    async (qIn: AdminOrderOpsQuery, mode: LoadMode) => {
      const q = withFixed(qIn);
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      setBusy(mode);
      setError(null);

      // The URL carries the list state (fixed filters stay implicit on by-store / by-buyer pages).
      const urlParams = adminOrderOpsQueryToParams({ ...q, storeId: fixed?.storeId ? null : q.storeId, buyerUserId: fixed?.buyerUserId ? null : q.buyerUserId });
      if (q.page > 1) urlParams.set("page", String(q.page));
      if (q.pageSize !== ADMIN_ORDER_OPS_PAGE_SIZE) urlParams.set("page_size", String(q.pageSize));
      const urlQs = urlParams.toString();
      if (urlQs !== lastUrlRef.current) {
        lastUrlRef.current = urlQs;
        // Keep the modal params if a detail is open.
        const keep = new URLSearchParams(urlQs);
        const order = searchParams.get("order");
        if (order) keep.set("order", order);
        const section = searchParams.get("section");
        if (section) keep.set("section", section);
        const full = keep.toString();
        router.replace(full ? `${pathname}?${full}` : pathname, { scroll: false });
      }
      if (mode !== "page") void loadSummary(q);

      try {
        const qs = adminOrderOpsQueryToParams(q, { includePaging: true });
        qs.set("screen", screen);
        const res = await fetch(`/api/admin/store-orders/ops?${qs.toString()}`, { credentials: "include", cache: "no-store", signal: ac.signal });
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string } & Partial<AdminOrderOpsPageResult>;
        if (ac.signal.aborted) return;
        if (res.status === 401 || res.status === 403) throw new Error("forbidden");
        if (!res.ok || json.ok !== true) throw new Error(typeof json.error === "string" ? json.error : "load_failed");
        const next = json as AdminOrderOpsPageResult;
        const pages = Math.max(1, Math.ceil(next.total / next.pageSize));
        if (next.rows.length === 0 && next.total > 0 && q.page > pages) {
          void load({ ...q, page: pages, asOf: next.asOf }, mode);
          return;
        }
        setApplied({ ...q, asOf: next.asOf });
        setResult(next);
      } catch (err) {
        if (ac.signal.aborted) return;
        const msg = err instanceof Error ? err.message : "network_error";
        setError(msg === "Failed to fetch" ? "network_error" : msg);
      } finally {
        if (abortRef.current === ac) {
          abortRef.current = null;
          setBusy(null);
        }
      }
    },
    [fixed?.buyerUserId, fixed?.storeId, loadSummary, pathname, router, screen, searchParams, withFixed]
  );

  // First load + external URL changes (links into this screen while it is open). Modal params excluded.
  useEffect(() => {
    if (result !== null && listKey === lastUrlRef.current) return;
    lastUrlRef.current = listKey;
    const q = withFixed(parseAdminOrderOpsQuery(screen, new URLSearchParams(listKey)));
    setApplied(q);
    setForm(formFromQuery(q));
    void load(q, "query");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-run only when the list URL changes
  }, [listKey]);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Scroll position per list URL (return from another screen / the full detail page).
  const scrollKey = `${pathname}?${listKey}`;
  const restoredRef = useRef<string | null>(null);
  useEffect(() => {
    if (!result || restoredRef.current === scrollKey) return;
    restoredRef.current = scrollKey;
    try {
      const y = Number(window.sessionStorage.getItem(SCROLL_KEY(scrollKey)));
      if (Number.isFinite(y) && y > 0) requestAnimationFrame(() => window.scrollTo({ top: y }));
    } catch {
      /* storage unavailable */
    }
  }, [result, scrollKey]);
  useEffect(() => {
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        try {
          window.sessionStorage.setItem(SCROLL_KEY(scrollKey), String(window.scrollY));
        } catch {
          /* ignore */
        }
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
    };
  }, [scrollKey]);

  const onSearch = () => void load(applyForm(applied, form), "query");
  /** 필터 바 「상태」 = 즉시 적용 (표준 — 나머지 입력은 「조회」 때 적용). */
  const onOrderStatus = (v: string) => {
    const next = { ...form, orderStatus: v as Form["orderStatus"] };
    setForm(next);
    void load(applyForm(applied, next), "query");
  };
  const onRefresh = () => void load({ ...applied, asOf: null }, "refresh");
  const onTab = (tab: string, extra?: Partial<AdminOrderOpsQuery>) => {
    // Tabs / summary cards change applied filters directly — keep the form in step so a later 조회
    // never re-applies a status / mismatch filter the tab just cleared.
    if (extra && ("orderStatus" in extra || "mismatchOnly" in extra)) {
      setForm((f) => ({
        ...f,
        ...("orderStatus" in extra ? { orderStatus: extra.orderStatus ?? "" } : {}),
        ...("mismatchOnly" in extra ? { mismatchOnly: extra.mismatchOnly === true } : {}),
      }));
    }
    void load({ ...applied, tab, page: 1, asOf: null, ...extra }, "query");
  };
  const onPage = (page: number) => void load({ ...applied, page }, "page");
  const onPageSize = (pageSize: AdminListPageSize) => void load({ ...applied, pageSize, page: 1 }, "page");
  const onReset = () => {
    const cleared = withFixed(parseAdminOrderOpsQuery(screen, new URLSearchParams()));
    setForm(formFromQuery(cleared));
    void load(cleared, "query");
  };
  const clearDeepLink = (key: "storeId" | "orderId" | "buyerUserId") =>
    void load({ ...applied, [key]: null, page: 1, asOf: null }, "query");

  // Row changed in the modal (admin action) → re-read the same page.
  const onModalChanged = useCallback(() => void load({ ...applied, asOf: null }, "refresh"), [applied, load]);

  const rows = result?.rows ?? [];
  const loadingAny = busy !== null;
  const tab = adminOrderOpsTab(applied);
  const periodLabel = ko ? ADMIN_ORDER_OPS_PERIOD_LABEL[applied.period].ko : ADMIN_ORDER_OPS_PERIOD_LABEL[applied.period].en;
  const periodParams = useMemo(() => {
    const p = new URLSearchParams();
    if (applied.period !== "all") p.set("period", applied.period);
    if (applied.period === "custom") {
      if (applied.fromDay) p.set("from", applied.fromDay);
      if (applied.toDay) p.set("to", applied.toDay);
    }
    return p;
  }, [applied.fromDay, applied.period, applied.toDay]);
  const linkWith = (path: string, extra: Record<string, string>) => {
    const p = new URLSearchParams(periodParams);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return `${path}?${p.toString()}`;
  };

  const exportHref = useMemo(() => {
    const p = adminOrderOpsQueryToParams(applied);
    p.set("view", "ops");
    p.set("screen", screen);
    if (applied.asOf) p.set("as_of", applied.asOf);
    p.set("lang", lang);
    return `/api/admin/store-orders/export?${p.toString()}`;
  }, [applied, screen, lang]);

  // 최종 감사 M-2: 먼저 받아 성공을 확인한 뒤 저장 — 오류 응답을 .csv 로 저장하지 않는다.
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const onExport = useCallback(async () => {
    setExportBusy(true);
    setExportError(null);
    try {
      const res = await fetch(exportHref, { credentials: "include", cache: "no-store" });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        const code = res.status === 401 || res.status === 403 ? "forbidden" : typeof j.error === "string" ? j.error : "load_failed";
        setExportError(errorText(code));
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") ?? "";
      const name = /filename="([^"]+)"/.exec(cd)?.[1] ?? "store-orders.csv";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (res.headers.get("X-Export-Truncated") === "1") setExportError(t("admin_dfa_export_truncated_notice"));
    } catch {
      setExportError(errorText("network_error"));
    } finally {
      setExportBusy(false);
    }
  }, [errorText, exportHref, t]);

  const cards = useMemo<OpsSummaryCard[]>(() => {
    const s = summary as Record<string, Record<string, number | string | null> | number | string> | null;
    const blk = (k: string) => (s && typeof s[k] === "object" && s[k] ? (s[k] as Record<string, number | string | null>) : null);
    const n = (b: Record<string, number | string | null> | null, k: string) => (b && b[k] != null ? Number(b[k]) : null);
    if (cfg.summaryScope === "orders") {
      const fee = blk("commission");
      const proc = (scope: "cancel" | "refund", k: string) => {
        const src = procSummary?.[scope] as Record<string, unknown> | null | undefined;
        const b = src && typeof src[k] === "object" && src[k] ? (src[k] as Record<string, number | string | null>) : null;
        return b;
      };
      const cohort = t("admin_store_orders_orders_created_created_date_current", { periodLabel });
      const work = t("admin_store_orders_requests_processing_request_processing_date", { periodLabel });
      const cPending = proc("cancel", "pending");
      const cDone = proc("cancel", "done");
      const rPending = proc("refund", "pending");
      const rDone = proc("refund", "done");
      return [
        { group: cohort, key: "all", label: t("admin_store_orders_created"), count: n(blk("all"), "count"), amount: n(blk("all"), "order_amount"), amountLabel: t("admin_store_orders_order_2"), secondary: blk("all") ? `${t("admin_store_orders_paid")} ${formatMoneyPhp(n(blk("all"), "paid") ?? 0)}` : null, basis: "created", onClick: () => onTab("all", { orderStatus: null, mismatchOnly: false }), active: tab.key === "all" && !applied.orderStatus && !applied.mismatchOnly },
        { group: cohort, key: "in_progress", label: t("admin_store_orders_progress"), count: n(blk("in_progress"), "count"), amount: n(blk("in_progress"), "order_amount"), amountLabel: t("admin_store_orders_order_2"), basis: "created", onClick: () => onTab("in_progress", { orderStatus: null }), active: tab.key === "in_progress" },
        { group: cohort, key: "completed", label: t("admin_store_orders_completed"), count: n(blk("completed"), "count"), amount: n(blk("completed"), "order_amount"), amountLabel: t("admin_store_orders_order_2"), secondary: blk("completed") ? `${t("admin_store_orders_paid")} ${formatMoneyPhp(n(blk("completed"), "paid") ?? 0)}` : null, basis: "created", onClick: () => onTab("completed", { orderStatus: null }), active: tab.key === "completed" },
        { group: cohort, key: "cancel_requested", label: t("admin_store_orders_now_cancel_requested"), count: n(blk("cancel_requested"), "count"), amount: n(blk("cancel_requested"), "paid"), amountLabel: t("admin_store_orders_paid_2"), basis: "created", onClick: () => onTab("cancel", { orderStatus: "cancel_requested" }), active: applied.orderStatus === "cancel_requested" },
        { group: cohort, key: "cancelled", label: t("admin_store_orders_now_cancelled"), count: n(blk("cancelled"), "count"), amount: n(blk("cancelled"), "paid"), amountLabel: t("admin_store_orders_paid_2"), basis: "created", onClick: () => onTab("cancel", { orderStatus: "cancelled" }), active: applied.orderStatus === "cancelled" },
        { group: cohort, key: "refund_requested", label: t("admin_store_orders_now_refund_requested"), count: n(blk("refund_requested"), "count"), amount: n(blk("refund_requested"), "paid"), amountLabel: t("admin_store_orders_paid_2"), basis: "created", onClick: () => onTab("refund", { orderStatus: "refund_requested" }), active: applied.orderStatus === "refund_requested" },
        { group: cohort, key: "refunded", label: t("admin_store_orders_now_refunded"), count: n(blk("refunded"), "count"), amount: n(blk("refunded"), "paid"), amountLabel: t("admin_store_orders_refunded"), basis: "created", onClick: () => onTab("refund", { orderStatus: "refunded" }), active: applied.orderStatus === "refunded" },
        { group: cohort, key: "commission", label: t("admin_store_orders_commission"), count: n(fee, "count"), amount: n(fee, "base_php"), amountLabel: t("admin_store_orders_base"), secondary: fee ? `${t("admin_store_orders_fee")} ${formatFinanceAmount({ wallet: "CASH", amount: n(fee, "fee_minor") ?? 0, isMinor: true })} · ${t("admin_fin_cons_order_time_basis")}` : t("admin_fin_cons_order_time_basis"), basis: "created", href: adminOrderOpsSettlementsHref(applied) },
        { group: cohort, key: "mismatch", label: t("admin_store_orders_amount_mismatch"), count: s && s.mismatch != null ? Number(s.mismatch) : null, basis: "created", tone: "danger", onClick: () => onTab("all", { mismatchOnly: true, orderStatus: null }), active: applied.mismatchOnly },
        { group: work, key: "cancel_pending", label: t("admin_store_orders_cancel_requests_waiting"), count: n(cPending, "count"), amount: n(cPending, "paid"), amountLabel: t("admin_store_orders_paid_2"), basis: "cancel_requested", tone: "warning", href: linkWith(ADMIN_ORDER_OPS_PATH.cancellations, { tab: "pending" }) },
        { group: work, key: "cancel_done", label: t("admin_store_orders_cancelled_processed"), count: n(cDone, "count"), amount: n(cDone, "paid"), amountLabel: t("admin_store_orders_paid_2"), basis: "cancelled", href: linkWith(ADMIN_ORDER_OPS_PATH.cancellations, { tab: "done" }) },
        { group: work, key: "refund_pending", label: t("admin_store_orders_refund_requests_waiting"), count: n(rPending, "count"), amount: n(rPending, "paid"), amountLabel: t("admin_store_orders_paid_2"), basis: "refund_requested", tone: "warning", href: linkWith(ADMIN_ORDER_OPS_PATH.refunds, { tab: "pending" }) },
        { group: work, key: "refund_done", label: t("admin_store_orders_refunded_processed"), count: n(rDone, "count"), amount: n(rDone, "paid"), amountLabel: t("admin_store_orders_refunded"), basis: "refunded", href: linkWith(ADMIN_ORDER_OPS_PATH.refunds, { tab: "done" }) },
      ];
    }
    if (cfg.summaryScope === "cancel" || cfg.summaryScope === "refund") {
      const pending = blk("pending");
      const done = blk("done");
      const isCancel = cfg.summaryScope === "cancel";
      const out: OpsSummaryCard[] = [
        { key: "pending", label: t("admin_store_orders_awaiting_store"), count: n(pending, "count"), amount: n(pending, "paid"), amountLabel: t("admin_store_orders_paid_2"), secondary: pending?.oldest_at ? `${t("admin_store_orders_oldest")} ${elapsedSince(String(pending.oldest_at), ko)}` : null, basis: isCancel ? "cancel_requested" : "refund_requested", tone: "warning", onClick: () => onTab("pending"), active: tab.key === "pending" },
        { key: "done", label: isCancel ? (t("admin_store_orders_cancelled_2")) : t("order_stage_refunded"), count: n(done, "count"), amount: n(done, "paid"), amountLabel: isCancel ? (t("admin_store_orders_paid_2")) : t("admin_store_orders_refunded"), secondary: !isCancel && done ? `${t("admin_store_orders_gift_reversed")} ${t("admin_count_items", { n: n(done, "gift_reversed") ?? 0 })}` : null, basis: isCancel ? "cancelled" : "refunded", onClick: () => onTab("done"), active: tab.key === "done" },
      ];
      if (!isCancel) {
        out.push({ key: "commission_review", label: t("admin_store_orders_commission_review"), count: s && s.commission_review != null ? Number(s.commission_review) : null, basis: "current", href: "/admin/store-settlements?state=review_required" });
      }
      return out;
    }
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onTab/linkWith read `applied`, listed
  }, [summary, procSummary, cfg.summaryScope, ko, applied, tab.key, periodParams, periodLabel]);

  const deepLinks: { key: "storeId" | "orderId" | "buyerUserId"; label: string }[] = [];
  if (applied.storeId && !fixed?.storeId) {
    const name = rows.find((r) => r.store_id === applied.storeId)?.store_name;
    deepLinks.push({ key: "storeId", label: t("admin_store_orders_deeplink_store", { name: name || t("admin_store_orders_deeplink_store_selected") }) });
  }
  if (applied.orderId) {
    const no = rows.find((r) => r.id === applied.orderId)?.order_no;
    deepLinks.push({ key: "orderId", label: t("admin_store_orders_deeplink_order", { no: no || t("admin_store_orders_deeplink_order_selected") }) });
  }
  if (applied.buyerUserId && !fixed?.buyerUserId) {
    const b = rows.find((r) => r.buyer_user_id === applied.buyerUserId)?.buyer_label;
    deepLinks.push({ key: "buyerUserId", label: t("admin_store_orders_deeplink_buyer", { name: b || t("admin_store_orders_deeplink_buyer_selected") }) });
  }

  const fixedLabel = fixed?.storeId
    ? `${t("common_store")}: ${rows.find((r) => r.store_id === fixed.storeId)?.store_name || fixed.label || fixed.storeId}`
    : fixed?.buyerUserId
      ? `${t("admin_store_orders_buyer")}: ${rows.find((r) => r.buyer_user_id === fixed.buyerUserId)?.buyer_label || fixed.label || fixed.buyerUserId}`
      : null;

  const open = (r: AdminOrderOpsRow) => modal.openOrder(r.id, cfg.section);
  const pay = (r: AdminOrderOpsRow) => ADMIN_STORE_ORDERS_PAYMENT_LABEL[r.payment_status as AdminStoreOrdersPaymentStatus]?.[lang] ??
    (r.payment_status ? t("admin_delivery_orders_unknown_status") : "—");
  const method = (r: AdminOrderOpsRow) =>
    r.buyer_payment_method ? formatBuyerPaymentDisplay(r.buyer_payment_method, null, lang) : t("admin_store_orders_not_recorded");
  const fulfill = (r: AdminOrderOpsRow) =>
    ADMIN_STORE_ORDERS_FULFILLMENT_LABEL[r.fulfillment_type as AdminStoreOrdersFulfillment]?.[lang] ??
    (r.fulfillment_type ? t("admin_delivery_orders_unknown_status") : "—");
  const role = (v: string | null) => {
    const k = toRequester(v);
    return ko ? ADMIN_ORDER_REQUESTER_LABEL[k].ko : ADMIN_ORDER_REQUESTER_LABEL[k].en;
  };
  const OrderNo = ({ r }: { r: AdminOrderOpsRow }) => (
    <AdminActionButton variant="ghost" size="sm" onClick={() => open(r)} className="!h-auto !px-0 font-mono font-medium" data-open-order={r.order_no}>
      {r.order_no}
    </AdminActionButton>
  );

  const header = (labels: string[]) => (
    <thead className="border-b border-sam-border bg-sam-app text-sam-muted">
      <tr>
        {labels.map((l, i) => (
          <th key={i} className="whitespace-nowrap px-3 py-2 font-medium">
            {l}
          </th>
        ))}
      </tr>
    </thead>
  );

  const td = "px-3 py-2.5";

  const renderTable = () => {
    if (screen === "list") {
      return (
        <AdminManagementTableViewport className={`${busy ? "opacity-70" : ""}`} aria-busy={busy !== null}>
        <table className="w-full min-w-[1240px] text-left sam-text-helper">
          {header([
            t("admin_store_orders_order_no"),
            t("admin_store_orders_ordered"),
            t("common_store"),
            t("admin_store_orders_buyer"),
            t("admin_store_orders_items"),
            t("admin_store_orders_type"),
            t("admin_store_orders_order_paid"),
            t("admin_store_orders_payment"),
            t("admin_store_orders_status_2"),
            t("admin_store_orders_commission_2"),
            t("admin_store_orders_completed_2"),
            "",
          ])}
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-sam-border-soft align-top last:border-b-0 hover:bg-sam-app" data-order-row={r.order_no}>
                <td className={`whitespace-nowrap ${td}`}>
                  <OrderNo r={r} />
                </td>
                <td className={`whitespace-nowrap tabular-nums text-sam-muted ${td}`}>{formatManilaDateTime(r.created_at)}</td>
                <td className={`max-w-[160px] truncate text-sam-fg ${td}`} title={r.store_name}>
                  {r.store_name || "—"}
                </td>
                <td className={`max-w-[120px] truncate text-sam-fg ${td}`} title={r.buyer_label}>
                  {r.buyer_label || "—"}
                </td>
                <td className={`max-w-[200px] text-sam-fg ${td}`}>
                  <span className="line-clamp-2" title={r.first_title ?? ""}>
                    {representativeItemLabel(r.first_title, r.line_count, ko)}
                  </span>
                </td>
                <td className={`whitespace-nowrap text-sam-fg ${td}`}>{fulfill(r)}</td>
                <td className={`whitespace-nowrap text-right tabular-nums ${td}`}>
                  <div className="font-medium text-sam-fg">{formatMoneyPhp(r.total_amount)}</div>
                  <div className="sam-text-xxs text-sam-muted">
                    {t("admin_store_orders_paid_3")}
                    {formatMoneyPhp(r.payment_amount)}
                  </div>
                </td>
                <td className={td}>
                  <div className="whitespace-nowrap text-sam-fg">{method(r)}</div>
                  <div className="whitespace-nowrap sam-text-xxs text-sam-muted">{pay(r)}</div>
                </td>
                <td className={td}>
                  <div className="flex flex-col items-start gap-1">
                    <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 sam-text-xxs font-semibold ${adminStoreOrderStatusChipClass(r.order_status)}`}>
                      {statusLabel(r.order_status)}
                    </span>
                    {r.order_status === "cancel_requested" || r.order_status === "refund_requested" ? (
                      <Link
                        href={`${r.order_status === "cancel_requested" ? ADMIN_ORDER_OPS_PATH.cancellations : ADMIN_ORDER_OPS_PATH.refunds}?tab=pending&q=${encodeURIComponent(r.order_no)}`}
                        className="whitespace-nowrap rounded-full bg-sam-warning-soft px-2 py-0.5 sam-text-xxs font-semibold text-sam-warning underline"
                      >
                        {t("admin_store_orders_awaiting_store_2")}
                      </Link>
                    ) : null}
                    {r.needs_admin_attention && !["completed", "cancelled", "refunded", "cancel_requested", "refund_requested"].includes(r.order_status) ? (
                      <Link href={`${ADMIN_ORDER_OPS_PATH.exceptions}?order=${r.id}&section=admin`} className="whitespace-nowrap rounded-full bg-sam-danger-soft px-2 py-0.5 sam-text-xxs font-semibold text-sam-danger underline">
                        {t("admin_store_orders_exception_2")}
                      </Link>
                    ) : null}
                    {r.money_mismatch ? (
                      <AdminActionButton
                        variant="quiet"
                        size="sm"
                        onClick={() => modal.openOrder(r.id, "payment")}
                        className="!h-auto !px-0"
                      >
                        {/* 금액 불일치 = 상태 배지(결제 상세 열기) — 변경 동작이 아니라 표준 배지로 그린다 */}
                        <AdminToneBadge tone="danger">{t("admin_store_orders_amount_mismatch_2")}</AdminToneBadge>
                      </AdminActionButton>
                    ) : null}
                    {r.sla_warning_level ? <span className="sam-text-xxs text-sam-warning">{t("admin_store_orders_delayed")}</span> : null}
                  </div>
                </td>
                <td className={td}>
                  {r.commission_state ? <CommissionStateChip state={r.commission_state} lang={lang} /> : <span className="sam-text-xxs text-sam-muted">{t("admin_store_orders_not_charged")}</span>}
                </td>
                <td className={`whitespace-nowrap tabular-nums text-sam-muted ${td}`}>{r.completed_at ? formatManilaDateTime(r.completed_at) : "—"}</td>
                <td className={td}>
                  <AdminActionButton variant="ghost" size="sm" onClick={() => open(r)}>
                    {adminCta("detail", ko)}
                  </AdminActionButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </AdminManagementTableViewport>
      );
    }
    if (screen === "exceptions") {
      return (
        <AdminManagementTableViewport className={`${busy ? "opacity-70" : ""}`} aria-busy={busy !== null}>
        <table className="w-full min-w-[1040px] text-left sam-text-helper">
          {header([
            t("admin_store_orders_order_no"),
            t("common_store"),
            t("admin_store_orders_reason_3"),
            t("admin_store_orders_ordered"),
            t("admin_store_orders_age"),
            t("admin_store_orders_status_2"),
            t("admin_store_orders_delivery"),
            t("admin_store_orders_paid_2"),
            "",
          ])}
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-sam-border-soft align-top last:border-b-0 hover:bg-sam-app" data-order-row={r.order_no}>
                <td className={`whitespace-nowrap ${td}`}>
                  <OrderNo r={r} />
                </td>
                <td className={`max-w-[160px] truncate text-sam-fg ${td}`} title={r.store_name}>
                  {r.store_name || "—"}
                </td>
                <td className={`text-sam-fg ${td}`}>{adminOrderExceptionReason(r, ko)}</td>
                <td className={`whitespace-nowrap tabular-nums text-sam-muted ${td}`}>{formatManilaDateTime(r.created_at)}</td>
                <td className={`whitespace-nowrap tabular-nums text-sam-fg ${td}`}>{elapsedSince(r.created_at, ko)}</td>
                <td className={td}>
                  <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 sam-text-xxs font-semibold ${adminStoreOrderStatusChipClass(r.order_status)}`}>
                    {statusLabel(r.order_status)}
                  </span>
                </td>
                <td className={`whitespace-nowrap text-sam-fg ${td}`}>{r.delivery_status ? adminStatusLabel("rider_delivery", r.delivery_status, ko).label : "—"}</td>
                <td className={`whitespace-nowrap text-right tabular-nums ${td}`}>{formatMoneyPhp(r.payment_amount)}</td>
                <td className={td}>
                  <AdminActionButton variant="ghost" size="sm" onClick={() => modal.openOrder(r.id, "admin")}>
                    {t("admin_store_orders_handle")}
                  </AdminActionButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </AdminManagementTableViewport>
      );
    }
    // cancellations / refunds
    const isCancel = screen === "cancellations";
    return (
      <AdminManagementTableViewport className={`${busy ? "opacity-70" : ""}`} aria-busy={busy !== null}>
      <table className="w-full min-w-[1240px] text-left sam-text-helper">
        {header([
          t("admin_store_orders_order_no"),
          t("common_store"),
          t("admin_store_orders_requested_2"),
          t("admin_store_orders_reason_4"),
          t("admin_store_orders_requested_3"),
          t("admin_store_orders_age"),
          isCancel ? (t("admin_store_orders_paid_2")) : t("admin_store_orders_refund_amount"),
          ...(isCancel ? [] : [t("admin_store_orders_method_gift"), t("admin_store_orders_commission_2")]),
          t("admin_store_orders_decides"),
          t("admin_store_orders_result"),
          "",
        ])}
        <tbody>
          {rows.map((r) => {
            const requestedAt = isCancel ? r.cancel_requested_at : r.refund_requested_at;
            const requester = isCancel ? (r.cancel_requested_role ? role(r.cancel_requested_role) : null) : r.refund_requested_role ? role(r.refund_requested_role) : null;
            const reason = isCancel ? r.cancel_reason : r.refund_reason;
            const pending = r.order_status === (isCancel ? "cancel_requested" : "refund_requested");
            const closedAt = isCancel ? r.cancel_decided_at ?? r.cancelled_at : r.refunded_at;
            const result = pending
              ? t("admin_store_orders_awaiting_store")
              : isCancel
                ? r.cancel_request_status
                  ? (ADMIN_CANCEL_REQUEST_STATUS_LABEL[r.cancel_request_status]?.[lang] ?? r.cancel_request_status)
                  : t("admin_store_orders_direct_cancel_no_request")
                : statusLabel(r.order_status);
            return (
              <tr key={r.id} className="border-b border-sam-border-soft align-top last:border-b-0 hover:bg-sam-app" data-order-row={r.order_no}>
                <td className={`whitespace-nowrap ${td}`}>
                  <OrderNo r={r} />
                  {isCancel && r.cancel_requested_role === "owner" && pending ? (
                    <div className="mt-1 sam-text-xxs text-sam-muted">{t("admin_store_orders_store_request_legacy")}</div>
                  ) : null}
                </td>
                <td className={`max-w-[160px] truncate text-sam-fg ${td}`} title={r.store_name}>
                  {r.store_name || "—"}
                </td>
                <td className={`whitespace-nowrap text-sam-fg ${td}`}>{requester ?? (t("admin_store_orders_not_recorded_2"))}</td>
                <td className={`max-w-[220px] text-sam-fg ${td}`}>
                  <span className="line-clamp-2" title={reason ?? ""}>
                    {reason || (t("admin_store_orders_no_reason"))}
                  </span>
                </td>
                <td className={`whitespace-nowrap tabular-nums text-sam-muted ${td}`}>{requestedAt ? formatManilaDateTime(requestedAt) : "—"}</td>
                <td className={`whitespace-nowrap tabular-nums text-sam-fg ${td}`}>{pending ? elapsedSince(requestedAt ?? r.created_at, ko) : "—"}</td>
                <td className={`whitespace-nowrap text-right tabular-nums ${td}`}>{formatMoneyPhp(r.payment_amount)}</td>
                {isCancel ? null : (
                  <>
                    <td className={td}>
                      <div className="whitespace-nowrap text-sam-fg">{method(r)}</div>
                      {r.gift_amount > 0 ? (
                        <div className="whitespace-nowrap sam-text-xxs text-sam-muted">
                          {t("admin_store_orders_gift")} {formatMoneyPhp(r.gift_amount)} {r.gift_reversed ? (t("admin_store_orders_reversed_2")) : t("admin_store_orders_not_reversed")}
                        </div>
                      ) : null}
                    </td>
                    <td className={td}>
                      {r.commission_state ? <CommissionStateChip state={r.commission_state} lang={lang} /> : <span className="sam-text-xxs text-sam-muted">{t("admin_store_orders_not_charged")}</span>}
                      {r.commission_state === "review_required" ? (
                        <AdminActionLink variant="ghost" size="sm" className="mt-1" href={`/admin/store-settlements?state=review_required&order_no=${encodeURIComponent(r.order_no)}`}>
                          {t("admin_store_orders_review_commission")}
                        </AdminActionLink>
                      ) : null}
                    </td>
                  </>
                )}
                {/* 재감사 D-1: 결정한 쪽(관리자·자동 처리 포함). 아직 결정 전이면 결정할 쪽 = 매장 */}
                <td className={`whitespace-nowrap text-sam-fg ${td}`}>
                  {pending ? t("common_store") : r.decided_role ? role(r.decided_role) : "—"}
                </td>
                <td className={td}>
                  <div className="text-sam-fg">{result}</div>
                  {!pending && closedAt ? (
                    <div className="sam-text-xxs text-sam-muted">
                      {formatManilaDateTime(closedAt)}
                    </div>
                  ) : null}
                  {isCancel && storeOrderRejectReasonForDisplay(r.cancel_rejected_reason) ? (
                    <div className="sam-text-xxs text-sam-muted">
                      {t("admin_store_orders_reason_2")}: {storeOrderRejectReasonForDisplay(r.cancel_rejected_reason)}
                    </div>
                  ) : null}
                </td>
                <td className={td}>
                  <div className="flex flex-col items-start gap-1">
                    <AdminActionButton variant="ghost" size="sm" onClick={() => open(r)}>
                      {adminCta("detail", ko)}
                    </AdminActionButton>
                    <AdminActionLink variant="ghost" size="sm" href={`/admin/stores/orders/logs?q=${encodeURIComponent(r.order_no)}`}>
                      {t("admin_store_orders_history")}
                    </AdminActionLink>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      </AdminManagementTableViewport>
    );
  };

  const basisNote = cfg.summaryScope === "orders"
    ? t("admin_store_orders_manila_dates_all_time_cumulative", { periodLabel })
    : t("admin_store_orders_each_card_states_its_basis", { periodLabel });

  const emptyText =
    screen === "exceptions"
      ? t("admin_store_orders_no_exceptions_handle_regular_cancel")
      : t("admin_store_orders_no_orders_match_these_filters");

  return (
    <div className="space-y-4" data-admin-order-ops={screen}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          {/* 헤더 표준 — 제목 = 메뉴명 (R1 §0) */}
          {heading ? (
            <AdminPageHeader title={heading.title} description={ko ? cfg.descKo : cfg.descEn} />
          ) : (
            <AdminPageHeader titleKey={ADMIN_ORDER_OPS_TITLE_KEY[screen]} description={ko ? cfg.descKo : cfg.descEn} />
          )}
          {heading?.link ? (
            <p className="-mt-2 sam-text-helper">
              <Link href={heading.link.href} className="font-semibold text-signature underline" data-admin-order-ops-heading-link="1">
                {heading.link.label}
              </Link>
            </p>
          ) : fixedLabel ? (
            <p className="-mt-2 sam-text-helper font-medium text-sam-fg">{fixedLabel}</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {screen !== "exceptions" ? (
            <AdminActionButton variant="secondary" onClick={() => void onExport()} disabled={exportBusy} data-cta="csv">
              {adminCta("exportCsv", ko)}
            </AdminActionButton>
          ) : null}
          <AdminActionButton variant="secondary" onClick={onRefresh} disabled={loadingAny || !result} data-cta="refresh">
            {adminCta("refresh", ko)}
          </AdminActionButton>
        </div>
      </header>

      {exportError ? (
        <p className="rounded-ui-rect border border-sam-border-soft bg-sam-app px-3 py-2 sam-text-helper text-sam-danger" role="alert" data-export-error="1">
          {exportError}
        </p>
      ) : null}

      {screen === "exceptions" ? (
        <p className="rounded-ui-rect border border-sam-border-soft bg-sam-app px-3 py-2 sam-text-helper text-sam-muted">
          {t("admin_store_orders_regular_cancel_refund_decisions_belong")}
          <Link className="underline" href={`${ADMIN_ORDER_OPS_PATH.cancellations}?tab=pending`}>
            {t("admin_store_orders_cancellations_2")}
          </Link>
          {" · "}
          <Link className="underline" href={`${ADMIN_ORDER_OPS_PATH.refunds}?tab=pending`}>
            {t("admin_store_orders_refunds_2")}
          </Link>
        </p>
      ) : null}

      {/* The summary RPC has no buyer filter, so a by-buyer page would show every buyer's figures — not shown there. */}
      {cfg.summaryScope && !fixed?.buyerUserId ? (
        <OpsSummaryPanel
          title={t("admin_store_orders_overview")}
          basisNote={basisNote}
          cards={cards}
          open={summaryOpen}
          onToggle={toggleSummary}
          loading={summaryLoading}
          error={summaryError}
          ko={ko}
        />
      ) : null}

      {cfg.tabs.length > 1 ? (
        <AdminTabs
          ariaLabel={t("admin_store_orders_tabs")}
          syncUrl={false}
          value={tab.key}
          onChange={(id) => onTab(id, { orderStatus: null })}
          tabs={cfg.tabs.filter((tb) => !tb.hidden || tb.key === tab.key).map((tb) => {
            const count = result?.tabCounts[tb.key];
            return { id: tb.key, label: ko ? tb.ko : tb.en, count: typeof count === "number" ? count : null };
          })}
        />
      ) : null}

      <AdminFilterBar
        ko={ko}
        draft={{ q: form.q, from: "", to: "" }}
        onDraftChange={(p) => {
          if (p.q !== undefined) setForm((f) => ({ ...f, q: p.q ?? "" }));
        }}
        onSubmit={onSearch}
        onReset={onReset}
        pending={loadingAny}
        showPeriod={false}
        searchPlaceholder={t("admin_store_orders_order_no_store_buyer_e")}
        status={
          screen === "list"
            ? {
                label: t("admin_store_orders_order_status"),
                value: form.orderStatus,
                onChange: onOrderStatus,
                options: STORE_ORDER_STATUS_LIST.map((s) => ({ value: s, label: statusLabel(s) })),
              }
            : undefined
        }
      >
        <label className="flex flex-col gap-1 sam-text-xxs text-sam-muted">
          {t("admin_store_orders_payment_method")}
          <select className={OPS_INPUT} value={form.paymentMethod} onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value as Form["paymentMethod"] }))}>
            <option value="">{t("common_all")}</option>
            {ADMIN_ORDER_OPS_PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {ko ? PAYMENT_METHOD_LABEL[m].ko : PAYMENT_METHOD_LABEL[m].en}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 sam-text-xxs text-sam-muted">
          {t("admin_store_orders_payment_status")}
          <select className={OPS_INPUT} value={form.paymentStatus} onChange={(e) => setForm((f) => ({ ...f, paymentStatus: e.target.value as Form["paymentStatus"] }))}>
            <option value="">{t("common_all")}</option>
            {ADMIN_STORE_ORDERS_PAYMENT_STATUSES.map((v) => (
              <option key={v} value={v}>
                {ADMIN_STORE_ORDERS_PAYMENT_LABEL[v][lang]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 sam-text-xxs text-sam-muted">
          {t("admin_store_orders_fulfillment")}
          <select className={OPS_INPUT} value={form.fulfillment} onChange={(e) => setForm((f) => ({ ...f, fulfillment: e.target.value as Form["fulfillment"] }))}>
            <option value="">{t("common_all")}</option>
            {ADMIN_STORE_ORDERS_FULFILLMENT_TYPES.map((v) => (
              <option key={v} value={v}>
                {ADMIN_STORE_ORDERS_FULFILLMENT_LABEL[v][lang]}
              </option>
            ))}
          </select>
        </label>
        <div className="flex flex-col gap-1">
          <span className="sam-text-xxs text-sam-muted">
            {t("admin_store_orders_period_basis")}
            {ko ? ADMIN_ORDER_OPS_BASIS_LABEL[tab.basis].ko : ADMIN_ORDER_OPS_BASIS_LABEL[tab.basis].en}
          </span>
          <OpsPeriodFilter period={form.period} fromDay={form.fromDay} toDay={form.toDay} ko={ko} onChange={(next) => setForm((f) => ({ ...f, ...next }))} />
        </div>
        {screen === "list" ? (
          <label className="flex h-10 items-center gap-1.5 sam-text-helper text-sam-fg">
            <input type="checkbox" checked={form.mismatchOnly} onChange={(e) => setForm((f) => ({ ...f, mismatchOnly: e.target.checked }))} />
            {t("admin_store_orders_mismatch_only")}
          </label>
        ) : null}
      </AdminFilterBar>
      {deepLinks.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {deepLinks.map((d) => (
            <AdminChipButton key={d.key} selected onClick={() => clearDeepLink(d.key)} disabled={loadingAny} aria-label={t("admin_store_orders_clear_2", { label: d.label })}>
              {d.label} ✕
            </AdminChipButton>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 sam-text-xxs text-sam-muted">
        <span data-fetched-at={result?.fetchedAt ?? ""}>
          {result ? `${t("admin_store_orders_loaded")} ${formatManilaDateTime(result.fetchedAt)} (PHT)` : t("admin_store_orders_not_loaded_yet")}
        </span>
        <span>{t("admin_store_orders_times_philippine_time_utc_8")}</span>
      </div>

      {error ? (
        <div className="space-y-1" data-state="error">
          <AdminErrorState ko={ko} code={error} httpStatus={error === "forbidden" ? 403 : undefined} onRetry={error === "forbidden" ? undefined : onRefresh} />
          {result && error !== "forbidden" ? (
            <p className="sam-text-xxs text-sam-muted">{t("admin_store_orders_showing_previous_result")}</p>
          ) : null}
        </div>
      ) : null}

      {!result && busy ? (
        <AdminLoadingState ko={ko} />
      ) : result && rows.length === 0 ? (
        <AdminEmptyState ko={ko} message={emptyText} onReset={screen !== "exceptions" ? onReset : undefined} />
      ) : result ? (
        renderTable()
      ) : null}

      {result && rows.length > 0 ? (
        <AdminPagination
          ko={ko}
          page={applied.page}
          size={normalizeAdminListPageSize(applied.pageSize, ADMIN_ORDER_OPS_PAGE_SIZE as AdminListPageSize)}
          total={result.total}
          onPageChange={onPage}
          onSizeChange={onPageSize}
          disabled={loadingAny}
        />
      ) : null}

      <AdminOrderDetailModal orderId={modal.orderId} section={modal.section} onClose={modal.closeOrder} onChanged={onModalChanged} />
    </div>
  );
}
