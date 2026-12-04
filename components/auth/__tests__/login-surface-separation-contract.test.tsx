import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { LoginProviderButtons } from "@/components/auth/LoginProviderButtons";
import type { AuthProviderPublic } from "@/lib/auth/auth-providers";
import { DEFAULT_AUTH_LOGIN_SETTINGS } from "@/lib/auth/login-settings";

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({
    t: (key: string) => {
      if (key === "auth_oauth_signing_in_label") return "Signing in…";
      if (key === "auth_provider_continue_google") return "Continue with Google";
      if (key === "auth_provider_continue_kakao") return "Continue with Kakao";
      if (key === "auth_login_divider_other_account") return "Continue with another account";
      if (key === "auth_login_divider_id_password") return "Or internal / operations login";
      if (key === "auth_login_internal_entry") return "Internal / operations login";
      if (key === "auth_login_email_dev_aria") return "Internal / operations account sign-in";
      return key;
    },
  }),
}));

const googleProvider: AuthProviderPublic = {
  id: "1",
  provider: "google",
  enabled: true,
  client_id: "x",
  redirect_uri: "https://example.com",
  scope: "",
  sort_order: 1,
};

describe("customer / internal login surface separation", () => {
  it("customer primary shows social CTA; internal is explicit text entry (not default form)", () => {
    const html = renderToStaticMarkup(
      <LoginProviderButtons
        providers={[googleProvider]}
        showEmailEntry
        onEmailLoginClick={() => undefined}
        onSelectProvider={() => undefined}
      />,
    );
    expect(html).toContain('data-auth-customer-surface="social-primary"');
    expect(html).toContain("Continue with Google");
    expect(html).toContain('data-auth-surface="internal"');
    expect(html).toContain("Internal / operations login");
    expect(html).toContain("Or internal / operations login");
    // Must not look like a primary email-signup circle in the social row
    expect(html).not.toMatch(/data-provider="email"/);
  });

  it("without showEmailEntry, internal CTA is absent", () => {
    const html = renderToStaticMarkup(
      <LoginProviderButtons providers={[googleProvider]} onSelectProvider={() => undefined} />,
    );
    expect(html).not.toContain('data-auth-surface="internal"');
  });

  it("defaults: password/manual is secondary sort after social providers", () => {
    const password = DEFAULT_AUTH_LOGIN_SETTINGS.find((s) => s.provider === "password");
    const google = DEFAULT_AUTH_LOGIN_SETTINGS.find((s) => s.provider === "google");
    expect(password?.label).toMatch(/내부|Internal|operations|운영/i);
    expect(password?.sort_order).toBeGreaterThan(google?.sort_order ?? 0);
  });

  it("source: 로그인 화면 단일 부품 — SNS 아래 상시 「아이디로 로그인」, 폼은 접힌 채 시작, 로고 4회 탭은 보조 (Owner 2026-11-07 · 로그인 단일화 2026-12-01)", () => {
    const login = readFileSync(join(process.cwd(), "app/login/LoginPageClient.tsx"), "utf8");
    const modal = readFileSync(join(process.cwd(), "components/auth/AuthModal.tsx"), "utf8");
    const panel = readFileSync(join(process.cwd(), "components/auth/AuthLoginPanel.tsx"), "utf8");
    const view = readFileSync(join(process.cwd(), "components/auth/AuthLoginView.tsx"), "utf8");
    const controller = readFileSync(join(process.cwd(), "components/auth/useAuthLoginController.ts"), "utf8");
    // 화면 = 부품 하나: SNS 버튼·아이디 로그인 입구·폼은 AuthLoginView 에만
    expect(view).not.toMatch(/showEmailEntry=/);
    expect(view).toMatch(/<DibayAuthLogoHiddenGate[^>]*onUnlock=\{onUnlock\}/);
    expect(view).toMatch(/data-auth-surface="internal"/);
    /** 순서는 실제 로그인 부품(`AuthLoginMethods`) 안에서 본다 — 위의 첫 화면 자리 그림(`AuthLoginMethodsPending`)은 버튼 없이 칸만 */
    const methodsSrc = view.slice(view.indexOf("export function AuthLoginMethods("));
    const providerAt = methodsSrc.indexOf("<LoginProviderButtons");
    const entryAt = methodsSrc.indexOf("<AuthIdLoginEntry");
    const formAt = methodsSrc.indexOf("<PasswordLoginForm");
    expect(providerAt).toBeGreaterThan(-1);
    expect(entryAt).toBeGreaterThan(providerAt);
    expect(formAt).toBeGreaterThan(entryAt);
    expect(view).toMatch(/\{passwordEnabled \? \(\s*(<div className="mt-3">\s*)?<AuthIdLoginEntry/);
    expect(view).toMatch(/onOpen=\{onOpenInternalLogin\}/);
    expect(view).toMatch(/id=\{idLoginPanelId\}/);
    for (const src of [login, modal, panel]) {
      expect(src).not.toMatch(/<LoginProviderButtons|<AuthIdLoginEntry|<PasswordLoginForm/);
      expect(src).toMatch(/<AuthLoginHeader/);
      expect(src).toMatch(/<AuthLoginMethods/);
    }
    // 폼은 접힌 채 시작 — 로그인 전체 화면·공용 처리부 둘 다
    for (const src of [login, controller]) {
      expect(src).toMatch(/const \[showEmailLogin, setShowEmailLogin\] = useState\(false\)/);
    }
    // 운영 북마크 `/login?internal=1` 유지
    expect(login).toMatch(/searchParams\?\.get\("internal"\)/);
    // Backend auth paths unchanged — P1-9: single password handler shared by LoginPage + 앱 안 처리부
    const hook = readFileSync(join(process.cwd(), "components/auth/usePasswordLogin.ts"), "utf8");
    expect(login).toMatch(/usePasswordLogin\(/);
    expect(controller).toMatch(/usePasswordLogin\(/);
    expect(modal).toMatch(/useAuthLoginController\(/);
    expect(panel).toMatch(/useAuthLoginController\(/);
    expect(hook).toMatch(/signInWithPassword/);
    expect(hook).toMatch(/password-login\/resolve-identifier/);
  });
});
