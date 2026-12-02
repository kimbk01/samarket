/**
 * ARO-IA-001 — Domain ↔ Common connection contract (Community starting evidence).
 * Navigation/labels/cross-links only — owners must stay unchanged.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 — 이 시험은 어드민 문구를 검사한다 (전역 준비 파일에서 옮김, C3 2026-11-11)
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { adminMenu, collectAdminMenuPathEntries } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";
import { resolveActiveWorkspace } from "@/lib/admin/admin-workspace-routing";
import { withAdminReturnTo } from "@/lib/admin/admin-operation-return-context";
import {
  ARO_IA_001_ADS_HUB_PATH,
  ARO_IA_001_COMMUNITY_POINT_POLICIES_PATH,
  ARO_IA_001_COMMUNITY_PROMOTIONS_PATH,
  ARO_IA_001_COMMUNITY_REPORTS_PATH,
  ARO_IA_001_COMMUNITY_SECTION_KEYS,
  ARO_IA_001_FINANCE_POINT_POLICIES_PATH,
  ARO_IA_001_OWNERS,
} from "@/lib/admin/aro-ia-001-community-common-links";
import { MESSAGES } from "@/lib/i18n/messages";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("ARO-IA-001 Community Domain ↔ Common connection", () => {
  it("T1 — Community sidebar section grouping present", () => {
    const community = findAdminMenuByKey(adminMenu, "community");
    expect(community?.children?.map((c) => c.key)).toEqual([...ARO_IA_001_COMMUNITY_SECTION_KEYS]);
    for (const key of ARO_IA_001_COMMUNITY_SECTION_KEYS) {
      const section = findAdminMenuByKey(adminMenu, key);
      expect(section?.path, key).toBeUndefined();
      expect((section?.children?.length ?? 0) > 0, key).toBe(true);
    }
  });

  it("T2/T4 — Community promotion owner stays point_promotion_orders; Ads hub is not writer", () => {
    // 설계 v2 §B-3 · §C-12 (Owner 승인): 리다이렉트 → 커뮤니티 범위 화면. 전체 상위노출(거래 포함)은 링크로 유지.
    // 광고 어드민 통합 (Owner 「권장안대로 승인」 2026-12-01 · 설계 v3 §4): 옛 목록 → 전체 광고(상위노출 · 정보공유) 로 넘김
    const promoPage = read("app/admin/community/promotions/page.tsx");
    expect(promoPage).toContain("redirect(");
    expect(promoPage).toContain('adsConsoleLegacyRedirectHref("/admin/community/promotions"');
    const promoScreen = read("components/admin/community/promotions/AdminCommunityPromotionsPage.tsx");
    expect(promoScreen).toContain("/api/admin/community-promotion-orders");
    expect(promoScreen).toContain("/admin/advertising/boosts");
    expect(ARO_IA_001_OWNERS.promotion).toBe("point_promotion_orders");
    const adsHub = read("components/admin/stores/AdminDeliveryAdsControlPlane.tsx");
    expect(adsHub).toContain("ads-hub-to-community-promo");
    expect(adsHub).not.toContain(`data-admin-writer="${ARO_IA_001_OWNERS.promotion}"`);
  });

  it("T5/T7 — Community Point policy uses board_point_policies; no parallel writer", () => {
    const page = read("components/admin/community/AdminCommunityPointPoliciesPage.tsx");
    expect(page).toContain("/api/admin/point-policies/board");
    expect(page).toContain("community-point-to-finance");
    expect(page).toContain("ARO_IA_001_FINANCE_POINT_POLICIES_PATH");
    expect(page).not.toContain("createCommunityPointPolicyTable");
  });

  it("T6 — Finance → Community Point contextual link (not primary nav)", () => {
    const finance = read("components/admin/point-policies/AdminPointPolicyPage.tsx");
    expect(finance).toContain("finance-point-to-community");
    expect(finance).toContain("ARO_IA_001_COMMUNITY_POINT_POLICIES_PATH");
    const adsWorkspace = findAdminMenuByKey(adminMenu, "ads");
    const adsLeafKeys: string[] = [];
    const walk = (nodes: { key: string; children?: { key: string; children?: unknown[] }[] }[]) => {
      for (const n of nodes) {
        adsLeafKeys.push(n.key);
        if (n.children?.length) walk(n.children as typeof nodes);
      }
    };
    walk(adsWorkspace?.children ?? []);
    expect(adsLeafKeys).not.toContain("community-promotions");
    expect(adsLeafKeys).not.toContain("community-point-policies");
  });

  it("T8/T9/T10 — Report owners distinct; Support not merged", () => {
    const reportsLib = read("lib/community-feed/admin-community-reports.ts");
    const reportsUi = read("components/admin/community/AdminCommunityReportsPage.tsx");
    expect(reportsLib).toContain(ARO_IA_001_OWNERS.report);
    expect(reportsUi).toContain("community-report-to-support");
    expect(reportsUi).toContain("ARO_IA_001_COMMUNITY_SUPPORT_PATH");
    expect(reportsUi).not.toContain("autoCreateSupportCase");
  });

  it("T11 — no duplicate primary path leaves; Community paths stay Community workspace", () => {
    const entries = collectAdminMenuPathEntries(adminMenu);
    const counts = new Map<string, string[]>();
    for (const e of entries) {
      const list = counts.get(e.path) ?? [];
      list.push(e.key);
      counts.set(e.path, list);
    }
    expect([...counts.entries()].filter(([, keys]) => keys.length > 1)).toEqual([]);

    for (const route of [
      ARO_IA_001_COMMUNITY_PROMOTIONS_PATH,
      ARO_IA_001_COMMUNITY_POINT_POLICIES_PATH,
      ARO_IA_001_COMMUNITY_REPORTS_PATH,
    ]) {
      expect(resolveActiveWorkspace(route, "master").id).toBe("community");
    }
  });

  it("T12 — returnTo helper preserves Community context", () => {
    const href = withAdminReturnTo(ARO_IA_001_ADS_HUB_PATH, ARO_IA_001_COMMUNITY_PROMOTIONS_PATH);
    expect(href).toContain("returnTo=%2Fadmin%2Fcommunity%2Fpromotions");
    expect(href.startsWith(ARO_IA_001_ADS_HUB_PATH)).toBe(true);
  });

  it("T13 — labels clarify scope without Feed Ads wording", () => {
    /**
     * 언어 SSOT S5(2026-11-08): 문구 원본이 키당 1곳이 되어 화면 값(`MESSAGES`)으로 확인한다.
     * 이전 기대값(「일반 신고」·「커뮤니티 포인트 정책」·「홍보 / 포인트」)은 `admin.ts` 에만 있었고
     * 뒤 카탈로그가 덮어써 화면에 나오지 않던 값이다 — 라벨 결정은 Owner 결정 대기
     * (`docs/audit/i18n-ssot-backlog-2026-11-08.md` L9).
     */
    expect(MESSAGES.ko.admin_menu_community_reports).toBe("신고함");
    expect(MESSAGES.ko.admin_menu_community_point_policies).toBe("포인트 정책");
    expect(MESSAGES.en.admin_menu_community_reports).toBe("Reports");
    // 정보 공유 단독 운영 1단계 (2026-12-01): 충전은 광고 설계 v4 에서 빠짐 → 묶음 이름 「포인트 (공통)」
    expect(MESSAGES.ko.admin_menu_community_section_promo_point).toBe("포인트 (공통)");
    // 2026-11-07 (W3→R1): 「홍보」 → 「상위노출」 정본 문구
    // L25: 문구는 카탈로그 키로 · 2026-12-01 광고 용어 사전: 「포인트 상위노출」 → 「상위노출」
    expect(MESSAGES.ko.admin_ads_community_point_top_exposure_note).toMatch(/상위노출/);
    expect(MESSAGES.ko.admin_ads_community_point_top_exposure_note).not.toMatch(/포인트 상위노출/);
  });

  it("menu still exposes primary Community leaves (KEEP)", () => {
    // 광고 어드민 통합 (2026-12-01): 정보공유 광고 = 전체 광고 거른 링크 하나 (옛 상위노출 목록 leaf 삭제 · 주소는 넘김)
    expect(findAdminMenuByKey(adminMenu, "community-promotions")).toBeUndefined();
    // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 정보공유 광고 별칭 삭제
    expect(findAdminMenuByKey(adminMenu, "community-ads-ledger")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "community-point-policies")?.path).toBe(
      ARO_IA_001_COMMUNITY_POINT_POLICIES_PATH
    );
    expect(findAdminMenuByKey(adminMenu, "community-feed-reports")?.path).toBe(
      ARO_IA_001_COMMUNITY_REPORTS_PATH
    );
  });
});
