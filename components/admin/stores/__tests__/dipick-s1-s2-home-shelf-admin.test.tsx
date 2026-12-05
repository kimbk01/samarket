/**
 * S1·S2 (2026-12-05) — 어드민 홈 선반: 원천 잠금(읽기 전용) · 빈 선반 「앱에 안 나옴(데이터 없음)」.
 */
import "@/lib/i18n/admin-catalog"; // 어드민 문구 등록 (C3)
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({
    language: "ko",
    t: (key: string, vars?: Record<string, string>) => (vars?.city ? `${key}(${vars.city})` : key),
    safeT: (key: string) => key,
    tt: (x: string) => x,
  }),
}));
vi.mock("@/components/admin/access/use-admin-route-access", () => {
  const allowed = { allowed: true, loading: false, reason: null };
  const buttonProps = { disabled: false, title: undefined, "aria-description": undefined, "data-admin-permission-denied": undefined };
  return {
    useAdminRouteAction: () => allowed,
    useAdminWriteGuard: () => ({ ...allowed, guard: () => true, buttonProps }),
    useCanOpenAdminRoute: () => true,
    adminWriteGuardButtonProps: () => buttonProps,
  };
});

import { AdminHomeShelfTabFields, type AdminHomeDraftShelf } from "../AdminHomeShelfTabFields";
import { AdminHomeShelfRowStatus } from "../AdminStoresHomeShelvesPage";
import { resolveHomeShelfProductCatalog } from "@/lib/stores/product/stores-home-shelf-product-resolve";
import { diagnoseHomeShelfCustomerHidden } from "@/lib/stores/product/stores-home-data-source";

function draft(shelfId: string): AdminHomeDraftShelf {
  const shelf = resolveHomeShelfProductCatalog([]).find((s) => s.shelfId === shelfId)!;
  return { ...shelf, draftMax: shelf.max == null ? "" : String(shelf.max), draftOrder: String(shelf.order) };
}

describe("S1 데이터 원천 칸 잠금", () => {
  it("할인/프로모션 선반 데이터 탭: 선택 상자 없음 · 읽기 전용 원천 + 도움말", () => {
    const html = renderToStaticMarkup(
      <AdminHomeShelfTabFields
        shelf={draft("editorial_promo")}
        tab="data"
        onUpdate={() => {}}
        onUpdateProductConfig={() => {}}
        candidateCount={0}
        renderedCount={0}
        popularityUntilIso="2026-12-05T00:00:00.000Z"
        showAllHref={null}
      />
    );
    const dataSourceField = html.slice(html.indexOf('data-home-shelf-field="dataSource"'), html.indexOf('data-home-shelf-field="popularityWindowDays"'));
    expect(dataSourceField).not.toContain("<select");
    expect(dataSourceField).toContain("admin_stores_home_ds_editorial_promo");
    expect(dataSourceField).toContain("admin_stores_home_ds_locked_hint");
    expect(dataSourceField).not.toContain("admin_stores_home_ds_order_now");
  });
});

describe("S2 빈 선반 행 표시", () => {
  it("후보 0 선반 → 「앱에 안 나옴(데이터 없음)」 (제목·빈 상태 아님)", () => {
    const diag = diagnoseHomeShelfCustomerHidden({
      unavailable: false,
      enabled: true,
      scheduleOk: true,
      candidateCount: 0,
      allocatedCount: 0,
    });
    const html = renderToStaticMarkup(
      <AdminHomeShelfRowStatus homeFeedStatus="ready" candidateCount={0} renderedCount={0} diag={diag} />
    );
    expect(html).toContain("admin_stores_home_hidden_no_data");
    expect(html).toContain('data-home-shelf-hidden-no-data="1"');
    expect(html).not.toContain("admin_dfb_home_shelf_visible_yes");
    expect(html).not.toContain("admin_stores_title_empty_state");
  });

  it("매장 있는 선반 → 앱에 보임", () => {
    const diag = diagnoseHomeShelfCustomerHidden({
      unavailable: false,
      enabled: true,
      scheduleOk: true,
      candidateCount: 3,
      allocatedCount: 3,
    });
    const html = renderToStaticMarkup(
      <AdminHomeShelfRowStatus homeFeedStatus="ready" candidateCount={3} renderedCount={3} diag={diag} />
    );
    expect(html).toContain("admin_dfb_home_shelf_visible_yes");
    expect(html).not.toContain("admin_stores_home_hidden_no_data");
  });
});

describe("D20 판정 줄 기준 도시", () => {
  const hidden = diagnoseHomeShelfCustomerHidden({
    unavailable: false,
    enabled: true,
    scheduleOk: true,
    candidateCount: 0,
    allocatedCount: 0,
  });
  it("「앱에 안 나옴」 줄에 기준 도시 표시", () => {
    const html = renderToStaticMarkup(
      <AdminHomeShelfRowStatus homeFeedStatus="ready" candidateCount={0} renderedCount={0} diag={hidden} basisCity="Makati City" />
    );
    expect(html).toContain("admin_stores_home_hidden_no_data");
    expect(html).toContain("admin_stores_home_judge_basis_city(Makati City)");
  });
  it("꺼짐·일정 등 다른 숨김 사유 줄에도 기준 도시 표시 (재감사 2026-12-06)", () => {
    const off = diagnoseHomeShelfCustomerHidden({
      unavailable: false,
      enabled: false,
      scheduleOk: true,
      candidateCount: 3,
      allocatedCount: 3,
    });
    const html = renderToStaticMarkup(
      <AdminHomeShelfRowStatus homeFeedStatus="ready" candidateCount={3} renderedCount={0} diag={off} basisCity="Makati City" />
    );
    expect(html).toContain("admin_stores_home_hidden_disabled");
    expect(html).toContain("admin_stores_home_judge_basis_city(Makati City)");
  });
  it("도시를 모르면 「내 계정 배달 주소」 기준으로 표시", () => {
    const html = renderToStaticMarkup(
      <AdminHomeShelfRowStatus homeFeedStatus="ready" candidateCount={0} renderedCount={0} diag={hidden} />
    );
    expect(html).toContain("admin_stores_home_judge_basis_admin_address");
  });
  it("문구 ko·en 둘 다 있음 (도시 자리 채움)", async () => {
    const { translate } = await import("@/lib/i18n/messages");
    expect(translate("ko", "admin_stores_home_judge_basis_city" as never, { city: "Makati City" })).toBe("기준: Makati City");
    expect(translate("en", "admin_stores_home_judge_basis_city" as never, { city: "Makati City" })).toBe("Based on: Makati City");
  });
});
