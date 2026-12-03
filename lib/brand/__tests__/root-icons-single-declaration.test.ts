/**
 * 감사 2026-12-03 `lounge-entry-full-audit` §2 C1 — 아이콘은 루트 `<head>` 에 한 번만(`RootIconLinks`).
 * `metadata.icons`·`app/` 아이콘 파일 규칙은 Next 가 화면 이동마다 `<head>` 메타데이터를 다시 붙여 WebView 가 아이콘을 다시 받았다
 * (실측 이동 1번에 favicon 4·앱 아이콘 3). 예전 D4(2026-11-26) 의 「favicon 은 파일 규칙만」 규칙을 대체한다.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("루트 아이콘 선언", () => {
  it("app/ 아이콘 파일 규칙·metadata.icons 없음 — 같은 파일은 public/ 에서 같은 주소로", () => {
    for (const f of ["app/favicon.ico", "app/icon.png", "app/apple-icon.png"]) expect(existsSync(f)).toBe(false);
    for (const f of ["public/favicon.ico", "public/icon.png", "public/apple-icon.png"]) expect(existsSync(f)).toBe(true);
    const layout = readFileSync("app/layout.tsx", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(layout).not.toMatch(/\bicons:\s*\{/);
    expect(layout).toContain("<RootIconLinks />");
  });
  it("루트 <head> 아이콘 3개 — favicon · 512 · 홈 화면 180", () => {
    const src = readFileSync("components/brand/RootIconLinks.tsx", "utf8");
    expect(src).toContain('rel="icon" href={dibayBrandAssetUrl(DIBAY_FAVICON_PATH)}');
    expect(src).toContain('rel="icon" href={dibayBrandAssetUrl(DIBAY_APP_ICON_512_PATH)}');
    expect(src).toContain('rel="apple-touch-icon" href={dibayBrandAssetUrl(DIBAY_APP_ICON_180_PATH)}');
  });
});
