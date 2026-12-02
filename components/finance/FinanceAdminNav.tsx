"use client";

import Link from "next/link";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { usePathname, useSearchParams } from "next/navigation";
import { ADMIN_FINANCE_NAV, type AdminFinanceNavKey } from "@/lib/finance/routes";
import type { MessageKey } from "@/lib/i18n/message-key";

/**
 * 재무 상단 탭 글자 — 키로만 (DIPICK 어드민 감사 v2 주문-3: 주문 탭 = 「주문별 금액 추적」, 지급 없음 계약).
 * Point·Coin·Cash 는 두 언어 같은 화폐 이름이라 글자 그대로 쓴다.
 */
const ADMIN_FINANCE_NAV_LABEL: Record<AdminFinanceNavKey, { key: MessageKey } | { text: string }> = {
  transactions: { key: "admin_dv2_orders_fin_nav_transactions" },
  stores: { key: "admin_dv2_orders_fin_nav_stores" },
  orders: { key: "admin_dv2_orders_fin_nav_orders" },
  point: { text: "Point" },
  coin: { text: "Coin" },
  cash: { text: "Cash" },
  outstanding: { key: "admin_dv2_orders_fin_nav_outstanding" },
  ads: { key: "admin_dv2_orders_fin_nav_ads" },
  conversions: { key: "admin_dv2_orders_fin_nav_conversions" },
  withdrawals: { key: "admin_dv2_orders_fin_nav_withdrawals" },
  settings: { key: "admin_dv2_orders_fin_nav_settings" },
  archive: { key: "admin_finance_archive_nav" },
};

/** `ko` 는 호출부 호환용 — 탭 글자는 문구 키(`t`)로만 정한다. */
export function FinanceAdminNav(_props: { ko: boolean }) {
  const { t } = useI18n();
  const pathname = usePathname() || "";
  const sp = useSearchParams();
  const wallet = (sp.get("wallet") || "").toUpperCase();

  return (
    <nav
      className="flex flex-wrap gap-1.5 border-b border-sam-border pb-2"
      data-finance-admin-nav="1"
      aria-label={t("admin_finance_finance_navigation")}
    >
      {ADMIN_FINANCE_NAV.map((item) => {
        const href = item.href();
        const pathOnly = href.split("?")[0];
        let active = false;
        if (item.key === "point") {
          active = pathname.includes("/transactions") && wallet === "POINT";
        } else if (item.key === "coin") {
          active = pathname.includes("/transactions") && wallet === "COIN";
        } else if (item.key === "cash") {
          active = pathname.includes("/transactions") && wallet === "CASH";
        } else if (item.key === "transactions") {
          // /admin/finance 는 결제·정산 한 화면 — 「전체 거래」 칩은 거래 목록 주소에서만 켠다
          active = pathname === "/admin/finance/transactions" && !wallet;
        } else if (item.key === "conversions") {
          active =
            pathname.startsWith("/admin/finance/conversions") ||
            (pathname.includes("/transactions") && (sp.get("type") || "").includes("CONVERT"));
        } else {
          active = pathname === pathOnly || pathname.startsWith(`${pathOnly}/`);
        }
        return (
          <Link
            key={item.key}
            href={href}
            className={`rounded-ui-rect px-2.5 py-1.5 sam-text-helper font-medium ${
              active
                ? "bg-signature/10 text-signature"
                : "border border-sam-border bg-sam-app text-sam-fg"
            }`}
            data-finance-nav={item.key}
          >
            {(() => {
              const l = ADMIN_FINANCE_NAV_LABEL[item.key];
              return "key" in l ? t(l.key) : l.text;
            })()}
          </Link>
        );
      })}
    </nav>
  );
}
