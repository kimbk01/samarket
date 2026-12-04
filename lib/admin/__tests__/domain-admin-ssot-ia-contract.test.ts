import { describe, expect, it } from "vitest";
import { adminMenu, collectAdminMenuPathEntries } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";

/**
 * Domain SSOT IA — CUT J Domain / Common Operation separation.
 * Menu ownership only; writers stay domain-specific (no unified tables).
 */
describe("domain admin SSOT IA contract (CUT J)", () => {
  it("exposes CUT J top-level workspaces in OWNER order (어드민 감사 4단계 §1-2: 공통 7 → 서비스 4)", () => {
    expect(adminMenu.map((w) => w.key)).toEqual([
      "dashboard",
      "members",
      "finance",
      "ads",
      "support",
      "notifications",
      "system",
      "delivery",
      "trade",
      "community",
      "messenger",
    ]);
  });

  it("Members owns global reports and audit; Trade reports are domain-scoped only", () => {
    expect(findAdminMenuByKey(adminMenu, "global-reports")?.path).toBe("/admin/reports");
    expect(findAdminMenuByKey(adminMenu, "audit-logs")?.path).toBe("/admin/audit-logs");
    const tradeReports = findAdminMenuByKey(adminMenu, "reports-posts");
    // 거래 Admin 설계 v2 §B-2: canonical = /admin/trade/reports (예전 URL 은 matchPaths 로만 강조).
    expect(tradeReports?.path).toBe("/admin/trade/reports");
    // 마켓 재감사 v2 (2026-12-02): 옛 「채팅 신고」 메뉴 주소 = 거래 신고 「거래 채팅」 탭
    expect(tradeReports?.matchPaths).toEqual(["/admin/reports?domain=trade", "/admin/chats/reported?domain=trade"]);
    expect(tradeReports?.matchPaths ?? []).not.toContain("/admin/reports");
  });

  it("splits promo presentation by domain (trade promote under ads; feed under ads)", () => {
    // 광고 어드민 통합 (2026-12-01 · 설계 v3 §4): 광고는 광고·배너 하나 · 도메인 메뉴는 전체 광고 거른 링크 하나
    // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): 도메인 광고 별칭 삭제
    // 어드민 감사 6단계 (§9 결정 1 · 2026-12-03): 마켓·배달도 정보 공유와 같은 범위판(별칭 아님 · 주소는 서비스 아래) — 광고 설계 v4 「별칭 삭제」 고정을 바꿈
    expect(findAdminMenuByKey(adminMenu, "trade-ads-ledger")?.path).toBe("/admin/trade/ads");
    expect(findAdminMenuByKey(adminMenu, "delivery-ads-ledger")?.path).toBe("/admin/delivery/ads");
    // 정보 공유는 단독 운영 범위판 (Owner 2026-12-02 「정보 공유에서도, 공통에서도 관리」) — 주소는 정보 공유 아래, 별칭 아님
    expect(findAdminMenuByKey(adminMenu, "community-ads-ledger")?.path).toBe("/admin/community/ads");
    expect(findAdminMenuByKey(adminMenu, "ads-console-all")?.path).toBe("/admin/advertising/ads");
    expect(findAdminMenuByKey(adminMenu, "community-promotions")).toBeUndefined();
  });

  it("Messenger exposes general/group/trade/order/reported ops leaves", () => {
    // telRING SSOT (Owner 2026-12-02): 유형별 목록은 채팅방 목록 한 주소의 `?type=`
    expect(findAdminMenuByKey(adminMenu, "chat-general")?.path).toBe("/admin/chats?type=general_direct");
    expect(findAdminMenuByKey(adminMenu, "chat-group")?.path).toBe("/admin/chats?type=group");
    // 마켓 재감사 v2 M-1 (2026-12-02) + Owner 「권장안으로 진행」: 「마켓」 유형 메뉴는 삭제 — 마켓 › 거래 채팅방 한 곳
    expect(findAdminMenuByKey(adminMenu, "chat-trade-messenger")).toBeUndefined();
    // 어드민 감사 4단계 G9 (2026-12-03): 「배달 주문」 유형 메뉴 삭제 — 배달·매장 › 주문 › 주문 채팅 한 곳 (같은 주소)
    expect(findAdminMenuByKey(adminMenu, "delivery-order-chats-messenger")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "delivery-order-chats")?.path).toBe("/admin/chats?type=store_order");
    // 감사 3단계 DB7: 배지(메신저 신고)와 같은 거름으로 연다 · 거름 없는 주소도 같은 메뉴로 강조
    expect(findAdminMenuByKey(adminMenu, "chat-reported")?.path).toBe("/admin/chats/reported?type=messenger");
    expect(findAdminMenuByKey(adminMenu, "chat-reported")?.matchPaths).toContain("/admin/chats/reported");
  });

  it("Delivery owns store reports and real settlements; config stays delivery", () => {
    expect(findAdminMenuByKey(adminMenu, "store-reports-admin")?.path).toBe("/admin/store-reports");
    // 재감사 v2 §3-5: 정산 배지(환불 검토) → 「환불 검토」 탭
    expect(findAdminMenuByKey(adminMenu, "store-settlements-admin")?.path).toBe(
      "/admin/store-settlements?tab=review"
    );
    expect(findAdminMenuByKey(adminMenu, "stores-home-shelves")?.path).toBe(
      "/admin/stores-home-shelves"
    );
    expect(findAdminMenuByKey(adminMenu, "stores-browse-policy")?.path).toBe(
      "/admin/stores-category-policy"
    );
  });

  it("CONFIG vs OPERATION: delivery-ads primary under ads, not delivery sidebar", () => {
    // J-AMD-3: scan the whole delivery subtree (sections are operator-task groups).
    const opsKeys = collectAdminMenuPathEntries(
      findAdminMenuByKey(adminMenu, "delivery")?.children ?? []
    ).map((e) => e.key);
    expect(opsKeys.length).toBeGreaterThan(0);
    expect(opsKeys).not.toContain("store-ads-section");
    expect(opsKeys).not.toContain("delivery-ads-control");
    expect(findAdminMenuByKey(adminMenu, "delivery-ads-control")).toBeUndefined();
    // 광고 어드민 통합 (2026-12-01): DIPICK 메뉴의 광고 = 전체 광고 거른 별칭 링크 하나
    // 감사 v2 (Owner 2026-12-01 「원래 메뉴 한 곳만」): DIPICK 광고 별칭 삭제 —
    // 어드민 감사 6단계 (§9 결정 1 · 2026-12-03): 별칭이 아니라 배달 광고 범위판(공통 광고 부품 + lockedDomain="delivery", 주소 /admin/delivery/ads)으로 되살림.
    // 옛 배달 광고 화면(/admin/delivery-ads) 메뉴는 여전히 없다.
    expect(findAdminMenuByKey(adminMenu, "delivery-ads-ledger")?.path).toBe("/admin/delivery/ads");
    expect(collectAdminMenuPathEntries(findAdminMenuByKey(adminMenu, "delivery")?.children ?? []).some((e) => e.path === "/admin/delivery-ads")).toBe(false);
    expect(adminMenu.find((w) => w.key === "ads")).toBeTruthy();
  });
});
