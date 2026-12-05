// @vitest-environment jsdom
/**
 * 구글 지도 호출량 (주소 단일 정의 설계 §7 · 감사 G1~G4) — 가짜 `google.maps` 로 실제 호출 수를 센다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createPlacesSearchSession } from "@/lib/map/places-search-session";
import { fetchPlacePredictionsPhResult } from "@/lib/map/fetch-place-predictions-ph";
import {
  PLACE_FIELDS_LOCATION,
  PLACE_FIELDS_POI_FULL,
  fetchPlaceDetailsAsLegacyPlaceResult,
  isTransientPlacesStatus,
  placeDetailsRequestKey,
  searchNearbyAsLegacyPlaceResults,
} from "@/lib/map/places-new-api";
import {
  isCurrentPinResolveAborted,
  resolveCurrentPinCanonicalAddress,
} from "@/lib/addresses/resolve-current-pin-canonical-address";
import { resolveCanonicalAddressFromPlaceId } from "@/lib/addresses/canonical-address-resolver";

/** 모듈은 호출할 때만 `google` 을 읽으므로 아래 가짜 전역으로 충분하다 */
vi.mock("@/lib/map/load-google-maps", () => ({
  loadGoogleMaps: () => Promise.resolve(),
}));

type Cb<T> = (result: T, status: string) => void;

type FakePlace = {
  place_id: string;
  name: string;
  types: string[];
  geometry: { location: { lat: () => number; lng: () => number } };
  address_components: google.maps.GeocoderAddressComponent[];
  formatted_address: string;
};

const PIN = { lat: 14.5547, lng: 121.0244 };

function loc(lat: number, lng: number) {
  return { lat: () => lat, lng: () => lng };
}

function place(id: string, name: string, dLat = 0.0001): FakePlace {
  return {
    place_id: id,
    name,
    types: ["restaurant", "establishment", "point_of_interest"],
    geometry: { location: loc(PIN.lat + dLat, PIN.lng) },
    address_components: [
      { long_name: "Makati", short_name: "Makati", types: ["locality", "political"] },
      { long_name: "Metro Manila", short_name: "NCR", types: ["administrative_area_level_1", "political"] },
    ],
    formatted_address: `${name}, Makati, Metro Manila`,
  };
}

type Deferred = { resolve: () => void };

const state = {
  geocode: 0,
  nearby: 0,
  details: [] as Array<{ placeId: string; sessionToken: unknown; at: number }>,
  autocomplete: [] as Array<{ input: string; sessionToken: unknown }>,
  nearbyResults: [] as FakePlace[],
  detailsStatus: [] as string[],
  inFlightDetails: 0,
  maxInFlightDetails: 0,
  holdGeocode: null as Deferred | null,
};

let tokenSeq = 0;
class FakeSessionToken {
  readonly id = ++tokenSeq;
}

class FakePlacesService {
  nearbySearch(_req: unknown, cb: Cb<FakePlace[]>) {
    state.nearby += 1;
    queueMicrotask(() => cb(state.nearbyResults, state.nearbyResults.length ? "OK" : "ZERO_RESULTS"));
  }
  getDetails(req: { placeId: string; sessionToken?: unknown }, cb: Cb<FakePlace | null>) {
    state.details.push({ placeId: req.placeId, sessionToken: req.sessionToken, at: state.details.length });
    state.inFlightDetails += 1;
    state.maxInFlightDetails = Math.max(state.maxInFlightDetails, state.inFlightDetails);
    const status = state.detailsStatus.length ? state.detailsStatus.shift()! : "OK";
    setTimeout(() => {
      state.inFlightDetails -= 1;
      const hit = state.nearbyResults.find((p) => p.place_id === req.placeId) ?? place(req.placeId, `Place ${req.placeId}`);
      cb(status === "OK" ? hit : null, status);
    }, 5);
  }
}

class FakeAutocompleteService {
  getPlacePredictions(req: { input: string; sessionToken?: unknown }, cb: Cb<unknown[]>) {
    state.autocomplete.push({ input: req.input, sessionToken: req.sessionToken });
    queueMicrotask(() =>
      cb(
        [
          {
            place_id: `pid-${req.input}`,
            description: `${req.input} desc`,
            structured_formatting: { main_text: req.input, secondary_text: "Makati" },
          },
        ],
        "OK",
      ),
    );
  }
}

class FakeGeocoder {
  async geocode() {
    state.geocode += 1;
    if (state.holdGeocode) {
      await new Promise<void>((resolve) => {
        state.holdGeocode = { resolve };
      });
    }
    return {
      results: [
        {
          types: ["street_address"],
          place_id: "geo-street",
          formatted_address: "1 Ayala Ave, Makati, Metro Manila, Philippines",
          geometry: { location: loc(PIN.lat, PIN.lng) },
          address_components: [
            { long_name: "1", short_name: "1", types: ["street_number"] },
            { long_name: "Ayala Avenue", short_name: "Ayala Ave", types: ["route"] },
            { long_name: "Makati", short_name: "Makati", types: ["locality", "political"] },
          ],
        },
      ],
    };
  }
}

(globalThis as unknown as { google: unknown }).google = {
  maps: {
    LatLng: class {
      constructor(
        private readonly a: number,
        private readonly b: number,
      ) {}
      lat() {
        return this.a;
      }
      lng() {
        return this.b;
      }
    },
    Geocoder: FakeGeocoder,
    places: {
      PlacesService: FakePlacesService,
      AutocompleteService: FakeAutocompleteService,
      AutocompleteSessionToken: FakeSessionToken,
      PlacesServiceStatus: {
        OK: "OK",
        ZERO_RESULTS: "ZERO_RESULTS",
        NOT_FOUND: "NOT_FOUND",
        INVALID_REQUEST: "INVALID_REQUEST",
        REQUEST_DENIED: "REQUEST_DENIED",
        OVER_QUERY_LIMIT: "OVER_QUERY_LIMIT",
        UNKNOWN_ERROR: "UNKNOWN_ERROR",
      },
    },
  },
};

beforeEach(() => {
  state.geocode = 0;
  state.nearby = 0;
  state.details = [];
  state.autocomplete = [];
  state.nearbyResults = [];
  state.detailsStatus = [];
  state.inFlightDetails = 0;
  state.maxInFlightDetails = 0;
  state.holdGeocode = null;
});

describe("G1 자동완성 세션 묶음", () => {
  it("검색 1번의 자동완성 여러 번 + 고른 결과 상세 1번이 같은 토큰, 다음 검색은 새 토큰", async () => {
    const session = createPlacesSearchSession();
    await fetchPlacePredictionsPhResult("ay", { session });
    await fetchPlacePredictionsPhResult("aya", { session });
    await fetchPlacePredictionsPhResult("ayala", { session });
    expect(state.autocomplete).toHaveLength(3);
    const first = state.autocomplete[0]!.sessionToken;
    expect(first).toBeInstanceOf(FakeSessionToken);
    expect(state.autocomplete.every((r) => r.sessionToken === first)).toBe(true);

    await resolveCanonicalAddressFromPlaceId("pid-ayala", null, { session });
    expect(state.details).toHaveLength(1);
    expect(state.details[0]!.sessionToken).toBe(first);

    await fetchPlacePredictionsPhResult("bgc", { session });
    const next = state.autocomplete[3]!.sessionToken;
    expect(next).toBeInstanceOf(FakeSessionToken);
    expect(next).not.toBe(first);
  });

  it("동시에 나간 같은 검색어는 1번만 부르고, 끝난 결과는 보관하지 않는다(구글 약관)", async () => {
    const session = createPlacesSearchSession();
    const [a, b] = await Promise.all([
      fetchPlacePredictionsPhResult("makati", { session }),
      fetchPlacePredictionsPhResult("makati", { session }),
    ]);
    expect(state.autocomplete).toHaveLength(1);
    expect(b).toEqual(a);
    await fetchPlacePredictionsPhResult("makati", { session });
    expect(state.autocomplete).toHaveLength(2);
  });

  it("묶음 없이 상세만 부르면 토큰 없이 단독 상세", async () => {
    const session = createPlacesSearchSession();
    await fetchPlaceDetailsAsLegacyPlaceResult("p-solo", PLACE_FIELDS_POI_FULL, undefined, { session });
    expect(state.details[0]!.sessionToken).toBeUndefined();
  });
});

describe("G2 핀 해석 호출 수", () => {
  it("역지오코딩 1 + 근처 1 + 상세 최대 3, 상세는 동시에", async () => {
    state.nearbyResults = [
      place("n1", "Cafe One", 0.00005),
      place("n2", "Cafe Two", 0.0001),
      place("n3", "Cafe Three", 0.00015),
      place("n4", "Cafe Four", 0.0002),
      place("n5", "Cafe Five", 0.00025),
    ];
    const draft = await resolveCurrentPinCanonicalAddress(PIN.lat, PIN.lng);
    expect(state.geocode).toBe(1);
    expect(state.nearby).toBe(1);
    expect(state.details.map((d) => d.placeId).sort()).toEqual(["n1", "n2", "n3"]);
    expect(state.maxInFlightDetails).toBe(3);
    expect(draft.placeId).toBe("n1");
    expect(draft.placeName).toBe("Cafe One");
  });

  it("근처 결과가 없어도 종류별 재검색을 하지 않는다 (근처 1번)", async () => {
    state.nearbyResults = [];
    const draft = await resolveCurrentPinCanonicalAddress(PIN.lat, PIN.lng);
    expect(state.geocode).toBe(1);
    expect(state.nearby).toBe(1);
    expect(state.details).toHaveLength(0);
    expect(draft.placeId).toBeNull();
    expect(draft.streetAddress).toBe("1 Ayala Avenue");

    await searchNearbyAsLegacyPlaceResults(PIN, 100);
    expect(state.nearby).toBe(2);
  });

  it("핀이 다시 움직이면 지난 해석은 남은 호출 없이 끊기고 결과를 내지 않는다", async () => {
    state.nearbyResults = [place("n1", "Cafe One")];
    state.holdGeocode = { resolve: () => undefined };
    const abort = new AbortController();
    const pending = resolveCurrentPinCanonicalAddress(PIN.lat, PIN.lng, { signal: abort.signal });
    await vi.waitFor(() => expect(state.geocode).toBe(1));
    abort.abort();
    state.holdGeocode.resolve();
    const err = await pending.catch((e: unknown) => e);
    expect(isCurrentPinResolveAborted(err)).toBe(true);
    expect(state.nearby).toBe(0);
    expect(state.details).toHaveLength(0);
  });

  it("이미 끊긴 신호면 구글을 전혀 부르지 않는다", async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(resolveCurrentPinCanonicalAddress(PIN.lat, PIN.lng, { signal: abort.signal })).rejects.toSatisfy(
      isCurrentPinResolveAborted,
    );
    expect(state.geocode).toBe(0);
  });
});

describe("상세 재시도 — 잠시 오류만 1번", () => {
  it("일시 오류 판정", () => {
    expect(isTransientPlacesStatus("UNKNOWN_ERROR")).toBe(true);
    expect(isTransientPlacesStatus("OVER_QUERY_LIMIT")).toBe(true);
    for (const s of ["NOT_FOUND", "INVALID_REQUEST", "REQUEST_DENIED", "ZERO_RESULTS"]) {
      expect(isTransientPlacesStatus(s)).toBe(false);
    }
  });

  it.each(["UNKNOWN_ERROR", "OVER_QUERY_LIMIT"])("%s → 1번만 다시 부른다", async (status) => {
    state.detailsStatus = [status, "OK"];
    const p = await fetchPlaceDetailsAsLegacyPlaceResult("r1", PLACE_FIELDS_POI_FULL);
    expect(p?.place_id).toBe("r1");
    expect(state.details).toHaveLength(2);
  });

  it("일시 오류가 두 번이면 null (세 번째 호출 없음)", async () => {
    state.detailsStatus = ["UNKNOWN_ERROR", "UNKNOWN_ERROR", "OK"];
    const p = await fetchPlaceDetailsAsLegacyPlaceResult("r2", PLACE_FIELDS_POI_FULL);
    expect(p).toBeNull();
    expect(state.details).toHaveLength(2);
  });

  it.each(["NOT_FOUND", "INVALID_REQUEST", "REQUEST_DENIED", "ZERO_RESULTS"])(
    "%s → 다시 부르지 않는다",
    async (status) => {
      state.detailsStatus = [status, "OK"];
      const p = await fetchPlaceDetailsAsLegacyPlaceResult("r3", PLACE_FIELDS_POI_FULL);
      expect(p).toBeNull();
      expect(state.details).toHaveLength(1);
    },
  );
});

describe("상세 결과는 보관하지 않음 (구글 약관 — 장소 id 만 보관 가능)", () => {
  it("요청 키에 칸 묶음·언어가 들어간다", () => {
    expect(placeDetailsRequestKey("p", PLACE_FIELDS_LOCATION, { language: "en", region: "PH" })).not.toBe(
      placeDetailsRequestKey("p", PLACE_FIELDS_POI_FULL, { language: "en", region: "PH" }),
    );
    expect(placeDetailsRequestKey("p", ["id", "location"], { language: "en", region: "PH" })).toBe(
      placeDetailsRequestKey("p", ["location", "id"], { language: "en", region: "PH" }),
    );
  });

  it("동시에 나간 같은 상세는 1번만, 끝난 뒤 다시 부르면 다시 조회", async () => {
    await Promise.all([
      fetchPlaceDetailsAsLegacyPlaceResult("c1", PLACE_FIELDS_LOCATION),
      fetchPlaceDetailsAsLegacyPlaceResult("c1", PLACE_FIELDS_LOCATION),
    ]);
    expect(state.details).toHaveLength(1);
    await fetchPlaceDetailsAsLegacyPlaceResult("c1", PLACE_FIELDS_LOCATION);
    expect(state.details).toHaveLength(2);
    await fetchPlaceDetailsAsLegacyPlaceResult("c1", PLACE_FIELDS_POI_FULL);
    expect(state.details).toHaveLength(3);
  });
});
