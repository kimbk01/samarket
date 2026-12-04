// @vitest-environment jsdom
/**
 * telRING 첫 화면 자리 — 하단 탭 뼈대·loading·화면 대기가 같은 모양 (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md`
 * §3-2 T1~T13 · Owner 「승인, 구현」 2026-12-05). 실기 12-05 00:33 PHT Xiaomi 태블릿 가로: 목록 약 50px 밀림 · 가짜 제목 줄 ·
 * 밑줄 탭(실제는 둥근 3칸 묶음 55px). 각 시험은 고치기 전 코드에서 실패한다(「구조 확인」은 소스 문자열 확인).
 */
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/community-messenger",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/components/notifications/Tier1NotificationAnchor", () => ({
  Tier1NotificationAnchor: () => <span data-testid="bell" className="h-10 w-10" />,
}));

import {
  ChatHubFirstFold,
  ChatHubListPaneForPath,
  MessengerGuestIntroPlaceholder,
  PillarChatListPendingFold,
  resolveChatHubFirstFoldShape,
} from "@/components/community-messenger/MessengerHubPendingParts";
import { MessengerSplitTopBarHubPlaceholder } from "@/components/community-messenger/MessengerSplitTopBar";
import { ShellDocumentHintsProvider } from "@/components/layout/ShellDocumentHintsProvider";

const read = (p: string) => readFileSync(p, "utf8");

describe("모양 판정 — 목표 주소(경로 + 검색) = 실제 첫 화면 조건", () => {
  it("기본 탭 주소(`section=chats&from=…`, inbox 없음) = 대화·친구·통화 + 전체·거래·주문, 휴대폰·태블릿 모두", () => {
    const s = resolveChatHubFirstFoldShape("/community-messenger?section=chats&from=home");
    expect(s).toEqual({ section: "chats", sectionTabs: "all", pillarRow: "all", friendSearch: false });
    expect(resolveChatHubFirstFoldShape("/community-messenger")).toEqual(s);
    expect(resolveChatHubFirstFoldShape(null)).toEqual(s);
  });
  it("inbox=unread 는 휴대폰만 받는다 → 전체·거래·주문 줄은 태블릿에만", () => {
    expect(resolveChatHubFirstFoldShape("/community-messenger?section=chats&inbox=unread").pillarRow).toBe("split");
    expect(resolveChatHubFirstFoldShape("/community-messenger?section=chats&filter=unread").pillarRow).toBe("none");
    expect(resolveChatHubFirstFoldShape("/community-messenger?section=chats&kind=trade").pillarRow).toBe("none");
  });
  it("친구 = 찾기 줄 · 보관함 = 휴대폰은 탭 줄 없음 · 통화 = 탭 줄만", () => {
    expect(resolveChatHubFirstFoldShape("/community-messenger?section=friends")).toEqual({
      section: "friends",
      sectionTabs: "all",
      pillarRow: "none",
      friendSearch: true,
    });
    expect(resolveChatHubFirstFoldShape("/community-messenger?section=archive")).toMatchObject({
      sectionTabs: "split",
      pillarRow: "none",
    });
    expect(resolveChatHubFirstFoldShape("/community-messenger?section=call_logs")).toMatchObject({
      section: "call_logs",
      pillarRow: "none",
    });
  });
});

describe("뼈대 = 실제 틀 (T1·T2·T3·T6·T8)", () => {
  const html = renderToStaticMarkup(<ChatHubFirstFold targetPath="/community-messenger?section=chats&from=home" />);
  it("가짜 제목 줄(48px: px-4 py-3 + h-6 막대) 없음", () => {
    expect(html).not.toContain("px-4 py-3");
    expect(html).not.toContain("h-6 w-24");
  });
  it("대화·친구·통화 = 실제와 같은 속성(둥근 3칸 묶음 CSS 적용) · 선택 칸 1개", () => {
    expect(html).toContain('data-dibay-tab-tier="section"');
    expect(html).toContain("data-cm-messenger-section-tabs");
    expect(html).toContain("data-cm-primary-nav");
    expect(html).toContain("dibay-secondary-tabs");
    expect((html.match(/dibay-secondary-tab--active/g) ?? []).length).toBe(2); // 3칸 묶음 1 + 전체 1
  });
  it("순서: 위 막대(태블릿만) → 3칸 묶음 → 전체·거래·주문 → 목록 줄 → 무늬 바탕", () => {
    const bar = html.indexOf("data-messenger-split-top-bar-placeholder");
    const seg = html.indexOf("data-cm-section-tabs-placeholder");
    const pillar = html.indexOf('data-cm-pillar-tabs-placeholder="inbox"');
    const rows = html.indexOf('data-chat-list-pending-rows="avatar"');
    const wall = html.indexOf("cm-messenger-wallpaper");
    expect(bar).toBeGreaterThan(-1);
    expect(seg).toBeGreaterThan(bar);
    expect(pillar).toBeGreaterThan(seg);
    expect(rows).toBeGreaterThan(pillar);
    expect(wall).toBeGreaterThan(rows);
  });
  it("태블릿 위 막대 = 실제 막대와 같은 틀(안전영역 + 52 + 아래선 · 목록 칸 clamp + 오른쪽 선) · 워드마크 · 아이콘 3개 자리", () => {
    expect(html).toContain('class="hidden min-[768px]:block"><header data-messenger-split-top-bar-placeholder=""');
    expect(html).toContain("pt-[var(--safe-top)]");
    expect(html).toContain("min-h-[length:var(--sector-header-h,52px)]");
    expect(html).toContain("min-[768px]:w-[clamp(360px,35vw,470px)]");
    expect(html).toContain('data-dibay-hub-title="chat"');
    expect(html).toContain("data-cm-header-actions-placeholder");
    // 휴대폰에서도 CSS 로 숨긴 채 마운트 → 실제 알림 버튼(알림 목록 요청)을 하나 더 띄우지 않는다
    expect(html).not.toContain('data-testid="bell"');
  });
  it("무늬 바탕은 태블릿만(CSS) · 규칙은 메신저 레이아웃 밖에서도 불러오는 파일", () => {
    expect(html).toContain('class="cm-messenger-wallpaper hidden min-w-0 flex-1 min-[768px]:flex"');
    expect(read("app/messenger-wallpaper.css")).toContain(".cm-messenger-wallpaper {");
    expect(read("components/community-messenger/MessengerHubPendingParts.tsx")).toContain('import "@/app/messenger-wallpaper.css";');
    expect(read("components/community-messenger/home/CommunityMessengerHomeDetailEmpty.tsx")).toContain(
      'import "@/app/messenger-wallpaper.css";'
    );
    expect(read("app/messenger-presentation.css")).not.toContain(".cm-messenger-wallpaper {");
  });
  it("깜빡이는 그림·스피너 없음", () => {
    expect(html).not.toContain("animate-pulse");
    expect(html).not.toContain("animate-spin");
  });
});

describe("손님 자리 (T10)", () => {
  it("안내 카드와 같은 틀(바깥 px-4 py-8 · 카드 px-6 py-12 · 아이콘 64 · 버튼 min-h-11), 보이는 글자 없음", () => {
    const html = renderToStaticMarkup(<MessengerGuestIntroPlaceholder />);
    expect(html).toContain("flex min-h-0 flex-1 flex-col px-4 py-8");
    expect(html).toContain("px-6 py-12");
    expect(html).toContain("h-16 w-16");
    expect(html).toContain("min-h-11 w-full max-w-xs");
    expect(html).toContain("text-transparent");
    const panel = read("components/auth/GuestLoginRequiredPanel.tsx");
    for (const cls of ["sam-card__body flex flex-col items-center px-6 py-12 text-center", "mb-3 flex h-16 w-16", "mt-6 min-h-11 w-full max-w-xs px-6"]) {
      expect(panel).toContain(cls);
    }
  });
  it("손님 문서 첫 그림(서버가 로그인 쿠키 없음을 앎) = 손님 안내 자리 + 태블릿 워드마크 막대, 목록 뼈대·스피너 아님 (§7-2-5·§2-I-1)", () => {
    const html = renderToStaticMarkup(
      <ShellDocumentHintsProvider value={{ hasLoginCookie: false, viewport: null }}>
        <ChatHubFirstFold targetPath="/community-messenger" />
      </ShellDocumentHintsProvider>
    );
    expect(html).toContain("data-cm-guest-intro-placeholder");
    expect(html).toContain("data-messenger-split-top-bar-guest");
    expect(html).not.toContain("data-chat-hub-first-fold");
    expect(html).not.toContain("data-cm-header-actions");
    expect(html).not.toContain("animate-spin");
  });
});

describe("대체 그림·화면 대기가 같은 부품 (T9·T12·C6)", () => {
  it("구조 확인 — null 대체 그림 3곳이 자리 부품", () => {
    expect(read("app/(main)/community-messenger/page.tsx")).toContain('<ChatHubListPaneForPath targetPath="/community-messenger" />');
    expect(read("components/community-messenger/MessengerResponsiveShell.tsx")).toContain("<ChatHubFirstFold targetPath={pathname} />");
    const split = read("components/community-messenger/MessengerSplitListPane.tsx");
    expect(split).toContain("<PillarChatListPendingFold pillar={scope} />");
    expect(split).toContain('<ChatHubListPaneForPath targetPath="/community-messenger" />');
  });
  it("구조 확인 — 목록 칸 자체 대기 = 같은 머리 부품 + 실제 대화·친구·통화 탭(데이터 없이)", () => {
    const pane = read("components/community-messenger/CommunityMessengerHomeListPane.tsx");
    expect(pane).toContain("<ChatHubListPanePending");
    expect(pane).toContain("<MessengerHomeSectionTabs");
    expect(pane).toContain("incomingFriendRequestCount={0}");
  });
  it("목록 칸만 그림 = 뼈대의 목록 칸과 같은 마크업", () => {
    const pane = renderToStaticMarkup(<ChatHubListPaneForPath targetPath="/community-messenger?section=friends" />);
    const fold = renderToStaticMarkup(<ChatHubFirstFold targetPath="/community-messenger?section=friends" />);
    expect(fold).toContain(pane);
    expect(pane).toContain("data-cm-pending-friend-search");
  });
  it("거래·주문 채팅: loading·Suspense·목록 대기가 같은 줄 부품 · 탭 줄 43(42 + 선)", () => {
    const trade = renderToStaticMarkup(<PillarChatListPendingFold pillar="trade" routeLoading />);
    expect(trade).toContain('data-domain-trade-list="loading-shell"');
    expect(trade).toContain("data-cm-messenger-pillar-tabs");
    expect((trade.match(/h-\[84px\]/g) ?? []).length).toBe(6);
    const delivery = renderToStaticMarkup(<PillarChatListPendingFold pillar="delivery" />);
    expect((delivery.match(/h-\[72px\]/g) ?? []).length).toBe(6);
    for (const p of ["trade", "delivery"]) {
      expect(read(`app/(main)/community-messenger/${p}-chats/loading.tsx`)).toContain(`<PillarChatListPendingFold pillar="${p}" routeLoading />`);
      expect(read(`app/(main)/community-messenger/${p}-chats/page.tsx`)).toContain(`fallback={<PillarChatListPendingFold pillar="${p}" />}`);
    }
    expect(read("components/community-messenger/domain-shell-canary/DomainTradeListCanaryGate.tsx")).toContain('<PillarListPendingRows pillar="trade" />');
    expect(read("components/community-messenger/domain-shell-canary/DomainStoreOrderCustomerListCanaryGate.tsx")).toContain(
      '<PillarListPendingRows pillar="delivery" />'
    );
  });
});

describe("태블릿 위 막대 — 실제 막대와 자리 그림이 같은 틀 (T2)", () => {
  it("자리 막대 = 같은 틀 표식 · 워드마크 · 검색·설정 그림 칸 + 종 그림(실제 알림 버튼 아님)", () => {
    const html = renderToStaticMarkup(<MessengerSplitTopBarHubPlaceholder />);
    expect(html).toContain("data-messenger-split-top-bar-placeholder");
    expect(html).toContain('data-dibay-hub-title="chat"');
    expect(html).toContain("data-cm-header-actions-placeholder");
    expect(html).toContain("data-cm-header-static-bell");
    expect(html).not.toContain('data-testid="bell"');
    expect(html).not.toContain("<button");
  });
});
