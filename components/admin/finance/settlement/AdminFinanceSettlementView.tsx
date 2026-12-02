"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { FinanceAdminNav } from "@/components/finance/FinanceAdminNav";
import { AdminChipButton } from "@/components/admin/ui/AdminChipButton";
import { AdminTabs, adminTabPanelId, type AdminTabItem } from "@/components/admin/ui/AdminTabs";
import { AdminErrorState, AdminLoadingState } from "@/components/admin/ui/AdminStateViews";
import { financeArchiveHref } from "@/lib/finance/routes";
import type { ArchiveBackupItem } from "@/lib/finance/archive/archive-backup";
import {
  SETTLEMENT_DEFAULT_UNIT,
  SETTLEMENT_QUEUE_ITEMS,
  formatSettlementInt,
  formatSettlementPhp,
  formatSettlementPhp2,
  isSettlementUuid,
  num,
  parseSettlementDay,
  parseSettlementIncludeTest,
  parseSettlementSource,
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
import {
  SettlementCard,
  SettlementSourceContext,
  SettlementTiles,
  periodText,
  useSettlementFetch,
} from "@/components/admin/finance/settlement/SettlementShared";
import { SettlementMemberPanel } from "@/components/admin/finance/settlement/SettlementMemberPanel";
import { SettlementStorePanel } from "@/components/admin/finance/settlement/SettlementStorePanel";
import { SettlementQueuePanel } from "@/components/admin/finance/settlement/SettlementQueuePanel";
import { SettlementActionsPanel } from "@/components/admin/finance/settlement/SettlementActionsPanel";

const TAB_IDS = ["member", "store", "queue", "actions"] as const;
type TabId = (typeof TAB_IDS)[number];
/** 보관 기록 탭 = 압축 보관함 화면(/admin/finance/archive)으로 이동 */
const ARCHIVE_TAB = "archive";
const TABS_ID_BASE = "admin-finance-settlement";

/** 예전 처리 대기 링크(`/admin/finance#action-required` 등)는 처리 대기 탭으로 연다 */
const QUEUE_HASHES = new Set(["#action-required", "#coin-withdrawals", "#obligations"]);

type SummaryRoot = { member: MemberLedgerPage; store: StoreLedgerPage; queue: SettlementQueueCounts; can_archive?: boolean };

/**
 * 결제·정산 한 화면 (/admin/finance) — 시안 docs/audit/admin-finance-settlement-mockup-2026-12-01.html
 * 위: [운영 현재 | 삭제 전 보관 기록] · 기간(필리핀 날짜) · [이번 달 | 지난달 | 전체] · [실제 | 시험 포함] ·
 *     요약 띠(회원 | 매장) · 탭 [회원] [매장] [처리 대기] [관리자 조치] [보관 기록].
 * 「삭제 전 보관 기록」 = 같은 화면을 보관 기록 압축본으로 다시 계산(주소 src=archive, 최고관리자만). 「보관 기록」 탭 = 압축 보관함 화면(/admin/finance/archive).
 * 주소: tab · from · to · unit(기본 월) · test · member · store (뒤로 가기로 목록 복귀).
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
  const includeTest = parseSettlementIncludeTest(sp.get("test"));
  const archiveSrc = parseSettlementSource(sp.get("src")) === "archive";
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

  const summaryQuery = settlementQuery({ view: "summary", from, to, test: includeTest });
  const summary = useSettlementFetch<SummaryRoot>(summaryQuery, "root");
  const actions = useSettlementFetch<SettlementActionPage>(settlementQuery({ view: "actions", limit: 1 }));
  // 보관 기록은 최고관리자만 — 요약 응답의 can_archive 로 판단(보관 목록을 매번 읽어 403 을 받지 않는다)
  // 필터를 바꿔 요약을 다시 읽는 동안에도 값이 깜빡이지 않게 마지막으로 받은 값을 유지한다
  const [canArchive, setCanArchive] = useState(false);
  const summaryCanArchive = summary.data ? summary.data.can_archive === true : null;
  if (summaryCanArchive != null && summaryCanArchive !== canArchive) setCanArchive(summaryCanArchive);
  const [archiveCount, setArchiveCount] = useState<number | null>(null);
  useEffect(() => {
    if (!canArchive) return;
    let alive = true;
    // 보관 기록 표 수 — 최고관리자에게만 읽는다
    void fetch("/api/admin/finance/archive", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { ok?: boolean; items?: ArchiveBackupItem[] } | null) => {
        if (alive && j?.ok && Array.isArray(j.items)) setArchiveCount(j.items.length);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [canArchive]);

  const setPreset = (p: SettlementPreset) => {
    const r = settlementPresetRange(p);
    patch({ from: r.from, to: r.to });
  };
  const setUnit = (u: SettlementUnit) => patch({ unit: u === SETTLEMENT_DEFAULT_UNIT ? null : u });
  const setIncludeTest = (v: boolean) => patch({ test: v ? "1" : null });
  const setSource = useCallback(
    (archive: boolean) => patch({ src: archive ? "archive" : null, member: null, store: null }),
    [patch]
  );
  const goArchive = () => router.push(financeArchiveHref());
  // 시작일이 종료일보다 뒤가 되면 다른 쪽을 같은 날로 맞춘다 (API 400 으로 모든 칸이 오류가 되지 않게)
  const setFrom = (v: string | null) => patch(v && to && v > to ? { from: v, to: v } : { from: v });
  const setTo = (v: string | null) => patch(v && from && v < from ? { from: v, to: v } : { to: v });
  const sourceState = useMemo(() => ({ archive: archiveSrc, canArchive, setArchive: setSource }), [archiveSrc, canArchive, setSource]);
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
    { id: ARCHIVE_TAB, label: t("admin_fin_settle_tab_archive"), count: archiveCount },
  ];

  const period = periodText(from, to, t("admin_fin_settle_period_all"));

  return (
    <SettlementSourceContext.Provider value={sourceState}>
    <div className="min-w-0 space-y-4" data-admin-finance-settlement="1">
      <FinanceAdminNav ko={ko} />

      <div className="flex flex-wrap items-center gap-2" data-settlement-filter="1">
        <span className="inline-flex flex-wrap gap-1" data-settlement-source={archiveSrc ? "archive" : "live"}>
          <AdminChipButton selected={!archiveSrc} onClick={() => setSource(false)}>
            {t("admin_fin_settle_src_live")}
          </AdminChipButton>
          {canArchive || archiveSrc ? (
            <AdminChipButton selected={archiveSrc} onClick={() => setSource(true)} data-settlement-source-archive="1">
              {t("admin_fin_settle_src_archive")}
            </AdminChipButton>
          ) : null}
        </span>
        <input
          type="date"
          aria-label={t("admin_fin_settle_from_aria")}
          className="h-9 rounded-ui-rect border border-sam-border bg-sam-surface px-2 text-[13px]"
          value={from ?? ""}
          max={to ?? undefined}
          onChange={(e) => setFrom(parseSettlementDay(e.target.value))}
        />
        <span className="text-sam-muted">~</span>
        <input
          type="date"
          aria-label={t("admin_fin_settle_to_aria")}
          className="h-9 rounded-ui-rect border border-sam-border bg-sam-surface px-2 text-[13px]"
          value={to ?? ""}
          min={from ?? undefined}
          onChange={(e) => setTo(parseSettlementDay(e.target.value))}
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
        <span className="inline-flex flex-wrap gap-1" data-settlement-test={includeTest ? "1" : "0"}>
          <AdminChipButton selected={!includeTest} onClick={() => setIncludeTest(false)}>
            {t("admin_fin_settle_mode_real")}
          </AdminChipButton>
          <AdminChipButton selected={includeTest} onClick={() => setIncludeTest(true)}>
            {t("admin_fin_settle_mode_test")}
          </AdminChipButton>
        </span>
      </div>

      {archiveSrc ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface-muted px-3 py-2 text-[13px]"
          data-settlement-archive-bar="1"
        >
          <span className="font-bold">{t("admin_fin_settle_src_archive")}</span>
          <span className="text-sam-muted">{t("admin_fin_settle_src_archive_bar")}</span>
          <AdminChipButton selected={false} onClick={() => setSource(false)}>
            {t("admin_fin_settle_src_back_live")}
          </AdminChipButton>
          <AdminChipButton selected={false} onClick={goArchive}>
            {t("admin_fin_settle_src_archive_list")}
          </AdminChipButton>
        </div>
      ) : canArchive ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2 text-[13px]"
          data-settlement-live-bar="1"
        >
          <span className="font-bold">{t("admin_fin_settle_src_live")}</span>
          <span className="text-sam-muted">{t("admin_fin_settle_src_live_bar")}</span>
          <AdminChipButton selected={false} onClick={() => setSource(true)}>
            {t("admin_fin_settle_src_archive_view")}
          </AdminChipButton>
        </div>
      ) : null}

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
                      {!includeTest && num(m.totals?.sandbox_php) > 0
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

      <AdminTabs
        tabs={tabs}
        ariaLabel={t("admin_fin_settle_tabs_aria")}
        value={tab}
        syncUrl={false}
        idBase={TABS_ID_BASE}
        onChange={(id) => (id === ARCHIVE_TAB ? goArchive() : goTab(id as TabId))}
      />

      <div id={adminTabPanelId(TABS_ID_BASE, tab)} role="tabpanel" className="min-w-0">
        {tab === "member" ? (
          <SettlementMemberPanel
            from={from}
            to={to}
            unit={unit}
            includeTest={includeTest}
            onUnit={setUnit}
            memberId={memberId}
            onOpenMember={(id) => patch({ member: id }, "push")}
            onAdjusted={() => void summary.reload()}
          />
        ) : tab === "store" ? (
          <SettlementStorePanel
            from={from}
            to={to}
            unit={unit}
            includeTest={includeTest}
            onUnit={setUnit}
            storeId={storeId}
            onOpenStore={(id) => patch({ store: id }, "push")}
          />
        ) : tab === "queue" ? (
          summary.error ? (
            <AdminErrorState ko={ko} code={summary.error} httpStatus={summary.status} onRetry={() => void summary.reload()} />
          ) : !queue ? (
            <AdminLoadingState ko={ko} />
          ) : (
            <SettlementQueuePanel counts={queue} />
          )
        ) : (
          <SettlementActionsPanel page={actions.data} error={actions.error} status={actions.status} onRetry={() => void actions.reload()} />
        )}
      </div>
    </div>
    </SettlementSourceContext.Provider>
  );
}
