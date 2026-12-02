"use client";

/**
 * 주문별 금액 추적 — 찾기 (DIPICK 어드민 감사 v2 주문-2 · 시안 시트 8).
 * 주문번호 또는 주문 ID 로 찾는다(정확히 일치 — `GET /api/admin/store-orders/resolve`). 매장은 이름으로 골라 좁힌다.
 * 같은 번호가 여러 매장이면 목록에서 고른다. 찾은 주문은 주문 ID 로 상세를 연다.
 */
import Link from "next/link";
import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { FinanceAdminNav } from "@/components/finance/FinanceAdminNav";
import { financeOrderHref, financeStoreHref } from "@/lib/finance/routes";
import { AdminActionButton } from "@/components/admin/ui/AdminActionButton";
import { adminCta } from "@/lib/admin/ui-standard/admin-cta";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { AdminOrderNoMatch } from "@/lib/admin/store-orders/resolve-admin-store-order-no";

type StoreHit = { id: string; store_name?: string | null };
type PickedStore = { id: string; name: string };

const INPUT = "rounded-ui-rect border border-sam-border bg-sam-app px-3 py-2";

export function AdminFinanceOrdersIndexView() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const [orderKey, setOrderKey] = useState("");
  const [store, setStore] = useState<PickedStore | null>(null);
  const [storeQuery, setStoreQuery] = useState("");
  const [storeHits, setStoreHits] = useState<StoreHit[] | null>(null);
  const [storeBusy, setStoreBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [matches, setMatches] = useState<AdminOrderNoMatch[]>([]);

  const searchStores = async () => {
    const q = storeQuery.trim();
    if (!q) return;
    setStoreBusy(true);
    try {
      // 기존 매장 목록 API 재사용 (서버 검색 · 20곳) — 매장 ID 직접 입력 없음
      const params = new URLSearchParams({ page: "1", page_size: "20", q });
      const res = await fetch(`/api/admin/stores?${params.toString()}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; stores?: StoreHit[] };
      setStoreHits(res.ok && j.ok && Array.isArray(j.stores) ? j.stores.slice(0, 20) : []);
    } catch {
      setStoreHits([]);
    } finally {
      setStoreBusy(false);
    }
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const key = orderKey.trim();
    if (!key) return;
    setBusy(true);
    setMessage(null);
    setMatches([]);
    try {
      const params = new URLSearchParams({ order_no: key });
      if (store) params.set("store_id", store.id);
      const res = await fetch(`/api/admin/store-orders/resolve?${params.toString()}`, { credentials: "include", cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as { ok?: boolean; matches?: AdminOrderNoMatch[] };
      if (!res.ok || !j.ok) {
        setMessage(t("admin_finance_could_not_load_order_finance"));
        return;
      }
      const found = Array.isArray(j.matches) ? j.matches : [];
      if (found.length === 1) {
        router.push(financeOrderHref(found[0].id, store ? { storeId: store.id } : null));
        return;
      }
      if (found.length === 0) {
        setMessage(t("admin_dv2_orders_fin_order_not_found"));
        return;
      }
      setMatches(found);
      setMessage(t("admin_dv2_orders_fin_order_ambiguous", { count: found.length }));
    } catch {
      setMessage(t("admin_finance_could_not_load_order_finance"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4" data-admin-finance-orders-index="1">
      <FinanceAdminNav ko={ko} />
      <h2 className="text-[16px] font-semibold text-sam-fg">{t("admin_finance_per_order_money_trace")}</h2>
      <form className="flex flex-wrap items-start gap-2" onSubmit={(e) => void onSubmit(e)}>
        <input
          className={`${INPUT} min-w-[16rem] flex-1`}
          placeholder={t("admin_finance_order_number_or_order_id")}
          aria-label={t("admin_finance_order_number_or_order_id")}
          value={orderKey}
          onChange={(e) => setOrderKey(e.target.value)}
        />
        <AdminActionButton type="submit" variant="primary" disabled={busy || !orderKey.trim()}>
          {adminCta("search", ko)}
        </AdminActionButton>
      </form>

      {/* 매장 이름 — 검색해서 고른다 (옛 「매장 ID (선택)」 입력칸 대체) */}
      <div className="space-y-2" data-admin-finance-orders-store="1">
        <p className="sam-text-helper font-medium text-sam-fg">{t("admin_dv2_orders_fin_store_name")}</p>
        {store ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 sam-text-helper text-sam-fg">
              {store.name}
            </span>
            <AdminActionButton
              variant="secondary"
              size="sm"
              onClick={() => {
                setStore(null);
                setMatches([]);
                setMessage(null);
              }}
            >
              {t("admin_dv2_orders_fin_store_clear")}
            </AdminActionButton>
            <a href={financeStoreHref(store.id)} className="font-semibold text-signature hover:underline">
              {t("finance_store_finance_cta")}
            </a>
          </div>
        ) : (
          <div className="flex flex-wrap items-start gap-2">
            <input
              className={`${INPUT} min-w-[12rem]`}
              placeholder={t("admin_dv2_orders_fin_store_search_placeholder")}
              aria-label={t("admin_dv2_orders_fin_store_name")}
              value={storeQuery}
              onChange={(e) => setStoreQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void searchStores();
                }
              }}
            />
            <AdminActionButton variant="secondary" onClick={() => void searchStores()} disabled={storeBusy || !storeQuery.trim()}>
              {adminCta("search", ko)}
            </AdminActionButton>
          </div>
        )}
        {!store && storeHits ? (
          storeHits.length === 0 ? (
            <p className="sam-text-helper text-sam-muted">{t("admin_dv2_orders_fin_store_search_empty")}</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {storeHits.map((h) => (
                <li key={h.id}>
                  <AdminActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setStore({ id: h.id, name: String(h.store_name ?? "").trim() || formatAdminShortId(h.id) });
                      setStoreHits(null);
                      setStoreQuery("");
                      setMatches([]);
                      setMessage(null);
                    }}
                  >
                    {String(h.store_name ?? "").trim() || formatAdminShortId(h.id)}
                  </AdminActionButton>
                </li>
              ))}
            </ul>
          )
        ) : null}
        <p className="sam-text-helper text-sam-muted">{t("admin_dv2_orders_fin_store_hint")}</p>
      </div>

      {message ? (
        <p className="rounded-ui-rect border border-sam-warning/30 bg-sam-warning-soft px-3 py-2 sam-text-helper text-sam-fg" role="status">
          {message}
        </p>
      ) : null}
      {matches.length > 1 ? (
        <ul className="divide-y divide-sam-border rounded-ui-rect border border-sam-border bg-sam-surface" data-admin-finance-orders-matches="1">
          {matches.map((m) => (
            <li key={m.id}>
              <Link
                href={financeOrderHref(m.id, { storeId: m.store_id })}
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 sam-text-helper hover:bg-sam-app"
              >
                <span className="font-semibold text-signature">{m.order_no || formatAdminShortId(m.id)}</span>
                <span className="text-sam-fg">{m.store_name || formatAdminShortId(m.store_id)}</span>
                <span className="tabular-nums text-sam-muted">{m.created_at ? formatAdminManilaDateTime(m.created_at) : "—"}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="sam-text-helper text-sam-muted">
        {t("admin_finance_customers_pay_the_store_directly_so")}
      </p>
      <a href="/admin/store-settlements" className="font-semibold text-signature hover:underline">
        {t("admin_finance_view_fee_history")}
      </a>
    </div>
  );
}
