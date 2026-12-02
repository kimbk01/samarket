import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 메뉴(admin-menu)가 어드민 문구를 조회한다
import { describe, expect, it } from "vitest";
import {
  ADMIN_ACTION_QUEUE_REGISTRY,
  getAdminActionQueueCategoryDef,
  menuKeysHaveUnavailableAdminQueue,
  sumAdminQueueCountsForMenuKeys,
  type AdminActionQueueCategory,
  type AdminActionQueueCategoryResult,
} from "@/lib/admin/admin-action-queue-registry";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildAdminActionQueueCountsRpcParams,
  ADMIN_QUEUE_LEDGER_DELIVERY_KINDS,
  ADMIN_QUEUE_LEDGER_POPUP_KIND,
  EVENT_OWNER_REQUEST_ADMIN_ACTIONABLE_STATUSES,
  DELIVERY_ALERT_ADMIN_ACTIONABLE_STATUSES,
} from "@/lib/admin/admin-action-queue";
import { POINT_CHARGE_OPEN_STATUSES } from "@/lib/points/admin-point-charge-list-query";
import { adminMenu, filterMenuForPublicSidebar, type AdminMenuItem } from "@/components/admin/admin-menu";

/**
 * 감사 2026-11-24 (docs/audit/admin-notification-full-audit-2026-11-24.md):
 * 카드 숫자 = 카드가 여는 목록의 기본 보기. 레지스트리 계약 「listHref — Admin list that shows exactly the rows counted」.
 * 링크·상태값·권한·배지 메뉴를 한 표로 고정한다 — 바꾸면 이 표와 목록 화면을 함께 바꾼다.
 */
const EXPECTED_LIST_HREF: Partial<Record<AdminActionQueueCategory, string>> = {
  delivery_alerts: "/admin/delivery-alerts",
  orders_attention: "/admin/store-orders?queue=admin_attention&period=last_7_days",
  settlements_actionable: "/admin/store-settlements?state=review_required",
  cash_charges: "/admin/delivery-ads/cash-charges",
  user_charges: "/admin/point-charges?status=open",
  coin_withdrawals: "/admin/finance/withdrawals?status=REQUESTED",
  reports: "/admin/reports?domain=trade",
  community_reports: "/admin/community/reports?status=pending",
  store_reports: "/admin/store-reports?status=open",
  messenger_actionable: "/admin/chats/reported?type=messenger",
  delivery_ad_ops: "/admin/advertising/approvals?kind=delivery_banner,delivery_sponsored",
  feed_ad_requests: "/admin/advertising/applications?kind=feed_member&status=pending",
  trade_promo_pending: "/admin/advertising/boosts?domain=trade&status=pending",
  platform_popup_pending: "/admin/advertising/approvals?kind=popup_owner",
  event_owner_requests: "/admin/platform-event-owner-requests?status=pending",
  partner_pending: "/admin/delivery-ads/partner?status=PENDING_REVIEW",
  support_actionable: "/admin/support?filter=ACTIONABLE#action-required",
  store_applications: "/admin/stores?status=actionable",
  store_inquiry_open: "/admin/store-inquiries?status=open",
};

/** 목록 API 가 실제로 요구하는 권한 (requireAdminPermission / 도메인 가드). */
const EXPECTED_PERMISSION: Partial<Record<AdminActionQueueCategory, string | null>> = {
  orders_attention: "business", // app/api/admin/store-orders/ops
  settlements_actionable: "business",
  cash_charges: "business",
  user_charges: "point",
  coin_withdrawals: "business",
  reports: "reports",
  store_reports: "business", // app/api/admin/store-reports (DIPICK 감사 v2 매장-10)
  messenger_actionable: "chats", // requireChatAdmin
  support_actionable: "support", // app/api/admin/support/cases
};

function hrefStatus(href: string): string | null {
  return new URL(href, "https://admin.local").searchParams.get("status");
}

function publicMenuKeys(): Set<string> {
  const out = new Set<string>();
  const walk = (items: AdminMenuItem[]) => {
    for (const it of items) {
      out.add(it.key);
      if (it.children?.length) walk(it.children);
    }
  };
  walk(filterMenuForPublicSidebar(adminMenu));
  return out;
}

describe("Admin Action Queue — count = CTA list (감사 2026-11-24)", () => {
  it("every active category opens the pinned list view", () => {
    for (const d of ADMIN_ACTION_QUEUE_REGISTRY) {
      if (d.lifecycle !== "active") continue;
      expect(d.listHref, d.key).toBe(EXPECTED_LIST_HREF[d.key]);
    }
  });

  it("the status the CTA opens equals the status the count uses", () => {
    const p = buildAdminActionQueueCountsRpcParams(new Date("2026-11-24T00:00:00Z"));
    expect(hrefStatus(getAdminActionQueueCategoryDef("user_charges").listHref!)).toBe("open");
    expect([...POINT_CHARGE_OPEN_STATUSES].sort()).toEqual([...(p.user_charge_statuses as string[])].sort());
    expect(hrefStatus(getAdminActionQueueCategoryDef("coin_withdrawals").listHref!)).toBe(p.coin_withdrawal_status);
    expect(hrefStatus(getAdminActionQueueCategoryDef("partner_pending").listHref!)).toBe(p.partner_status);
    expect(hrefStatus(getAdminActionQueueCategoryDef("store_reports").listHref!)).toBe(p.store_report_status);
    expect(hrefStatus(getAdminActionQueueCategoryDef("store_inquiry_open").listHref!)).toBe(p.store_inquiry_status);
  });

  it("delivery alerts / delivery ads count the same set the list's default view shows (단계 2)", () => {
    const p = buildAdminActionQueueCountsRpcParams(new Date("2026-11-24T00:00:00Z"));
    expect(p.delivery_alert_statuses).toEqual([...DELIVERY_ALERT_ADMIN_ACTIONABLE_STATUSES]);
    const alertsRoute = readFileSync(join(process.cwd(), "app/api/admin/delivery-operation-alerts/route.ts"), "utf8");
    expect(alertsRoute).toContain('evQ.in("event_status", ["open", "acknowledged", "muted"])');
    // 감사 v3 6-1 (DB 20271202170000): 배달 광고 운영 · 팝업 승인 대기 = 승인 대기 화면과 같은 원장·같은 거름
    const href = (k: AdminActionQueueCategory) =>
      new URL(getAdminActionQueueCategoryDef(k).listHref!, "https://admin.local").searchParams.get("kind");
    expect(href("delivery_ad_ops")).toBe([...ADMIN_QUEUE_LEDGER_DELIVERY_KINDS].join(","));
    expect(href("platform_popup_pending")).toBe(ADMIN_QUEUE_LEDGER_POPUP_KIND);
    const migration = readFileSync(
      join(process.cwd(), "supabase/migrations/20271202170000_admin_action_queue_counts_ledger_parity.sql"),
      "utf8"
    );
    expect(migration).toContain("from public.admin_ads_ledger_rows(");
    expect(migration).toContain("l.status_tab = 'pending' and coalesce(l.deleted, false) = false");
    expect(migration).toContain("l.kind in ('delivery_banner', 'delivery_sponsored')");
    expect(migration).toContain("l.kind = 'popup_owner'");
    expect(migration).not.toContain("admin_delivery_ad_campaign_index");
    expect(migration).not.toContain("platform_popup_owner_requests");
    // 목록 승인 대기 = 원장 status_tab pending (approval-queue.ts) — 같은 함수
    const approvals = readFileSync(join(process.cwd(), "lib/admin/ads-console/server/load-ads-console.ts"), "utf8");
    expect(approvals).toContain('ADS_CONSOLE_LEDGER_ROWS_RPC = "admin_ads_ledger_rows"');
    expect(p.delivery_ad_pending_asset).toBe("delivery-ads/pending/admin-production");
  });

  it("store event requests count the list's ?status=pending set (감사 v3 6-1 누락)", () => {
    const p = buildAdminActionQueueCountsRpcParams(new Date("2026-12-02T00:00:00Z"));
    expect(hrefStatus(getAdminActionQueueCategoryDef("event_owner_requests").listHref!)).toBe("pending");
    expect(p.event_owner_request_statuses).toEqual([...EVENT_OWNER_REQUEST_ADMIN_ACTIONABLE_STATUSES]);
    expect([...EVENT_OWNER_REQUEST_ADMIN_ACTIONABLE_STATUSES]).toEqual(["submitted", "under_review"]);
    const review = readFileSync(join(process.cwd(), "lib/platform-event-owner-requests/admin-review.ts"), "utf8");
    expect(review).toContain('if (status === "pending") q = q.in("request_status", [...OWNER_EVENT_PROMO_PENDING_STATUSES]);');
    const migration = readFileSync(
      join(process.cwd(), "supabase/migrations/20271202170000_admin_action_queue_counts_ledger_parity.sql"),
      "utf8"
    );
    expect(migration).toContain("jsonb_build_object('event_owner_requests', v)");
  });

  it("requiredPermission mirrors the list API permission", () => {
    for (const [key, perm] of Object.entries(EXPECTED_PERMISSION)) {
      expect(getAdminActionQueueCategoryDef(key as AdminActionQueueCategory).requiredPermission, key).toBe(perm);
    }
  });

  it("sidebar badge keys are visible menu items (never a hidden section)", () => {
    const visible = publicMenuKeys();
    for (const d of ADMIN_ACTION_QUEUE_REGISTRY) {
      for (const k of d.sidebarMenuKeys) {
        expect(visible.has(k), `${d.key} → ${k}`).toBe(true);
      }
    }
  });

  it("collapsed group badge counts a category once even when two children map it", () => {
    const cats: AdminActionQueueCategoryResult[] = [
      { key: "user_charges", count: 3, status: "ok", inTotal: true, nextActor: "admin", listHref: "/a" },
      { key: "cash_charges", count: 2, status: "ok", inTotal: true, nextActor: "admin", listHref: "/b" },
      { key: "reports", count: null, status: "unavailable", inTotal: true, nextActor: "admin", listHref: "/c" },
    ];
    // 광고 설계 v4 7-18 (2026-12-01): user_charges · cash_charges → store-finance-admin + ads-authority-charge-inquiry (충전 승인 한 곳)
    expect(sumAdminQueueCountsForMenuKeys(["store-finance-admin", "ads-authority-charge-inquiry"], cats)).toBe(5);
    expect(sumAdminQueueCountsForMenuKeys(["ads-authority-charge-inquiry"], cats)).toBe(5);
    expect(sumAdminQueueCountsForMenuKeys([], cats)).toBe(0);
    expect(menuKeysHaveUnavailableAdminQueue(["reports-posts"], cats)).toBe(true);
    expect(menuKeysHaveUnavailableAdminQueue(["ads-authority-charge-inquiry"], cats)).toBe(false);
  });
});
