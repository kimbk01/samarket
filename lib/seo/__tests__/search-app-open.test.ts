import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DIBAY_APP_LINK_HOST,
  DIBAY_APP_LINK_PATH_PREFIXES,
  resolveDibayAppLinkPath,
} from "@/lib/seo/app-link-paths";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

/** 검색 결과 → 앱 바로 열기 (Owner 「앱 열기 진행」 2026-12-03) — Android·iOS·웹 세 곳이 같은 목록인지 */
describe("검색 결과 → 앱 열기 경로 대조", () => {
  const manifest = read("android/app/src/main/AndroidManifest.xml");

  it("Android: dibay.app 경로가 모두 autoVerify 앱 링크에 있다", () => {
    const block = /<intent-filter android:autoVerify="true">((?:(?!<\/intent-filter>)[\s\S])*android:host="dibay\.app"[\s\S]*?)<\/intent-filter>/.exec(manifest)?.[1] ?? "";
    expect(block).not.toBe("");
    for (const p of DIBAY_APP_LINK_PATH_PREFIXES) {
      expect(block).toContain(`<data android:scheme="https" android:host="${DIBAY_APP_LINK_HOST}" android:pathPrefix="${p}" />`);
    }
    const hosted = [...manifest.matchAll(/android:host="dibay\.app" android:pathPrefix="([^"]+)"/g)].map((m) => m[1]);
    expect(hosted.sort()).toEqual([...DIBAY_APP_LINK_PATH_PREFIXES].sort());
  });

  it("Android 이동 목록(DibayAppRouteGuard)에 모든 앱 링크 경로의 첫 칸이 있다 — 없으면 앱이 열려도 화면이 안 바뀐다 (독립 감사)", () => {
    const guard = read("android/app/src/main/java/com/dibay/app/DibayAppRouteGuard.java");
    const block = /Arrays\.asList\(([\s\S]*?)\)\)\);/.exec(guard)?.[1] ?? "";
    const roots = new Set([...block.matchAll(/"([^"]+)"/g)].map((m) => m[1]));
    for (const p of DIBAY_APP_LINK_PATH_PREFIXES) {
      expect(roots.has(p.split("/")[1]!), p).toBe(true);
    }
  });

  it("「앱 받기」(/download) 는 앱 링크가 아니고, 앱 안에서는 버튼을 숨긴다", () => {
    expect(DIBAY_APP_LINK_PATH_PREFIXES.some((p) => p.startsWith("/download"))).toBe(false);
    expect(read("components/seo/SeoInstallCta.tsx")).toContain("if (inApp) return null;");
    expect(read("components/seo/SeoLandingPage.tsx")).toContain("<SeoInstallCta");
  });

  it("로그인·API·관리자·통화 경로는 앱 링크에 없다", () => {
    for (const bad of ["/auth", "/login", "/signup", "/api", "/admin", "/community-messenger"]) {
      expect(DIBAY_APP_LINK_PATH_PREFIXES.some((p) => p.startsWith(bad))).toBe(false);
      expect(manifest).not.toContain(`android:host="dibay.app" android:pathPrefix="${bad}`);
    }
  });

  it("옛 주소 앱 링크는 친구 QR /f/ 그대로 (구 버전 앱 동작 불변)", () => {
    const old = [...manifest.matchAll(/android:host="samarket\.vercel\.app" android:pathPrefix="([^"]+)"/g)].map((m) => m[1]);
    expect(old).toEqual(["/f/"]);
    const aasa = JSON.parse(read("public/.well-known/apple-app-site-association")) as {
      applinks: { details: Array<{ components: Array<Record<string, string>> }> };
    };
    expect(aasa.applinks.details[0]!.components.map((c) => c["/"])).toEqual(["/f/*"]);
  });

  it("iOS: dibay.app 연결 도메인 + dibay.app 전용 AASA 가 같은 목록", () => {
    expect(read("ios/App/App/App.entitlements")).toContain("<string>applinks:dibay.app</string>");
    expect(read("ios/App/App/App.entitlements")).toContain("<string>applinks:samarket.vercel.app</string>");
    const aasa = JSON.parse(read("public/.well-known/apple-app-site-association-dibay")) as {
      applinks: { details: Array<{ appIDs: string[]; components: Array<Record<string, string>> }> };
    };
    const old = JSON.parse(read("public/.well-known/apple-app-site-association")) as {
      applinks: { details: Array<{ appIDs: string[] }> };
    };
    expect(aasa.applinks.details[0]!.appIDs).toEqual(old.applinks.details[0]!.appIDs);
    const comps = aasa.applinks.details[0]!.components.map((c) => c["/"]);
    for (const p of DIBAY_APP_LINK_PATH_PREFIXES) {
      if (p.endsWith("/")) expect(comps).toContain(`${p}*`);
      else {
        expect(comps).toContain(p);
        expect(comps).toContain(`${p}/*`);
      }
    }
    expect(comps.some((c) => /^\/(auth|login|signup|api|admin)/.test(c))).toBe(false);
  });

  it("dibay.app 에서만 넓은 AASA 를 내보낸다 (host 조건 rewrite)", () => {
    const cfg = read("next.config.js");
    expect(cfg).toMatch(
      /source: "\/\.well-known\/apple-app-site-association",\s*has: \[\{ type: "host", value: "dibay\.app" \}\],\s*destination: "\/\.well-known\/apple-app-site-association-dibay"/,
    );
    expect(cfg).toContain('source: "/.well-known/apple-app-site-association-dibay"');
  });

  it("iOS 앱 안 이동은 별도 리스너가 iOS 에서만 (Android 는 MainActivity 가 이미 이동)", () => {
    const listener = read("components/seo/DibayAppLinkListener.tsx");
    expect(listener).toContain('if (resolveCapacitorShellPlatform() !== "ios") return;');
    expect(listener).toContain("let launchUrlConsumed = false;");
    // 최상위 레이아웃 — 로그인·키워드 화면(app/(main) 밖)에서도 받는다 (독립 감사)
    expect(read("app/layout.tsx")).toContain("<DibayAppLinkListener />");
    expect(read("components/push/PushRouteListener.tsx")).toContain('if (!url.startsWith("dibay://")) return;');
    expect(read("android/app/src/main/java/com/dibay/app/MainActivity.java")).toContain("appPath = mapHttpsDeepLinkToAppPath(data);");
  });
});

describe("resolveDibayAppLinkPath", () => {
  it("목록 경로는 경로+쿼리로", () => {
    expect(resolveDibayAppLinkPath("https://dibay.app/ko/philippines-korean-community")).toBe("/ko/philippines-korean-community");
    expect(resolveDibayAppLinkPath("https://dibay.app/community/posts/abc?x=1")).toBe("/community/posts/abc?x=1");
    expect(resolveDibayAppLinkPath("https://dibay.app/market")).toBe("/market");
  });
  it("다른 주소·목록 밖 경로·앱 전용 주소는 무시", () => {
    expect(resolveDibayAppLinkPath("https://samarket.vercel.app/market")).toBeNull();
    expect(resolveDibayAppLinkPath("https://dibay.app/auth/callback?code=1")).toBeNull();
    expect(resolveDibayAppLinkPath("https://dibay.app/")).toBeNull();
    expect(resolveDibayAppLinkPath("dibay://community/post/1")).toBeNull();
    expect(resolveDibayAppLinkPath("https://dibay.app.evil.com/market")).toBeNull();
    expect(resolveDibayAppLinkPath(null)).toBeNull();
  });
});
