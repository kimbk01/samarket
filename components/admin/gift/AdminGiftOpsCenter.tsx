"use client";

import { useSearchParams } from "next/navigation";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { AdminTabs } from "@/components/admin/ui/AdminTabs";
import {
  ADMIN_GIFT_OPS_FINANCE_SUBTABS,
  ADMIN_GIFT_OPS_TABS,
  parseAdminGiftOpsFinanceSubtab,
  parseAdminGiftOpsTab,
  type AdminGiftOpsTab,
} from "@/lib/gift-certificate/admin-gift-ops-tabs";
import { AdminGiftAuditPanel } from "@/components/admin/gift/panels/AdminGiftAuditPanel";
import { AdminGiftInstancesPanel } from "@/components/admin/gift/panels/AdminGiftInstancesPanel";
import { AdminGiftIssuancePanel } from "@/components/admin/gift/panels/AdminGiftIssuancePanel";
import { AdminGiftMoneyPanel } from "@/components/admin/gift/panels/AdminGiftMoneyPanel";
import { AdminGiftRecoveryPanel } from "@/components/admin/gift/panels/AdminGiftRecoveryPanel";
import { AdminGiftRedemptionsPanel } from "@/components/admin/gift/panels/AdminGiftRedemptionsPanel";
import { AdminGiftRevenuePanel } from "@/components/admin/gift/panels/AdminGiftRevenuePanel";
import { AdminGiftSummaryPanel } from "@/components/admin/gift/panels/AdminGiftSummaryPanel";

const TAB_LABEL = {
  dashboard: "gift_ops_tab_dashboard",
  products: "gift_ops_tab_products",
  applications: "gift_ops_tab_applications",
  instances: "gift_ops_tab_instances",
  usage: "gift_ops_tab_usage",
  settlement: "gift_ops_tab_settlement",
  history: "gift_ops_tab_finance",
  audit: "gift_ops_tab_audit",
} as const satisfies Record<AdminGiftOpsTab, string>;

const HISTORY_LABEL = {
  external: "gift_ops_finance_external",
  "store-cash": "gift_ops_finance_store_cash",
  recovery: "gift_ops_finance_recovery",
} as const;

/**
 * 상품권 관리 (플랫폼 감사 v3 §3-4) — 탭 8개 한 줄(AdminTabs, 주소 `?tab=`).
 * 과거 기록(환전·전환·회수)은 읽기 전용 묶음 하나로 둔다(주소 `?finance=`).
 */
export function AdminGiftOpsCenter() {
  const { safeT } = useI18n();
  const sp = useSearchParams();
  const rawTab = sp.get("tab");
  const tab = parseAdminGiftOpsTab(rawTab, { products: sp.get("products"), ledger: sp.get("ledger") });
  const id = sp.get("id")?.trim() ?? "";
  const financeSub = parseAdminGiftOpsFinanceSubtab(sp.get("finance"), sp.get("money"), rawTab);
  const q = sp.get("q")?.trim() ?? "";
  const status = sp.get("status")?.trim() ?? "";
  const storeId = sp.get("storeId")?.trim() ?? "";
  const create = sp.get("create") === "1";
  const createType = (sp.get("type")?.trim() ?? "").toUpperCase();
  const scopeFilter = (sp.get("scope")?.trim() ?? "ALL").toUpperCase();
  const range = sp.get("range")?.trim() ?? "all";
  const filter = sp.get("filter")?.trim() ?? "all";
  const event = sp.get("event")?.trim() ?? "";
  const number = sp.get("number")?.trim() ?? "";
  const balance = sp.get("balance")?.trim() ?? "";
  const focus = sp.get("focus")?.trim() ?? "";
  const pane = sp.get("pane")?.trim() ?? "";

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4" data-admin-gift-ops-center="1">
      <div className="space-y-1">
        <h1 className="text-[20px] font-semibold text-sam-fg">{safeT("gift_ops_center_title")}</h1>
        <p className="text-sm text-sam-muted">{safeT("gift_ops_center_desc")}</p>
      </div>

      <AdminTabs
        tabs={ADMIN_GIFT_OPS_TABS.map((t) => ({ id: t, label: safeT(TAB_LABEL[t]) }))}
        ariaLabel={safeT("gift_ops_tabs_label")}
        value={tab}
        resetParams={[
          "page",
          "id",
          "q",
          "status",
          "create",
          "type",
          "scope",
          "storeId",
          "range",
          "filter",
          "event",
          "number",
          "balance",
          "focus",
          "pane",
          "finance",
          "money",
          "products",
          "ledger",
        ]}
        idBase="admin-gift-ops-tabs"
      />

      {tab === "dashboard" ? <AdminGiftSummaryPanel range={range} /> : null}
      {tab === "products" || tab === "applications" ? (
        <AdminGiftIssuancePanel
          key={tab}
          productsSubtab={tab === "applications" ? "applications" : "products"}
          id={id}
          create={create}
          storeId={storeId}
          scopeFilter={scopeFilter}
          createType={createType}
          pane={pane}
          status={status}
          q={q}
        />
      ) : null}
      {tab === "instances" ? (
        <AdminGiftInstancesPanel id={id || number} q={q} status={status} balance={balance} focus={focus} />
      ) : null}
      {tab === "usage" ? <AdminGiftRedemptionsPanel filter={filter} q={q} /> : null}
      {tab === "settlement" ? <AdminGiftRevenuePanel storeId={storeId} /> : null}
      {tab === "history" ? (
        <div className="space-y-3" data-admin-gift-finance="1">
          <p className="text-[13px] text-sam-muted">{safeT("gift_ops_history_note")}</p>
          <AdminTabs
            tabs={ADMIN_GIFT_OPS_FINANCE_SUBTABS.map((s) => ({ id: s, label: safeT(HISTORY_LABEL[s]) }))}
            ariaLabel={safeT("gift_ops_tab_finance")}
            param="finance"
            value={financeSub}
            resetParams={["page", "id", "status", "q", "money"]}
            idBase="admin-gift-history-tabs"
          />
          {financeSub === "recovery" ? (
            <AdminGiftRecoveryPanel id={id} />
          ) : (
            <AdminGiftMoneyPanel
              moneySubtab={financeSub === "store-cash" ? "store-cash" : "external"}
              id={id}
              status={status}
            />
          )}
        </div>
      ) : null}
      {tab === "audit" ? <AdminGiftAuditPanel q={q} event={event} /> : null}
    </div>
  );
}
