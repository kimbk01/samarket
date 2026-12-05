/**
 * user_addresses — API·UI 공통 타입 (DB snake_case 는 매퍼에서 변환)
 */

export type UserAddressLabelType = "home" | "office" | "shop" | "other";

export type UserAddressPrecision = "area" | "street" | "premise";

export type UserAddressDTO = {
  id: string;
  userId: string;
  labelType: UserAddressLabelType;
  /** `labelType === "shop"` 일 때 연결된 `stores.id` */
  linkedStoreId: string | null;
  nickname: string | null;
  recipientName: string | null;
  phoneNumber: string | null;
  countryCode: string;
  countryName: string;
  province: string | null;
  cityMunicipality: string | null;
  barangay: string | null;
  district: string | null;
  streetAddress: string | null;
  buildingName: string | null;
  unitFloorRoom: string | null;
  landmark: string | null;
  latitude: number | null;
  longitude: number | null;
  placeId: string | null;
  formattedAddress: string | null;
  roadAddress: string | null;
  detailAddress: string | null;
  deliveryNote: string | null;
  fullAddress: string | null;
  neighborhoodName: string | null;
  appRegionId: string | null;
  appCityId: string | null;
  /**
   * Platform national LGU (PSGC) when safely resolved.
   * Optional on DTO for test fixtures / partial clients; null/absent = unresolved.
   */
  canonicalLguId?: string | null;
  /**
   * 위치 전용 시/군 — 서버 조회 SSOT(`withDerivedAddressLocation`)가 `cityMunicipality` 가 비었을 때 주소 문장에서
   * 공식 LGU 표로 찾은 값. 공개 지역 라벨(홈·커뮤니티·내정보)만 쓴다. 주소 표시(FULL/TITLE)에는 쓰지 않는다.
   */
  locationCityMunicipality?: string | null;
  /** PSGC 바랑가이 코드 — 목록 대조 1곳 일치 또는 사용자 선택일 때만 (주소 단일 정의 1단계) */
  barangayCode?: string | null;
  /** Manila 공식 구역 코드(14곳) */
  submunicipalityCode?: string | null;
  /** 우편번호 — 한국만 저장, 표시 안 함 */
  postalCode?: string | null;
  /** 위치 정밀도 — area(시·지역만) / street(도로) / premise(건물·장소) */
  precision?: UserAddressPrecision | null;
  useForLife: boolean;
  useForTrade: boolean;
  useForDelivery: boolean;
  isDefaultMaster: boolean;
  isDefaultLife: boolean;
  isDefaultTrade: boolean;
  isDefaultDelivery: boolean;
  isActive: boolean;
  sortOrder: number;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type UserAddressDefaultsDTO = {
  master: UserAddressDTO | null;
  life: UserAddressDTO | null;
  trade: UserAddressDTO | null;
  delivery: UserAddressDTO | null;
  /** 활성 주소 수 — 같은 목록 조회에서 계산(추가 쿼리 0). 내정보 「대표 지정 필요」 판정용 */
  activeCount?: number;
};

export type UserAddressWritePayload = {
  labelType: UserAddressLabelType;
  linkedStoreId?: string | null;
  nickname?: string | null;
  recipientName?: string | null;
  phoneNumber?: string | null;
  countryCode?: string;
  countryName?: string;
  province?: string | null;
  cityMunicipality?: string | null;
  barangay?: string | null;
  district?: string | null;
  streetAddress?: string | null;
  buildingName?: string | null;
  unitFloorRoom?: string | null;
  landmark?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  placeId?: string | null;
  formattedAddress?: string | null;
  roadAddress?: string | null;
  detailAddress?: string | null;
  deliveryNote?: string | null;
  fullAddress?: string | null;
  neighborhoodName?: string | null;
  appRegionId?: string | null;
  appCityId?: string | null;
  useForLife?: boolean;
  useForTrade?: boolean;
  useForDelivery?: boolean;
  isDefaultMaster?: boolean;
  isDefaultLife?: boolean;
  isDefaultTrade?: boolean;
  isDefaultDelivery?: boolean;
  sortOrder?: number;
  lastUsedAt?: string | null;
  barangayCode?: string | null;
  submunicipalityCode?: string | null;
  postalCode?: string | null;
  precision?: UserAddressPrecision | null;
  /**
   * 입력 전용(DB 열 아님) — 구글 sublocality_level_2 값들. 서버가 그 시 바랑가이 목록과 대조해 1곳일 때만 확정.
   * 핀을 옮긴 경우 역지오코딩 앞 결과들의 level_2 를 모두 담는다(모두 같은 1곳일 때만 확정).
   */
  barangayCandidates?: string[];
  /** 입력 전용 — 구글 sublocality_level_1 값들. Manila 공식 구역 대조에만 쓴다 */
  areaCandidates?: string[];
};
