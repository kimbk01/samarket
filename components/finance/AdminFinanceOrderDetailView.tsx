"use client";

import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { useCallback, useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { FinanceAdminNav } from "@/components/finance/FinanceAdminNav";
import { OrderMoneyChainView } from "@/components/finance/OrderMoneyChainView";
import { formatFinanceAmount } from "@/lib/finance/presentation";
import type { OrderMoneyChain } from "@/lib/finance/order-money-chain/types";
import { parseFinanceFilters } from "@/lib/finance/routes";
import Link from "next/link";
import { useCanOpenAdminRoute } from "@/components/admin/access/use-admin-route-access";

export function AdminFinanceOrderDetailView() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const params = useParams();
  const sp = useSearchParams();
  const orderId = decodeURIComponent(String(params?.orderId ?? "").trim());
  const filters = parseFinanceFilters(new URLSearchParams(sp.toString()));
  /** 어드민 감사 5단계 G10 — 주문 상세 링크는 주문 화면을 열 수 있는 관리자에게만 */
  const canOpenOrder = useCanOpenAdminRoute("/admin/stores/orders");
  const [chain, setChain] = useState<OrderMoneyChain | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!orderId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/finance/order-money-chain?orderId=${encodeURIComponent(orderId)}`,
        { credentials: "include", cache: "no-store" }
      );
      const json = (await res.json()) as { ok?: boolean; chain?: OrderMoneyChain; error?: string };
      if (!res.ok || !json.ok || !json.chain) {
        setError(json.error || "not_found");
        setChain(null);
        return;
      }
      setChain(json.chain);
    } catch {
      setError("network");
    } finally {
      setLoading(false);
    }
  }, [orderId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4" data-admin-finance-order="1">
      <FinanceAdminNav ko={ko} />
      {canOpenOrder && orderId ? (
        <Link
          href={`/admin/stores/orders/${encodeURIComponent(orderId)}`}
          className="inline-flex sam-text-helper font-semibold text-signature underline underline-offset-2"
          data-admin-finance-order-detail-link="1"
        >
          {t("admin_s5a_finance_open_order_detail")}
        </Link>
      ) : null}
      {loading ? <AdminLoadingState ko={ko} /> : null}
      {error ? (
        <div className="space-y-2">
          <p className="sam-text-helper text-sam-muted">{t("admin_finance_could_not_load_order_finance")}</p>
          <AdminErrorState ko={ko} code={error} onRetry={() => void load()} />
        </div>
      ) : null}
      {chain ? (
        <OrderMoneyChainView
          ko={ko}
          chain={chain}
          filters={filters}
          legacyReferenceText={
            chain.financial.legacyReference
              ? t("admin_fin_cons_legacy_reference", {
                  rate:
                    chain.financial.legacyReference.feeRatePercent != null
                      ? `${chain.financial.legacyReference.feeRatePercent}%`
                      : "—",
                  fee: formatFinanceAmount({ wallet: "CASH", amount: chain.financial.legacyReference.feeMinor, isMinor: true }),
                })
              : null
          }
        />
      ) : null}
    </div>
  );
}
