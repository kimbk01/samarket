/**
 * 2026-12-05 — 배달 광고 운영 메시지 관리자 화면 복구 (구조 확인).
 * 사장님은 `/api/me/stores/[storeId]/delivery-ads/[campaignId]/messages` 로 메시지를 보내는데,
 * 관리자 쪽 패널은 옛 배달 광고 상세(AdminDeliveryAdDetailWorkspace)에만 있다가 2026-12-04 부품 삭제(e087c39ea)로 사라졌다.
 * 광고 상세(배달 배너·매장 홍보)에 같은 패널을 다시 붙이고, 읽기 API 등록부에 그 화면을 적는다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ADMIN_READ_API_NO_SCREEN, ADMIN_READ_API_SCREENS } from "@/lib/admin/access/admin-read-api-registry";

const src = readFileSync(join(process.cwd(), "components/admin/ads-console/AdsConsoleDetailPage.tsx"), "utf8");

describe("배달 광고 운영 메시지 — 광고 상세 패널 복구 (구조 확인)", () => {
  it("배달 배너·매장 홍보 상세에 관리자용 운영 메시지 패널이 있다", () => {
    expect(src).toMatch(/kind === "delivery_banner" \|\| kind === "delivery_sponsored"/);
    expect(src).toMatch(/<DeliveryAdOperationsPanel\s+actorRole="admin"/);
    expect(src).toMatch(/kind === "delivery_banner" \? "banner" : "store_sponsored"/);
  });

  it("관리자 메시지 읽기 API 는 광고 상세 화면 등록 · 화면 없는 읽기 API 0개", () => {
    expect(ADMIN_READ_API_SCREENS["/api/admin/delivery-ads/[campaignId]/messages"]).toContain("/admin/advertising/ads/[kind]/[id]");
    expect(Object.keys(ADMIN_READ_API_NO_SCREEN)).toEqual([]);
  });
});
