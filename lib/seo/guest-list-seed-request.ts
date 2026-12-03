import { cookieNamesHaveSupabaseSession } from "@/lib/auth/supabase-session-cookie-name";

/**
 * 목록 화면 서버 첫 목록 — 대상 요청 판정 단일 정의
 * (Owner 「L 라운지부터 구현」 2026-12-03 · `docs/marketing/seo-list-ssr-contract-change-design-2026-12-03.md` §2 G1).
 *
 * 대상 = 로그인 쿠키 없는 요청(검색 로봇·처음 온 손님)으로 연 목록 화면 기본 주소(유입 쿼리 utm 등은 무관).
 * - 문서/앱 이동을 가리지 않는다 (증거 설계 `docs/marketing/seo-render-chunk-guard-design-2026-12-03.md` F1):
 *   예전 판정은 `Accept: text/html`·`Sec-Fetch-Dest` 를 봤는데, 구글 실제 URL 테스트가 그린 DOM 에 서버 목록이 없었다
 *   (라운지 글 0·회색 첫 화면, 2026-12-03 22:18 PHT) — 같은 결과는 그 두 조건에 걸릴 때만 나온다(curl 9가지).
 *   구글 렌더러는 쿠키를 남기지 않으므로(Google 「Fix Search-Related JavaScript Problems」) 「로그인 쿠키 없음」이면 항상 손님 목록.
 *   비용: 손님 앱 안 이동도 시드를 기다린다 — 운영 실측 응답 전체 +0.05~0.15초(첫 바이트 동일). 회원은 변화 없음.
 * - 로그인 쿠키(만료 포함)가 있으면 대상 아님 → 회원은 지금 동작 그대로.
 * - 화면에 영향을 주는 쿼리가 붙으면 대상 아님.
 * `next` 의존 없음 — proxy(요청 판정·헤더)·`(main)` 레이아웃(헤더 읽기)·`ConditionalAppShell`(주소)·page(헤더+쿼리)가 같은 정의를 쓴다.
 */

/**
 * proxy → 서버 화면 요청 헤더. proxy 가 한 번 판정해 넘긴다(레이아웃·page 가 같은 결론). 손님 목록 주소 요청에만 붙는다.
 */
export const GUEST_DOCUMENT_REQUEST_HEADER = "x-dibay-guest-document" as const;

/** proxy 용 — 로그인 쿠키 없음(헤더 종류와 무관) */
export function isGuestListSeedRequest(input: { cookieNames: Iterable<string> }): boolean {
  return !cookieNamesHaveSupabaseSession(input.cookieNames);
}

/**
 * 레이아웃·page 용 — proxy 가 붙인 헤더 + 로그인 쿠키 없음(헤더를 손으로 붙인 회원 요청은 쿠키로 걸러진다).
 */
export function readGuestDocumentFlag(input: {
  flagHeader: string | null | undefined;
  cookieNames: Iterable<string>;
}): boolean {
  if (input.flagHeader !== "1") return false;
  return !cookieNamesHaveSupabaseSession(input.cookieNames);
}

/**
 * 라운지 목록을 바꾸는 쿼리 — `parseCommunityNavFromSearchParams`(nav·mode·sort·category) +
 * `CommunityFeed` 의 해시태그 `tag`·검색어 `q`.
 */
export const LOUNGE_FEED_QUERY_KEYS = ["nav", "mode", "sort", "category", "tag", "q"] as const;

/** 광고·검색 유입 쿼리 — 화면을 바꾸지 않는다 */
function isTrackingQueryKey(key: string): boolean {
  const k = key.toLowerCase();
  return k.startsWith("utm_") || ["fbclid", "gclid", "gbraid", "wbraid", "ttclid", "msclkid", "igshid", "ref"].includes(k);
}

type GuestListSeedPathRule =
  /** 이 쿼리가 있으면 시드 없음(라운지 — 주소 파서 키를 정확히 안다) */
  | { kind: "deny"; keys: readonly string[] }
  /** 유입 쿼리 밖의 쿼리가 하나라도 있으면 시드 없음(마켓 — 목록 쿼리가 많아 보수적으로) */
  | { kind: "trackingOnly" };

/** 단계 L 라운지 · 단계 M 마켓(Owner 「M 마켓 진행」 2026-12-03 · 설계 §4) */
const GUEST_LIST_SEED_PATH_RULES: Readonly<Record<string, GuestListSeedPathRule>> = {
  "/philife": { kind: "deny", keys: LOUNGE_FEED_QUERY_KEYS },
  "/market": { kind: "trackingOnly" },
};

/**
 * 셸(`ConditionalAppShell`)용 — 손님 문서에서 서버 본문을 켤 주소(쿼리 무관).
 * 셸은 `useSearchParams` 를 쓸 수 없다(가게 사장님 화면 Suspense 계약). 화면 쿼리는 proxy 가 원래 주소로 판정해
 * 표시 헤더를 붙이지 않으므로(`isGuestListSeedPath`), 쿼리 주소는 셸에서도 손님 문서가 아니다 → 지금처럼 회색 첫 화면.
 */
export function isGuestListSeedBodyPath(pathname: string | null | undefined): boolean {
  return !!pathname && Object.prototype.hasOwnProperty.call(GUEST_LIST_SEED_PATH_RULES, pathname);
}

/** page 용 — 서버 시드를 받을 주소(경로 + 화면 쿼리 없음) */
export function isGuestListSeedPath(
  pathname: string | null | undefined,
  searchParams: URLSearchParams | null | undefined
): boolean {
  if (!isGuestListSeedBodyPath(pathname)) return false;
  if (!searchParams) return true;
  const rule = GUEST_LIST_SEED_PATH_RULES[pathname as string];
  if (rule.kind === "deny") {
    return rule.keys.every((k) => {
      const v = searchParams.get(k);
      return v == null || v.trim() === "";
    });
  }
  for (const [k, v] of searchParams.entries()) {
    if (v.trim() === "") continue;
    if (!isTrackingQueryKey(k)) return false;
  }
  return true;
}

/** page 용 — Next `searchParams` 객체를 URLSearchParams 로 */
export function searchParamsRecordToUrlSearchParams(
  record: Record<string, string | string[] | undefined>
): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(record)) {
    if (Array.isArray(v)) for (const one of v) out.append(k, one);
    else if (typeof v === "string") out.append(k, v);
  }
  return out;
}

/**
 * 서버 시드를 지금 보는 사람에게 써도 되는지 — 시드를 만든 보는 사람(`viewerKey`)과 같을 때만.
 * 손님 시드가 로그인 뒤 보관 화면 재생성·라우터 캐시로 회원에게 다시 적용되지 않게(설계 §2 G5).
 */
export function seedMatchesViewer(seed: { viewerKey: string } | null | undefined, viewerSig: string): boolean {
  return !!seed && seed.viewerKey === viewerSig;
}
