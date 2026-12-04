/**
 * MY 첫 화면 자리 = 실제 화면 (남은 위험 설계 판 2 §2-B·§2-E-2·§2-E-5·§7-2-5 · Owner 승인 2026-12-05)
 * — 기기 기억 없이 자리와 실제가 같은 칸·같은 높이를 그리는지 렌더 결과로 확인한다.
 */
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({
    language: "ko",
    t: (key: string) => key,
    safeT: (key: string) => key,
    tt: (text: string) => text,
  }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {}, prefetch: () => {}, replace: () => {} }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/mypage",
}));
vi.mock("@/components/mypage/profile-settings/mypage-profile-sheets-context", () => ({
  useMypageProfileSheets: () => ({ openSheet: () => {}, setOnProfileUpdated: () => {} }),
  useMypageProfileSheetsOptional: () => null,
}));
vi.mock("@/components/profile/SamarketUserAvatar", () => ({ SamarketUserAvatar: () => null }));
vi.mock("@/components/community-messenger/friend-qr/MyFriendQrSheet", () => ({ MyFriendQrSheet: () => null }));
vi.mock("@/components/mypage/myinfo/MyInfoHomeCategoryHub", () => ({
  MyInfoHomeCategoryGrid: () => null,
  MyInfoHomeNowStrip: () => null,
}));
vi.mock("@/components/mypage/MyPageGuestPublicSection", () => ({ MyPageGuestPublicSection: () => null }));
vi.mock("@/components/mypage/home/MypageHomeCmsBanner", () => ({ MypageHomeCmsBanner: () => null }));

const membership = vi.hoisted(() => ({ status: "checking" as "checking" | "member" | "guest", recoveryFailed: false }));
vi.mock("@/hooks/use-client-membership-state", () => ({
  useClientMembershipState: () => ({ status: membership.status }),
  useClientMembershipRecoveryFailed: () => membership.recoveryFailed,
  useClientMemberId: () => null,
}));
const hubConfig = vi.hoisted(() => ({ login: null as { providers: string[]; passwordEnabled: boolean } | null }));
vi.mock("@/lib/hub/hub-public-config.client", () => ({
  useHubPublicConfig: () => (hubConfig.login ? { at: 1, login: hubConfig.login } : null),
  patchHubPublicConfig: () => {},
}));

import { ShellDocumentHintsProvider } from "@/components/layout/ShellDocumentHintsProvider";
import { useMypageGuestShape } from "@/lib/mypage/use-mypage-guest-shape";
import { MypageHubFirstFold } from "@/components/mypage/MypageHubFirstFold";
import { AuthLoginMethods, AuthLoginMethodsPending, type AuthLoginMethodsProps } from "@/components/auth/AuthLoginView";
import {
  MYPAGE_REQUIRED_ROW_HEIGHT_CLASS,
  MypageRequiredInfoPendingCard,
  MypageRequiredInfoRowsCard,
} from "@/components/mypage/home/MypageRequiredInfoSummary";
import { MypageProfileSummary } from "@/components/mypage/home/MypageProfileSummary";
import { MypageProfileSummaryPending } from "@/components/mypage/home/MypageHomePendingParts";
import type { MypageRequiredInfoResult, MypageRequiredRow } from "@/lib/mypage/mypage-home-required-items";
import type { MypageHomeProjection } from "@/lib/mypage/mypage-home-store";
import type { AuthProviderPublic } from "@/lib/auth/auth-providers";

function withHints(hasLoginCookie: boolean, node: ReactNode) {
  return renderToStaticMarkup(
    <ShellDocumentHintsProvider value={{ hasLoginCookie, viewport: null }}>{node}</ShellDocumentHintsProvider>,
  );
}

function GuestShapeProbe() {
  return <i data-guest={String(useMypageGuestShape("test"))} />;
}

describe("useMypageGuestShape — 서버 첫 그림도 로그인 쿠키 기준 (§7-2-5)", () => {
  it("확인 중 + 서버가 본 쿠키 없음 → 손님 모양 · 쿠키 있음 → 회원 모양", () => {
    membership.status = "checking";
    membership.recoveryFailed = false;
    expect(withHints(false, <GuestShapeProbe />)).toContain('data-guest="true"');
    expect(withHints(true, <GuestShapeProbe />)).toContain('data-guest="false"');
  });
  it("회원 확정이 이긴다 · 확인 재시도 소진이면 회원 모양", () => {
    membership.status = "member";
    expect(withHints(false, <GuestShapeProbe />)).toContain('data-guest="false"');
    membership.status = "checking";
    membership.recoveryFailed = true;
    expect(withHints(false, <GuestShapeProbe />)).toContain('data-guest="false"');
    membership.recoveryFailed = false;
    membership.status = "guest";
    expect(withHints(true, <GuestShapeProbe />)).toContain('data-guest="true"');
  });
});

const provider = (p: "google" | "kakao"): AuthProviderPublic => ({
  id: p,
  provider: p,
  enabled: true,
  client_id: "x",
  redirect_uri: "https://example.com",
  scope: "",
  sort_order: 1,
});

function methods(over: Partial<AuthLoginMethodsProps>) {
  const props: AuthLoginMethodsProps = {
    surface: "overlay",
    providers: [],
    providersLoading: false,
    providersLoadError: null,
    passwordEnabled: true,
    showEmailLogin: false,
    idLoginPanelId: "id",
    onOpenInternalLogin: () => {},
    onSelectProvider: () => {},
    loading: false,
    authBusy: false,
    pendingOAuthProvider: null,
    signingInOAuthProvider: null,
    oauthInlineStatus: "idle",
    notice: null,
    formError: "",
    passwordLogin: { identifier: "", password: "", statusText: "", setIdentifier: () => {}, setPassword: () => {} },
    onPasswordSubmit: () => {},
    ...over,
  };
  return renderToStaticMarkup(<AuthLoginMethods {...props} />);
}
const slotCount = (html: string) => Number(html.match(/data-auth-login-provider-slots="(\d+)"/)?.[1] ?? 0);
const providerButtons = (html: string) => (html.match(/data-provider="/g) ?? []).length;
const PRIMARY_ROW = /flex w-full items-center gap-3 px-4 py-3\.5/g;

describe("로그인 방법 칸 — 방법 수를 알면 불러오는 중·실패·받음이 같은 칸 수 (§2-E-2)", () => {
  it("내정보 카드(자리 수 2): 불러오는 중·실패 = 버튼 칸 2개 자리, 받음 = 버튼 2개 · 실패 문구는 칸 위(아래 줄 추가 없음)", () => {
    const loading = methods({ providersLoading: true, reservedProviderRows: ["google", "kakao"] });
    const failed = methods({ providersLoadError: "auth_sns_providers_load_failed", reservedProviderRows: ["google", "kakao"] });
    const ok = methods({ providers: [provider("google"), provider("kakao")], reservedProviderRows: ["google", "kakao"] });
    expect(slotCount(loading)).toBe(2);
    expect(slotCount(failed)).toBe(2);
    expect(providerButtons(ok)).toBe(2);
    /** 테두리 칸 수 = 실제 테두리 버튼 수(Google 1 · Kakao 0) — 칸마다 테두리면 2px 씩 높았다(재감사 2회차) */
    for (const html of [loading, failed]) expect(html.match(/border border-sam-border-soft/g)?.length).toBe(1);
    expect(ok.match(/border border-\[#747775\]/g)?.length).toBe(1);
    for (const html of [loading, failed, ok]) {
      expect(html.match(PRIMARY_ROW)?.length).toBe(2);
      expect(html).toContain('data-testid="auth-id-login-entry"');
    }
    expect(failed.match(/auth_sns_providers_load_failed/g)?.length).toBe(1);
    expect(failed).not.toContain('class="mt-4 sam-text-body-secondary text-center text-sam-danger"');
  });
  it("내정보 카드인데 방법 수를 모름(null): 불러오는 중·실패·자리 그림이 같은 한 줄 칸(52px) · 실패 문구 아래 줄 없음 (측정 375·640 MY 4px)", () => {
    const loading = methods({ providersLoading: true, reservedProviderRows: null });
    const failed = methods({ providersLoadError: "auth_sns_providers_load_failed", reservedProviderRows: null });
    const pending = renderToStaticMarkup(
      <AuthLoginMethodsPending surface="overlay" reservedProviderRows={null} passwordEnabled />,
    );
    const SLOT = 'class="flex h-[52px] items-center justify-center overflow-hidden"';
    for (const html of [loading, failed, pending]) {
      expect(html.match(/data-auth-login-methods-message=""/g)?.length).toBe(1);
      expect(html).toContain(SLOT);
      expect(html).toContain('data-testid="auth-id-login-entry"');
      expect(html.indexOf("data-auth-login-methods-message")).toBeLessThan(html.indexOf("auth-id-login-entry"));
    }
    expect(failed.match(/auth_sns_providers_load_failed/g)?.length).toBe(1);
    expect(failed).not.toContain('class="mt-4 sam-text-body-secondary text-center text-sam-danger"');
  });
  it("다른 로그인 화면(자리 수 없음)은 예전 그대로 — 불러오는 중 한 줄 안내 · 실패 문구 아래 줄", () => {
    const loading = methods({ providersLoading: true });
    const failed = methods({ providersLoadError: "auth_sns_providers_load_failed" });
    expect(slotCount(loading)).toBe(0);
    expect(loading).toContain("auth_sns_providers_loading");
    expect(slotCount(failed)).toBe(0);
    expect(failed).toContain('class="mt-4 sam-text-body-secondary text-center text-sam-danger"');
    expect(loading).not.toContain("data-auth-login-methods-message");
  });
  it("첫 화면 자리 그림 = 실제 카드 불러오는 중 그림(같은 칸 수·아이디 로그인 줄)", () => {
    const pending = renderToStaticMarkup(
      <AuthLoginMethodsPending surface="overlay" reservedProviderRows={["google", "kakao"]} passwordEnabled />,
    );
    expect(slotCount(pending)).toBe(2);
    expect(pending.match(PRIMARY_ROW)?.length).toBe(2);
    expect(pending).toContain('data-testid="auth-id-login-entry"');
    const noPassword = renderToStaticMarkup(
      <AuthLoginMethodsPending surface="overlay" reservedProviderRows={["google", "kakao"]} passwordEnabled={false} />,
    );
    expect(noPassword).not.toContain('data-testid="auth-id-login-entry"');
  });
});

describe("MY 첫 화면 손님 자리 — 실제 로그인 카드의 정지 부분 + 방법 수 칸 (§2-E-2)", () => {
  it("320px 고정 높이 없이 로고·제목·안내·방법 칸·안내 한 줄을 그린다", () => {
    membership.status = "guest";
    hubConfig.login = { providers: ["google", "kakao", "naver"], passwordEnabled: true };
    const html = withHints(false, <MypageHubFirstFold />);
    expect(html).toContain('data-mypage-first-fold="guest"');
    expect(html).not.toMatch(/style="height:\s*\d+px/);
    expect(html).toContain('data-testid="auth-logo-hidden-gate"');
    expect(html).toContain("auth_login_title");
    expect(html).toContain("auth_login_auto_signup_hint");
    expect(html).toContain("mypage_ia_guest_login_lead");
    // naver 는 버튼으로 그리지 않는다(실제 버튼과 같은 필터)
    expect(slotCount(html)).toBe(2);
    expect(html).toContain('data-testid="auth-id-login-entry"');
  });
  it("방법 목록을 모르면 실제 카드 불러오는 중과 같은 한 줄 안내", () => {
    membership.status = "guest";
    hubConfig.login = null;
    const html = withHints(false, <MypageHubFirstFold />);
    expect(slotCount(html)).toBe(0);
    expect(html).toContain("auth_sns_providers_loading");
    expect(html).toContain('data-testid="auth-id-login-entry"');
  });
});

function row(over: Partial<MypageRequiredRow> & Pick<MypageRequiredRow, "key" | "tone">): MypageRequiredRow {
  return {
    state: "x",
    value: null,
    badgeKey: "mypage_req_badge_missing",
    subKey: null,
    ctaKey: "mypage_req_cta_setup",
    ctaVariant: "primary",
    action: "open",
    ...over,
  } as MypageRequiredRow;
}

describe("필수 정보 행 — 상태와 무관하게 같은 높이 · 버튼은 행 오른쪽 (§2-E-5)", () => {
  const result: MypageRequiredInfoResult = {
    settled: true,
    rows: [
      row({ key: "handle", tone: "complete", ctaKey: "mypage_req_cta_change", ctaVariant: "secondary", value: { text: "@kim01" } }),
      row({ key: "phone", tone: "missing", ctaKey: "mypage_req_cta_verify" }),
      row({ key: "address", tone: "action", ctaKey: null, ctaVariant: null, subKey: "mypage_req_sub_change_done" }),
    ],
  } as MypageRequiredInfoResult;

  it("모든 행·대기 행이 같은 고정 높이 클래스, 행 밖 전체 폭 버튼 없음", () => {
    const real = renderToStaticMarkup(<MypageRequiredInfoRowsCard result={result} onActivate={() => {}} />);
    const pending = renderToStaticMarkup(<MypageRequiredInfoPendingCard />);
    const heightClass = MYPAGE_REQUIRED_ROW_HEIGHT_CLASS.replace(/[[\]]/g, "\\$&");
    expect(real.match(new RegExp(`flex ${heightClass} `, "g"))?.length).toBe(3);
    expect(pending.match(new RegExp(`flex ${heightClass} `, "g"))?.length).toBe(3);
    // 버튼 = 행 3개뿐(예전 아래 전체 폭 버튼 없음) · 버튼 글자는 행 안 오른쪽
    expect(real.match(/<button/g)?.length).toBe(3);
    expect(real).not.toContain("sam-btn w-full");
    expect(real).toMatch(/data-testid="mypage-account-row-phone"[\s\S]*<button[\s\S]*data-testid="mypage-account-cta-phone"[\s\S]*<\/button><\/li>/);
    // 대기 그림은 기억값(style height) 없이 그린다
    expect(pending).not.toMatch(/style="height:/);
  });
});

const projection = (username: string | null): MypageHomeProjection =>
  ({
    viewerId: "u1",
    profile: null,
    displayName: "name",
    avatarUrl: null,
    username,
    bio: null,
    profileUpdatedAt: null,
    hasDibayId: Boolean(username),
    phoneStatus: "complete",
    addressStatus: "unknown",
    addressPublicLabel: null,
    addressActiveCount: null,
  }) as MypageHomeProjection;

describe("프로필 카드 아이디 줄 — 아이디가 없어도 한 줄 자리 (§2-E-5)", () => {
  it("실제: 아이디 있음 = 아이디 줄 · 없음 = 빈 한 줄 · 대기: 늘 아이디 줄 자리", () => {
    expect(renderToStaticMarkup(<MypageProfileSummary projection={projection("@kim01")} />)).toContain(
      'data-testid="mypage-profile-handle"',
    );
    expect(renderToStaticMarkup(<MypageProfileSummary projection={projection(null)} />)).toContain(
      'data-testid="mypage-profile-handle-empty"',
    );
    const pending = renderToStaticMarkup(<MypageProfileSummaryPending />);
    expect(pending).toContain('class="relative block mt-0.5 text-[13px] "');
  });
});
