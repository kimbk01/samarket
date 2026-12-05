/**
 * CONTRACT — 주소 목록·대표(defaults) 클라이언트 동기화 단일 진입점.
 *
 * DO NOT: 저장/삭제/대표 지정 직후 `fetchMeAddressesListSingleFlight` 만 단독 호출하고
 *        sessionStorage·defaults 캐시·`samarket:addresses-updated` 를 각각 따로 갱신하지 말 것.
 *
 * USE:
 * - `commitUserAddressListAfterMutation(rows?)` — CRUD 직후. 저장 응답의 목록(`addresses`)을 넘기면 다시 받지 않는다.
 * - `stageUserAddressListFromMutationResponse(rows)` — 저장 화면이 응답 목록을 남기고, 다른 화면(편집기)이 바로 이어서 commit 할 때.
 * - `broadcastUserAddressesChanged(rows?)` — 목록은 이미 맞을 때(타 화면) defaults·구독자만 갱신
 *
 * O5 (주소 감사 2026-12-06 §8): 저장 1번에 기본값·관문·홈 매장·마켓 위치 등 20곳 이상이 다시 요청하던 연쇄를 끊는다.
 * 기본값 캐시는 목록으로 바로 채우고(기본값 재요청 0), 기본값만 필요한 구독자는 채워진 캐시를 읽는다(강제 재요청 금지).
 */

import { SAMARKET_ADDRESSES_UPDATED_EVENT } from "@/lib/addresses/addresses-updated-event";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";
import { addressDefaultsSnapshotFromAddressList } from "@/lib/addresses/address-defaults-snapshot";
import {
  invalidateMeAddressesListClientCache,
  isMeAddressListCacheFresh,
  refreshMeAddressesListAfterMutation,
  writeCachedMeAddressList,
} from "@/lib/addresses/address-list-client-cache";
import {
  invalidateAddressDefaultsSnapshotCache,
  seedAddressDefaultsSnapshotCache,
} from "@/lib/addresses/fetch-address-defaults-client";
import { clearAllStoreHomeFeedClientCaches } from "@/lib/stores/store-home-feed-client-cache";

/** 저장 응답 목록을 다음 commit 이 쓸 수 있는 시간 — 저장 직후 같은 흐름에서만 */
const STAGED_LIST_MAX_AGE_MS = 10_000;
let staged: { rows: UserAddressDTO[]; at: number } | null = null;

function isRowList(x: unknown): x is UserAddressDTO[] {
  return Array.isArray(x) && x.every((r) => typeof r === "object" && r != null && typeof (r as UserAddressDTO).id === "string");
}

/** 저장 API 응답 본문에서 쓰기 뒤 목록을 꺼낸다(구버전 서버 응답이면 null) */
export function readAddressListFromMutationResponse(body: unknown): UserAddressDTO[] | null {
  const rows = (body as { addresses?: unknown } | null)?.addresses;
  return isRowList(rows) ? rows : null;
}

/** 저장 화면이 응답 목록을 남긴다 — 이어지는 `commitUserAddressListAfterMutation()` 이 다시 받지 않고 쓴다 */
export function stageUserAddressListFromMutationResponse(rows: UserAddressDTO[] | null): void {
  staged = rows ? { rows, at: Date.now() } : null;
}

function takeStagedList(): UserAddressDTO[] | null {
  const s = staged;
  staged = null;
  if (!s || Date.now() - s.at > STAGED_LIST_MAX_AGE_MS) return null;
  return s.rows;
}

/**
 * defaults 스냅샷 + 전역 구독자(마이페이지·배달 헤더 등).
 * `rows` 가 있으면 기본값 캐시를 그 목록으로 채운다(구독자가 다시 요청하지 않음). 없으면 비워서 다음 읽기가 1번 받는다.
 */
export function broadcastUserAddressesChanged(rows?: UserAddressDTO[] | null): void {
  if (rows) {
    seedAddressDefaultsSnapshotCache(addressDefaultsSnapshotFromAddressList(rows));
  } else {
    invalidateAddressDefaultsSnapshotCache();
  }
  /**
   * DSC-02 — 배달 홈 피드 클라 캐시 키는 지역 suffix 뿐(주소 무관). 대표 주소가 바뀌면 이전 주소 기준
   * 매장 집합(OOR·거리·ETA)이 10분간 fresh 로 남으므로 제거 → 홈 재진입 시 네트워크 재검증 필수.
   * live 스냅샷은 유지(재진입 빈 화면 방지) — 재검증 결과가 덮어쓴다.
   */
  clearAllStoreHomeFeedClientCaches();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(SAMARKET_ADDRESSES_UPDATED_EVENT));
  }
}

/**
 * 주소 POST/PATCH/DELETE·대표 지정 직후 — 목록 캐시 + 기본값 캐시 + 브로드캐스트.
 * - `rows`(저장 응답의 `addresses`) 또는 남겨 둔 응답 목록이 있으면 **요청 0** 으로 채운다.
 * - 없으면(구버전 서버 응답) 목록만 1번 다시 받고, 그 목록으로 기본값을 채운다(기본값 재요청 없음).
 * 반환 rows 를 호출 측 `setList` 에 넣으면 목록 UI 가 즉시 맞춰진다.
 * 재조회 실패 시 `null` — 호출 측은 기존 목록(낙관적 반영)을 유지하고 재시도를 안내한다.
 */
export async function commitUserAddressListAfterMutation(
  rows?: UserAddressDTO[] | null,
): Promise<UserAddressDTO[] | null> {
  /** 남겨 둔 목록은 이번 commit 에서 반드시 비운다 — 다음 저장에 옛 목록이 쓰이지 않게 (재감사 2026-12-06) */
  const stagedRows = takeStagedList();
  const fromResponse = rows ?? stagedRows;
  if (fromResponse) {
    invalidateMeAddressesListClientCache();
    writeCachedMeAddressList(fromResponse);
    broadcastUserAddressesChanged(fromResponse);
    return fromResponse;
  }
  const fetched = await refreshMeAddressesListAfterMutation();
  broadcastUserAddressesChanged(fetched);
  return fetched;
}

/** 이벤트 구독 측 — 같은 탭에서 방금 commit 한 직후 중복 fetch 방지용 */
export function shouldSkipAddressListReloadFromEvent(maxAgeMs = 2000): boolean {
  return isMeAddressListCacheFresh(maxAgeMs);
}
