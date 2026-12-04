import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adminMenu } from "@/components/admin/admin-menu";
import { findAdminMenuByKey } from "@/lib/admin/find-admin-menu-item";

const ROOT = path.resolve(__dirname, "../../..");

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), "utf8");
}

function legacyRedirect(source: string): { destination: string; permanent: boolean } | undefined {
  const rows = JSON.parse(read("config/admin-legacy-redirects.json")) as Array<{
    source: string;
    destination: string;
    permanent: boolean;
  }>;
  const hit = rows.find((r) => r.source === source);
  return hit ? { destination: hit.destination, permanent: hit.permanent } : undefined;
}

describe("P1-3 Admin orphan / menu finalization", () => {
  it("operations route redirects to /admin (quarantine closed)", () => {
    // 어드민 감사 9단계 L6: 이동만 하던 page.tsx 를 지우고 next.config 이동 표 한 곳으로 (예전에도 next.config 307 이 먼저 걸림)
    expect(existsSync(path.join(ROOT, "app/admin/operations/page.tsx"))).toBe(false);
    expect(read("next.config.js")).toContain('require("./config/admin-legacy-redirects.json")');
    expect(legacyRedirect("/admin/operations")).toEqual({ destination: "/admin", permanent: false });
  });

  it("messenger menu has general+group LIVE; no community/business leaves", () => {
    // J-AMD-4: chat leaves live under section headers — scan the whole messenger subtree.
    const messenger = findAdminMenuByKey(adminMenu, "messenger");
    const keys = new Set<string>();
    const walk = (nodes: typeof adminMenu) => {
      for (const n of nodes) {
        keys.add(n.key);
        if (n.children?.length) walk(n.children);
      }
    };
    walk(messenger?.children ?? []);
    expect(keys.has("chat-general")).toBe(true);
    expect(keys.has("chat-group")).toBe(true);
    expect(keys.has("chat-community")).toBe(false);
    expect(keys.has("chat-business")).toBe(false);
    expect(findAdminMenuByKey(adminMenu, "chat-general")?.status).toBe("done");
    expect(findAdminMenuByKey(adminMenu, "chat-group")?.status).toBe("done");
  });

  it("ads-legacy 삭제 — 옛 광고 목록 주소는 새 화면으로 넘김 (광고 어드민 통합 2026-12-01)", () => {
    expect(findAdminMenuByKey(adminMenu, "ads-legacy")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "ads-feed")).toBeUndefined();
    expect(read("app/admin/feed-ads/page.tsx")).toContain('adsConsoleLegacyRedirectHref("/admin/feed-ads"');
    expect(read("app/admin/ad-applications/page.tsx")).toContain('adsConsoleLegacyRedirectHref("/admin/ad-applications"');
  });

  it("legacy boards/comments — 옛 화면은 정보 공유 정본 화면으로 넘김만", () => {
    // 정보 공유 단독 운영 1단계 (2026-12-01): 고아 게시판 화면 삭제 → 「설정 › 주제」
    // 어드민 감사 9단계 L6: 이동은 next.config 이동 표 (config/admin-legacy-redirects.json)
    expect(legacyRedirect("/admin/boards")?.destination).toBe("/admin/community/topics");
    // C-24: 레거시 댓글 화면(브라우저 직접 삭제)은 커뮤니티 댓글 관리로 이동만 한다.
    expect(legacyRedirect("/admin/comments")?.destination).toBe("/admin/community/comments");
  });

  it("stale chat-community/business title keys removed from menu map", () => {
    const src = read("components/admin/admin-menu.ts");
    expect(src).not.toMatch(/"chat-community":\s*"admin_menu_chat_community"/);
    expect(src).not.toMatch(/"chat-business":\s*"admin_menu_chat_business"/);
    expect(src).toContain('"chat-general": "admin_menu_chat_rooms_general"');
  });

  it("Trade HARD CLOSE surfaces remain in Trade workspace", () => {
    // 거래 Admin 설계 v2 §B-2: trade 메뉴는 10 그룹 — 그룹 아래 leaf 를 중첩 검색한다.
    const tradeChildren = findAdminMenuByKey(adminMenu, "trade")?.children ?? [];
    expect(findAdminMenuByKey(tradeChildren, "chat-trade")).toBeTruthy();
    expect(findAdminMenuByKey(tradeChildren, "reports-posts")).toBeTruthy();
    // CUT J: ads-applications moved to ads workspace (ads-trade-promote).
    expect(findAdminMenuByKey(tradeChildren, "ads-applications")).toBeUndefined();
    expect(findAdminMenuByKey(adminMenu, "ads-applications")).toBeUndefined();
  });
});
