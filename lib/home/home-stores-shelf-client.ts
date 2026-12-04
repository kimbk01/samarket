/**
 * 홈 「배달 매장」 선반 요청 — 화면 쪽 (홈 선반 직렬 사슬 설계 2026-12-04 §5-1·§5-3).
 *
 * - 요청 1번(`/api/home/stores-shelf`)으로 매장 + 메뉴 후보를 받는다. 같은 주소 요청이 진행 중이면 합친다
 *   (회원 확인 중 미리 시작한 요청과 회원 확정 뒤 요청이 겹칠 때 1번만 나간다). 끝나면 지운다 — 결과를 보관하지 않는다.
 * - 회원 확인 전에 미리 시작하는 조건: 기기 로그인 쿠키의 접근 토큰이 갱신 여유(90초, auth-js·세션 신선도 관문과 같은 기준)
 *   밖일 때만. 만료 임박·만료·쿠키 없음이면 회원 확정 뒤 시작한다 — 라우트 서버가 대신 토큰을 갱신해 기기 갱신과
 *   refresh token 회전이 겹치는 경합(`proxy.ts` 주석)을 만들지 않는다.
 */
import { runSingleFlight, forgetSingleFlightsWhere } from "@/lib/http/run-single-flight";
import { ENTRY_SHARED_FLIGHT_DEADLINE_MS, runWithSharedFlightDeadline } from "@/lib/http/shared-flight-deadline";
import { storesApiAcceptLanguageHeader } from "@/lib/i18n/language-preference";
import {
  isAccessTokenWithinRefreshMargin,
  readAccessTokenFromCookies,
  type CookiePair,
} from "@/lib/auth/read-access-token-from-cookies";
import {
  classifyHomeStoresShelfResponse,
  decideHomeStoresShelfOutcome,
  type HomeStoresShelfFetchOutcome,
} from "@/lib/home/home-stores-shelf-contract";

const FLIGHT_PREFIX = "home-stores-shelf:";

/**
 * 공유 요청 마감 — 예전 홈 선반 요청(`fetchStoresHomeFeedDeduped`)과 같은 12초. 마감이 없으면 멈춘 응답이 단일 비행 키를
 * 계속 잡아 선반이 뼈대로 남고, 연결 복귀 다시 시도(「오류」 상태에서만 돎)도 돌지 않았다
 * (설계 `app-entry-reaudit-2026-12-04` 설계 5 · #863 보완). 마감·실패는 「오류」 → 화면의 다시 시도가 맡는다.
 * 언어 머리글도 예전처럼 보낸다(서버 안내 문구 언어 = 화면 언어).
 */
export function fetchHomeStoresShelfDeduped(url: string, language: string): Promise<HomeStoresShelfFetchOutcome> {
  return runSingleFlight(`${FLIGHT_PREFIX}${language}:${url}`, async () => {
    try {
      return await runWithSharedFlightDeadline("home_stores_shelf", ENTRY_SHARED_FLIGHT_DEADLINE_MS, async (signal) => {
        const res = await fetch(url, {
          credentials: "include",
          cache: "no-store",
          signal,
          headers: storesApiAcceptLanguageHeader(language === "ko" ? "ko" : "en"),
        });
        const json = await res.json().catch(() => null);
        return classifyHomeStoresShelfResponse(res.status, json);
      });
    } catch {
      return classifyHomeStoresShelfResponse(null, null);
    }
  });
}

/** 당겨서 새로고침 — 진행 중 요청에 합류하지 않고 새로 받는다 */
export function forgetHomeStoresShelfFetchSingleFlight(): void {
  forgetSingleFlightsWhere((k) => k.startsWith(FLIGHT_PREFIX));
}

/** `document.cookie` 원문 → Supabase 로그인 쿠키(`sb-…`)만 */
export function parseSupabaseCookiePairs(raw: string): CookiePair[] {
  const out: CookiePair[] = [];
  for (const seg of raw.split(";")) {
    const eq = seg.indexOf("=");
    if (eq <= 0) continue;
    const name = seg.slice(0, eq).trim();
    if (!name.startsWith("sb-")) continue;
    let value = seg.slice(eq + 1).trim();
    try {
      value = decodeURIComponent(value);
    } catch {
      /* 원문 유지 */
    }
    out.push({ name, value });
  }
  return out;
}

/**
 * 회원 확인 전에 선반 요청을 미리 시작해도 되는지 — 로그인 쿠키의 접근 토큰이 충분히 남았을 때만.
 * 쿠키 값은 서명 검증 없이 만료 시각만 읽는다(판정은 서버가 쿠키로 다시 한다).
 */
export async function canStartHomeStoresShelfBeforeMembership(
  cookieRaw: string,
  nowMs: number = Date.now()
): Promise<boolean> {
  try {
    const tok = await readAccessTokenFromCookies(parseSupabaseCookiePairs(cookieRaw));
    if (!tok || tok.expiresAtSec == null) return false;
    return !isAccessTokenWithinRefreshMargin(tok.expiresAtSec, nowMs);
  } catch {
    return false;
  }
}

/** 회원 확인 중에 시작한 요청 (회원 확정 뒤 같은 요청에 합류했는지 가리는 데만 쓴다) */
export type HomeStoresShelfEarlyRef = { current: Promise<HomeStoresShelfFetchOutcome> | null };

/**
 * 단계별 선반 요청 (설계 §5-3 막을 것 1):
 * - 확인 중: 요청을 시작하고 기록. 정상 결과만 그린다 — 로그인 필요·오류면 뼈대 유지(`wait_for_member`).
 * - 회원 확정: 같은 주소 요청이 진행 중이면 합류. 합류한 것이 확인 중에 시작한 요청이고 결과가 정상이 아니면
 *   **1번만** 새로 받는다(무한 재시도 없음). 확인 중 요청이 이미 끝났다면 이 호출 자체가 새 요청(= 다시 1번).
 */
export async function loadHomeStoresShelfForPhase(args: {
  url: string;
  language: string;
  phase: "checking" | "member";
  earlyRef: HomeStoresShelfEarlyRef;
}): Promise<{ action: "apply"; outcome: HomeStoresShelfFetchOutcome } | { action: "wait_for_member" }> {
  const { url, language, phase, earlyRef } = args;
  const flight = fetchHomeStoresShelfDeduped(url, language);
  if (phase === "checking") {
    earlyRef.current = flight;
    const outcome = await flight;
    return decideHomeStoresShelfOutcome(outcome, "checking") === "apply"
      ? { action: "apply", outcome }
      : { action: "wait_for_member" };
  }
  const joinedEarly = earlyRef.current === flight;
  earlyRef.current = null;
  let outcome = await flight;
  if (joinedEarly && outcome.kind !== "ok") {
    forgetHomeStoresShelfFetchSingleFlight();
    outcome = await fetchHomeStoresShelfDeduped(url, language);
  }
  return { action: "apply", outcome };
}
