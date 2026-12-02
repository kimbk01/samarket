"use client";

import { formatFinanceAmount } from "@/lib/finance/presentation";
import {
  r5DeliveryStatusLabel,
  GIFT_CASH_OUT_STATUS_NAMESPACE,
  GIFT_CONVERSION_STATUS_NAMESPACE,
} from "@/lib/admin/status-labels/r5-delivery-status-labels";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import {
  buildAdminGiftOpsHref,
  type AdminGiftOpsMoneySubtab,
} from "@/lib/gift-certificate/admin-gift-ops-tabs";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminGiftListSearch } from "@/components/admin/gift/panels/AdminGiftListSearch";
import { buildAdminGiftListQuery } from "@/lib/gift-certificate/admin-gift-list-page";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";

type CashOutRow = {
  id: string;
  storeId: string;
  storeName: string;
  ownerUserId: string;
  ownerLabel?: string;
  amount: number;
  status: string;
  destinationType: string;
  accountNumber: string;
  accountName: string;
  bankName: string | null;
  createdAt: string;
  approvedAt: string | null;
  paidAt: string | null;
  availableRevenue: number;
  payoutMethod?: string | null;
  payoutReference?: string | null;
};

type ConversionRow = {
  id: string;
  storeId: string;
  storeName: string;
  ownerUserId: string;
  ownerLabel?: string;
  amount: number;
  status: string;
  createdAt: string;
  approvedAt: string | null;
  availableRevenue: number;
  storeCashBalance: number;
  openRecoveryAmount?: number;
};

const CASH_STATUSES = ["", "REQUESTED", "APPROVED", "PAID", "REJECTED", "CANCELLED"];

function dt(v: string | null | undefined): string {
  if (!v) return "—";
  try {
    return formatAdminManilaDateTime(v);
  } catch {
    return v;
  }
}

export function AdminGiftMoneyPanel({
  moneySubtab,
  id,
  status,
}: {
  moneySubtab: AdminGiftOpsMoneySubtab;
  id: string;
  status: string;
}) {
  const { safeT } = useI18n();
  const router = useRouter();
  const isExternal = moneySubtab !== "store-cash";

  return (
    <div className="space-y-4" data-admin-gift-money="1">
      <div className="rounded-ui-rect border border-sam-warning bg-sam-warning-soft p-3 text-sm text-sam-warning">
        <p className="font-semibold">
          {safeT("gift_ops_legacy_money_archive_title")}
        </p>
        <p className="mt-1">
          {safeT("gift_ops_legacy_money_archive_desc")}
        </p>
        <Link href="/admin/finance#coin-withdrawals" className="mt-2 inline-block font-semibold underline">
          {safeT("gift_ops_go_coin_withdrawal")}
        </Link>
      </div>
      {isExternal ? (
        <ExternalCashOuts id={id} status={status} routerPush={(href) => router.push(href)} />
      ) : (
        <StoreCashConversions id={id} routerPush={(href) => router.push(href)} />
      )}
    </div>
  );
}

function ExternalCashOuts({
  id,
  status,
  routerPush,
}: {
  id: string;
  status: string;
  routerPush: (href: string) => void;
}) {
  const { safeT, language } = useI18n();
  const ko = language !== "en";
  const [rows, setRows] = useState<CashOutRow[]>([]);
  const [detail, setDetail] = useState<CashOutRow | null>(null);
  const [state, setState] = useState<"loading" | "error" | "empty" | "data">("loading");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<AdminListPageSize>(20);
  const [total, setTotal] = useState(0);

  /** 서버 쪽 넘김·검색·상태 (플랫폼 감사 v3 §3-4 — 예전 100건 상한) */
  const loadList = useCallback(async () => {
    setState("loading");
    try {
      const qs = buildAdminGiftListQuery({ page, size, q, extra: { status } });
      const res = await fetch(`/api/admin/gift-certificates/cash-outs?${qs}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; cashOuts?: CashOutRow[]; total?: number };
      if (!res.ok || !json.ok) {
        setRows([]);
        setState("error");
        return;
      }
      const list = json.cashOuts ?? [];
      setRows(list);
      setTotal(typeof json.total === "number" ? json.total : list.length);
      setState(list.length === 0 ? "empty" : "data");
    } catch {
      setState("error");
    }
  }, [page, q, size, status]);

  const loadDetail = useCallback(async (requestId: string) => {
    const res = await fetch(`/api/admin/gift-certificates/cash-outs/${encodeURIComponent(requestId)}`, {
      credentials: "include",
      cache: "no-store",
    });
    const json = (await res.json()) as { ok?: boolean; cashOut?: CashOutRow };
    setDetail(json.ok && json.cashOut ? json.cashOut : null);
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (id) void loadDetail(id);
    else setDetail(null);
  }, [id, loadDetail]);

  return (
    <div className="space-y-4" data-admin-gift-cash-outs-ops="1">
      <div className="flex flex-wrap items-center gap-2">
        {CASH_STATUSES.map((s) => (
          <AdminChipButton
            key={s || "all"}
            selected={(status || "") === s}
            onClick={() =>
              routerPush(
                buildAdminGiftOpsHref({
                  tab: "history",
                  finance: "external",
                  extra: { status: s || null },
                })
              )
            }
          >
            {s ? r5DeliveryStatusLabel(GIFT_CASH_OUT_STATUS_NAMESPACE, s, ko) : safeT("gift_ops_app_status_all")}
          </AdminChipButton>
        ))}
        <AdminGiftListSearch
          ko={ko}
          value={q}
          placeholder={safeT("gift_ops_history_search_ph")}
          onSubmit={(next) => {
            setPage(1);
            setQ(next);
          }}
        />
      </div>

      {state === "loading" ? <p className="text-sm text-sam-muted">…</p> : null}
      {state === "error" ? (
        <div className="space-y-2">
          <p className="text-sm text-sam-danger">
            {safeT("gift_ops_cash_error")}
          </p>
          <AdminActionButton type="button" variant="secondary" onClick={() => void loadList()}>
            {adminCta("refresh", language !== "en")}
          </AdminActionButton>
        </div>
      ) : null}
      {state === "empty" ? (
        <p className="text-sm text-sam-muted">
          {safeT("gift_ops_cash_empty")}
        </p>
      ) : null}

      {state === "data" ? (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id} className="rounded-ui-rect border border-sam-border bg-sam-surface p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">{r.storeName || "—"}</p>
                  <p className="text-sm">{r.ownerLabel || "—"}</p>
                  <p className="text-sm tabular-nums font-semibold">{formatAdminPhp(r.amount)}</p>
                  <p className="text-xs text-sam-muted">
                    {r5DeliveryStatusLabel(GIFT_CASH_OUT_STATUS_NAMESPACE, r.status, language !== "en")} · {safeT("gift_ops_settlement_available")}{" "}
                    {formatAdminPhp(r.availableRevenue)} ·{" "}
                    {dt(r.createdAt)}
                  </p>
                  <details className="mt-1 text-xs text-sam-muted">
                    <summary>
                      {safeT("gift_ops_technical")}
                    </summary>
                    <p className="break-all font-mono">{r.id}</p>
                  </details>
                </div>
                <AdminActionButton
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    routerPush(
                      buildAdminGiftOpsHref({
                        tab: "history",
                        finance: "external",
                        extra: { id: r.id, status: status || null },
                      })
                    )
                  }
                >
                  {safeT("gift_ops_cta_review")}
                </AdminActionButton>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {state === "data" ? (
        <AdminPagination
          ko={ko}
          page={page}
          size={size}
          total={total}
          onPageChange={setPage}
          onSizeChange={(next) => {
            setSize(next);
            setPage(1);
          }}
        />
      ) : null}

      {id && detail ? (
        <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <AdminActionButton
            variant="ghost"
            size="sm"
            className="!px-0"
            onClick={() =>
              routerPush(buildAdminGiftOpsHref({ tab: "history", finance: "external", extra: { status: status || null } }))
            }
          >
            ← {safeT("gift_ops_close_detail")}
          </AdminActionButton>
          <p className="text-[16px] font-semibold tabular-nums">{formatAdminPhp(detail.amount)}</p>
          <p className="text-sm">
            {detail.storeName} · {detail.ownerLabel || "—"}
          </p>
          <p className="text-sm">{r5DeliveryStatusLabel(GIFT_CASH_OUT_STATUS_NAMESPACE, detail.status, language !== "en")}</p>
          <p className="text-sm">
            {detail.bankName ? `${detail.bankName} · ` : ""}
            {detail.accountNumber} · {detail.accountName}
          </p>
          <p className="rounded-ui-rect bg-sam-surface-muted p-3 text-sm text-sam-muted">
            {safeT("gift_ops_legacy_read_only")}
          </p>
        </section>
      ) : null}
    </div>
  );
}

function StoreCashConversions({
  id,
  routerPush,
}: {
  id: string;
  routerPush: (href: string) => void;
}) {
  const { safeT, language } = useI18n();
  const ko = language !== "en";
  const [rows, setRows] = useState<ConversionRow[]>([]);
  const [detail, setDetail] = useState<ConversionRow | null>(null);
  const [state, setState] = useState<"loading" | "error" | "empty" | "data">("loading");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<AdminListPageSize>(20);
  const [total, setTotal] = useState(0);

  const loadList = useCallback(async () => {
    setState("loading");
    try {
      // 서버 쪽 넘김·검색 (플랫폼 감사 v3 §3-4 — 예전 100건 상한)
      const res = await fetch(`/api/admin/gift-certificates/conversions?${buildAdminGiftListQuery({ page, size, q })}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json()) as { ok?: boolean; conversions?: ConversionRow[]; total?: number };
      if (!res.ok || !json.ok) {
        setState("error");
        return;
      }
      const list = json.conversions ?? [];
      setRows(list);
      setTotal(typeof json.total === "number" ? json.total : list.length);
      setState(list.length === 0 ? "empty" : "data");
    } catch {
      setState("error");
    }
  }, [page, q, size]);

  const loadDetail = useCallback(async (requestId: string) => {
    const res = await fetch(`/api/admin/gift-certificates/conversions/${encodeURIComponent(requestId)}`, {
      credentials: "include",
      cache: "no-store",
    });
    const json = (await res.json()) as { ok?: boolean; conversion?: ConversionRow };
    setDetail(json.ok && json.conversion ? json.conversion : null);
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    if (id) void loadDetail(id);
    else setDetail(null);
  }, [id, loadDetail]);

  return (
    <div className="space-y-4" data-admin-gift-conversions-ops="1">
      <AdminGiftListSearch
        ko={ko}
        value={q}
        placeholder={safeT("gift_ops_history_search_ph")}
        onSubmit={(next) => {
          setPage(1);
          setQ(next);
        }}
      />
      {state === "loading" ? <p className="text-sm text-sam-muted">…</p> : null}
      {state === "error" ? (
        <div className="space-y-2">
          <p className="text-sm text-sam-danger">
            {safeT("gift_ops_conv_error")}
          </p>
          <AdminActionButton type="button" variant="secondary" onClick={() => void loadList()}>
            {adminCta("refresh", language !== "en")}
          </AdminActionButton>
        </div>
      ) : null}
      {state === "empty" ? (
        <p className="text-sm text-sam-muted">
          {safeT("gift_ops_conv_empty")}
        </p>
      ) : null}

      {state === "data" ? (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id} className="rounded-ui-rect border border-sam-border bg-sam-surface p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{r.storeName || "—"}</p>
                  <p className="text-sm">{r.ownerLabel || "—"}</p>
                  <p className="text-sm tabular-nums font-semibold">{formatAdminPhp(r.amount)}</p>
                  <p className="text-xs text-sam-muted">
                    {r5DeliveryStatusLabel(GIFT_CONVERSION_STATUS_NAMESPACE, r.status, language !== "en")} · {safeT("gift_ops_settlement_available")}{" "}
                    {formatAdminPhp(r.availableRevenue)} · {safeT("gift_ops_store_cash")}{" "}
                    {formatFinanceAmount({ wallet: "CASH", amount: r.storeCashBalance })} · {dt(r.createdAt)}
                  </p>
                  <details className="mt-1 text-xs text-sam-muted">
                    <summary>
                      {safeT("gift_ops_technical")}
                    </summary>
                    <p className="break-all font-mono">{r.id}</p>
                  </details>
                </div>
                <AdminActionButton
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    routerPush(
                      buildAdminGiftOpsHref({
                        tab: "history",
                        finance: "store-cash",
                        extra: { id: r.id },
                      })
                    )
                  }
                >
                  {safeT("gift_ops_cta_review")}
                </AdminActionButton>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {state === "data" ? (
        <AdminPagination
          ko={ko}
          page={page}
          size={size}
          total={total}
          onPageChange={setPage}
          onSizeChange={(next) => {
            setSize(next);
            setPage(1);
          }}
        />
      ) : null}

      {id && detail ? (
        <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <AdminActionButton
            variant="ghost"
            size="sm"
            className="!px-0"
            onClick={() => routerPush(buildAdminGiftOpsHref({ tab: "history", finance: "store-cash" }))}
          >
            ← {safeT("gift_ops_close_detail")}
          </AdminActionButton>
          <p className="text-[16px] font-semibold tabular-nums">{formatAdminPhp(detail.amount)}</p>
          <p className="text-sm">
            {detail.storeName} · {detail.ownerLabel || "—"}
          </p>
          <p className="text-sm">{r5DeliveryStatusLabel(GIFT_CONVERSION_STATUS_NAMESPACE, detail.status, language !== "en")}</p>
          <p className="text-xs text-sam-muted">
            {safeT("gift_ops_settlement_available")} {formatAdminPhp(detail.availableRevenue)} · {safeT("gift_ops_store_cash")}{" "}
            {formatFinanceAmount({ wallet: "CASH", amount: detail.storeCashBalance })}
          </p>
          <p className="rounded-ui-rect bg-sam-surface-muted p-3 text-sm text-sam-muted">
            {safeT("gift_ops_legacy_read_only")}
          </p>
        </section>
      ) : null}
    </div>
  );
}
