import { describe, expect, it } from "vitest";
import {
  NATIVE_OAUTH_CAPACITOR_RETURN_PATH,
  WEB_OAUTH_ALLOWED_ORIGINS,
  WEB_OAUTH_CALLBACK_ORIGIN,
  isNativeOAuthSupabaseRedirectUrl,
  resolveWebOAuthCallbackOrigin,
} from "@/lib/auth/oauth/native-oauth-redirect";
import { buildOAuthRedirectTo } from "@/lib/auth/oauth/supabase-oauth-start.server";

/** dibay.app 소셜 로그인 L1 (`docs/marketing/dibay-app-login-design-2026-12-04.md`) */
describe("웹 로그인 돌아올 주소 = 로그인을 시작한 주소(허용 목록 안에서만)", () => {
  it("허용 목록 = samarket·dibay.app", () => {
    expect([...WEB_OAUTH_ALLOWED_ORIGINS].sort()).toEqual(["https://dibay.app", "https://samarket.vercel.app"]);
  });

  it("samarket·dibay.app 은 그대로, 그 밖(로컬·미리보기·www·http)은 지금처럼 samarket", () => {
    expect(resolveWebOAuthCallbackOrigin("https://dibay.app")).toBe("https://dibay.app");
    expect(resolveWebOAuthCallbackOrigin("https://samarket.vercel.app")).toBe("https://samarket.vercel.app");
    for (const o of ["http://localhost:3000", "https://www.dibay.app", "http://dibay.app", "https://evil.example", "", null, undefined]) {
      expect(resolveWebOAuthCallbackOrigin(o), String(o)).toBe(WEB_OAUTH_CALLBACK_ORIGIN);
    }
  });

  it("웹 시작: dibay.app 에서 시작하면 dibay.app/auth/callback 으로 돌아온다 (provider·next 유지)", () => {
    const u = new URL(buildOAuthRedirectTo("google", false, "/mypage", "https://dibay.app"));
    expect(u.origin).toBe("https://dibay.app");
    expect(u.pathname).toBe("/auth/callback");
    expect(u.searchParams.get("provider")).toBe("google");
    expect(u.searchParams.get("next")).toBe("/mypage");
    expect(new URL(buildOAuthRedirectTo("kakao", false, null, "https://samarket.vercel.app")).origin).toBe("https://samarket.vercel.app");
    expect(new URL(buildOAuthRedirectTo("apple", false, null)).origin).toBe(WEB_OAUTH_CALLBACK_ORIGIN);
  });

  it("앱 시작(native·Windows)은 요청 주소와 무관하게 samarket capacitor-return 그대로", () => {
    const redirect = buildOAuthRedirectTo("google", true, null, "https://dibay.app");
    const u = new URL(redirect);
    expect(u.origin).toBe(WEB_OAUTH_CALLBACK_ORIGIN);
    expect(u.pathname).toBe(NATIVE_OAUTH_CAPACITOR_RETURN_PATH);
    expect(isNativeOAuthSupabaseRedirectUrl(redirect)).toBe(true);
  });
});
