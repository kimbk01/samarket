/**
 * C 단계 (Owner 승인 2026-11-10, `docs/audit/app-shell-ssr-c-stage-design-2026-11-10.md`) — `(main)` 셸 서버 HTML 계약.
 *
 * 예전(FAIL②, 2026-11-09): 헤더 패널 래퍼 2개가 `next/dynamic({ ssr:false })` 로 셸 전체를 감싸 서버 HTML 에 메뉴·헤더가 없었다.
 * 이제 래퍼는 일반 import 로 서버에서 그려지고(자식 포함), 페이지 본문만 hydration 이후(C2) 그린다.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";

vi.mock("@/components/philife/PhilifeMessengerFromHeaderStack", () => ({
  PhilifeMessengerFromHeaderStack: ({ children }: { children: React.ReactNode }) => (
    <div data-test-philife-stack="">{children}</div>
  ),
}));
vi.mock("@/components/trade/TradeHistoryFromHeaderStack", () => ({
  TradeHistoryFromHeaderStack: ({ children }: { children: React.ReactNode }) => (
    <div data-test-trade-stack="">{children}</div>
  ),
}));

import { MainAppHeaderStackWrap } from "@/components/layout/MainAppHeaderStackWrap";
import { MainShellDocumentLoading } from "@/components/layout/MainRouteLoading";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";

const root = process.cwd();

describe("C 단계 — 셸 서버 HTML", () => {
  it("C1: 헤더 패널 래퍼는 서버에서 자식(셸)까지 그린다 — 클라이언트 전용 경계 없음", () => {
    const html = renderToString(
      <MainAppHeaderStackWrap>
        <div data-test-route-child="">child</div>
      </MainAppHeaderStackWrap>
    );
    expect(html).toContain("data-test-philife-stack");
    expect(html).toContain("data-test-trade-stack");
    expect(html).toContain("data-test-route-child");
    expect(html).not.toContain("<!--$!-->");
    const src = readFileSync(join(root, "components/layout/MainAppHeaderStackWrap.tsx"), "utf8");
    expect(src).not.toMatch(/from "next\/dynamic"/);
  });

  it("C2: 서버·hydration 첫 렌더는 hydration 전 값(false) — 본문 자리는 기존 회색 줄 화면", () => {
    function Probe() {
      return useShellHydrated() ? <p data-body="">body</p> : <MainShellDocumentLoading />;
    }
    const html = renderToString(<Probe />);
    expect(html).toContain("data-main-shell-document-loading");
    expect(html).not.toContain("data-body");
    const shell = readFileSync(join(root, "components/layout/ConditionalAppShell.tsx"), "utf8");
    /** D1 (2026-11-11): 본문은 허브 화면 보관대를 거쳐 그린다 — hydration 전 회색 줄 계약은 그대로 */
    /** P1 (2026-11-12): 허용 목록 화면만 서버·첫 렌더부터 본문, 그 밖은 회색 줄 */
    /** 목록 서버 첫 목록 L (2026-12-03): 손님(로그인 쿠키 없음)의 라운지·마켓 목록도 — 회원은 회색 줄 그대로 */
    expect(shell).toMatch(/const serverRenderedBody =\s*isServerRenderedBodyPath\(pathname\) \|\| \(guestDocument && isGuestListSeedBodyPath\(pathname\)\);/);
    expect(shell).toMatch(
      /\{shellHydrated \|\| serverRenderedBody \? \(\s*<HubRetentionStack>\{children\}<\/HubRetentionStack>\s*\) : \(\s*<MainShellDocumentLoading pathname=\{pathname\} \/>\s*\)\}/
    );
    expect(shell).toContain("document.documentElement.setAttribute(SHELL_HYDRATED_HTML_ATTR");
  });

  it("P1·S2·S3·S5: 서버 본문 허용 목록 = 홈 + 라운지·마켓 글 상세(UUID) + 앱 받기, 시작 화면 해제 판정은 홈만", async () => {
    const { isServerRenderedBodyPath, isServerBodySplashReleasePath } = await import("@/lib/layout/server-rendered-body-paths");
    const id = "0c5ecd94-8167-4020-9b61-83c02e1dd093";
    for (const p of ["/", "/home", `/community/posts/${id}`, `/philife/${id}`, `/post/${id}`, "/download"]) expect(isServerRenderedBodyPath(p), p).toBe(true);
    for (const p of ["/post", "/post/", "/post/not-a-uuid", `/post/${id}/edit`, "/download/x", "/downloads"]) expect(isServerRenderedBodyPath(p), p).toBe(false);
    expect(isServerBodySplashReleasePath(`/post/${id}`)).toBe(false);
    expect(isServerBodySplashReleasePath("/download")).toBe(false);
    for (const p of ["/philife", "/community", "/stores", "/mypage", "/community-messenger", "/market", "/home/x", "/philife/my", "/philife/write", `/philife/${id}/edit`, "/community/posts/not-a-uuid", null]) {
      expect(isServerRenderedBodyPath(p), String(p)).toBe(false);
    }
    // 시작 화면(스플래시) 해제는 홈만 — 글 상세를 본문 목록에 넣어도 앱 시작 동작 불변 (S2-1)
    expect(isServerBodySplashReleasePath("/")).toBe(true);
    expect(isServerBodySplashReleasePath("/home")).toBe(true);
    expect(isServerBodySplashReleasePath(`/community/posts/${id}`)).toBe(false);
    expect(isServerBodySplashReleasePath(`/philife/${id}`)).toBe(false);
    const metrics = readFileSync(join(root, "lib/startup/startup-metrics.ts"), "utf8");
    expect(metrics).not.toContain("isServerRenderedBodyPath(");
    expect(metrics.match(/isServerBodySplashReleasePath\(window\.location\.pathname\)/g)).toHaveLength(2);
  });

  it("S2: 서버 본문 화면 첫 렌더 = 서버 — 회원 상태 hydration 스냅샷 「확인 중」·글 작성 시각은 hydration 뒤", () => {
    const hook = readFileSync(join(root, "hooks/use-client-membership-state.ts"), "utf8");
    expect(hook).toContain("useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)");
    expect(hook).toMatch(/SERVER_MEMBERSHIP_SNAPSHOT: MembershipStoreSnapshot = \{\s*state: \{ status: "checking" \}/);
    const row = readFileSync(join(root, "components/community/post-detail/CommunityPostDetailAuthorRow.tsx"), "utf8");
    expect(row).toContain("hydrated && createdAt");
    expect(hook).not.toContain("useSyncExternalStore(subscribe, getSnapshot, getSnapshot)");
    // 사진 칸: 캐시 판정은 hydration 뒤 (서버는 브라우저 캐시를 모름)
    const thumb = readFileSync(join(root, "components/common/SamarketThumbnail.tsx"), "utf8");
    expect(thumb).toContain("(shellHydrated && (isThumbnailUrlLoaded(normalizedSrc) || probeBrowserCachedImageComplete(normalizedSrc)))");
  });

  it("S3: 마켓 글 첫 렌더 = 서버 — 앱 설정 저장값·관련 글 「N분 전」은 hydration 뒤, 갤러리 사진은 이미 불러왔으면 바로 표시", () => {
    const view = readFileSync(join(root, "components/post/PostDetailView.tsx"), "utf8");
    expect(view).toContain("const appSettings = shellHydratedForSettings ? getAppSettings() : DEFAULT_APP_SETTINGS;");
    const related = readFileSync(join(root, "components/post/PostDetailRelatedSections.tsx"), "utf8");
    expect(related).toContain("const app = hydrated ? getAppSettings() : DEFAULT_APP_SETTINGS;");
    expect(related).toContain("omitTimeAgo: !hydrated,");
    expect(related).toContain("(hydrated ? getAppSettings() : DEFAULT_APP_SETTINGS).defaultCurrency");
    expect(related).not.toMatch(/=\s*getAppSettings\(\);/);
    const gallery = readFileSync(join(root, "components/product/detail/ProductImageGallery.tsx"), "utf8");
    expect(gallery).toContain("if (el && el.complete && el.naturalWidth > 0) markLoadedWhenDecoded(i, el);");
    // 화면 대표 제목 h1 — 일반 마켓 글·일자리 글 모두 (구조 확인)
    expect(view).toMatch(/<h1 data-ui5-slot="title"/);
    expect(readFileSync(join(root, "components/jobs/JobDetailHeader.tsx"), "utf8")).toMatch(/<h1\s+data-ui5-slot="title"/);
  });

  it("S5: 앱 받기 화면 첫 렌더 = 서버 — 앱 안 여부는 효과 안, 기기 종류는 서버 UA 값으로 시작 (구조 확인)", () => {
    const landing = readFileSync(join(root, "app/(main)/download/AppDownloadLanding.tsx"), "utf8");
    expect(landing).toContain("const [inApp, setInApp] = useState(false);");
    expect(landing).toContain("const [isAndroid, setIsAndroid] = useState(initialIsAndroid);");
    expect(readFileSync(join(root, "app/(main)/download/page.tsx"), "utf8")).toContain("<AppDownloadLanding initialIsAndroid={/android/i.test(ua)} />");
    expect(landing).toMatch(/useEffect\(\(\) => \{\s*const native = isCapacitorNativePlatform\(\);/);
    expect(landing).toMatch(/<h1 className=/);
  });

  it("C3: 하단 메뉴 레일·탭 주소의 저장값 읽기는 hydration 이후에만", () => {
    const nav = readFileSync(join(root, "components/layout/BottomNav.tsx"), "utf8");
    expect(nav.match(/shellHydrated \? resolveMainBottomNavSecondaryRailKind\(pathname, searchParams\) : undefined/g)).toHaveLength(2);
    expect(nav).toMatch(/shellHydrated\s*\?\s*resolveMainBottomNavTabTapHref\(tab\.id, tab\.href, \{[\s\S]*?\}\)\s*:\s*tab\.href/);
    expect(nav).toContain('data-app-bottom-nav=""');
  });

  it("C4: 앱 부팅 서버 스냅샷은 항상 초기값", async () => {
    const { getAppBootServerSnapshot } = await import("@/lib/app-boot/app-boot-store");
    expect(getAppBootServerSnapshot().status).toBe("idle");
    expect(getAppBootServerSnapshot().profile).toBeNull();
    const provider = readFileSync(join(root, "components/app/AppBootProvider.tsx"), "utf8");
    expect(provider).toContain("useSyncExternalStore(subscribeAppBoot, getAppBootSnapshot, getAppBootServerSnapshot)");
  });

  it("C5: hydration 전 하단 메뉴 누름 차단 CSS", () => {
    const css = readFileSync(join(root, "app/app-bottom-nav.css"), "utf8");
    expect(css).toMatch(/html:not\(\[data-shell-hydrated\]\) \[data-app-bottom-nav\] \{\s*pointer-events: none;/);
  });

  it("허브 주소 문서 첫 그림 = 하단 탭 뼈대와 같은 뼈대(설계 app-resume-nav-flicker 2-3), 표시 속성 유지", () => {
    const html = renderToString(<MainShellDocumentLoading pathname="/market" />);
    expect(html).toContain("data-main-shell-document-loading");
    expect(html).toContain('data-bottom-nav-hub-skeleton="trade"');
    expect(html).not.toMatch(/<nav\b/);
    expect(renderToString(<MainShellDocumentLoading pathname="/post/abc" />)).not.toContain("data-bottom-nav-hub-skeleton");
  });

  it("회색 줄 화면은 경로 중립: 하단 메뉴·문구 없음", () => {
    const html = renderToString(<MainShellDocumentLoading />);
    expect(html).toContain("bg-sam-app");
    expect(html).not.toMatch(/<nav\b/);
    expect(html.replace(/<[^>]+>/g, "").trim()).toBe("");
  });
});
