import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PLATFORM_POPUP_ADMIN_REQUEST_ROUTES } from "@/lib/platform-popup/platform-popup-owner-routes";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("관리자 팝업 오너 신청 경로", () => {
  it("신청 목록 = 광고 작업 「팝업」 종류 · /admin/platform-popup/requests 정적 경로가 그곳으로 보낸다", () => {
    expect(PLATFORM_POPUP_ADMIN_REQUEST_ROUTES.queue).toBe("/admin/advertising?family=popup");
    // 어드민 감사 9단계 L6: 정적 주소 이동 = next.config 이동 표 (route 매칭 전에 넘겨 [campaignId] 로 해석되지 않음)
    const rules = JSON.parse(read("config/admin-legacy-redirects.json")) as Array<{ source: string; destination: string }>;
    expect(rules.find((r) => r.source === "/admin/platform-popup/requests")?.destination).toBe(
      PLATFORM_POPUP_ADMIN_REQUEST_ROUTES.queue
    );
  });

  // 어드민 감사 9단계 L4: 옛 신청 상세 부품(AdminPlatformPopupRequestDetailWorkspace)은 쓰는 페이지가 없어 삭제
});

describe("배달 광고 파트너 멤버십 — 매장 이름 열", () => {
  it("stores.store_name 만 조회하고 조회 오류는 500", () => {
    const route = read("app/api/admin/delivery-ads/partner/memberships/route.ts");
    expect(route).toContain('.select("id, store_name")');
    expect(route).not.toMatch(/select\("id, name"\)/);
    expect(route).toContain("if (storesRes.error)");
  });
});
