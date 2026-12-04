import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { GUEST_ACTION_REASON_KEY, resolveGuestSurface } from "@/lib/auth/guest-access-contract";
import { HOME_MENU_CATALOG } from "@/lib/home/home-layout-contract";
import { BOTTOM_NAV_ITEMS } from "@/lib/main-menu/bottom-nav-config";
import { LOUNGE_SERVICE_ORDER, loungeServiceEntryHref } from "@/lib/lounge/lounge-service-nav";
import { isMypageGuestPublicPath } from "@/lib/mypage/mypage-ia";
import { authUiMessages } from "@/lib/i18n/catalog/auth-ui";

/**
 * 비회원 둘러보기 · 로그인 단일화 계약 (Owner 2026-12-01 「승인, 구현 진행」,
 * 설계 `docs/audit/guest-browse-home-first-design-2026-12-01.md` v3 §7).
 */

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

function pathOnly(href: string): string {
  return href.split("?")[0]!.split("#")[0]!;
}

/** 비회원이 그 주소로 갔을 때 로그인 화면(`/login`·`/mypage?next=`)으로 넘어가지 않는가 */
function guestCanOpen(href: string): boolean {
  const p = pathOnly(href);
  const surface = resolveGuestSurface(p);
  if (surface === null) return false;
  /** `/mypage/**` 는 서버는 통과시키지만 화면(MypageGuestGate)이 공개 행만 연다 */
  if (p === "/mypage" || p.startsWith("/mypage/")) return isMypageGuestPublicPath(p);
  return true;
}

/** 주석은 빼고 본다 (설명 문장의 `/login` 은 코드가 아니다) */
function code(rel: string): string {
  return read(rel)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    if (name === "__tests__" || name === "node_modules") continue;
    const rel = join(dir, name);
    const st = statSync(join(ROOT, rel));
    if (st.isDirectory()) walk(rel, out);
    else if (/\.(tsx?|jsx?)$/.test(name) && !/\.test\./.test(name)) out.push(rel);
  }
  return out;
}

describe("비회원 둘러보기 계약 — 앱 안 메뉴·탭이 로그인 화면으로 넘어가지 않는다", () => {
  it("홈 메뉴: 비회원도 열리는 화면이거나, 로그인 창 행동 종류가 붙어 있다", () => {
    for (const def of Object.values(HOME_MENU_CATALOG)) {
      const ok = def.guestAuthAction !== null || guestCanOpen(def.href);
      expect(ok, `${def.key} ${def.href}`).toBe(true);
    }
  });

  it("하단 탭: 모두 비회원이 열 수 있다 (telRING 은 소개 패널)", () => {
    for (const item of BOTTOM_NAV_ITEMS) {
      expect(guestCanOpen(item.href), `${item.id} ${item.href}`).toBe(true);
    }
  });

  it("라운지 2차 메뉴(정보 공유·마켓·모임): 비회원 공개", () => {
    for (const id of LOUNGE_SERVICE_ORDER) {
      expect(guestCanOpen(loungeServiceEntryHref(id)), id).toBe(true);
    }
  });

  it("모임 탭 비회원 = 전체 지역 목록 · 만들기·받은 초대·내 콘텐츠는 회원만 (실기 2026-12-01 「불러오지 못했어요」 결함)", () => {
    const src = code("components/moim/MoimTabHome.tsx");
    expect(src).toContain('requireAuthAction("moim_create"');
    expect(src).toMatch(/if \(!isMember\) \{\s*setInviteCount\(0\)/);
    /** 내 콘텐츠 줄 = 회원 모양(회원 확인 또는 확인 중 + 로그인 쿠키)에만 — 손님 확정이면 없음 (남은 위험 설계 판 2 §2-G) */
    expect(src).toContain('const memberShape = isMember || (membershipStatus === "checking" && !guestCookieHint);');
    expect(src).toContain("{memberShape ? (");
    const api = code("app/api/moim/route.ts");
    expect(api).toContain("allowGuest: true");
    expect(api).toContain("const allRegions = !g.userId;");
  });

  it("앱 안 입구 화면(알림·주문 내역)은 소개 패널, 회원 전용 하위는 로그인 화면(앱 밖 직접 진입)", () => {
    expect(resolveGuestSurface("/notifications")).toBe("intro_panel");
    expect(resolveGuestSurface("/orders/activity")).toBe("intro_panel");
    // 모임 — 목록·소개·공개 글 비회원 공개 (Owner 2026-12-01 「권장안으로 진행」, G-7 정정)
    expect(resolveGuestSurface("/moim")).toBe("public");
    expect(resolveGuestSurface("/moim/0b0b0b0b-1111-2222-3333-444444444444")).toBe("public");
    expect(resolveGuestSurface("/moim/0b0b0b0b-1111-2222-3333-444444444444/posts/1b1b1b1b-1111-2222-3333-444444444444")).toBe("public");
    expect(resolveGuestSurface("/moim/search")).toBe("public");
    expect(resolveGuestSurface("/moim/0b0b0b0b-1111-2222-3333-444444444444/posts/new")).toBe(null);
    expect(resolveGuestSurface("/moim/0b0b0b0b-1111-2222-3333-444444444444/schedules")).toBe(null);
    expect(resolveGuestSurface("/moim/new")).toBe(null);
    expect(resolveGuestSurface("/events")).toBe("public");
    expect(resolveGuestSurface("/community-messenger/rooms/r1")).toBe(null);
  });
});

describe("로그인 유도 문구 — 모든 행동 종류에 ko·en 이유 한 줄", () => {
  it("이유 문구 키가 두 언어 카탈로그에 있다", () => {
    const ko = authUiMessages.ko as Record<string, string>;
    const en = authUiMessages.en as Record<string, string>;
    for (const [action, key] of Object.entries(GUEST_ACTION_REASON_KEY)) {
      expect(ko[key]?.trim(), `${action} ko ${key}`).toBeTruthy();
      expect(en[key]?.trim(), `${action} en ${key}`).toBeTruthy();
    }
  });
});

describe("로그인 단일화 — 로그인 화면 하나, 앱 안 입구 하나", () => {
  const files = [...walk("components"), ...walk("app/(main)")];

  it("SNS 로그인 버튼(LoginProviderButtons)을 그리는 곳은 로그인 화면 부품 하나", () => {
    const renderers = [...files, ...walk("app/login")].filter((f) => /<LoginProviderButtons\b/.test(code(f)));
    expect(renderers.map((f) => relative(ROOT, join(ROOT, f)))).toEqual(["components/auth/AuthLoginView.tsx"]);
  });

  it("화면 코드가 로그인 화면(/login·/signup)으로 직접 보내지 않는다 — 허용: 인증 흐름 내부·관리자·앱 밖 진입", () => {
    const allowed = new Set([
      // 인증 흐름 내부(로그인 도중 복귀·세션 끊김)
      "components/auth/OAuthReturnListener.tsx",
      "components/auth/RegistrationPhoneStep.tsx",
      "components/auth/SessionLostRedirect.tsx",
      "components/addresses/MandatoryAddressGate.tsx",
      // 관리자 거부(운영 로그인)
      "components/admin/AdminAccessDeniedPanel.tsx",
      // 앱 밖 직접 진입 — 라운지 글 수정 주소(서버 이동)
      "app/(main)/philife/write/page.tsx",
    ]);
    const offenders = files.filter((f) => {
      if (allowed.has(f)) return false;
      const src = code(f);
      return (
        /buildLoginHref\(|buildLoginPath\(|withNextSearchParam\(\s*["'`]\/login/.test(src) ||
        /(href|push|replace|assign)\s*[=(]\s*\{?\s*["'`]\/(login|signup)(?:[?"'`])/i.test(src) ||
        /* 함수에 주소를 넘김 — 예: goAuth("/login") (고객센터 옛 코드) */
        /[(,]\s*["'`]\/(login|signup)["'`?]/.test(src)
      );
    });
    expect(offenders).toEqual([]);
  });

  it("로그인 창을 직접 여는 코드는 인증 모듈 안에서만 — 화면은 requireAuthAction / promptLoginAfterUnauthorized", () => {
    const offenders = [...files, ...walk("lib"), ...walk("hooks")].filter((f) => {
      if (f.startsWith("lib/auth/") || f.startsWith("components/auth/")) return false;
      return /\bopenLoginRequiredSheet\s*\(/.test(code(f));
    });
    expect(offenders).toEqual([]);
  });

  it("로그인 창 = 이유 한 줄 + 「나중에 하기」, 로그인 전체 화면 = 닫기(홈)", () => {
    const modal = read("components/auth/AuthModal.tsx");
    expect(modal).toContain("guestActionReasonKey(detail.actionType)");
    expect(modal).toContain('t("auth_login_required_later")');
    const view = read("components/auth/AuthLoginView.tsx");
    expect(view).toContain("data-auth-login-reason");
    const page = read("app/login/LoginPageClient.tsx");
    expect(page).toContain("data-auth-login-page-close");
    expect(page).toContain('router.replace("/")');
  });
});

describe("배달 — 비회원 = 「배달 주소 설정이 필요합니다」 + 로그인 유도 (Owner 2026-12-01)", () => {
  it("비회원과 회원·주소 없음이 같은 제목·본문, 버튼만 다르다", () => {
    const panel = read("components/delivery/viewer-gate/DeliveryViewerGatePanel.tsx");
    expect(panel).toContain('t("store_delivery_address_required_title")');
    expect(panel).toContain('requireAuthAction("delivery_address"');
    expect(panel).toContain('t("store_delivery_guest_login_address_cta")');
    expect(panel).toContain('t("store_delivery_address_required_cta")');
    const home = read("components/home-hub/HomeStoresSection.tsx");
    expect(home).toContain('requireAuthAction("delivery_address"');
    expect(home).toContain('t("store_delivery_address_required_title")');
  });
});
