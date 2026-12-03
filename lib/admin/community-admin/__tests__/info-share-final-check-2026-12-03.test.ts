/**
 * 정보 공유 최종 점검 (2026-12-03) — 구조 확인(소스 문자열). 동작 시험이 아니다.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(p, "utf8");

describe("정보 공유 최종 점검 구조 확인", () => {
  it("1) 회원 상세 API 에 정보 공유 범위 검사", () => {
    const s = read("app/api/admin/community/members/[userId]/route.ts");
    expect(s).toContain("guardCommunityScopeMemberTarget(gate.sb, userId)");
  });
  it("2) 섹션 삭제는 주제가 있으면 409 section_has_topics · 개수 조회 실패는 500", () => {
    const s = read("app/api/admin/community/sections/[id]/route.ts");
    expect(s).toContain('error: "section_has_topics"');
    expect(s).toContain('error: "count_failed"');
    expect(read("components/admin/community/AdminCommunitySectionsPage.tsx")).toContain('case "section_has_topics"');
  });
  it("4) 이벤트 화면 팝업·배너 링크는 정보 공유 범위 주소", () => {
    const s = read("components/admin/platform-events/AdminPlatformEventDistributionPanel.tsx");
    expect(s).toContain("adsConsoleScopedHref(popupConsoleHref(popupChannelRefId), lockedDomain)");
    expect(s).toContain("adsConsoleScopedHref(EVENT_BANNERS_CONSOLE_HREF, lockedDomain)");
  });
});
