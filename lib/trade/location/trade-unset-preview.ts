/**
 * 동네 확정 전 미리 보기 판정 — 목록(`HomeProductList`)과 제목(`TradeHeaderLocationPinButton`)이 같은 규칙을 쓴다
 * (재감사 PR C 4: 제목만 저장 동네를 보이고 목록은 스피너인 어긋남 방지).
 * 설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D8 · 하드락 CUT LOC-PREVIEW.
 *
 * 조건: 주소에 동네가 없음(unset) · 검색어 없음 · 기본 거래 상태(latest) · 저장된 마지막 확정 동네가 있음(다른 회원 아님) ·
 * 그 동네의 기기 저장 목록이 1개 이상. 요청은 하지 않는다(기기 저장 목록 읽기만).
 */
import { peekCachedPostsForHome, type GetPostsForHomeResult } from "@/lib/posts/getPostsForHome";
import {
  marketplaceBrowseStateIdentityKey,
  marketplaceBrowseStateToGetPostsForHomeOptions,
  parseMarketplaceBrowseStateFromSearchParams,
} from "@/lib/trade/marketplace/marketplace-browse-state";
import { parseMarketplacePublicTradeState } from "@/lib/trade/marketplace/public-listing-status";
import { sanitizeMarketplaceQueryText } from "@/lib/trade/marketplace/query-contract";
import { buildTradeLocationHref, parseTradeLocationScopeFromSearchParams } from "@/lib/trade/location/trade-location-scope";
import { peekLastConfirmedTradeCity } from "@/lib/trade/location/trade-last-confirmed-city";

export type TradeUnsetPreview = {
  boot: GetPostsForHomeResult;
  /** 미리 보기 동네로 확정됐을 때의 브라우즈 식별 키 */
  identityKey: string;
  label: string | null;
};

export function resolveTradeUnsetPreview(input: {
  pathname: string;
  search: string;
  currentUserId: string | null | undefined;
}): TradeUnsetPreview | null {
  if (typeof window === "undefined") return null;
  try {
    const sp = new URLSearchParams(input.search);
    if (parseTradeLocationScopeFromSearchParams(sp).mode !== "unset") return null;
    if (sanitizeMarketplaceQueryText(sp.get("q"))) return null;
    // 카테고리 화면(`/market?category=`)은 다른 목록 컴포넌트가 그린다 — 미리 보기 대상 아님(제목만 동네가 보이지 않게)
    if (sp.get("category")) return null;
    if (parseMarketplacePublicTradeState(sp.get("tradeState")) !== "latest") return null;
    const saved = peekLastConfirmedTradeCity(input.currentUserId);
    if (!saved) return null;
    const href = buildTradeLocationHref(input.pathname || "/market", input.search, saved.scope);
    const qi = href.indexOf("?");
    const state = parseMarketplaceBrowseStateFromSearchParams(new URLSearchParams(qi >= 0 ? href.slice(qi + 1) : ""));
    const boot = peekCachedPostsForHome(marketplaceBrowseStateToGetPostsForHomeOptions(state));
    if (!boot || boot.posts.length === 0) return null;
    return { boot, identityKey: marketplaceBrowseStateIdentityKey(state), label: saved.label };
  } catch {
    return null;
  }
}
