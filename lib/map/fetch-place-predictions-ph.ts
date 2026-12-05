import { loadGoogleMaps } from "@/lib/map/load-google-maps";
import {
  GOOGLE_MAPS_ADDRESS_LANGUAGE,
  GOOGLE_MAPS_ADDRESS_REGION,
} from "@/lib/map/google-maps-address-locale";
import type { PlacesSearchSession } from "@/lib/map/places-search-session";

export type PlacePredictionRow = {
  placeId: string;
  description: string;
  mainText: string;
  secondaryText: string;
};

const MAX = 8;

export type PlacePredictionsResult =
  | { ok: true; rows: PlacePredictionRow[] }
  | { ok: false; reason: "maps_unavailable" | "status"; status?: string };

type PlacesStatusShape = { OK: string; ZERO_RESULTS: string };

/**
 * Places Autocomplete 상태 → 결과 구분 (S08). `OK`·`ZERO_RESULTS` 만 정상, 그 외(`REQUEST_DENIED`·
 * `OVER_QUERY_LIMIT`·`UNKNOWN_ERROR` 등)는 오류 — 빈 결과와 구분한다.
 */
export function classifyPlacePredictionsStatus(
  status: string,
  statuses: PlacesStatusShape,
): "ok" | "zero" | "error" {
  if (status === statuses.OK) return "ok";
  if (status === statuses.ZERO_RESULTS) return "zero";
  return "error";
}

function mapPredictions(predictions: google.maps.places.AutocompletePrediction[]): PlacePredictionRow[] {
  return predictions
    .slice(0, MAX)
    .map((p) => {
      const sf = p.structured_formatting;
      const mainText = (sf?.main_text ?? p.description ?? "").trim();
      const secondaryText = (sf?.secondary_text ?? "").trim();
      const pid = (p.place_id ?? "").trim();
      const description = (p.description ?? "").trim();
      return {
        placeId: pid,
        description: description || mainText,
        mainText: mainText || description,
        secondaryText,
      };
    })
    .filter((row) => row.placeId.length > 0);
}

/**
 * 필리핀 우선 — Places Autocomplete 예측(제목·부제 구조화 포함), 오류와 0건을 구분해 돌려준다(S08).
 * 지도 로드 실패·예외 → `{ ok:false, reason:"maps_unavailable" }`.
 */
/**
 * 검색 나라 — 한국 주소 지원 1단계(2026-11-10). 기본 필리핀(영어 결과), 한국은 한글 결과.
 * 한 번에 한 나라만 찾는다(두 나라를 섞으면 필리핀 결과에 한국 장소가 섞임).
 */
export type PlaceSearchCountry = "PH" | "KR";

export function placeSearchLocale(country: PlaceSearchCountry): { country: string; language: string; region: string } {
  return country === "KR"
    ? { country: "kr", language: "ko", region: "KR" }
    : { country: "ph", language: GOOGLE_MAPS_ADDRESS_LANGUAGE, region: GOOGLE_MAPS_ADDRESS_REGION };
}

/**
 * 같은 나라·같은 검색어 요청이 **진행 중**이면 그 요청을 같이 기다린다(동시 중복 호출 0).
 * 끝난 결과는 기억하지 않는다 — 구글 약관상 장소 id 말고는 결과를 보관하지 않는다 (설계 §7 정정 2026-12-06).
 */
const predictionsInFlight = new Map<string, Promise<PlacePredictionsResult>>();
/** 묶음별 구분 번호 — 다른 묶음의 진행 중 요청에 합류해 내 토큰 없이 끝나지 않게 */
const sessionFlightIds = new WeakMap<PlacesSearchSession, number>();
let nextSessionFlightId = 1;
function sessionFlightId(session: PlacesSearchSession | undefined): number {
  if (!session) return 0;
  let id = sessionFlightIds.get(session);
  if (id == null) {
    id = nextSessionFlightId++;
    sessionFlightIds.set(session, id);
  }
  return id;
}

export async function fetchPlacePredictionsPhResult(
  input: string,
  opts?: {
    country?: PlaceSearchCountry;
    /** 검색 묶음 — 같은 검색의 자동완성·상세 조회를 한 토큰으로 (G1). 없으면 토큰 없이 단독 요청 */
    session?: PlacesSearchSession;
  },
): Promise<PlacePredictionsResult> {
  const locale = placeSearchLocale(opts?.country ?? "PH");
  const q = input.trim();
  if (q.length < 2) return { ok: true, rows: [] };
  const flightKey = `${locale.country}|${q}|${sessionFlightId(opts?.session)}`;
  const pending = predictionsInFlight.get(flightKey);
  if (pending) return pending;
  const run = fetchPredictionsOnce(q, locale, opts?.session).finally(() => predictionsInFlight.delete(flightKey));
  predictionsInFlight.set(flightKey, run);
  return run;
}

async function fetchPredictionsOnce(
  q: string,
  locale: { country: string; language: string; region: string },
  session: PlacesSearchSession | undefined,
): Promise<PlacePredictionsResult> {

  try {
    await loadGoogleMaps();
  } catch {
    return { ok: false, reason: "maps_unavailable" };
  }
  const AutocompleteServiceCtor = google.maps.places?.AutocompleteService;
  if (typeof AutocompleteServiceCtor !== "function") {
    return { ok: false, reason: "maps_unavailable" };
  }

  const service = new AutocompleteServiceCtor();
  const sessionToken = session?.tokenForAutocomplete();

  return new Promise((resolve) => {
    service.getPlacePredictions(
      {
        input: q,
        componentRestrictions: { country: locale.country },
        language: locale.language,
        region: locale.region,
        ...(sessionToken ? { sessionToken } : {}),
      },
      (predictions, status) => {
        const kind = classifyPlacePredictionsStatus(
          String(status),
          google.maps.places.PlacesServiceStatus as unknown as PlacesStatusShape,
        );
        if (kind === "error") {
          resolve({ ok: false, reason: "status", status: String(status) });
          return;
        }
        if (kind === "zero" || !predictions?.length) {
          resolve({ ok: true, rows: [] });
          return;
        }
        const rows = mapPredictions(predictions);
        resolve({ ok: true, rows });
      },
    );
  });
}

/**
 * 필리핀 우선 — Places Autocomplete 예측(제목·부제 구조화 포함).
 * 기존 소비자(거래 약속 장소·관리자·지도 검색) 호환: 오류도 빈 배열(동작 불변). 내정보 주소 검색은 `…Result` 사용.
 */
export async function fetchPlacePredictionsPh(
  input: string,
  opts?: { session?: PlacesSearchSession },
): Promise<PlacePredictionRow[]> {
  const r = await fetchPlacePredictionsPhResult(input, opts);
  return r.ok ? r.rows : [];
}
