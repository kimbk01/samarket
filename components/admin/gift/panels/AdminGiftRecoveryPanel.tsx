"use client";

import { formatFinanceAmount } from "@/lib/finance/presentation";
import { AdminEmptyState, AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import {
  r5DeliveryStatusLabel,
  GIFT_RECOVERY_STATUS_NAMESPACE,
} from "@/lib/admin/status-labels/r5-delivery-status-labels";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { formatAdminPhp } from "@/lib/admin/ui-standard/admin-format";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { buildAdminGiftOpsHref } from "@/lib/gift-certificate/admin-gift-ops-tabs";
import { Sam } from "@/lib/ui/css-vars";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { AdminGiftListSearch } from "@/components/admin/gift/panels/AdminGiftListSearch";
import { buildAdminGiftListQuery } from "@/lib/gift-certificate/admin-gift-list-page";
import type { AdminListPageSize } from "@/lib/admin/list-query/admin-list-query";
import { AdminManagementTableViewport } from "@/components/admin/management/AdminManagementTableViewport";

type Obligation = {
  id: string;
  storeId: string;
  storeName: string;
  redemptionId: string | null;
  publicGiftNumber: string | null;
  orderId: string | null;
  linkage: "REDEMPTION" | "POOL_LEVEL";
  amountOriginal: number;
  amountRemaining: number;
  recoveredAmount: number;
  status: string;
  storeCashBalance: number;
  createdAt: string;
  clearedAt: string | null;
};

function dt(v: string | null): string {
  if (!v) return "—";
  try {
    return formatAdminManilaDateTime(v);
  } catch {
    return v;
  }
}

export function AdminGiftRecoveryPanel({ id }: { id: string }) {
  const { t, safeT, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const [rows, setRows] = useState<Obligation[]>([]);
  const [state, setState] = useState<"loading" | "error" | "empty" | "data">("loading");
  const [loadErr, setLoadErr] = useState<{ code: string; status?: number } | null>(null);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<AdminListPageSize>(20);
  const [total, setTotal] = useState(0);
  const sourceLabel = (r: Obligation) =>
    r.linkage === "POOL_LEVEL" ? t("admin_gift_pool_level") : t("admin_gift_redemption");

  const load = useCallback(async () => {
    setState("loading");
    try {
      // 서버 쪽 넘김·검색 (플랫폼 감사 v3 §3-4 — 예전 100건 상한)
      const res = await fetch(`/api/admin/gift-certificates/recovery?${buildAdminGiftListQuery({ page, size, q })}`, {
        credentials: "include",
        cache: "no-store",
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        obligations?: Obligation[];
        total?: number;
      } | null;
      if (!res.ok || !json?.ok) {
        setLoadErr({ code: res.status === 403 ? "forbidden" : "load_failed", status: res.status });
        setState("error");
        return;
      }
      setLoadErr(null);
      const list = json.obligations ?? [];
      setRows(list);
      setTotal(typeof json.total === "number" ? json.total : list.length);
      setState(list.length === 0 ? "empty" : "data");
    } catch {
      setLoadErr({ code: "network_error" });
      setState("error");
    }
  }, [page, q, size]);

  useEffect(() => {
    void load();
  }, [load]);

  const selected = rows.find((r) => r.id === id) ?? null;

  return (
    <div className="space-y-4" data-admin-gift-recovery-ops="1">
      {/* DEF-35: 처리 API 는 이전 기록 전용(410) — 조회만 제공 */}
      <p className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-xs text-sam-muted">
        {t("admin_gift_historical_records_view_only_recovery_records")}
      </p>
      <AdminGiftListSearch
        ko={ko}
        value={q}
        placeholder={safeT("gift_ops_history_search_ph")}
        onSubmit={(next) => {
          setPage(1);
          setQ(next);
        }}
      />
      {state === "loading" ? <AdminLoadingState ko={ko} /> : null}
      {state === "error" ? (
        <AdminErrorState ko={ko} code={loadErr?.code ?? "load_failed"} httpStatus={loadErr?.status} onRetry={() => void load()} />
      ) : null}
      {state === "empty" ? (
        <AdminEmptyState
          ko={ko}
          message={safeT("gift_u6_recovery_empty")}
        />
      ) : null}

      {state === "data" ? (
        <>
          <AdminManagementTableViewport frame="none" className="hidden md:block">
            <table className="w-full min-w-[960px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-sam-border text-xs text-sam-muted">
                  <th className="px-2 py-2">{t("admin_store")}</th>
                  <th className="px-2 py-2">{t("admin_gift_amount")}</th>
                  <th className="px-2 py-2">{t("admin_gift_source")}</th>
                  <th className="px-2 py-2">{t("admin_gift_gift")}</th>
                  <th className="px-2 py-2">{t("admin_status")}</th>
                  <th className="px-2 py-2">{t("admin_gift_recovered")}</th>
                  <th className="px-2 py-2">{t("admin_gift_remaining")}</th>
                  <th className="px-2 py-2">{t("admin_gift_historical_converted_amount")}</th>
                  <th className="px-2 py-2">{t("admin_gift_created")}</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-sam-border/60">
                    <td className="px-2 py-2 font-semibold">{r.storeName || "—"}</td>
                    <td className="px-2 py-2 tabular-nums">{formatAdminPhp(r.amountOriginal)}</td>
                    <td className="px-2 py-2">{sourceLabel(r)}</td>
                    <td className="px-2 py-2 text-xs">
                      {r.linkage === "POOL_LEVEL" ? "—" : r.publicGiftNumber || "—"}
                    </td>
                    <td className="px-2 py-2">{r5DeliveryStatusLabel(GIFT_RECOVERY_STATUS_NAMESPACE, r.status, ko)}</td>
                    <td className="px-2 py-2 tabular-nums">{formatAdminPhp(r.recoveredAmount)}</td>
                    <td className="px-2 py-2 tabular-nums">{formatAdminPhp(r.amountRemaining)}</td>
                    <td className="px-2 py-2 tabular-nums">{formatFinanceAmount({ wallet: "CASH", amount: r.storeCashBalance })}</td>
                    <td className="px-2 py-2 text-xs">{dt(r.createdAt)}</td>
                    <td className="px-2 py-2">
                      <Link
                        href={buildAdminGiftOpsHref({ tab: "history", finance: "recovery", extra: { id: r.id } })}
                        className={`${Sam.btn.secondary} inline-flex min-h-[36px] items-center px-3 text-xs`}
                      >
                        {t("admin_gift_view")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminManagementTableViewport>
          <ul className="space-y-2 md:hidden">
            {rows.map((r) => (
              <li key={r.id} className="rounded-ui-rect border border-sam-border bg-sam-surface p-3">
                <p className="font-semibold">{r.storeName}</p>
                <p className="text-sm tabular-nums">
                  {t("admin_gift_remaining")} {formatAdminPhp(r.amountRemaining)} ·{" "}
                  {r.linkage === "POOL_LEVEL" ? sourceLabel(r) : r.publicGiftNumber}
                </p>
                <Link
                  href={buildAdminGiftOpsHref({ tab: "history", finance: "recovery", extra: { id: r.id } })}
                  className={`${Sam.btn.secondary} mt-2 flex min-h-[40px] items-center justify-center`}
                >
                  {t("admin_gift_view")}
                </Link>
              </li>
            ))}
          </ul>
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
        </>
      ) : null}

      {selected ? (
        <section className="space-y-3 rounded-ui-rect border border-sam-border bg-sam-surface p-4">
          <AdminActionButton
            variant="ghost"
            size="sm"
            className="!px-0"
            onClick={() => router.push(buildAdminGiftOpsHref({ tab: "history", finance: "recovery" }))}
          >
            ← {safeT("gift_ops_close_detail")}
          </AdminActionButton>
          <p className="font-semibold">{selected.storeName}</p>
          <p className="text-sm">
            {selected.linkage === "POOL_LEVEL"
              ? sourceLabel(selected)
              : `${t("admin_gift_gift_2")} ${selected.publicGiftNumber ?? "—"}`}{" "}
            · {r5DeliveryStatusLabel(GIFT_RECOVERY_STATUS_NAMESPACE, selected.status, ko)}
          </p>
          <p className="text-sm tabular-nums">
            {t("admin_gift_remaining")} {formatAdminPhp(selected.amountRemaining)} ·{" "}
            {t("admin_gift_historical_converted_amount")} {formatFinanceAmount({ wallet: "CASH", amount: selected.storeCashBalance })}
          </p>
          <p className="rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2 text-xs text-sam-muted">
            {t("admin_gift_historical_record_view_only")}
          </p>
          <details className="text-xs text-sam-muted">
            <summary>
              {safeT("gift_ops_technical")}
            </summary>
            <p className="break-all font-mono">{selected.id}</p>
            {selected.orderId ? <p className="break-all font-mono">{selected.orderId}</p> : null}
          </details>
        </section>
      ) : null}
    </div>
  );
}
