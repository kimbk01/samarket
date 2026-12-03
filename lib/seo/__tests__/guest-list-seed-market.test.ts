import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { GetPostsForHomeResult } from "@/lib/posts/getPostsForHome";
import {
  isGuestListSeedBodyPath,
  isGuestListSeedPath,
  searchParamsRecordToUrlSearchParams,
} from "@/lib/seo/guest-list-seed-request";
import { buildGuestSeedUnsetPreview } from "@/lib/trade/location/trade-unset-preview";
import {
  marketplaceBrowseStateIdentityKey,
  parseMarketplaceBrowseStateFromSearchParams,
} from "@/lib/trade/marketplace/marketplace-browse-state";

/**
 * 목록 화면 서버 첫 목록 — 단계 M 마켓 (Owner 「M 마켓 진행」 2026-12-03 ·
 * `docs/marketing/seo-list-ssr-contract-change-design-2026-12-03.md` §4).
 */
const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");
const sp = (q: string) => new URLSearchParams(q);

const seed = (n: number): GetPostsForHomeResult => ({
  posts: Array.from({ length: n }, (_, i) => ({ id: `p${i}` }) as unknown as GetPostsForHomeResult["posts"][number]),
  hasMore: true,
  favoriteMap: {},
});

describe("M 대상 주소 — 맨 /market + 유입 쿼리만", () => {
  it("셸 주소 판정에 /market 추가(라운지 유지)", () => {
    expect(isGuestListSeedBodyPath("/market")).toBe(true);
    expect(isGuestListSeedBodyPath("/philife")).toBe(true);
    expect(isGuestListSeedBodyPath("/market/x")).toBe(false);
  });

  it("마켓: 유입 쿼리 밖의 쿼리가 하나라도 있으면 시드 없음(목록 쿼리가 많아 보수적으로)", () => {
    expect(isGuestListSeedPath("/market", sp(""))).toBe(true);
    expect(isGuestListSeedPath("/market", sp("utm_source=fb&utm_campaign=x&fbclid=1&gclid=2&ttclid=3"))).toBe(true);
    for (const q of ["location=all", "location=city&lgu=x", "category=x", "q=tv", "tradeState=sold", "sort=distance", "pmin=1", "anything=1"]) {
      expect(isGuestListSeedPath("/market", sp(q)), q).toBe(false);
    }
    expect(isGuestListSeedPath("/market", sp("location="))).toBe(true);
  });

  it("Next searchParams 객체 → URLSearchParams (배열 값 포함)", () => {
    const u = searchParamsRecordToUrlSearchParams({ a: "1", b: ["2", "3"], c: undefined });
    expect(u.getAll("b")).toEqual(["2", "3"]);
    expect(u.get("a")).toBe("1");
    expect(u.has("c")).toBe(false);
  });

  it("proxy 표시 헤더도 같은 판정(경로 + 쿼리) — 쿼리 주소는 셸에서도 손님 문서가 아님(회색 첫 화면 그대로)", () => {
    expect(read("proxy.ts")).toContain("!isGuestListSeedPath(pathname, request.nextUrl.searchParams) ||");
  });
});

describe("M2 미리 보기 — 동작", () => {
  it("손님 시드 미리 보기의 식별 키 = 전국(비회원 위치 확정값) → 확정 때 목록 비우기 없이 제자리 갱신", () => {
    const p = buildGuestSeedUnsetPreview({ pathname: "/market", search: "", boot: seed(3) });
    expect(p).not.toBeNull();
    const allKey = marketplaceBrowseStateIdentityKey(parseMarketplaceBrowseStateFromSearchParams(sp("location=all")));
    expect(p!.identityKey).toBe(allKey);
    expect(p!.boot.posts).toHaveLength(3);
    expect(p!.label).toBeNull();
    expect(p!.source).toBe("guest_seed");
    // 유입 쿼리가 붙어도 위치 확정 주소와 같은 식별
    const pUtm = buildGuestSeedUnsetPreview({ pathname: "/market", search: "utm_source=fb", boot: seed(1) });
    const utmAllKey = marketplaceBrowseStateIdentityKey(
      parseMarketplaceBrowseStateFromSearchParams(sp("utm_source=fb&location=all"))
    );
    expect(pUtm!.identityKey).toBe(utmAllKey);
  });

  it("빈 시드는 미리 보기 없음", () => {
    expect(buildGuestSeedUnsetPreview({ pathname: "/market", search: "", boot: seed(0) })).toBeNull();
  });
});

describe("M1·M2·M3·M4 연결 (구조 확인)", () => {
  it("M1 page: 손님 문서 + 화면 쿼리 없음일 때만 · 실패/빈 목록이면 시드 없음", () => {
    const page = read("app/(main)/market/page.tsx");
    expect(page).toContain("flagHeader: h.get(GUEST_DOCUMENT_REQUEST_HEADER),");
    expect(page).toMatch(/if \(!guestDocument\) return null;/);
    expect(page).toContain("if (seed.queryFailed || seed.posts.length === 0) return null;");
    expect(page).toContain("<MarketContent clientFeedInstantBoot guestDocumentSeed={guestDocumentSeed} />");
  });

  it("M2: 손님 시드 → 미리 보기, 로그인 뒤(회원 id)에는 안 씀 · 기기 저장 미리 보기는 hydration 뒤", () => {
    const list = read("components/home/HomeProductList.tsx");
    expect(list).toContain("if (guestDocumentSeed && !(shellHydrated && getSyncViewerUserIdForClient())) {");
    expect(list).toMatch(/return clientInstantBoot && shellHydrated\s*\?\s*resolveTradeUnsetPreview\(/);
  });

  it("M2 확정 순간: 손님 시드 미리 보기가 보이면 첫 load 에서도 「불러오는 중」으로 바꾸지 않는다(재감사 차단 1)", () => {
    const list = read("components/home/HomeProductList.tsx");
    expect(list).toContain("const keepGuestSeedPreviewVisible = guestSeedPreviewShownRef.current && postsRef.current.length > 0;");
    expect(list).toContain("if (lastLoadedAtRef.current === 0 && !keepGuestSeedPreviewVisible) {");
    expect(list).toContain('guestSeedPreviewShownRef.current = unsetPreview.source === "guest_seed";');
    expect(read("docs/dibay-marketplace-trade-guest-location-hard-lock.md")).toContain("COLD /market UNSET (guest DOCUMENT request");
  });

  it("M4: 손님 시드는 클라이언트 목록 캐시에 넣지 않는다(회원이 손님 목록을 읽지 않게)", () => {
    const list = read("components/home/HomeProductList.tsx");
    expect(list).not.toMatch(/primeHomePostsCache\([^)]*guestDocumentSeed/);
    expect(list).not.toMatch(/initialHomeTradeFeed=\{guestDocumentSeed/);
    expect(read("app/(main)/market/MarketContent.tsx")).not.toMatch(/initialHomeTradeFeed=\{guestDocumentSeed/);
  });

  it("M3 카드: 통화 저장값·「N분 전」은 hydration 뒤", () => {
    const card = read("components/post/PostCard.tsx");
    expect(card).toContain("(shellHydrated ? getAppSettings().defaultCurrency : DEFAULT_APP_SETTINGS.defaultCurrency) ||");
    expect(card).toContain("omitTimeAgo: !shellHydrated,");
  });
});
