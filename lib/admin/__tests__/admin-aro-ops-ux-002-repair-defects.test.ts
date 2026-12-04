import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

describe("ARO-OPS-UX-002 repair — DEF-004 Cash permission", () => {
  it("gates canonical Cash on business permission (no new cash key)", () => {
    const route = read("app/api/admin/business-cash-charges/route.ts");
    expect(route).toContain('requireAdminPermission("business")');
    expect(route).not.toContain('requireAdminPermission("cash")');
    const staff = read("lib/types/admin-staff.ts");
    expect(staff).not.toMatch(/\|\s*"cash"/);
  });

  it("CD-2 — approve/reject wires existing Owner Cash charge notify helpers", () => {
    const route = read("app/api/admin/business-cash-charges/route.ts");
    expect(route).toContain("safeNotifyOwnerBusinessCashChargeCompleted");
    expect(route).toContain("safeNotifyOwnerBusinessCashChargeRejected");
    expect(route).toContain("delivery-ad-business-cash-charge-notify");
    const approveAt = route.indexOf('if (op === "approve")');
    const rejectAt = route.indexOf('if (op === "reject")');
    expect(approveAt).toBeGreaterThan(-1);
    expect(rejectAt).toBeGreaterThan(approveAt);
    expect(route.indexOf("safeNotifyOwnerBusinessCashChargeCompleted", approveAt)).toBeGreaterThan(
      approveAt
    );
    expect(route.indexOf("safeNotifyOwnerBusinessCashChargeRejected", rejectAt)).toBeGreaterThan(
      rejectAt
    );
  });
});

describe("ARO-OPS-UX-002 repair — DEF-002 Messenger count", () => {
  it("F4 chat tab pending uses messenger_actionable queue (not hard-coded zero)", () => {
    const registry = read("lib/admin/metrics/registry.ts");
    expect(registry).toMatch(/id:\s*"chat"[\s\S]*?messenger_actionable/);
    expect(read("lib/admin/admin-action-queue-registry.ts")).toContain('key: "messenger_actionable"');
    expect(read("lib/admin/admin-action-queue.ts")).toContain("messenger_actionable");
    // Counts come from queue loader outcome — no silent zero card on the mounted F4 surface.
    expect(read("lib/admin/metrics/build-admin-dashboard-overview.ts")).toContain("href: def.listHref");
  });
});

describe("ARO-OPS-UX-002 repair — DEF-003 error ≠ zero", () => {
  it("marks real queue errors unavailable instead of silent zero-only path for cash", () => {
    const src = read("lib/admin/admin-action-queue.ts");
    // 칸마다 원천 표 이름으로 countOutcome (재감사 v2 §3 — 칸 목록 한 곳)
    expect(src).toContain('cash_charges: "business_cash_charge_requests"');
    expect(src).toContain("countOutcome(res, QUEUE_SOURCE_RELATION[key])");
    expect(src).toContain("messenger_actionable");
  });
});

describe("ARO-OPS-UX-002 repair — DEF-006/007 Support deep links", () => {
  it("Cash and Partner hrefs carry exact identifiers", () => {
    const href = read("lib/support/support-reference-admin-href.ts");
    expect(href).toContain("requestId=");
    expect(href).toContain("membershipId=");
    // 어드민 감사 9단계 L4: 안 쓰던 캐시 충전 대기열 부품(AdminDeliveryAdCashChargeQueuePage) 삭제 — 그 확인 삭제
    const partner = read("components/admin/stores/AdminDeliveryAdPartnerMembershipsView.tsx");
    expect(partner).toContain('searchParams.get("membershipId")');
  });
});

describe("ARO-OPS-UX-002 repair — DEF-008 store actionable", () => {
  it("stores API and page support status=actionable", () => {
    const api = read("app/api/admin/stores/route.ts");
    expect(api).toContain('status === "actionable"');
    const page = read("components/admin/stores/AdminStoresPage.tsx");
    // R7 — `?status=` 는 useAdminListQuery 가 읽는다 (허용 상태 = ADMIN_STORE_STATUS_FILTER, actionable 포함).
    expect(page).toContain("useAdminListQuery(LIST_CONFIG)");
    // 5-E — 입점 심사 시트: 상태 허용 목록은 그대로, 기본 상태 = 승인 대기(actionable) · 정렬 키 추가
    //       (3-C 유형·업종 extras 는 「매장 운영」으로 이동해 제거).
    expect(page).toContain("statuses: STORE_STATUS_VALUES,");
    expect(page).toContain('defaults: { status: "actionable", sort: "created_desc" }');
    expect(read("components/admin/stores/admin-store-review-model.ts")).toContain('value: "actionable"');
  });
});

describe("ARO-OPS-UX-002 repair — DEF-009/010 chat authority", () => {
  it("documents chat hide as session filter and seed policy owners", () => {
    const seed = read("lib/admin/management/policies/seed-policies.ts");
    expect(seed).toContain("CHAT_ROOM_ENTITY_ACTION_POLICY");
    expect(seed).toContain("listHiddenIds");
    expect(seed).toContain("Data Reset SSOT");
    expect(seed).toContain("chat-reset-policy");
    expect(seed).toContain("Prelaunch Reset");
    const catalog = read("lib/i18n/catalog/admin.ts");
    expect(catalog).toMatch(/방 상태·DB는 변경되지 않습니다/);
  });
});
