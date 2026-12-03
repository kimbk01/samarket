import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { APP_ROUTE_ROOT_SEGMENTS, isGuestNotFoundPath, isKnownAppRouteRoot } from "@/lib/routing/app-route-roots";

const root = process.cwd();
/** URL 첫 칸이 되는 폴더 — 라우트 묶음 `(x)` 은 몇 단계든 안으로 들어가 찾는다(독립 감사: 중첩 묶음 누락 방지) */
function routeFolders(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (!statSync(full).isDirectory()) continue;
    if (name.startsWith("(") && name.endsWith(")")) {
      out.push(...routeFolders(full));
      continue;
    }
    if (name.startsWith("_") || name === "api") continue;
    out.push(name);
  }
  return out;
}

/** 검색 감사 S4 — 없는 주소는 404, 있는 화면은 예전 그대로 */
describe("앱 화면 첫 칸 목록 ↔ 실제 라우트 폴더", () => {
  it("app 아래 모든 라우트 묶음(중첩 포함)의 첫 칸 폴더와 같다", () => {
    const folders = [...new Set(routeFolders(path.join(root, "app")))].sort();
    expect([...APP_ROUTE_ROOT_SEGMENTS].sort()).toEqual(folders);
  });

  it("판정", () => {
    expect(isKnownAppRouteRoot("/")).toBe(true);
    expect(isKnownAppRouteRoot("/philife/abc")).toBe(true);
    expect(isKnownAppRouteRoot("/mypage")).toBe(true);
    expect(isKnownAppRouteRoot("/ko/philippines-info")).toBe(true);
    expect(isKnownAppRouteRoot("/nonexistent-page")).toBe(false);
    expect(isKnownAppRouteRoot("/wp-admin/x")).toBe(false);
    expect(isKnownAppRouteRoot("/%E0%A4%A")).toBe(false);
    expect(isGuestNotFoundPath("/nonexistent-page")).toBe(true);
    expect(isGuestNotFoundPath("/ko/philippines-jobs")).toBe(true);
    expect(isGuestNotFoundPath("/en/whatever")).toBe(true);
    expect(isGuestNotFoundPath("/ko/philippines-info")).toBe(false);
    expect(isGuestNotFoundPath("/mypage")).toBe(false);
    expect(isGuestNotFoundPath("/philife")).toBe(false);
  });

  it("proxy: 로그인으로 보내기 전에 모르는 첫 칸은 404 로 통과", () => {
    const proxy = readFileSync(path.join(root, "proxy.ts"), "utf8");
    const i404 = proxy.indexOf("if (isGuestNotFoundPath(pathname))");
    const iBlock = proxy.indexOf("if (shouldBlockUnauthenticatedHtmlRequest(pathname))");
    expect(i404).toBeGreaterThan(0);
    expect(i404).toBeLessThan(iBlock);
    expect(proxy).toContain("NextResponse.rewrite(new URL(GUEST_NOT_FOUND_REWRITE_PATH, request.url))");
    // 다시 쓰는 주소는 어떤 라우트와도 맞지 않아야 한다
    expect(isKnownAppRouteRoot("/dibay-route-not-found")).toBe(false);
  });
});
