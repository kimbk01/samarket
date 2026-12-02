"use client";

import { useCallback, useEffect, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { FinanceAdminNav } from "@/components/finance/FinanceAdminNav";
import { AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminTabs, adminTabPanelId, type AdminTabItem } from "@/components/admin/ui/AdminTabs";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { financeArchiveHref } from "@/lib/finance/routes";
import {
  SETTLEMENT_QUEUE_ITEMS,
  formatSettlementInt,
  formatSettlementPhp,
  formatSettlementPhp2,
  isSettlementUuid,
  num,
  parseSettlementDay,
  parseSettlementUnit,
  presetOfRange,
  queueItemAmount,
  settlementPresetRange,
  settlementQuery,
  storeAggFinalPhp,
  storeNetFeePhp,
  type MemberLedgerPage,
  type SettlementActionPage,
  type SettlementPreset,
  type SettlementQueueCounts,
  type SettlementUnit,
  type StoreLedgerPage,
} from "@/lib/finance/settlement/settlement-contract";
import { SettlementCard, SettlementTiles, periodText, useSettlementFetch } from "@/components/admin/finance/settlement/SettlementShared";
import { SettlementMemberPanel } from "@/components/admin/finance/settlement/SettlementMemberPanel";
import { SettlementStorePanel } from "@/components/admin/finance/settlement/SettlementStorePanel";
import { SettlementQueuePanel } from "@/components/admin/finance/settlement/SettlementQueuePanel";
import { SettlementActionsPanel } from "@/components/admin/finance/settlement/SettlementActionsPanel";

const TAB_IDS = ["member", "store", "queue", "actions"] as const;
type TabId = (typeof TAB_IDS)[number];
const TABS_ID_BASE = "admin-finance-settlement";

/** 예전 처리 대기 링크(`/admin/finance#action-required` 등)는 처리 대기 탭으로 연다 */
const QUEUE_HASHES = new Set(["#action-required", "#coin-withdrawals", "#obligations"]);

type SummaryRoot = { member: MemberLedgerPage; store: StoreLedgerPage; queue: SettlementQueueCounts };

/**
 * 결제·정산 한 화면 (/admin/finance) — 시안 docs/audit/admin-finance-settlement-mockup-2026-12-01.html
 * 위: 기간(필리핀 날짜) · 요약 띠(회원 | 매장) · 탭 [회원] [매장] [처리 대기] [관리자 조치] [보관 기록 →].
 * 주소: tab · from · to · unit · member · store (뒤로 가기로 목록 복귀).
 */
export function AdminFinanceSettlementView() {
  const { t, language } = useI18n();
  const ko = language !== "en";
  const router = useRouter();
  const pathname = usePathname() ?? "/admin/finance";
  const sp = useSearchParams();

  const from = parseSettlementDay(sp.get("from"));
  const to = parseSettlementDay(sp.get("to"));
  const unit = parseSettlementUnit(sp.get("unit"));
  const tabRaw = sp.get("tab") ?? "";
  const tab: TabId = (TAB_IDS as readonly string[]).includes(tabRaw) ? (tabRaw as TabId) : "member";
  const memberId = isSettlementUuid(sp.get("member")) ? String(sp.get("member")).trim() : null;
  const storeId = isSettlementUuid(sp.get("store")) ? String(sp.get("store")).trim() : null;
  const preset = presetOfRange({ from, to });

  const patch = useCallback(
    (next: Record<string, string | null>, mode: "push" | "replace" = "replace") => {
      const qs = new URLSearchParams(sp.toString());
      for (const [k, v] of Object.entries(next)) {
        if (v == null || v === "") qs.delete(k);
        else qs.set(k, v);
      }
      const url = qs.toString() ? `${pathname}?${qs}` : pathname;
      if (mode === "push") router.push(url, { scroll: false });
      else router.replace(url, { scroll: false });
    },
    [pathname, router, sp]
  );

  useEffect(() => {
    if (!sp.get("tab") && QUEUE_HASHES.has(window.location.hash)) patch({ tab: "queue" });
  }, [patch, sp]);

  const summaryQuery = settlementQuery({ view: "summary", from, to });
  const summary = useSettlementFetch<SummaryRoot>(summaryQuery, "root");
  const actions = useSettlementFetch<SettlementActionPage>(settlementQuery({ view: "actions", limit: 1 }));

  const setPreset = (p: SettlementPreset) => {
    const r = settlementPresetRange(p);
    patch({ from: r.from, to: r.to });
  };
  const setUnit = (u: SettlementUnit) => patch({ unit: u === "day" ? null : u });
  const goTab = (id: TabId) => patch({ tab: id === "member" ? null : id, member: null, store: null }, "push");

  const m = summary.data?.member;
  const s = summary.data?.store;
  const queue = summary.data?.queue ?? null;
  const queueOpen = useMemo(
    () => SETTLEMENT_QUEUE_ITEMS.filter((it) => queueItemAmount(queue, it.key).count > 0).length,
    [queue]
  );

  const tabs: AdminTabItem[] = [
    { id: "member", label: t("admin_fin_settle_tab_member"), count: m ? num(m.totals?.members) : null },
    { id: "store", label: t("admin_fin_settle_tab_store"), count: s ? num(s.store_count) : null },
    { id: "queue", label: t("admin_fin_settle_tab_queue"), count: queue ? queueOpen : null },
    {
      id: "actions",
      label: t("admin_fin_settle_tab_actions"),
      count: actions.data ? actions.data.groups.reduce((a, g) => a + num(g.count), 0) : null,
    },
  ];

  const period = periodText(from, to, t("admin_fin_settle_period_all"));

  return (
    <div className="min-w-0 space-y-4" data-admin-finance-settlement="1">
      <FinanceAdminNav ko={ko} />

      <div className="flex flex-wrap items-center gap-2" data-settlement-filter="1">
        <input
          type="date"
          aria-label={t("admin_fin_settle_from_aria")}
          className="h-9 rounded-ui-rect border border-sam-border bg-sam-surface px-2 text-[13px]"
          value={from ?? ""}
          max={to ?? undefined}
          onChange={(e) => patch({ from: parseSettlementDay(e.target.value) })}
        />
        <span className="text-sam-muted">~</span>
        <input
          type="date"
          aria-label={t("admin_fin_settle_to_aria")}
          className="h-9 rounded-ui-rect border border-sam-border bg-sam-surface px-2 text-[13px]"
          value={to ?? ""}
          min={from ?? undefined}
          onChange={(e) => patch({ to: parseSettlementDay(e.target.value) })}
        />
        <span className="inline-flex flex-wrap gap-1">
          {(
            [
              ["this_month", "admin_fin_settle_preset_this_month"],
              ["last_month", "admin_fin_settle_preset_last_month"],
              ["all", "admin_fin_settle_preset_all"],
            ] as const
          ).map(([p, key]) => (
            <AdminChipButton key={p} selected={preset === p} onClick={() => setPreset(p)} data-settlement-preset={p}>
              {t(key)}
            </AdminChipButton>
          ))}
        </span>
      </div>

      {summary.error ? (
        <AdminErrorState ko={ko} code={summary.error} httpStatus={summary.status} onRetry={() => void summary.reload()} />
      ) : !m || !s ? (
        <AdminLoadingState ko={ko} />
      ) : (
        <div className="grid min-w-0 gap-3 lg:grid-cols-2" data-settlement-band="1">
          <SettlementCard
            side="member"
            title={t("admin_fin_settle_member")}
            aside={`${t("admin_fin_settle_member_count", { n: formatSettlementInt(m.totals?.members) })} · ${period}`}
          >
            <SettlementTiles
              tiles={[
                {
                  label: t("admin_fin_settle_balance_p"),
                  value: formatSettlementInt(m.balance),
                  note: t("admin_fin_settle_balance_note"),
                  side: "member",
                  negative: num(m.balance) < 0,
                  onClick: () => goTab("member"),
                  testId: "balance",
                },
                {
                  label: t("admin_fin_settle_charge_php"),
                  value: formatSettlementPhp(m.totals?.charge_php),
                  note: (
                    <>
                      {t("admin_fin_settle_count_n", { n: formatSettlementInt(m.totals?.charge_count) })}
                      {num(m.totals?.sandbox_php) > 0
                        ? ` · ${t("admin_fin_settle_sandbox_excluded", { amount: formatSettlementPhp(m.totals?.sandbox_php) })}`
                        : null}
                    </>
                  ),
                  side: "member",
                  onClick: () => goTab("member"),
                  testId: "charge",
                },
                {
                  label: t("admin_fin_settle_credit_p"),
                  value: formatSettlementInt(m.totals?.credit, { signed: true }),
                  side: "member",
                  onClick: () => goTab("member"),
                  testId: "credit",
                },
                {
                  label: t("admin_fin_settle_debit_p"),
                  value: formatSettlementInt(m.totals?.debit),
                  side: "member",
                  negative: num(m.totals?.debit) < 0,
                  onClick: () => goTab("member"),
                  testId: "debit",
                },
              ]}
            />
          </SettlementCard>
          <SettlementCard
            side="store"
            title={t("admin_fin_settle_store")}
            aside={t("admin_fin_settle_store_count", {
              n: formatSettlementInt(s.store_count),
              m: formatSettlementInt(s.totals?.stores_with_sales),
            })}
          >
            <SettlementTiles
              tiles={[
                {
                  label: t("admin_fin_settle_sales_php"),
                  value: formatSettlementPhp(s.totals?.sales),
                  note: t("admin_fin_settle_done_n", { n: formatSettlementInt(s.totals?.done_count) }),
                  side: "store",
                  onClick: () => goTab("store"),
                  testId: "sales",
                },
                {
                  label: t("admin_fin_settle_fee_net_php"),
                  value: formatSettlementPhp2(storeNetFeePhp(s.totals ?? {})),
                  note: t("admin_fin_settle_fee_records", { n: formatSettlementInt(s.totals?.fee_count) }),
                  side: "store",
                  onClick: () => goTab("store"),
                  testId: "fee",
                },
                {
                  label: t("admin_fin_settle_gift_payable_php"),
                  value: formatSettlementPhp(s.gift_payable),
                  side: "store",
                  onClick: () => goTab("queue"),
                  testId: "gift_payable",
                },
                {
                  label: t("admin_fin_settle_final_php"),
                  value: formatSettlementPhp2(storeAggFinalPhp(s.totals ?? {})),
                  note: t("admin_fin_settle_final_formula"),
                  side: "store",
                  onClick: () => goTab("store"),
                  testId: "final",
                },
              ]}
            />
          </SettlementCard>
        </div>
      )}

      <div className="flex min-w-0 items-end gap-2 border-b border-sam-border">
        <div className="min-w-0 flex-1">
          <AdminTabs
            tabs={tabs}
            ariaLabel={t("admin_fin_settle_tabs_aria")}
            value={tab}
            syncUrl={false}
            idBase={TABS_ID_BASE}
            onChange={(id) => goTab(id as TabId)}
            className="!border-b-0"
          />
        </div>
        <AdminActionLink href={financeArchiveHref()} variant="ghost" size="sm" className="mb-1 shrink-0" data-settlement-archive-link="1">
          {t("admin_fin_settle_tab_archive")}
        </AdminActionLink>
      </div>

      <div id={adminTabPanelId(TABS_ID_BASE, tab)} role="tabpanel" className="min-w-0">
        {tab === "member" ? (
          <SettlementMemberPanel
            from={from}
            to={to}
            unit={unit}
            onUnit={setUnit}
            memberId={memberId}
            onOpenMember={(id) => patch({ member: id }, "push")}
          />
        ) : tab === "store" ? (
          <SettlementStorePanel
            from={from}
            to={to}
            unit={unit}
            onUnit={setUnit}
            storeId={storeId}
            onOpenStore={(id) => patch({ store: id }, "push")}
          />
        ) : tab === "queue" ? (
          summary.error ? (
            <AdminErrorState ko={ko} code={summary.error} httpStatus={summary.status} onRetry={() => void summary.reload()} />
          ) : (
            <SettlementQueuePanel counts={queue} />
          )
        ) : (
          <SettlementActionsPanel page={actions.data} error={actions.error} status={actions.status} onRetry={() => void actions.reload()} />
        )}
      </div>
    </div>
  );
}
