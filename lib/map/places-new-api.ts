/**
 * Maps JavaScript API — **레거시** `google.maps.places.PlacesService`
 * (`nearbySearch`, `getDetails`). 새 Places RPC(`places.googleapis.com/$rpc/...`)는 사용하지 않음.
 * 서버 프록시 경로 없음 — 브라우저가 지도 키로 직접 부른다.
 *
 * 호출부 호환을 위해 파일명·대부분의 export 이름은 유지한다.
 */

import { loadGoogleMaps } from "@/lib/map/load-google-maps";
import {
  GOOGLE_MAPS_ADDRESS_LANGUAGE,
  GOOGLE_MAPS_ADDRESS_REGION,
} from "@/lib/map/google-maps-address-locale";
import type { PlacesSearchSession } from "@/lib/map/places-search-session";

/** getDetails 필드 힌트 — 레거시 `fields` 로 매핑한다 */
export const PLACE_FIELDS_DISPLAY_DETAIL = [
  "displayName",
  "addressComponents",
  "formattedAddress",
  "id",
] as const;

export const PLACE_FIELDS_LOCATION = ["location", "id"] as const;

export const PLACE_FIELDS_POI_FULL = [
  "displayName",
  "addressComponents",
  "formattedAddress",
  "location",
  "types",
  "primaryType",
  "id",
] as const;

let placesServiceHost: HTMLDivElement | null = null;
let placesServiceSingleton: google.maps.places.PlacesService | null = null;

/**
 * Maps JS·places 라이브러리 로드 후에만 호출한다.
 * 문서 밖 분리 노드는 일부 환경에서 Map 초기화와 충돌하거나 Attribution 요구를 만족하지 못할 수 있어 `body`에 숨김 노드로 붙인다.
 */
function getPlacesService(): google.maps.places.PlacesService {
  if (typeof window === "undefined" || typeof document === "undefined") {
    throw new Error("PlacesService는 브라우저에서만 사용할 수 있습니다.");
  }
  const PlacesCtor = google.maps?.places?.PlacesService;
  if (typeof PlacesCtor !== "function") {
    throw new Error(
      "google.maps.places.PlacesService 를 찾을 수 없습니다. Places 라이브러리가 로드되었는지 확인하세요."
    );
  }
  if (!placesServiceSingleton) {
    try {
      const host = document.createElement("div");
      host.setAttribute("data-samarket-places-attribution-host", "");
      host.setAttribute("aria-hidden", "true");
      host.style.cssText =
        "position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;visibility:hidden";
      (document.body ?? document.documentElement).appendChild(host);
      placesServiceHost = host;
      placesServiceSingleton = new PlacesCtor(host);
    } catch (e) {
      placesServiceHost?.remove();
      placesServiceHost = null;
      placesServiceSingleton = null;
      throw e;
    }
  }
  return placesServiceSingleton;
}

/** 새 Places 필드 식별자 → 레거시 Place Details `fields` 배열 */
function newStyleFieldsToLegacyGetDetailsFields(fieldIds: readonly string[]): string[] {
  const set = new Set<string>();
  for (const f of fieldIds) {
    switch (f) {
      case "displayName":
        set.add("name");
        break;
      case "addressComponents":
        set.add("address_components");
        break;
      case "formattedAddress":
        set.add("formatted_address");
        break;
      case "id":
        set.add("place_id");
        break;
      case "location":
        set.add("geometry");
        break;
      case "types":
        set.add("types");
        break;
      case "primaryType":
        set.add("types");
        break;
      default:
        break;
    }
  }
  if (!set.has("place_id")) set.add("place_id");
  return [...set];
}

function nearbySearchOnce(
  service: google.maps.places.PlacesService,
  request: google.maps.places.PlaceSearchRequest
): Promise<google.maps.places.PlaceResult[]> {
  return new Promise((resolve) => {
    service.nearbySearch(request, (results, status) => {
      if (status !== google.maps.places.PlacesServiceStatus.OK || !results?.length) {
        resolve([]);
        return;
      }
      resolve(results);
    });
  });
}

/**
 * 같은 장소·같은 칸 묶음·같은 언어 상세 요청이 **진행 중**이면 같이 기다린다(동시 중복 호출 0).
 * 끝난 결과는 기억하지 않는다 — 구글 약관상 장소 id 말고는 결과를 보관하지 않는다 (설계 §7 정정 2026-12-06).
 */
const placeDetailsInFlight = new Map<string, Promise<google.maps.places.PlaceResult | null>>();

export function placeDetailsRequestKey(
  placeId: string,
  fieldIds: readonly string[],
  locale: { language: string; region: string },
): string {
  const fields = [...new Set(fieldIds.map((f) => f.trim()).filter(Boolean))].sort().join(",");
  return `${placeId.trim()}|${fields}|${locale.language}|${locale.region}`;
}

/**
 * 「잠시 오류」만 다시 시도한다 (설계 §7 · G2) — 구글 쪽 일시 오류(`UNKNOWN_ERROR` = 서버·네트워크)와
 * 요청 한도 초과(`OVER_QUERY_LIMIT` = 429/RESOURCE_EXHAUSTED). `NOT_FOUND`·`INVALID_REQUEST`·`REQUEST_DENIED`·
 * `ZERO_RESULTS` 는 다시 불러도 같으므로 재시도하지 않는다.
 */
export function isTransientPlacesStatus(status: string): boolean {
  return status === "UNKNOWN_ERROR" || status === "OVER_QUERY_LIMIT";
}

type DetailsAttempt =
  | { kind: "ok"; place: google.maps.places.PlaceResult }
  | { kind: "transient" }
  | { kind: "final" };

function getDetailsOnce(
  service: google.maps.places.PlacesService,
  request: google.maps.places.PlaceDetailsRequest,
): Promise<DetailsAttempt> {
  return new Promise((resolve) => {
    try {
      service.getDetails(request, (result, status) => {
        if (status === google.maps.places.PlacesServiceStatus.OK && result) {
          resolve({ kind: "ok", place: result });
          return;
        }
        resolve(isTransientPlacesStatus(String(status)) ? { kind: "transient" } : { kind: "final" });
      });
    } catch {
      /** 네트워크·스크립트 예외 = 일시 오류 */
      resolve({ kind: "transient" });
    }
  });
}

/** 일시 오류 뒤 1번 다시 부르기 전 짧은 대기 */
const DETAILS_TRANSIENT_RETRY_DELAY_MS = 200;

/**
 * Place ID 상세 — `PlacesService#getDetails`.
 * - 같은 요청이 진행 중이면 같이 기다린다(결과 보관 없음).
 * - 검색 묶음(`session`)이 열려 있으면 그 토큰으로 부르고, 부른 뒤 묶음을 닫는다 (G1).
 * - 「잠시 오류」만 1번 다시 시도한다.
 */
export async function fetchPlaceDetailsAsLegacyPlaceResult(
  placeId: string,
  fieldIds: readonly string[],
  /** 나라별 응답 언어·지역 — 기본 필리핀(영어). 한국 주소는 `{ language: "ko", region: "KR" }` */
  locale?: { language?: string; region?: string },
  opts?: { session?: PlacesSearchSession },
): Promise<google.maps.places.PlaceResult | null> {
  const id = placeId.trim();
  if (!id) return null;
  const language = locale?.language ?? GOOGLE_MAPS_ADDRESS_LANGUAGE;
  const region = locale?.region ?? GOOGLE_MAPS_ADDRESS_REGION;
  const flightKey = placeDetailsRequestKey(id, fieldIds, { language, region });
  const pending = placeDetailsInFlight.get(flightKey);
  if (pending) {
    opts?.session?.end();
    return pending;
  }
  const run = fetchPlaceDetailsOnce(id, fieldIds, language, region, opts?.session).finally(() =>
    placeDetailsInFlight.delete(flightKey),
  );
  placeDetailsInFlight.set(flightKey, run);
  return run;
}

async function fetchPlaceDetailsOnce(
  id: string,
  fieldIds: readonly string[],
  language: string,
  region: string,
  session: PlacesSearchSession | undefined,
): Promise<google.maps.places.PlaceResult | null> {
  try {
    await loadGoogleMaps();
    const fields = newStyleFieldsToLegacyGetDetailsFields(fieldIds);
    const service = getPlacesService();
    const sessionToken = session?.currentToken();
    /** 상세 요청을 보내는 순간 묶음을 닫는다 — 상세가 끝나기 전 새 입력이 같은 토큰을 쓰지 않게 (재감사 2026-12-06) */
    session?.end();
    const request: google.maps.places.PlaceDetailsRequest = {
      placeId: id,
      fields,
      language,
      region,
      ...(sessionToken ? { sessionToken } : {}),
    };

    let attempt = await getDetailsOnce(service, request);
    if (attempt.kind === "transient") {
      await new Promise((r) => setTimeout(r, DETAILS_TRANSIENT_RETRY_DELAY_MS));
      attempt = await getDetailsOnce(service, request);
    }
    if (attempt.kind !== "ok") return null;
    return attempt.place;
  } finally {
    /** 상세 조회로 검색 묶음 끝 — 다음 검색은 새 토큰 */
    session?.end();
  }
}

/**
 * 근처 검색 — `PlacesService#nearbySearch` **1번만** (설계 §7 · G2).
 * 예전의 「결과 없으면 종류별 6번 더」 재검색은 없앴다 — 없으면 역지오코딩 결과(건물·도로)로 해석한다.
 */
export async function searchNearbyAsLegacyPlaceResults(
  marker: google.maps.LatLngLiteral,
  radiusMeters: number,
): Promise<google.maps.places.PlaceResult[]> {
  await loadGoogleMaps();
  const service = getPlacesService();
  const center = new google.maps.LatLng(marker.lat, marker.lng);
  return nearbySearchOnce(service, { location: center, radius: radiusMeters });
}
