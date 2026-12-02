"use client";

import { useRouter } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import type { MessageKey } from "@/lib/i18n/messages";
import {
  SETTLEMENT_QUEUE_ITEMS,
  formatSettlementInt,
  formatSettlementPhp,
  formatSettlementPhp2,
  queueItemAmount,
  type SettlementQueueCounts,
  type SettlementQueueKey,
} from "@/lib/finance/settlement/settlement-contract";
import {
  SettlementPermissionCell,
  SettlementTableBox,
  SideBadge,
  TD,
  TD_LEFT,
  TH,
  rowGoProps,
} from "@/components/admin/finance/settlement/SettlementShared";

const TASK_KEYS: Record<SettlementQueueKey, MessageKey> = {
  point_charge: "admin_fin_settle_queue_point_charge",
  cash_charge: "admin_fin_settle_queue_cash_charge",
  coin_withdrawal: "admin_fin_settle_queue_coin_withdrawal",
  gift_payout: "admin_fin_settle_queue_gift_payout",
  fee_review: "admin_fin_settle_queue_fee_review",
  platform_coupon: "admin_fin_settle_queue_platform_coupon",
};

/** 처리 대기 — 건수·금액(PHP)·처리 권한, 줄을 누르면 그 처리 화면 (Coin 출금은 할 일 이름에 Coin 단위) */
export function SettlementQueuePanel({ counts }: { counts: SettlementQueueCounts | null }) {
  const { t } = useI18n();
  const router = useRouter();
  return (
    <div data-settlement-panel="queue">
      <SettlementTableBox>
        <thead>
          <tr className="bg-sam-app text-sam-fg">
            <th className={TH}>{t("admin_fin_settle_side_col")}</th>
            <th className={`${TH} !text-left`}>{t("admin_fin_settle_task_col")}</th>
            <th className={TH}>{t("admin_fin_settle_waiting_col")}</th>
            <th className={TH}>{t("admin_fin_settle_amount_php")}</th>
            <th className={`${TH} !text-left`}>{t("admin_fin_settle_permission_col")}</th>
          </tr>
        </thead>
        <tbody>
          {SETTLEMENT_QUEUE_ITEMS.map((item) => {
            const { count, amount } = queueItemAmount(counts, item.key);
            return (
              <tr key={item.key} {...rowGoProps(() => router.push(item.href))} data-settlement-queue={item.key}>
                <td className={TD}>
                  <SideBadge side={item.side}>{t(item.side === "member" ? "admin_fin_settle_member" : "admin_fin_settle_store")}</SideBadge>
                </td>
                <td className={`${TD_LEFT} ${count > 0 ? "font-bold" : ""}`}>{t(TASK_KEYS[item.key])}</td>
                <td className={`${TD} ${count > 0 ? "font-bold text-sam-warning" : ""}`}>{formatSettlementInt(count)}</td>
                <td className={TD}>
                  {item.unit === "coin"
                    ? formatSettlementInt(amount)
                    : item.unit === "php_minor"
                      ? formatSettlementPhp2(amount)
                      : formatSettlementPhp(amount)}
                </td>
                <td className={TD_LEFT}>
                  <SettlementPermissionCell permission={item.permission} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </SettlementTableBox>
    </div>
  );
}
