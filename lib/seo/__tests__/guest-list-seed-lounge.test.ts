import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cookieNamesHaveSupabaseSession } from "@/lib/auth/supabase-session-cookie-name";
import { communityNavToFeedQuery, defaultCommunityNavSelection, parseCommunityNavFromSearchParams } from "@/lib/community/community-nav";
import {
  GUEST_DOCUMENT_REQUEST_HEADER,
  LOUNGE_FEED_QUERY_KEYS,
  isGuestDocumentRequest,
  isGuestListSeedBodyPath,
  isGuestListSeedPath,
  readGuestDocumentFlag,
  seedMatchesViewer,
} from "@/lib/seo/guest-list-seed-request";

/**
 * 목록 화면 서버 첫 목록 — 단계 L 라운지 (Owner 「L 라운지부터 구현」 2026-12-03 ·
 * `docs/marketing/seo-list-ssr-contract-change-design-2026-12-03.md`).
 */
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const sp = (q: string) => new URLSearchParams(q);

const GOOGLEBOT_ACCEPT = "text/html,application/xhtml+xml,application/signed-exchange;v=b3,application/xml;q=0.9,*/*;q=0.8";
const BROWSER_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8";

describe("G1 문서 요청 판정 — 브라우저 표준 헤더", () => {
  it("검색 로봇(Sec-Fetch 없음)·브라우저 주소창(Sec-Fetch-Dest document) = 문서", () => {
    expect(isGuestDocumentRequest({ accept: GOOGLEBOT_ACCEPT, secFetchDest: null, cookieNames: [] })).toBe(true);
    expect(isGuestDocumentRequest({ accept: BROWSER_ACCEPT, secFetchDest: "document", cookieNames: ["samarket_signup_locale"] })).toBe(true);
  });

  it("Next 앱 이동·prefetch fetch(Accept */*, Sec-Fetch-Dest empty)·iframe 등 = 문서 아님", () => {
    expect(isGuestDocumentRequest({ accept: "*/*", secFetchDest: "empty", cookieNames: [] })).toBe(false);
    expect(isGuestDocumentRequest({ accept: "*/*", secFetchDest: null, cookieNames: [] })).toBe(false);
    expect(isGuestDocumentRequest({ accept: null, secFetchDest: null, cookieNames: [] })).toBe(false);
    expect(isGuestDocumentRequest({ accept: BROWSER_ACCEPT, secFetchDest: "empty", cookieNames: [] })).toBe(false);
    expect(isGuestDocumentRequest({ accept: BROWSER_ACCEPT, secFetchDest: "iframe", cookieNames: [] })).toBe(false);
  });

  it("로그인 쿠키(청크·구버전 포함)가 있으면 회원 — 대상 아님, PKCE 만 있으면 손님", () => {
    for (const name of ["sb-abc-auth-token", "sb-abc-auth-token.0", "supabase.auth.token"]) {
      expect(isGuestDocumentRequest({ accept: BROWSER_ACCEPT, secFetchDest: "document", cookieNames: [name] }), name).toBe(false);
    }
    expect(cookieNamesHaveSupabaseSession(["sb-abc-auth-token-code-verifier"])).toBe(false);
    expect(isGuestDocumentRequest({ accept: BROWSER_ACCEPT, secFetchDest: "document", cookieNames: ["sb-abc-auth-token-code-verifier"] })).toBe(true);
  });

  it("레이아웃·page 판정 = proxy 헤더 \"1\" + 로그인 쿠키 없음 (헤더를 손으로 붙인 회원은 쿠키로 걸러짐)", () => {
    expect(readGuestDocumentFlag({ flagHeader: "1", cookieNames: [] })).toBe(true);
    expect(readGuestDocumentFlag({ flagHeader: null, cookieNames: [] })).toBe(false);
    expect(readGuestDocumentFlag({ flagHeader: "0", cookieNames: [] })).toBe(false);
    expect(readGuestDocumentFlag({ flagHeader: "1", cookieNames: ["sb-abc-auth-token"] })).toBe(false);
  });

  it("Next 가 앱 이동 헤더를 proxy·headers() 에서 지우고, 앱 이동 fetch 는 Accept 를 정하지 않는다 (Next 올릴 때 바뀌면 실패)", () => {
    const adapter = read("node_modules/next/dist/server/web/adapter.js");
    expect(adapter).toContain("Ensure users only see page requests, never data requests.");
    expect(adapter).toMatch(/for \(const header of _approuterheaders\.FLIGHT_HEADERS\)\{[\s\S]{0,200}requestHeaders\.delete\(header\)/);
    expect(read("node_modules/next/dist/server/async-storage/request-store.js")).toMatch(
      /for \(const header of _approuterheaders\.FLIGHT_HEADERS\)\{\s*cleaned\.delete\(header\);/
    );
    const fetchServer = read("node_modules/next/dist/client/components/router-reducer/fetch-server-response.js");
    expect(fetchServer).not.toMatch(/['"]?Accept['"]?\s*:/i);
  });
});

describe("G1 대상 주소 — 라운지 (단계 M 에서 마켓 추가 — guest-list-seed-market.test.ts)", () => {
  it("셸 주소 판정 = /philife·/market 만 (매장·라운지 하위·/community 아님)", () => {
    expect(isGuestListSeedBodyPath("/philife")).toBe(true);
    for (const p of ["/stores", "/community", "/philife/my", "/", null]) {
      expect(isGuestListSeedBodyPath(p), String(p)).toBe(false);
    }
  });

  it("page 시드 판정 = 화면 쿼리 없음 — 유입 쿼리(utm·fbclid)는 상관없음", () => {
    expect(isGuestListSeedPath("/philife", sp(""))).toBe(true);
    expect(isGuestListSeedPath("/philife", sp("utm_source=fb&fbclid=x&gclid=y"))).toBe(true);
    for (const q of ["category=dailylife", "sort=popular", "nav=local", "mode=x", "tag=a", "q=hello"]) {
      expect(isGuestListSeedPath("/philife", sp(q)), q).toBe(false);
    }
    expect(isGuestListSeedPath("/philife", sp("category="))).toBe(true);
    expect(isGuestListSeedPath("/stores", sp(""))).toBe(false);
  });

  it("라운지 화면 쿼리 목록 = 주소 파서(nav·mode·sort·category) + 피드의 tag·q (구조 확인)", () => {
    const nav = read("lib/community/community-nav.ts");
    for (const k of ["nav", "mode", "sort", "category"]) expect(nav).toContain(`searchParams.get("${k}")`);
    const feed = read("components/community/CommunityFeed.tsx");
    expect(feed).toContain('searchParams.get("tag")');
    expect(feed).toContain('searchParams.get("q")');
    expect([...LOUNGE_FEED_QUERY_KEYS].sort()).toEqual(["category", "mode", "nav", "q", "sort", "tag"]);
  });
});

describe("G2 연결 — proxy → (main) 레이아웃 → 셸, page", () => {
  it("proxy: 손님 공개 응답 두 곳에서만 표시 헤더(문서 판정 통과 시) — 회원 경로는 그대로", () => {
    const proxy = read("proxy.ts");
    expect(proxy.match(/preventAuthPageCache\(nextWithGuestDocumentFlag\(request, pathname\)\)/g)).toHaveLength(2);
    expect(proxy).toContain("requestHeaders.set(GUEST_DOCUMENT_REQUEST_HEADER, \"1\");");
    // 밖에서 붙인 표시 헤더는 지운다 — 손님 비대상 요청·회원 경로 모두 (재감사)
    expect(proxy).toContain("stripped.delete(GUEST_DOCUMENT_REQUEST_HEADER);");
    expect(proxy).toMatch(/function nextWithOwnerPathRequest[\s\S]{0,200}requestHeaders\.delete\(GUEST_DOCUMENT_REQUEST_HEADER\);/);
    expect(proxy).toContain('accept: request.headers.get("accept"),');
    expect(proxy).toContain('secFetchDest: request.headers.get("sec-fetch-dest"),');
    expect(GUEST_DOCUMENT_REQUEST_HEADER).toBe("x-dibay-guest-document");
  });

  it("레이아웃이 판정값을 셸 위 context 로, 셸은 주소만 더한다", () => {
    const layout = read("app/(main)/layout.tsx");
    expect(layout).toContain("flagHeader: h.get(GUEST_DOCUMENT_REQUEST_HEADER),");
    expect(layout).toMatch(/<GuestDocumentRequestProvider value=\{guestDocument\}>[\s\S]*<MainAppProviders/);
    expect(layout).not.toMatch(/<GuestDocumentRequestProvider value=\{guestDocument\}>\s*\/\*\*/);
    const shell = read("components/layout/ConditionalAppShell.tsx");
    expect(shell).toContain(
      "shellHydrated || isServerRenderedBodyPath(pathname) || (guestDocument && isGuestListSeedBodyPath(pathname))"
    );
  });

  it("page: 손님 문서 + 화면 쿼리 없음일 때만 시드, 실패는 null", () => {
    const page = read("app/(main)/philife/page.tsx");
    expect(page).toContain("flagHeader: h.get(GUEST_DOCUMENT_REQUEST_HEADER),");
    expect(page).toMatch(/if \(!guestDocument\) return null;/);
    expect(page).toContain("return await resolvePhilifeGlobalFeedInitialForRsc(null);");
    expect(page).toMatch(/catch \{\s*return null;/);
    expect(page).toContain("<CommunityHomeSurface initialGlobalFeed={initialGlobalFeed} />");
    expect(read("components/community/CommunityHomeSurface.tsx")).toContain(
      "<PhilifeFeedClientEntry initialGlobalFeed={initialGlobalFeed} />"
    );
  });
});

describe("L3·L4·L5 — 시드가 실제로 쓰이고, 회원에게 다시 쓰이지 않고, 첫 렌더 = 서버", () => {
  it("L3 시드 기본 정렬 = 클라이언트 기본 탭 정렬(같은 함수)", () => {
    const client = communityNavToFeedQuery(parseCommunityNavFromSearchParams(sp(""))).feedSort;
    expect(communityNavToFeedQuery(defaultCommunityNavSelection()).feedSort).toBe(client);
    expect(client).toBe("latest");
    const seed = read("lib/philife/resolve-philife-global-feed-initial-rsc.ts");
    expect(seed).toContain("if (!sortRaw) return communityNavToFeedQuery(defaultCommunityNavSelection()).feedSort;");
    expect(seed).not.toMatch(/if \(!sortRaw\) return "recommended";/);
  });

  it("L4 동작: 손님 시드는 손님에게만 — 로그인 뒤(보는 사람 = 회원 id)에는 버린다", () => {
    const guestSeed = { viewerKey: "_anon" };
    expect(seedMatchesViewer(guestSeed, "_anon")).toBe(true);
    expect(seedMatchesViewer(guestSeed, "3f1c0e2a-0000-4000-8000-000000000001")).toBe(false);
    expect(seedMatchesViewer(null, "_anon")).toBe(false);
  });

  it("L4 보는 사람이 같을 때만 시드 — 첫 렌더·효과 둘 다 같은 함수 (구조 확인)", () => {
    const feed = read("components/community/CommunityFeed.tsx");
    expect(feed).toMatch(/const canBootFromInitialGlobalFeed =\s*!!initialGlobalFeedRsc &&\s*seedMatchesViewer\(initialGlobalFeedRsc, viewerSig\) &&/);
    expect(feed).toMatch(/canUseRscSeedForCurrentQuery &&\s*seedMatchesViewer\(initialGlobalFeedRsc, viewerSig\);/);
    expect(feed).not.toContain("(viewerSig === initialGlobalFeedRsc.viewerKey || !neighborOnly)");
    // 손님 시드 viewerKey 와 서버 스냅샷이 같은 값
    expect(read("lib/philife/resolve-philife-global-feed-initial-rsc.ts")).toContain('const viewerKey = vId || "_anon";');
    expect(read("hooks/use-philife-feed-viewer-sig.ts")).toMatch(/readPhilifeFeedViewerSigSnapshot,\s*\(\) => "_anon"/);
  });

  it("L5 카드 「N분 전」은 hydration 뒤 (구조 확인)", () => {
    const card = read("components/community/CommunityCard.tsx");
    expect(card).toContain("const hydrated = useShellHydrated();");
    expect(card).toContain('showTime && clockIso && !Number.isNaN(Date.parse(clockIso)) ? formatTimeAgo(clockIso, language) : "";');
    expect(card).toContain('buildNeighborhoodFeedListViewModel(post, t("community_no_title"), language, t, hydrated)');
  });
});
