import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), "utf8");

/** 라운지·telRING 머리글 통일 (Owner 「수정안대로 구현」 2026-11-28 · docs/audit/lounge-telring-unify-2026-11-28) */
describe("telRING 2단 — 라운지와 같은 자리·같은 폭", () => {
  it("메신저 홈 위 여백 0 — 2단이 1단 구분선 바로 아래 (실기 8px 띠 제거)", () => {
    const home = read("components/community-messenger/CommunityMessengerHome.tsx");
    expect(home).toContain("space-y-2 overflow-hidden bg-[color:var(--messenger-bg)] px-0 pt-0 pb-2 text-[color:var(--messenger-text)]");
    expect(home).not.toContain("space-y-2 overflow-hidden bg-[color:var(--messenger-bg)] px-0 py-2 text-[color:var(--messenger-text)]");
  });
  it("2차 메뉴 묶음 최대 454px — 라운지 2차 메뉴와 같은 값", () => {
    const css = read("app/dibay-chrome-ssot.css");
    expect(css).toMatch(/\[data-cm-messenger-section-tabs\] \.dibay-secondary-tabs \{[^}]*max-width: 454px;/);
    expect(css).toMatch(/\[data-dibay-lounge-service-tabs\] \.dibay-secondary-tabs \{[^}]*max-width: 454px;/);
  });
});

describe("telRING 대화 3단 — 라운지 3단과 같은 밑줄 탭 줄", () => {
  it("「전체 · 거래 채팅 · 주문 채팅」 탭 줄 · 예전 입구 칸 없음", () => {
    const chats = read("components/community-messenger/MessengerChatsScreen.tsx");
    expect(chats).toContain("data-cm-commerce-entry-tabs");
    expect(chats).toContain('t("cm_ia_chip_all")');
    expect(chats).not.toContain("data-cm-commerce-entry-tiles");
    expect(chats.match(/layout="tab"/g)?.length).toBe(2);
  });
  it("거래·주문 탭 칸은 입구 칸과 같은 이동·같은 안 읽은 수", () => {
    const row = read("components/community-messenger/MessengerPillarSummaryRow.tsx");
    expect(row).toContain('if (layout === "tab") {');
    expect(row.match(/onClick=\{onNavigate\}/g)?.length).toBe(2);
    expect(row).toContain("className={`${dibaySecondaryTabClass(false)} select-none touch-manipulation`}");
  });
});
