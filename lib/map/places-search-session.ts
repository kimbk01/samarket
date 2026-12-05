/**
 * 구글 자동완성 세션 묶음 (주소 단일 정의 설계 §7 · 감사 G1).
 *
 * 검색 1번 = 묶음 1개: 글자 입력마다의 자동완성 요청 → 고른 결과의 상세 조회 1번까지 같은 토큰을 쓴다.
 * 상세 조회가 끝나면 묶음을 닫고, 다음 검색은 새 토큰으로 시작한다.
 *
 * 이 저장소는 Maps JavaScript API **레거시** `AutocompleteService`·`PlacesService` 를 쓰므로
 * 토큰은 `google.maps.places.AutocompleteSessionToken` 객체이고 요청의 `sessionToken` 칸에 넣는다
 * (새 Places API 의 `sessionToken` 문자열 칸·웹 서비스의 `sessiontoken` 쿼리 아님).
 */

export type PlacesSessionToken = google.maps.places.AutocompleteSessionToken;

export type PlacesSearchSession = {
  /** 자동완성 요청용 — 열린 묶음이 없으면 새로 연다(구글 지도 로드 뒤에만 부른다) */
  tokenForAutocomplete(): PlacesSessionToken | undefined;
  /** 상세 조회용 — 이미 열린 묶음의 토큰만(묶음이 없으면 토큰 없이 단독 상세) */
  currentToken(): PlacesSessionToken | undefined;
  /** 상세 조회로 묶음을 닫는다 — 다음 검색은 새 토큰 */
  end(): void;
};

function defaultMakeToken(): PlacesSessionToken | undefined {
  const g = (globalThis as { google?: typeof google }).google;
  const Ctor = g?.maps?.places?.AutocompleteSessionToken;
  if (typeof Ctor !== "function") return undefined;
  return new Ctor();
}

export function createPlacesSearchSession(
  makeToken: () => PlacesSessionToken | undefined = defaultMakeToken,
): PlacesSearchSession {
  let token: PlacesSessionToken | undefined;
  return {
    tokenForAutocomplete() {
      if (!token) token = makeToken();
      return token;
    },
    currentToken() {
      return token;
    },
    end() {
      token = undefined;
    },
  };
}
