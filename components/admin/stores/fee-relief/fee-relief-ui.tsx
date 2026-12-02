"use client";

/**
 * 감면 탭 공용 부품 — 상태 칩 · 방식·대상 표기 · 다섯 숫자 카드 · 정산 원장 링크.
 * 금액은 DB 합계(minor) 를 표시만 한다 (계산 없음). 기간 표기는 계약의 `formatReliefWindow`(끝 − 1초).
 */
import type { MessageKey } from "@/lib/i18n/messages";
import { formatAdminPhpMinor } from "@/lib/admin/ui-standard/admin-format";
import { formatAdminShortId } from "@/components/admin/ui/AdminTechId";
import {
  formatReliefInstant,
  type FeeReliefLogEntry,
  type FeeReliefRule,
  type FeeReliefStatus,
  type FeeReliefTotals,
} from "@/lib/stores/fee-relief/fee-relief-contract";

export type ReliefT = (key: MessageKey, vars?: Record<string, string | number>) => string;

export type ReliefCategoryOption = { id: string; name: string };
export type ReliefTopicOption = { id: string; categoryId: string; name: string };

export type ReliefRuleRow = FeeReliefRule & { stoppedAt: string | null; status: FeeReliefStatus };

const STATUS_KEY: Record<FeeReliefStatus, MessageKey> = {
  scheduled: "admin_fee_relief_status_scheduled",
  active: "admin_fee_relief_status_active",
  ended: "admin_fee_relief_status_ended",
  stopped: "admin_fee_relief_status_stopped",
  cancelled: "admin_fee_relief_status_cancelled",
};

const STATUS_CLASS: Record<FeeReliefStatus, string> = {
  scheduled: "bg-sam-info-soft text-sam-info",
  active: "bg-sam-success-soft text-sam-success",
  ended: "bg-sam-surface-muted text-sam-muted",
  stopped: "bg-sam-danger-soft text-sam-danger",
  cancelled: "bg-sam-surface-muted text-sam-muted",
};

export function ReliefStatusChip({ status, t }: { status: FeeReliefStatus; t: ReliefT }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 sam-text-xxs font-semibold ${STATUS_CLASS[status]}`}
      data-fee-relief-status={status}
    >
      {t(STATUS_KEY[status])}
    </span>
  );
}

export const RELIEF_LOG_KEY: Record<FeeReliefLogEntry["action"], MessageKey> = {
  create: "admin_fee_relief_log_create",
  change_end: "admin_fee_relief_log_change_end",
  stop: "admin_fee_relief_log_stop",
  cancel: "admin_fee_relief_log_cancel",
  migrate: "admin_fee_relief_log_migrate",
};

export function reliefKindLabel(t: ReliefT, r: Pick<FeeReliefRule, "kind" | "reliefFeePercent">): string {
  return r.kind === "free"
    ? t("admin_fee_relief_kind_free")
    : t("admin_fee_relief_kind_rate", { pct: r.reliefFeePercent == null ? "—" : String(r.reliefFeePercent) });
}

export function reliefScopeLabel(
  t: ReliefT,
  r: Pick<FeeReliefRule, "scope" | "categoryId" | "topicId" | "storeIds">,
  categories: readonly ReliefCategoryOption[],
  topics: readonly ReliefTopicOption[]
): string {
  if (r.scope === "all") return t("admin_fee_relief_scope_all");
  if (r.scope === "category") {
    const name = categories.find((c) => c.id === r.categoryId)?.name ?? formatAdminShortId(r.categoryId);
    return t("admin_fee_relief_scope_category", { name });
  }
  if (r.scope === "topic") {
    const name = topics.find((c) => c.id === r.topicId)?.name ?? formatAdminShortId(r.topicId);
    return t("admin_fee_relief_scope_topic", { name });
  }
  return t("admin_fee_relief_scope_store", { n: r.storeIds.length });
}

/** 「HH:mm」 PHT — 집계 시각 표기 */
export function reliefAsOfTime(iso: string | null | undefined): string {
  const s = formatReliefInstant(iso);
  return s.length >= 16 ? s.slice(11, 16) : s;
}

export function reliefMoney(minor: number): string {
  return formatAdminPhpMinor(minor);
}

/** 취소·환불 감면은 빼는 값 — 0 이 아니면 「−₱43」 */
export function reliefMinusMoney(minor: number): string {
  return minor > 0 ? `−${formatAdminPhpMinor(minor)}` : formatAdminPhpMinor(0);
}

/** 매장 정산 원장을 「감면 내역만」으로 (원장 화면 주소 규칙: tab·store_id·state · 기간은 period·from·to) */
export function reliefLedgerHref(
  storeId: string,
  period?: { period: string; fromDay: string | null; toDay: string | null } | null
): string {
  const sp = new URLSearchParams({ tab: "ledger", store_id: storeId, state: "with_relief" });
  if (period && period.period !== "all") {
    sp.set("period", period.period);
    if (period.period === "custom") {
      if (period.fromDay) sp.set("from", period.fromDay);
      if (period.toDay) sp.set("to", period.toDay);
    }
  }
  return `/admin/store-settlements?${sp.toString()}`;
}

export function ReliefKpiGrid({
  t,
  totals,
  whole,
}: {
  t: ReliefT;
  /** 금액 칸·맞음 여부만 쓴다 — 「진행 중」 합계(금액만)도 받는다 */
  totals: Pick<
    FeeReliefTotals,
    "standardFeeMinor" | "feeChargedMinor" | "reliefMinor" | "reliefVoidedMinor" | "netReliefMinor" | "reconciles"
  > | null;
  /** 상세(규칙 전체) = 「정상 수수료」·「부과 수수료」 짧은 이름 */
  whole?: boolean;
}) {
  const cards: Array<{ key: string; label: MessageKey; value: string; strong?: boolean }> = [
    {
      key: "standard",
      label: whole ? "fee_relief_standard_fee" : "admin_fee_relief_kpi_standard",
      value: totals ? reliefMoney(totals.standardFeeMinor) : "—",
    },
    {
      key: "charged",
      label: whole ? "fee_relief_charged_fee" : "admin_fee_relief_kpi_charged",
      value: totals ? reliefMoney(totals.feeChargedMinor) : "—",
    },
    { key: "relief", label: "fee_relief_amount", value: totals ? reliefMoney(totals.reliefMinor) : "—" },
    {
      key: "voided",
      label: "fee_relief_voided",
      value: totals ? reliefMinusMoney(totals.reliefVoidedMinor) : "—",
    },
    { key: "net", label: "fee_relief_net", value: totals ? reliefMoney(totals.netReliefMinor) : "—", strong: true },
  ];
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" data-fee-relief-kpis="1">
        {cards.map((c) => (
          <div key={c.key} className="rounded-ui-rect border border-sam-border bg-sam-surface px-3 py-2" data-fee-relief-kpi={c.key}>
            <p className="sam-text-xxs text-sam-muted">{t(c.label)}</p>
            <p className={`mt-0.5 text-[20px] font-semibold tabular-nums ${c.strong ? "text-sam-success" : "text-sam-fg"}`}>{c.value}</p>
          </div>
        ))}
      </div>
      {totals && !totals.reconciles ? (
        <p className="rounded-ui-rect bg-sam-danger-soft px-3 py-2 sam-text-helper text-sam-danger" role="alert">
          {t("admin_fee_relief_not_reconciled")}
        </p>
      ) : null}
    </div>
  );
}
