import { cookieNamesHaveSupabaseSession } from "@/lib/auth/supabase-session-cookie-name";

/**
 * 목록 화면 서버 첫 목록 — 대상 요청 판정 단일 정의
 * (Owner 「L 라운지부터 구현」 2026-12-03 · `docs/marketing/seo-list-ssr-contract-change-design-2026-12-03.md` §2 G1).
 *
 * 대상 = 로그인 쿠키 없는 **문서 요청**(검색 로봇·처음 온 손님이 주소를 직접 열거나 새로 고침)으로 연 목록 화면 기본 주소.
 * - 문서/앱 이동 구분: Next 16 은 `rsc` 등 앱 이동 헤더를 proxy·`headers()` 모두에서 지운다
 *   (`next/dist/server/web/adapter.js` 「Ensure users only see page requests, never data requests」,
 *   `next/dist/server/async-storage/request-store.js` `getHeaders`). 그래서 브라우저 표준 헤더로 판정한다:
 *   문서 = `Accept` 에 `text/html` + `Sec-Fetch-Dest` 없음 또는 `document`. Next 앱 이동·prefetch fetch 는
 *   `Accept` 를 정하지 않아(`*\/*`) `Sec-Fetch-Dest: empty` — 대상 아님(탭 전환은 지금처럼 기다리지 않는다).
 *   검색 로봇(Googlebot 등)은 `Accept: text/html…` 을 보내고 `Sec-Fetch-*` 는 보내지 않는다 → 대상.
 * - 로그인 쿠키(만료 포함)가 있으면 대상 아님 → 회원은 지금 동작 그대로.
 * - 화면에 영향을 주는 쿼리가 붙으면 대상 아님. `utm_*`·`fbclid` 같은 유입 쿼리는 상관없음.
 * `next` 의존 없음 — proxy(요청 판정·헤더)·`(main)` 레이아웃(헤더 읽기)·`ConditionalAppShell`(주소)·page(헤더+쿼리)가 같은 정의를 쓴다.
 */

/**
 * proxy → 서버 화면 요청 헤더. proxy 가 한 번 판정해 넘긴다(레이아웃·page 가 같은 결론). 손님 목록 주소의 문서 요청에만 붙는다.
 */
export const GUEST_DOCUMENT_REQUEST_HEADER = "x-dibay-guest-document" as const;

/** proxy 용 — 원래 요청의 표준 헤더로 판정 */
export function isGuestDocumentRequest(input: {
  accept: string | null | undefined;
  secFetchDest: string | null | undefined;
  cookieNames: Iterable<string>;
}): boolean {
  if (!(input.accept ?? "").toLowerCase().includes("text/html")) return false;
  const dest = (input.secFetchDest ?? "").trim().toLowerCase();
  if (dest !== "" && dest !== "document") return false;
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
