import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { copyAdminB4Ops1Messages } from "@/lib/i18n/catalog/copy-admin-b4-ops1";
import { MESSAGES } from "@/lib/i18n/messages";
import { adminMemberSharedMessages } from "@/lib/i18n/catalog/admin-member-shared";
import {
  buildMemberListQueryString,
  parseMemberListQueryState,
} from "@/lib/admin-users/member-list-presentation";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

/**
 * Slice 6 — COMMON / SYSTEM ownership presentation only.
 * No new permission / audit / report / membership models.
 */
describe("Admin COMMON/SYSTEM ownership presentation contract", () => {
  it("maps Global Reports / Feed Growth / Trade audit / legacy paid to ownership titleKeys", () => {
    const menu = read("components/admin/admin-menu.ts");
    expect(menu).toContain('"global-reports": "admin_menu_reports_observation"');
    expect(menu).toContain('"ads-feed-applications": "admin_menu_ads_feed_applications"');
    expect(menu).toContain('"ads-applications": "admin_menu_ads_applications"');
    expect(menu).toContain('"ads-paid": "admin_menu_ads_paid_legacy"');
    expect(menu).toContain('"trade-audit": "admin_menu_trade_audit"');
    expect(menu).toContain('"audit-logs": "admin_menu_dev_audit"');
  });

  it("Member list presents SYSTEM privilege as orthogonal admin filter/column (not COMMON type tab)", () => {
    const page = read("components/admin/users/AdminUserListPage.tsx");
    const table = read("components/admin/users/AdminUserTable.tsx");

    // URL/query authority: privilege is its own axis (not roleFilter / Staff tab / 관계).
    const qs = buildMemberListQueryString({
      search: "",
      status: "",
      verify: "",
      store: "has_store",
      privilege: "admin",
      origin: "",
      joinedFrom: "",
      joinedTo: "",
      sort: "created_at_desc",
      page: 1,
      pageSize: 10,
    });
    expect(qs).toContain("privilege=admin");
    expect(qs).toContain("store=has_store");
    expect(qs).not.toContain("role=");
    expect(qs).not.toContain("relation=");
    const parsed = parseMemberListQueryState(new URLSearchParams(qs));
    expect(parsed.privilege).toBe("admin");
    expect(parsed.store).toBe("has_store");

    expect(page).toContain("privilegeFilter");
    expect(page).toMatch(/setPrivilegeFilter|activePrivilege/);
    expect(page).toContain("storeFilter");
    expect(page).not.toContain("roleFilter");
    expect(page).not.toContain('tab === "admin"');
    expect(page).not.toContain("admin_users_staff_page_title");
    expect(page).not.toContain("관계");

    expect(table).toContain('t("admin_users_admin_privilege")');
    expect(({ ...copyAdminB4Ops1Messages.ko, ...adminMemberSharedMessages.ko } as Record<string, string>).admin_users_admin_privilege).toBe("관리 권한");
    expect(table).toContain("memberListPrivilegeLabel");

    // Catalog still keeps staff ownership keys for other surfaces.
    const catalog = read("lib/i18n/catalog/admin.ts");
    expect(catalog).toContain("admin_users_staff_page_title");
    expect(catalog).toContain("admin_users_staff_privilege_banner");
  });

  it("Global audit page states audit_logs is not every Domain ledger", () => {
    const audit = read("components/admin/AdminAuditLogsPage.tsx");
    expect(audit).toContain("admin_audit_ownership_banner");
    expect(audit).toContain('data-testid="admin-audit-ownership-banner"');
  });

  it("Growth dashboard cards use Feed / observation titleKeys (not Trade promo)", () => {
    const dash = read("components/admin/customer-platform/CustomerPlatformDashboardPage.tsx");
    // Cards render from the Action Queue registry; Feed and Trade promo stay separate categories.
    // 감사 v2 (2026-12-01): 「전체 처리 대기함」 = 레지스트리 묶음 목록 (같은 원장, 카드 → 줄)
    expect(dash).toContain("AdminActionQueueGroupedList");
    const registry = read("lib/admin/admin-action-queue-registry.ts");
    // 감사 2026-11-24: 리다이렉트 없이 확인중 보기로 직접 (피드 = 신청 원장 · 거래 프로모 = 부스트)
    expect(registry).toMatch(/key: "feed_ad_requests"[\s\S]*?listHref: "\/admin\/advertising\/applications\?kind=feed_member&status=pending"/);
    // 감사 3단계 DB6: 거래 프로모 = 전체 광고 · 상위노출 · 마켓 · 승인 대기 (옛 boosts 주소 거치지 않음)
    expect(registry).toMatch(/key: "trade_promo_pending"[\s\S]*?listHref: "\/admin\/advertising\/ads\?group=promotion&domain=trade&status=pending"/);
  });

  it("ko/en catalogs define Slice 6 ownership keys", () => {
    /** 언어 SSOT S5: 키당 원본 1곳 — ko·en 정의 여부로 확인 */
    for (const key of [
      "admin_menu_reports_observation",
      "admin_menu_ads_feed_applications",
      "admin_menu_ads_paid_legacy",
      "admin_menu_trade_audit",
      "admin_users_staff_page_title",
      "admin_users_staff_privilege_banner",
      "admin_users_col_staff_person",
      "admin_users_col_staff_user_id",
      "admin_audit_ownership_banner",
    ] as const) {
      expect(MESSAGES.ko[key], key).toBeTruthy();
      expect(MESSAGES.en[key], key).toBeTruthy();
    }
  });
});
