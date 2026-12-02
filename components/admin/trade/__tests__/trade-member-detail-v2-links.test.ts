import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("구조 확인 — 재감사 v2 판매자·구매자 상세 링크·언어 (U-4·U-5·G-6·U-2 문의)", () => {
  const page = read("components/admin/trade/members/TradeMemberDetailPage.tsx");

  it("U-4: 상위노출 전체 보기 = 광고·배너 새 주소 + 이 회원(advertiser) 거름", () => {
    expect(page).toContain("/admin/advertising/ads?group=promotion&domain=trade&advertiser=${encodeURIComponent(userId)}");
    expect(page).not.toContain("/admin/trade/promotions?tab=all&userId=");
  });

  it("G-6: 구매 채팅 보기 = 마켓 › 거래 채팅방 (메신저 메뉴 주소 아님)", () => {
    expect(page).toContain("/admin/chats/trade?buyerId=${uid}");
    expect(page).not.toContain("/admin/chats?type=trade");
  });

  it("U-5: 「사용 불가」·상태 안내가 고정 한국어(ko) 가 아님", () => {
    expect(page).not.toMatch(/<Admin\w+ ko[ />]/);
  });

  it("U-2 문의 탭: 고객지원 목록 API 를 이 회원(requester_user_id)·마켓 범위로", () => {
    expect(page).toContain("/api/admin/support/cases?group=trade&tab=ALL&requester_user_id=${uid}");
    expect(read("app/api/admin/support/cases/route.ts")).toContain('sp.get("requester_user_id")');
    expect(read("lib/support/support-case-service.ts")).toContain('query.eq("requester_user_id", input.requesterUserId)');
  });
});
