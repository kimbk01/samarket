import type { LifeDefaultLocationSummary } from "@/lib/addresses/life-default-location-summary";

export type AddressDefaultsSnapshot = {
  ok: boolean;
  status: number;
  defaults: {
    master?: unknown;
    life?: unknown;
    trade?: unknown;
    delivery?: unknown;
    /** 활성 주소 수 (`GET /api/me/address-defaults` 같은 응답) — 구버전 응답이면 없음 */
    activeCount?: number | null;
  } | null;
  neighborhoodFromLife: LifeDefaultLocationSummary | null;
};

export const ADDRESS_DEFAULTS_SNAPSHOT_TTL_MS = 20_000;

/**
 * 주소 목록 → 기본값 스냅샷 (추가 조회 없음) — 단일 계산.
 * 서버(`GET /api/me/address-defaults`·RSC 첫 화면 사본)와 화면(주소 저장 응답 목록으로 기본값 채우기, O5)이 같은 함수를 쓴다.
 * `activeCount` 를 빼먹으면 「주소는 있는데 대표 없음」 판정이 틀린다(O12) — 여기서 항상 채운다.
 */
export function addressDefaultsSnapshotFromAddressList(
  list: ReadonlyArray<{ isDefaultMaster?: boolean | null }>,
): AddressDefaultsSnapshot {
  return {
    ok: true,
    status: 200,
    defaults: {
      master: list.find((x) => x.isDefaultMaster === true) ?? null,
      life: null,
      trade: null,
      delivery: null,
      activeCount: list.length,
    },
    neighborhoodFromLife: null,
  };
}
