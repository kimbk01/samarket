"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminDetailDrawer } from "@/components/admin/ui/AdminDetailDrawer";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  SETTLEMENT_LEDGER_PAGE_SIZE,
  SETTLEMENT_LIST_PAGE_SIZE,
  SETTLEMENT_ORDER_PAGE_SIZE,
  formatSettlementInt,
  formatSettlementPhp,
  formatSettlementPhp2,
  isOrderAmountMismatch,
  isTestStoreKind,
  manilaDay,
  minorToPhp,
  num,
  orderCheckBadges,
  orderExpectedPayment,
  orderFeeBasePhp,
  orderStoreFinalPhp,
  settlementBucketLabel,
  settlementBucketRange,
  settlementQuery,
  shiftDay,
  storeAggFinalPhp,
  storeNetFeePhp,
  type OrderCheckBadge,
  type SettlementUnit,
  type StoreLedgerPage,
  type StoreListPage,
  type StoreMoneyAgg,
  type StoreInfoPage,
  type StoreOrderFact,
  type StoreOrderSettlementPage,
} from "@/lib/finance/settlement/settlement-contract";
import {
  FlagBadge,
  SettlementEmptyRow,
  useSettlementSource,
  SettlementCard,
  SettlementPager,
  SettlementTableBox,
  SettlementTiles,
  SideBadge,
  SIDE_TH_CLASS,
  TD,
  TD_LEFT,
  TH,
  TR_TOTAL,
  UnitChips,
  orderStatusKey,
  paymentMethodKey,
  periodText,
  rowGoProps,
  unitLabelKey,
  useSettlementFetch,
  useWeekdayNames,
} from "@/components/admin/finance/settlement/SettlementShared";

const STORE_COLS = 14;

const BADGE_KEYS: Record<OrderCheckBadge, MessageKey> = {
  mismatch: "admin_fin_settle_badge_mismatch",
  no_coupon_record: "admin_fin_settle_badge_no_coupon_record",
  gift_reversed: "admin_fin_settle_badge_gift_reversed",
  coupon_reversed: "admin_fin_settle_badge_coupon_reversed",
  coupon_zero_on_order: "admin_fin_settle_badge_coupon_zero_on_order",
  fee_not_standard: "admin_fin_settle_badge_fee_not_standard",
};

function TestStoreBadge({ kind, long }: { kind: string | null | undefined; long?: boolean }) {
  const { t } = useI18n();
  if (!isTestStoreKind(kind)) return null;
  return <FlagBadge tone="neutral">{t(long ? "admin_fin_settle_badge_test_store" : "admin_fin_settle_badge_test")}</FlagBadge>;
}

function StoreHeadCells() {
  const { t } = useI18n();
  return (
    <>
      <th className={TH}>{t("admin_fin_settle_done_col")}</th>
      <th className={TH}>{t("admin_fin_settle_sales_php")}</th>
      <th className={TH}>{t("admin_fin_settle_store_coupon_php")}</th>
      <th className={TH}>{t("admin_fin_settle_platform_coupon_php")}</th>
      <th className={TH}>{t("admin_fin_settle_gift_used_php")}</th>
      <th className={TH}>{t("admin_fin_settle_gift_fee_php")}</th>
      <th className={TH}>{t("admin_fin_settle_fee_charged_php")}</th>
      <th className={TH}>{t("admin_fin_settle_fee_relief_php")}</th>
      <th className={TH}>{t("admin_fin_settle_fee_refund_php")}</th>
      <th className={TH}>{t("admin_fin_settle_fee_outstanding_php")}</th>
      <th className={TH}>{t("admin_fin_settle_cancel_col")}</th>
      <th className={TH}>{t("admin_fin_settle_final_php")}</th>
      <th className={TH}>{t("admin_fin_settle_coin_wd_coin")}</th>
    </>
  );
}

function StoreCells({ r }: { r: Partial<StoreMoneyAgg> }) {
  const { t } = useI18n();
  const out = minorToPhp(r.fee_outstanding_minor);
  const wdN = num(r.coin_withdrawal_count);
  return (
    <>
      <td className={TD}>{formatSettlementInt(r.done_count)}</td>
      <td className={TD}>{formatSettlementPhp(r.sales)}</td>
      <td className={TD}>{formatSettlementPhp(r.store_coupon)}</td>
      <td className={TD}>{formatSettlementPhp(r.platform_coupon)}</td>
      <td className={TD}>{formatSettlementPhp(r.gift_used)}</td>
      <td className={TD}>{formatSettlementPhp(r.gift_fee)}</td>
      <td className={TD}>{formatSettlementPhp2(minorToPhp(r.fee_charged_minor))}</td>
      <td className={TD}>{formatSettlementPhp2(minorToPhp(r.fee_relief_minor))}</td>
      <td className={TD}>{formatSettlementPhp2(minorToPhp(r.fee_refund_minor))}</td>
      <td className={`${TD} ${out > 0 ? "text-sam-danger" : ""}`}>{formatSettlementPhp2(out)}</td>
      <td className={TD}>{formatSettlementInt(r.cancel_count)}</td>
      <td className={`${TD} font-bold`}>{formatSettlementPhp2(storeAggFinalPhp(r))}</td>
      <td className={TD}>
        {wdN ? t("admin_fin_settle_coin_wd_cell", { paid: formatSettlementInt(r.coin_withdrawal_paid), n: formatSettlementInt(wdN) }) : "—"}
      </td>
    </>
  );
}

/** 매장 장부 — 일·주·월 줄, 기간 합계 고정, 31줄 쪽 넘김. 줄 → 그 기간 매장 정산서 */
function StoreLedgerTable({
  from,
  to,
  unit,
  storeId,
  includeTest,
  onOpenStatement,
}: {
  from: string | null;
  to: string | null;
  unit: SettlementUnit;
  storeId: string | null;
  includeTest: boolean;
  onOpenStatement: (range: { from: string; to: string }) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const weekdays = useWeekdayNames();
  const srcArchive = useSettlementSource().archive;
  const key = `${from}|${to}|${unit}|${storeId}|${includeTest}|${srcArchive}`;
  const [offset, setOffset] = useState(0);
  const [prevKey, setPrevKey] = useState(key);
  if (key !== prevKey) {
    setPrevKey(key);
    setOffset(0);
  }
  const query = settlementQuery({
    view: "store_ledger",
    from,
    to,
    unit,
    store_id: storeId,
    test: includeTest,
    limit: SETTLEMENT_LEDGER_PAGE_SIZE,
    offset,
  });
  const { data, error, status, loading, reload } = useSettlementFetch<StoreLedgerPage>(query);

  if (error) return <AdminErrorState ko={ko} code={error} httpStatus={status} onRetry={() => void reload()} />;
  if (!data) return <AdminLoadingState ko={ko} />;

  return (
    <SettlementTableBox
      footer={
        <SettlementPager
          total={num(data.total_buckets)}
          offset={offset}
          pageSize={SETTLEMENT_LEDGER_PAGE_SIZE}
          onOffset={setOffset}
          disabled={loading}
        />
      }
    >
      <thead>
        <tr className={SIDE_TH_CLASS.store}>
          <th className={TH}>{t(unitLabelKey(unit))}</th>
          <StoreHeadCells />
        </tr>
      </thead>
      <tbody>
        <tr className={TR_TOTAL} data-settlement-total="store">
          <td className={TD}>{t("admin_fin_settle_period_total")}</td>
          <StoreCells r={data.totals} />
        </tr>
        {data.rows.length === 0 ? (
          <SettlementEmptyRow colSpan={STORE_COLS}>{t("admin_fin_settle_store_ledger_empty")}</SettlementEmptyRow>
        ) : (
          data.rows.map((r) => {
            const b = String(r.b ?? "");
            return (
              <tr key={b} {...rowGoProps(() => onOpenStatement(settlementBucketRange(b, unit)))} data-settlement-bucket={b}>
                <td className={TD}>{settlementBucketLabel(b, unit, weekdays)} ›</td>
                <StoreCells r={r} />
              </tr>
            );
          })
        )}
      </tbody>
    </SettlementTableBox>
  );
}

/** 매장 목록 — 모든 매장(주문 없는 매장 포함), 20곳씩, 검색, 매출 많은 순 */
function StoreList({
  from,
  to,
  includeTest,
  onOpenStore,
}: {
  from: string | null;
  to: string | null;
  includeTest: boolean;
  onOpenStore: (id: string) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const [input, setInput] = useState("");
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const srcArchive = useSettlementSource().archive;
  const listKey = `${from}|${to}|${includeTest}|${srcArchive}`;
  const [prevPeriod, setPrevPeriod] = useState(listKey);
  if (prevPeriod !== listKey) {
    setPrevPeriod(listKey);
    setOffset(0);
  }
  useEffect(() => {
    const id = window.setTimeout(() => {
      setQ(input.trim());
      setOffset(0);
    }, 300);
    return () => window.clearTimeout(id);
  }, [input]);
  const query = settlementQuery({ view: "store_list", from, to, q, test: includeTest, limit: SETTLEMENT_LIST_PAGE_SIZE, offset });
  const { data, error, status, loading, reload } = useSettlementFetch<StoreListPage>(query);

  return (
    <div className="space-y-2">
      <input
        className="h-9 w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 text-[13px] sm:w-64"
        placeholder={t("admin_fin_settle_store_search_placeholder")}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        data-settlement-store-search="1"
      />
      {error ? (
        <AdminErrorState ko={ko} code={error} httpStatus={status} onRetry={() => void reload()} />
      ) : !data ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <SettlementTableBox
          footer={
            <SettlementPager
              total={num(data.total)}
              offset={offset}
              pageSize={SETTLEMENT_LIST_PAGE_SIZE}
              onOffset={setOffset}
              disabled={loading}
              lead={t("admin_fin_settle_list_sorted_sales", { n: formatSettlementInt(data.total) })}
            />
          }
        >
          <thead>
            <tr className={SIDE_TH_CLASS.store}>
              <th className={TH}>{t("admin_fin_settle_store_col")}</th>
              <StoreHeadCells />
              <th className={TH}>{t("admin_fin_settle_gift_payable_php")}</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.length === 0 ? (
              <tr>
                <td colSpan={STORE_COLS + 1} className="px-3 py-6 text-center text-sam-muted">
                  {t("admin_fin_settle_store_list_empty")}
                </td>
              </tr>
            ) : (
              data.rows.map((r) => (
                <tr key={r.store_id} {...rowGoProps(() => onOpenStore(r.store_id))} data-settlement-store={r.store_id}>
                  <td className={TD}>
                    <SideBadge side="store">{t("admin_fin_settle_store")}</SideBadge> {r.name || "—"} <TestStoreBadge kind={r.kind} />
                    {num(r.mismatch_count) > 0 ? (
                      <>
                        {" "}
                        <FlagBadge tone="danger">{t("admin_fin_settle_badge_mismatch_n", { n: formatSettlementInt(r.mismatch_count) })}</FlagBadge>
                      </>
                    ) : null}{" "}
                    ›
                  </td>
                  <StoreCells r={r} />
                  <td className={TD}>{formatSettlementPhp(r.gift_payable)}</td>
                </tr>
              ))
            )}
          </tbody>
        </SettlementTableBox>
      )}
    </div>
  );
}

function Kv({ rows }: { rows: readonly { k: ReactNode; v: ReactNode; strong?: boolean; tone?: "danger" }[] }) {
  return (
    <dl className="grid grid-cols-[1fr_auto] text-[13px]">
      {rows.map((r, i) => (
        <div key={i} className={`contents ${r.strong ? "font-bold" : ""}`}>
          <dt className={`border-b border-sam-border px-3 py-1.5 ${r.strong ? "bg-sam-app" : ""}`}>{r.k}</dt>
          <dd
            className={`border-b border-sam-border px-3 py-1.5 text-right font-semibold tabular-nums ${r.strong ? "bg-sam-app" : ""} ${r.tone === "danger" ? "text-sam-danger" : ""}`}
          >
            {r.v}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** 주문 금액 흐름 — ① 고객 결제 ② 판매 수수료 ③ 상품권·쿠폰·매장 최종 */
function OrderFlowDrawer({
  order,
  onClose,
  onOpenStore,
}: {
  order: StoreOrderFact | null;
  onClose: () => void;
  onOpenStore: (id: string) => void;
}) {
  const { t, language } = useI18n();
  // 보관 기록(지운 주문)은 배달 주문 상세 화면이 없다 → 링크를 숨긴다
  const src = useSettlementSource();
  const ko = language !== "en";
  const o = order;
  const final = o ? orderStoreFinalPhp(o) : null;
  const mismatch = o ? isOrderAmountMismatch(o) : false;
  const giftForPay = o ? (num(o.gift_order) > 0 ? o.gift_order : o.gift_reversed_amount) : 0;
  const netFee = o ? (num(o.fee_charged_minor) - num(o.fee_refund_minor)) / 100 : 0;
  return (
    <AdminDetailDrawer
      open={o != null}
      onClose={onClose}
      ko={ko}
      title={o ? t("admin_fin_settle_order_flow_title", { no: o.order_no ?? formatAdminShortId(o.order_id) }) : ""}
      subtitle={o ? `${t(orderStatusKey(o.order_status))} · ${formatAdminManilaDateTime(o.created_at)}` : undefined}
      primaryActions={
        o ? (
          <span className="flex flex-wrap gap-2">
            <AdminActionButton variant="secondary" size="sm" onClick={() => onOpenStore(o.store_id)}>
              {t("admin_fin_settle_open_store_settlement")}
            </AdminActionButton>
            {src.archive ? null : (
              <AdminActionLink variant="primary" size="sm" href={`/admin/stores/orders/${encodeURIComponent(o.order_id)}`}>
                {t("admin_fin_settle_open_delivery_order")}
              </AdminActionLink>
            )}
          </span>
        ) : undefined
      }
    >
      {o ? (
        <div className="grid gap-3 lg:grid-cols-3" data-settlement-order-flow={o.order_id}>
          <SettlementCard side="neutral" title={t("admin_fin_settle_flow_payment")}>
            <Kv
              rows={[
                { k: t("admin_fin_settle_row_items"), v: formatSettlementPhp(o.total_amount) },
                { k: t("admin_fin_settle_row_delivery_fee"), v: formatSettlementPhp(o.delivery_fee) },
                { k: t("admin_fin_settle_row_store_coupon"), v: formatSettlementPhp(-num(o.store_coupon)) },
                { k: t("admin_fin_settle_row_platform_coupon"), v: formatSettlementPhp(-num(o.platform_coupon)) },
                { k: t("admin_fin_settle_row_gift"), v: formatSettlementPhp(-num(giftForPay)) },
                { k: t("admin_fin_settle_row_payment"), v: formatSettlementPhp(o.payment), strong: true },
                {
                  k: t("admin_fin_settle_row_expected"),
                  v: `${formatSettlementPhp(orderExpectedPayment(o))} · ${t(mismatch ? "admin_fin_settle_row_mismatch" : "admin_fin_settle_row_match")}`,
                  tone: mismatch ? "danger" : undefined,
                },
              ]}
            />
          </SettlementCard>
          <SettlementCard side="neutral" title={t("admin_fin_settle_flow_fee")}>
            <Kv
              rows={[
                { k: t("admin_fin_settle_row_fee_base"), v: formatSettlementPhp(orderFeeBasePhp(o)) },
                ...(o.has_fee
                  ? [
                      { k: t("admin_fin_settle_row_fee_standard"), v: formatSettlementPhp2(minorToPhp(o.fee_standard_minor)) },
                      { k: t("admin_fin_settle_row_fee_relief"), v: formatSettlementPhp2(minorToPhp(o.fee_relief_minor)) },
                      { k: t("admin_fin_settle_row_fee_charged"), v: formatSettlementPhp2(minorToPhp(o.fee_charged_minor)) },
                      {
                        k: t("admin_fin_settle_row_fee_outstanding"),
                        v: formatSettlementPhp2(minorToPhp(o.fee_outstanding_minor)),
                        tone: num(o.fee_outstanding_minor) > 0 ? ("danger" as const) : undefined,
                      },
                      { k: t("admin_fin_settle_row_fee_refund"), v: formatSettlementPhp2(minorToPhp(o.fee_refund_minor)) },
                      { k: t("admin_fin_settle_row_fee_net"), v: formatSettlementPhp2(netFee), strong: true },
                    ]
                  : [{ k: t("admin_fin_settle_row_no_fee"), v: "—", strong: true }]),
              ]}
            />
          </SettlementCard>
          <SettlementCard side="neutral" title={t("admin_fin_settle_flow_final")}>
            <Kv
              rows={[
                ...(o.gift_used > 0 || o.gift_reversed
                  ? [
                      {
                        k: t("admin_fin_settle_row_gift"),
                        v: o.gift_reversed
                          ? `${formatSettlementPhp(o.gift_reversed_amount)} (${t("admin_fin_settle_reversed_suffix")})`
                          : formatSettlementPhp(o.gift_used),
                      },
                      { k: t("admin_fin_settle_row_gift_fee"), v: formatSettlementPhp(o.gift_fee) },
                      { k: t("admin_fin_settle_row_gift_net"), v: formatSettlementPhp(o.gift_net) },
                    ]
                  : [{ k: t("admin_fin_settle_row_gift_none"), v: "—" }]),
                ...(o.coupon_record
                  ? [
                      {
                        k: t("admin_fin_settle_row_coupon_record"),
                        v: `${formatSettlementPhp(o.coupon_amount)}${o.coupon_reversed ? ` (${t("admin_fin_settle_reversed_suffix")})` : ""}`,
                      },
                    ]
                  : []),
                {
                  k: t("admin_fin_settle_row_platform_coin"),
                  v: formatSettlementPhp(o.order_status === "completed" ? o.platform_coupon : 0),
                },
                {
                  k: t("admin_fin_settle_row_final"),
                  v: final == null ? `— (${t(orderStatusKey(o.order_status))})` : formatSettlementPhp2(final),
                  strong: true,
                },
                ...(o.order_status === "refunded"
                  ? [{ k: t("admin_fin_settle_row_customer_refund"), v: formatSettlementPhp(o.payment) }]
                  : []),
              ]}
            />
          </SettlementCard>
        </div>
      ) : null}
    </AdminDetailDrawer>
  );
}

/** 매장 정산 상세 — 타일 8개 · 주문별 정산 · 최근 주문 5건 · 그 매장 장부 */
function StoreDetail({
  storeId,
  from,
  to,
  unit,
  includeTest,
  onUnit,
  onBack,
  onOpenStatement,
  onOpenOrder,
  onOpenOwnerView,
  onOpenInfo,
}: {
  storeId: string;
  from: string | null;
  to: string | null;
  unit: SettlementUnit;
  includeTest: boolean;
  onUnit: (u: SettlementUnit) => void;
  onBack: () => void;
  onOpenStatement: (range: { from: string; to: string }) => void;
  onOpenOrder: (o: StoreOrderFact) => void;
  onOpenOwnerView: () => void;
  onOpenInfo: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  // 아래 장부 첫 쪽과 같은 주소 → 요청 1건으로 함께 받는다 (합계·상품권·Cash·Coin 은 장부 응답에 들어 있다)
  const totals = useSettlementFetch<StoreLedgerPage>(
    settlementQuery({
      view: "store_ledger",
      from,
      to,
      unit,
      store_id: storeId,
      test: includeTest,
      limit: SETTLEMENT_LEDGER_PAGE_SIZE,
      offset: 0,
    })
  );
  const [offset, setOffset] = useState(0);
  const srcArchive = useSettlementSource().archive;
  const ordersKey = `${from}|${to}|${storeId}|${srcArchive}`;
  const [prevPeriod, setPrevPeriod] = useState(ordersKey);
  if (prevPeriod !== ordersKey) {
    setPrevPeriod(ordersKey);
    setOffset(0);
  }
  const orders = useSettlementFetch<StoreOrderSettlementPage>(
    settlementQuery({ view: "store_orders", from, to, store_id: storeId, limit: SETTLEMENT_ORDER_PAGE_SIZE, offset })
  );
  // 일·주·월만 바꾸면 합계 칸 값은 같다 → 다시 읽는 동안 마지막 값을 그대로 보인다 (기간·매장·전환이 바뀌면 버림)
  const tilesKey = `${from}|${to}|${storeId}|${includeTest}|${useSettlementSource().archive}`;
  const [kept, setKept] = useState<{ key: string; data: StoreLedgerPage } | null>(null);
  if (totals.data && (kept?.key !== tilesKey || kept.data !== totals.data)) setKept({ key: tilesKey, data: totals.data });
  const tdata = totals.data ?? (kept?.key === tilesKey ? kept.data : null);
  const r = tdata?.totals;
  const giftPayable = num(tdata?.gift_payable);
  const name = tdata?.store?.name || orders.data?.store?.name || "—";
  const kind = tdata?.store?.kind ?? orders.data?.store?.kind ?? null;

  return (
    <div className="space-y-3" data-settlement-store-detail={storeId}>
      <div className="flex flex-wrap items-center gap-2">
        <AdminActionButton variant="secondary" size="sm" onClick={onBack}>
          {t("admin_fin_settle_back_store_list")}
        </AdminActionButton>
        <h2 className="flex min-w-0 items-center gap-2 text-[16px] font-bold text-sam-fg">
          <SideBadge side="store">{t("admin_fin_settle_store")}</SideBadge>
          <span className="truncate">{name}</span>
          <TestStoreBadge kind={kind} long />
        </h2>
        <span className="ml-auto flex flex-wrap gap-2">
          <AdminActionButton variant="secondary" size="sm" onClick={onOpenOwnerView} data-settlement-owner-view="1">
            {t("admin_fin_settle_open_owner_view")}
          </AdminActionButton>
          <AdminActionButton variant="secondary" size="sm" onClick={onOpenInfo} data-settlement-store-info="1">
            {t("admin_fin_settle_open_store")}
          </AdminActionButton>
        </span>
      </div>
      {totals.error ? (
        <AdminErrorState ko={ko} code={totals.error} httpStatus={totals.status} onRetry={() => void totals.reload()} />
      ) : !tdata || !r ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <>
          <SettlementCard side="store" title={t("admin_fin_settle_store_settlement")} aside={periodText(from, to, t("admin_fin_settle_period_all"))}>
            <SettlementTiles
              tiles={[
                {
                  label: t("admin_fin_settle_sales_php"),
                  value: formatSettlementPhp(r.sales),
                  note: t("admin_fin_settle_done_n", { n: formatSettlementInt(r.done_count) }),
                  side: "store",
                },
                {
                  label: t("admin_fin_settle_coupon_total_php"),
                  value: formatSettlementPhp(num(r.store_coupon) + num(r.platform_coupon)),
                  note: t("admin_fin_settle_coupon_split", { a: formatSettlementPhp(r.store_coupon), b: formatSettlementPhp(r.platform_coupon) }),
                  side: "store",
                },
                {
                  label: t("admin_fin_settle_gift_used_php"),
                  value: formatSettlementPhp(r.gift_used),
                  note: t("admin_fin_settle_gift_split", { fee: formatSettlementPhp(r.gift_fee), net: formatSettlementPhp(r.gift_net) }),
                  side: "store",
                },
                {
                  label: t("admin_fin_settle_fee_net_php"),
                  value: formatSettlementPhp2(storeNetFeePhp(r)),
                  note: t("admin_fin_settle_fee_split", {
                    std: formatSettlementPhp2(minorToPhp(r.fee_standard_minor)),
                    rel: formatSettlementPhp2(minorToPhp(r.fee_relief_minor)),
                    out: formatSettlementPhp2(minorToPhp(r.fee_outstanding_minor)),
                  }),
                  side: "store",
                },
                {
                  label: t("admin_fin_settle_cancel_tile"),
                  value: `${formatSettlementInt(num(r.cancel_count) - num(r.refund_count))} · ${formatSettlementInt(r.refund_count)}`,
                  note: t("admin_fin_settle_cancel_amount", { amount: formatSettlementPhp(r.cancel_amount) }),
                  side: "store",
                },
                {
                  label: t("admin_fin_settle_final_php"),
                  value: formatSettlementPhp2(storeAggFinalPhp(r)),
                  note: t("admin_fin_settle_final_formula"),
                  side: "store",
                },
                {
                  label: t("admin_fin_settle_platform_to_store_php"),
                  value: formatSettlementPhp(giftPayable + num(r.platform_coupon)),
                  note: t("admin_fin_settle_platform_to_store_split", {
                    gift: formatSettlementPhp(giftPayable),
                    coupon: formatSettlementPhp(r.platform_coupon),
                  }),
                  side: "store",
                },
                {
                  label: t("admin_fin_settle_cash_coin_balance"),
                  value: `${formatSettlementPhp2(minorToPhp(tdata.cash_minor))} · ${formatSettlementInt(tdata.coin_balance)}`,
                  note: t("admin_fin_settle_coin_wd_n", { n: formatSettlementInt(r.coin_withdrawal_count) }),
                  side: "store",
                  testId: "cash_coin",
                },
              ]}
            />
          </SettlementCard>
          {num(r.mismatch_count) > 0 ? (
            <p>
              <FlagBadge tone="danger">{t("admin_fin_settle_mismatch_n", { n: formatSettlementInt(r.mismatch_count) })}</FlagBadge>
            </p>
          ) : null}
        </>
      )}

      {orders.error ? (
        <AdminErrorState ko={ko} code={orders.error} httpStatus={orders.status} onRetry={() => void orders.reload()} />
      ) : !orders.data ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[16px] font-semibold text-sam-fg">
              {t("admin_fin_settle_order_settlement", { n: formatSettlementInt(orders.data.total) })}
            </h3>
            <FlagBadge tone="neutral">{t("admin_fin_settle_order_settlement_scope")}</FlagBadge>
          </div>
          <SettlementTableBox
            footer={
              <SettlementPager
                total={num(orders.data.total)}
                offset={offset}
                pageSize={SETTLEMENT_ORDER_PAGE_SIZE}
                onOffset={setOffset}
                disabled={orders.loading}
              />
            }
          >
            <thead>
              <tr className={SIDE_TH_CLASS.store}>
                <th className={TH}>{t("admin_fin_settle_order_no")}</th>
                <th className={`${TH} !text-left`}>{t("admin_fin_settle_status")}</th>
                <th className={TH}>{t("admin_fin_settle_items_delivery_php")}</th>
                <th className={TH}>{t("admin_fin_settle_store_coupon_php")}</th>
                <th className={TH}>{t("admin_fin_settle_platform_coupon_php")}</th>
                <th className={TH}>{t("admin_fin_settle_gift_used_php")}</th>
                <th className={TH}>{t("admin_fin_settle_gift_fee_php")}</th>
                <th className={TH}>{t("admin_fin_settle_payment_php")}</th>
                <th className={TH}>{t("admin_fin_settle_fee_standard_php")}</th>
                <th className={TH}>{t("admin_fin_settle_fee_relief_php")}</th>
                <th className={TH}>{t("admin_fin_settle_fee_charged_short_php")}</th>
                <th className={TH}>{t("admin_fin_settle_fee_refund_short_php")}</th>
                <th className={TH}>{t("admin_fin_settle_fee_outstanding_php")}</th>
                <th className={TH}>{t("admin_fin_settle_final_php")}</th>
                <th className={`${TH} !text-left`}>{t("admin_fin_settle_check_col")}</th>
              </tr>
            </thead>
            <tbody>
              {orders.data.rows.length === 0 ? (
                <tr>
                  <td colSpan={15} className="px-3 py-6 text-center text-sam-muted">
                    {t("admin_fin_settle_order_empty")}
                  </td>
                </tr>
              ) : (
                orders.data.rows.map((o) => {
                  const fin = orderStoreFinalPhp(o);
                  const fee = (v: number) => (o.has_fee ? formatSettlementPhp2(minorToPhp(v)) : "—");
                  return (
                    <tr key={o.order_id} {...rowGoProps(() => onOpenOrder(o))} data-settlement-order={o.order_id}>
                      <td className={TD}>{o.order_no ?? formatAdminShortId(o.order_id)} ›</td>
                      <td className={TD_LEFT}>{t(orderStatusKey(o.order_status))}</td>
                      <td className={TD}>{formatSettlementPhp(num(o.total_amount) + num(o.delivery_fee))}</td>
                      <td className={TD}>{formatSettlementPhp(o.store_coupon)}</td>
                      <td className={TD}>{formatSettlementPhp(o.platform_coupon)}</td>
                      <td className={TD}>
                        {o.gift_used > 0 ? formatSettlementPhp(o.gift_used) : o.gift_reversed ? `${formatSettlementPhp(o.gift_reversed_amount)} ↩` : "—"}
                      </td>
                      <td className={TD}>{o.gift_used > 0 ? formatSettlementPhp(o.gift_fee) : "—"}</td>
                      <td className={TD}>{formatSettlementPhp(o.payment)}</td>
                      <td className={TD}>{fee(o.fee_standard_minor)}</td>
                      <td className={TD}>{fee(o.fee_relief_minor)}</td>
                      <td className={TD}>{fee(o.fee_charged_minor)}</td>
                      <td className={TD}>{fee(o.fee_refund_minor)}</td>
                      <td className={`${TD} ${num(o.fee_outstanding_minor) > 0 ? "text-sam-danger" : ""}`}>{fee(o.fee_outstanding_minor)}</td>
                      <td className={`${TD} font-bold`}>{fin == null ? "—" : formatSettlementPhp2(fin)}</td>
                      <td className={`${TD_LEFT} space-x-1`}>
                        {orderCheckBadges(o).map((b) => (
                          <FlagBadge key={b} tone={b === "mismatch" || b === "no_coupon_record" || b === "coupon_zero_on_order" ? "danger" : "warning"}>
                            {t(BADGE_KEYS[b], b === "fee_not_standard" ? { std: formatSettlementPhp2(minorToPhp(o.fee_standard_minor)) } : undefined)}
                          </FlagBadge>
                        ))}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </SettlementTableBox>

          {orders.data.recent.length > 0 ? (
            <>
              <h3 className="text-[16px] font-semibold text-sam-fg">{t("admin_fin_settle_recent_orders")}</h3>
              <SettlementTableBox footer={<span>{t("admin_fin_settle_recent_footer", { n: formatSettlementInt(orders.data.order_count) })}</span>}>
                <thead>
                  <tr className={SIDE_TH_CLASS.store}>
                    <th className={TH}>{t("admin_fin_settle_order_no")}</th>
                    <th className={`${TH} !text-left`}>{t("admin_fin_settle_time_col")}</th>
                    <th className={`${TH} !text-left`}>{t("admin_fin_settle_status")}</th>
                    <th className={TH}>{t("admin_fin_settle_items_php")}</th>
                    <th className={TH}>{t("admin_fin_settle_payment_php")}</th>
                    <th className={`${TH} !text-left`}>{t("admin_fin_settle_payment_method")}</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.data.recent.map((o) => (
                    <tr key={o.order_id} {...rowGoProps(() => onOpenOrder(o))}>
                      <td className={TD}>{o.order_no ?? formatAdminShortId(o.order_id)} ›</td>
                      <td className={TD_LEFT}>{formatAdminManilaDateTime(o.created_at)}</td>
                      <td className={TD_LEFT}>{t(orderStatusKey(o.order_status))}</td>
                      <td className={TD}>{formatSettlementPhp(o.total_amount)}</td>
                      <td className={TD}>{formatSettlementPhp(o.payment)}</td>
                      <td className={TD_LEFT}>{t(paymentMethodKey(o.payment_method))}</td>
                    </tr>
                  ))}
                </tbody>
              </SettlementTableBox>
            </>
          ) : null}
        </>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex-1 text-[16px] font-semibold text-sam-fg">{t("admin_fin_settle_store_ledger")}</h3>
        <UnitChips unit={unit} onUnit={onUnit} />
      </div>
      <StoreLedgerTable from={from} to={to} unit={unit} storeId={storeId} includeTest={includeTest} onOpenStatement={onOpenStatement} />
    </div>
  );
}

function PhoneRow({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b border-sam-border px-3.5 py-2.5 text-[13px]">
      <span>{k}</span>
      <b className="tabular-nums">{v}</b>
    </div>
  );
}

/** 사장님 「재무·정산」 화면 — 같은 기간 · 같은 계산 (관리자 결정 버튼 없음) */
function OwnerViewDrawer({
  storeId,
  from,
  to,
  onClose,
}: {
  storeId: string | null;
  from: string | null;
  to: string | null;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const totals = useSettlementFetch<StoreLedgerPage>(
    storeId ? settlementQuery({ view: "store_ledger", from, to, store_id: storeId, limit: 1 }) : null
  );
  const [ownerOffset, setOwnerOffset] = useState(0);
  const ownerArchive = useSettlementSource().archive;
  const ownerKey = `${from}|${to}|${storeId}|${ownerArchive}`;
  const [prevOwnerKey, setPrevOwnerKey] = useState(ownerKey);
  if (prevOwnerKey !== ownerKey) {
    setPrevOwnerKey(ownerKey);
    setOwnerOffset(0);
  }
  const orders = useSettlementFetch<StoreOrderSettlementPage>(
    storeId
      ? settlementQuery({ view: "store_orders", from, to, store_id: storeId, limit: SETTLEMENT_ORDER_PAGE_SIZE, offset: ownerOffset })
      : null
  );
  const d = totals.data;
  const r = d?.totals;
  const feeRows = (orders.data?.rows ?? []).filter((o) => o.has_fee);
  const name = d?.store?.name || "—";
  return (
    <AdminDetailDrawer
      open={storeId != null}
      onClose={onClose}
      ko={ko}
      title={d ? t("admin_fin_settle_owner_view_title", { name }) : t("admin_fin_settle_open_owner_view")}
    >
      {totals.error || orders.error ? (
        <AdminErrorState
          ko={ko}
          code={totals.error ?? orders.error}
          onRetry={() => {
            void totals.reload();
            void orders.reload();
          }}
        />
      ) : !d || !r || !orders.data ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <div className="mx-auto max-w-[390px] space-y-2" data-settlement-owner-view-sheet={storeId ?? ""}>
          <div className="overflow-hidden rounded-ui-rect border border-sam-border bg-sam-surface">
            <div className={`px-3.5 py-2.5 text-[14px] font-bold ${SIDE_TH_CLASS.store}`}>{t("admin_fin_settle_owner_view_head", { name })}</div>
            <PhoneRow k={t("admin_fin_settle_sales_php")} v={formatSettlementPhp(r.sales)} />
            <PhoneRow k={t("admin_fin_settle_fee_net_php")} v={formatSettlementPhp2(storeNetFeePhp(r))} />
            <PhoneRow k={t("admin_fin_settle_fee_outstanding_php")} v={formatSettlementPhp2(minorToPhp(r.fee_outstanding_minor))} />
            <PhoneRow k={t("admin_fin_settle_gift_payable_php")} v={formatSettlementPhp(d.gift_payable)} />
            <PhoneRow
              k={t("admin_fin_settle_cash_coin_balance")}
              v={`${formatSettlementPhp2(minorToPhp(d.cash_minor))} · ${formatSettlementInt(d.coin_balance)}`}
            />
            <div className={`px-3.5 py-2 text-[13px] font-bold ${SIDE_TH_CLASS.store}`}>{t("admin_fin_settle_owner_view_fee_list")}</div>
            {feeRows.length === 0 ? (
              <div className="px-3.5 py-2.5 text-[13px] text-sam-muted">{t("admin_fin_settle_owner_view_fee_empty")}</div>
            ) : (
              feeRows.map((o) => (
                <PhoneRow
                  key={o.order_id}
                  k={`${o.order_no ?? formatAdminShortId(o.order_id)} · ${t(orderStatusKey(o.order_status))}`}
                  v={formatSettlementPhp2((num(o.fee_charged_minor) - num(o.fee_refund_minor)) / 100)}
                />
              ))
            )}
          </div>
          {num(orders.data.total) > SETTLEMENT_ORDER_PAGE_SIZE ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-sam-muted">
              <SettlementPager
                total={num(orders.data.total)}
                offset={ownerOffset}
                pageSize={SETTLEMENT_ORDER_PAGE_SIZE}
                onOffset={setOwnerOffset}
                disabled={orders.loading}
              />
            </div>
          ) : null}
          <p className="text-[12px] text-sam-muted">
            {t("admin_fin_settle_owner_view_note", { period: periodText(from, to, t("admin_fin_settle_period_all")) })}
          </p>
        </div>
      )}
    </AdminDetailDrawer>
  );
}

const WD_STATUS_KEYS: Record<string, MessageKey> = {
  PAID: "admin_fin_settle_wd_status_paid",
  REJECTED: "admin_fin_settle_wd_status_rejected",
  REQUESTED: "admin_fin_settle_wd_status_requested",
  APPROVED: "admin_fin_settle_wd_status_approved",
};

/** 매장 운영 정보 — 구분 · 주문 · 첫/최근 주문 · Coin 출금 신청 */
function StoreInfoDrawer({ storeId, onClose }: { storeId: string | null; onClose: () => void }) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const { data, error, status, reload } = useSettlementFetch<StoreInfoPage>(
    storeId ? settlementQuery({ view: "store_info", store_id: storeId }) : null
  );
  const name = data?.store?.name || "—";
  const day = (v: string | null) => {
    const d = v ? new Date(v) : null;
    return d && Number.isFinite(d.getTime()) ? manilaDay(d) : "—";
  };
  return (
    <AdminDetailDrawer
      open={storeId != null}
      onClose={onClose}
      ko={ko}
      title={data ? t("admin_fin_settle_store_info_title", { name }) : t("admin_fin_settle_open_store")}
      primaryActions={
        storeId ? (
          <AdminActionLink variant="secondary" size="sm" href={`/admin/business/${encodeURIComponent(storeId)}`}>
            {t("admin_fin_settle_open_store_manage")}
          </AdminActionLink>
        ) : undefined
      }
    >
      {error ? (
        <AdminErrorState ko={ko} code={error} httpStatus={status} onRetry={() => void reload()} />
      ) : !data ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <div className="space-y-3" data-settlement-store-info-sheet={storeId ?? ""}>
          <SettlementCard side="neutral" title={t("admin_fin_settle_store_info_head")}>
            <Kv
              rows={[
                { k: t("admin_fin_settle_store"), v: name },
                {
                  k: t("admin_fin_settle_store_info_kind"),
                  v: t(isTestStoreKind(data.store?.kind) ? "admin_fin_settle_badge_test_store" : "admin_fin_settle_store_info_kind_normal"),
                },
                { k: t("admin_fin_settle_store_info_orders"), v: formatSettlementInt(data.order_count) },
                { k: t("admin_fin_settle_store_info_first_last"), v: `${day(data.first_order_at)} · ${day(data.last_order_at)}` },
                { k: t("admin_fin_settle_store_info_withdrawals"), v: formatSettlementInt(data.withdrawal_count) },
              ]}
            />
          </SettlementCard>
          {data.withdrawals.length > 0 ? (
            <SettlementTableBox>
              <thead>
                <tr className="bg-sam-app text-sam-fg">
                  <th className={TH}>{t("admin_fin_settle_store_info_wd_day")}</th>
                  <th className={`${TH} !text-left`}>{t("admin_fin_settle_status")}</th>
                  <th className={TH}>{t("admin_fin_settle_store_info_wd_amount")}</th>
                </tr>
              </thead>
              <tbody>
                {data.withdrawals.map((w, i) => (
                  <tr key={`${w.created_at}|${i}`} className="bg-sam-surface">
                    <td className={TD}>{day(w.created_at)}</td>
                    <td className={TD_LEFT}>{t(WD_STATUS_KEYS[String(w.status).toUpperCase()] ?? "admin_fin_settle_wd_status_other")}</td>
                    <td className={TD}>{formatSettlementInt(w.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </SettlementTableBox>
          ) : null}
        </div>
      )}
    </AdminDetailDrawer>
  );
}

/** 매장 정산서 (기간 하나) — 그 기간 금액 변동이 있는 매장. 하루면 전날·다음날 */
function StoreStatementDrawer({
  range,
  includeTest,
  onRange,
  onClose,
  onOpenStore,
}: {
  range: { from: string; to: string } | null;
  includeTest: boolean;
  onRange: (r: { from: string; to: string }) => void;
  onClose: () => void;
  onOpenStore: (id: string) => void;
}) {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const totals = useSettlementFetch<StoreLedgerPage>(
    range ? settlementQuery({ view: "store_ledger", from: range.from, to: range.to, test: includeTest, limit: 1 }) : null
  );
  const [listOffset, setListOffset] = useState(0);
  const srcArchive = useSettlementSource().archive;
  const rangeKey = range ? `${range.from}|${range.to}|${includeTest}|${srcArchive}` : "";
  const [prevRangeKey, setPrevRangeKey] = useState(rangeKey);
  if (prevRangeKey !== rangeKey) {
    setPrevRangeKey(rangeKey);
    setListOffset(0);
  }
  const list = useSettlementFetch<StoreListPage>(
    range
      ? settlementQuery({
          view: "store_list",
          from: range.from,
          to: range.to,
          test: includeTest,
          active: true,
          limit: SETTLEMENT_LIST_PAGE_SIZE,
          offset: listOffset,
        })
      : null
  );
  const isDay = range != null && range.from === range.to;
  const r = totals.data?.totals;

  return (
    <AdminDetailDrawer
      open={range != null}
      onClose={onClose}
      ko={ko}
      title={range ? t("admin_fin_settle_store_statement_title", { period: periodText(range.from, range.to, "") }) : ""}
      primaryActions={
        isDay && range ? (
          <span className="flex gap-2">
            <AdminActionButton variant="secondary" size="sm" onClick={() => onRange({ from: shiftDay(range.from, -1), to: shiftDay(range.from, -1) })}>
              {t("admin_fin_settle_prev_day")}
            </AdminActionButton>
            <AdminActionButton variant="secondary" size="sm" onClick={() => onRange({ from: shiftDay(range.from, 1), to: shiftDay(range.from, 1) })}>
              {t("admin_fin_settle_next_day")}
            </AdminActionButton>
          </span>
        ) : undefined
      }
    >
      <div className="space-y-3" data-settlement-store-statement="1">
        {totals.error || list.error ? (
          <AdminErrorState
            ko={ko}
            code={totals.error ?? list.error}
            onRetry={() => {
              void totals.reload();
              void list.reload();
            }}
          />
        ) : !totals.data || !list.data || !r ? (
          <AdminLoadingState ko={ko} />
        ) : (
          <>
            <SettlementCard
              side="store"
              title={t("admin_fin_settle_store")}
              aside={t("admin_fin_settle_store_count", {
                n: formatSettlementInt(list.data.total),
                m: formatSettlementInt(r.stores_with_sales),
              })}
            >
              <SettlementTiles
                tiles={[
                  {
                    label: t("admin_fin_settle_sales_php"),
                    value: formatSettlementPhp(r.sales),
                    note: t("admin_fin_settle_done_n", { n: formatSettlementInt(r.done_count) }),
                    side: "store",
                  },
                  {
                    label: t("admin_fin_settle_gift_used_php"),
                    value: formatSettlementPhp(r.gift_used),
                    note: t("admin_fin_settle_gift_split", { fee: formatSettlementPhp(r.gift_fee), net: formatSettlementPhp(r.gift_net) }),
                    side: "store",
                  },
                  { label: t("admin_fin_settle_fee_net_php"), value: formatSettlementPhp2(storeNetFeePhp(r)), side: "store" },
                  { label: t("admin_fin_settle_final_php"), value: formatSettlementPhp2(storeAggFinalPhp(r)), side: "store" },
                ]}
              />
            </SettlementCard>
            <SettlementTableBox
              footer={
                <>
                  <span>{t("admin_fin_settle_list_sorted_sales", { n: formatSettlementInt(list.data.total) })}</span>
                  <SettlementPager
                    total={num(list.data.total)}
                    offset={listOffset}
                    pageSize={SETTLEMENT_LIST_PAGE_SIZE}
                    onOffset={setListOffset}
                    disabled={list.loading}
                  />
                </>
              }
            >
              <thead>
                <tr className={SIDE_TH_CLASS.store}>
                  <th className={TH}>{t("admin_fin_settle_store_col")}</th>
                  <StoreHeadCells />
                </tr>
              </thead>
              <tbody>
                {list.data.rows.length === 0 ? (
                  <tr>
                    <td colSpan={STORE_COLS} className="px-3 py-6 text-center text-sam-muted">
                      {t("admin_fin_settle_no_change")}
                    </td>
                  </tr>
                ) : (
                  list.data.rows.map((row) => (
                    <tr key={row.store_id} {...rowGoProps(() => onOpenStore(row.store_id))}>
                      <td className={TD}>
                        <SideBadge side="store">{t("admin_fin_settle_store")}</SideBadge> {row.name || "—"} <TestStoreBadge kind={row.kind} /> ›
                      </td>
                      <StoreCells r={row} />
                    </tr>
                  ))
                )}
              </tbody>
            </SettlementTableBox>
          </>
        )}
      </div>
    </AdminDetailDrawer>
  );
}

export function SettlementStorePanel({
  from,
  to,
  unit,
  includeTest,
  onUnit,
  storeId,
  onOpenStore,
}: {
  from: string | null;
  to: string | null;
  unit: SettlementUnit;
  includeTest: boolean;
  onUnit: (u: SettlementUnit) => void;
  storeId: string | null;
  onOpenStore: (id: string | null) => void;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<"ledger" | "list">("ledger");
  const [statement, setStatement] = useState<{ from: string; to: string } | null>(null);
  const [order, setOrder] = useState<StoreOrderFact | null>(null);
  const [ownerView, setOwnerView] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const openStore = useCallback(
    (id: string) => {
      setStatement(null);
      setOrder(null);
      setOwnerView(null);
      setInfo(null);
      setView("list");
      onOpenStore(id);
    },
    [onOpenStore]
  );

  return (
    <div className="space-y-3" data-settlement-panel="store">
      {storeId ? (
        <StoreDetail
          storeId={storeId}
          from={from}
          to={to}
          unit={unit}
          includeTest={includeTest}
          onOpenOwnerView={() => setOwnerView(storeId)}
          onOpenInfo={() => setInfo(storeId)}
          onUnit={onUnit}
          onBack={() => {
            setView("list");
            onOpenStore(null);
          }}
          onOpenStatement={setStatement}
          onOpenOrder={setOrder}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex gap-1">
              <AdminChipButton selected={view === "ledger"} onClick={() => setView("ledger")}>
                {t("admin_fin_settle_store_ledger")}
              </AdminChipButton>
              <AdminChipButton selected={view === "list"} onClick={() => setView("list")}>
                {t("admin_fin_settle_store_list")}
              </AdminChipButton>
            </span>
            <span className="flex-1" />
            {view === "ledger" ? <UnitChips unit={unit} onUnit={onUnit} /> : null}
          </div>
          {view === "ledger" ? (
            <StoreLedgerTable from={from} to={to} unit={unit} storeId={null} includeTest={includeTest} onOpenStatement={setStatement} />
          ) : (
            <StoreList from={from} to={to} includeTest={includeTest} onOpenStore={openStore} />
          )}
        </>
      )}
      <StoreStatementDrawer
        range={statement}
        includeTest={includeTest}
        onRange={setStatement}
        onClose={() => setStatement(null)}
        onOpenStore={openStore}
      />
      <OwnerViewDrawer storeId={ownerView} from={from} to={to} onClose={() => setOwnerView(null)} />
      <StoreInfoDrawer storeId={info} onClose={() => setInfo(null)} />
      <OrderFlowDrawer
        order={order}
        onClose={() => setOrder(null)}
        onOpenStore={(id) => {
          setOrder(null);
          if (id !== storeId) openStore(id);
        }}
      />
    </div>
  );
}
