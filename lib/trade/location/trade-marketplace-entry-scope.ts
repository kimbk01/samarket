/**
 * 마켓 진입 주소 선결정 — 하드락 CUT ENTRY-SCOPE (`docs/dibay-marketplace-trade-guest-location-hard-lock.md`).
 * 설계 `docs/audit/lounge-entry-full-audit-2026-12-03.md` 1단계 (Owner 「1단계 진행」 2026-12-03).
 *
 * 동네 없는 `/market` 으로 먼저 간 뒤 동네 확인(hydrate)이 이미 아는 동네로 다시 이동하던 「두 번 이동」을 없앤다.
 * 동네 확인이 쓰는 같은 규칙(회원 master → CITY · master 없음 → ALL · 확인된 비회원 → ALL)을 **요청 없이** 지금 아는 값으로만 계산한다.
 * 모르면 null → 지금처럼 동네 없는 주소 → 동네 확인이 정한다.
 *
 * 동네 확정 권한은 그대로 동네 확인: 이 값으로 들어온 화면은 동네 확인이 진입 뒤 주소록을 다시 확인해
 * 다르면 바로잡고(`consumeTradeMarketplaceEntryScopeVerification`), 같으면 PR C 미리 보기용 동네를 저장한다.
 */
import { useSyncExternalStore } from "react";
import type { AddressDefaultsSnapshot } from "@/lib/addresses/address-defaults-snapshot";
import {
  getAddressDefaultsSnapshotVersion,
  peekAddressDefaultsSnapshotAnyAge,
  subscribeAddressDefaultsSnapshot,
} from "@/lib/addresses/fetch-address-defaults-client";
import { pickUserAddressMasterRow } from "@/lib/addresses/user-address-master-ssot";
import { getAppBootSettleSeq, getAppBootSnapshot, subscribeAppBoot } from "@/lib/app-boot/app-boot-store";
import { tradeMarketplaceCityScopeFromMasterAddress } from "@/lib/trade/location/resolve-trade-marketplace-default-city";
import { tradeMarketplaceHydrateScopeBeforeMasterResolution } from "@/lib/trade/location/trade-marketplace-address-defaults-hydrate-scope";
import {
  isTradeMarketplaceGuestAllAfterAuthExitPending,
  isTradeMarketplaceMemberBrowseReseedPending,
} from "@/lib/trade/location/trade-marketplace-auth-transition-browse";
import {
  buildTradeLocationHref,
  tradeLocationScopeEquals,
  type TradeLocationScope,
} from "@/lib/trade/location/trade-location-scope";

export type TradeMarketplaceEntryScope = Extract<TradeLocationScope, { mode: "city" } | { mode: "all" }>;

/** 비회원 판정용 — 주소록 요청 401 과 같은 판정을 요청 없이(확인된 비회원일 때만 ALL) */
const GUEST_PROBE_SNAPSHOT: AddressDefaultsSnapshot = {
  ok: false,
  status: 401,
  defaults: null,
  neighborhoodFromLife: null,
};

/**
 * 지금 아는 값만으로 정한 마켓 진입 동네. 요청 없음.
 * - 로그인 직후 재설정·로그아웃 직후 전체 전환이 남아 있으면 null(동네 확인이 처리)
 * - 이번 실행에 받은 주소록이 있으면: master 가 표로 바로 바뀌면 CITY, master 없음 → ALL, 표에 없으면(전국 조회 필요) null
 * - 주소록이 없으면: 확인된 비회원만 ALL, 그 밖(로그인 확인 중 등) null
 */
export function peekTradeMarketplaceEntryScopeSync(): TradeMarketplaceEntryScope | null {
  if (typeof window === "undefined") return null;
  if (isTradeMarketplaceMemberBrowseReseedPending()) return null;
  if (isTradeMarketplaceGuestAllAfterAuthExitPending()) return null;

  const snapshot = peekAddressDefaultsSnapshotAnyAge();
  if (snapshot?.ok) {
    const master = pickUserAddressMasterRow(snapshot.defaults);
    if (!master) return { mode: "all" };
    return tradeMarketplaceCityScopeFromMasterAddress(master);
  }
  const beforeMaster = tradeMarketplaceHydrateScopeBeforeMasterResolution(GUEST_PROBE_SNAPSHOT);
  return beforeMaster?.mode === "all" ? { mode: "all" } : null;
}

/**
 * 진입 주소로 **실제 이동한** 동네 — 그 화면이 열리면 동네 확인이 1회 다시 확인한다.
 * 링크 주소 계산(렌더)이 아니라 이동하는 순간(`noteTradeMarketplaceEntryNavigation`)에만 기록한다 — 재감사 2026-12-03:
 * 렌더 때 기록하면 나중에 사용자가 직접 고른 같은 동네가 확인 대상이 되어 다른 동네로 바뀔 수 있었다.
 * 다음 마켓 화면의 동네 확인이 한 번 읽으면(같든 다르든) 지운다 · 주소록이 비워지면(로그아웃 등) 지운다.
 */
let issuedEntryScope: TradeMarketplaceEntryScope | null = null;
let issuedClearSubscribed = false;

function ensureIssuedClearOnAddressReset(): void {
  if (issuedClearSubscribed || typeof window === "undefined") return;
  issuedClearSubscribed = true;
  subscribeAddressDefaultsSnapshot(() => {
    if (!peekAddressDefaultsSnapshotAnyAge()) issuedEntryScope = null;
  });
}

/** 마켓 기본 진입 주소(`/market?location=…`) — 모르면 `/market`. 계산만(기록 없음) */
export function buildTradeMarketplaceEntryHref(): string {
  const scope = peekTradeMarketplaceEntryScopeSync();
  if (!scope) return "/market";
  return buildTradeLocationHref("/market", "", scope);
}

/**
 * 이동하는 순간 호출 — 이동 주소가 지금 진입 규칙으로 만든 기본 진입 주소와 같으면 확인 대상으로 기록한다.
 * (이번 실행에 본 목록 주소·검색·카테고리 등 다른 주소면 기록하지 않음)
 */
export function noteTradeMarketplaceEntryNavigation(href: string): void {
  const scope = peekTradeMarketplaceEntryScopeSync();
  if (!scope) return;
  if ((href ?? "").trim() !== buildTradeLocationHref("/market", "", scope)) return;
  ensureIssuedClearOnAddressReset();
  issuedEntryScope = scope;
}

/**
 * 동네 확인 전용 — 기록이 있으면 1회 읽고 지운다. 지금 주소 동네가 그 기록과 같으면 true(다시 확인 필요).
 */
export function consumeTradeMarketplaceEntryScopeVerification(scope: TradeLocationScope): boolean {
  const issued = issuedEntryScope;
  if (!issued) return false;
  issuedEntryScope = null;
  return tradeLocationScopeEquals(issued, scope);
}

/** 시험 전용 */
export function resetTradeMarketplaceEntryScopeForTests(): void {
  issuedEntryScope = null;
}

function subscribeEntryScopeInputs(listener: () => void): () => void {
  const a = subscribeAddressDefaultsSnapshot(listener);
  const b = subscribeAppBoot(listener);
  return () => {
    a();
    b();
  };
}

function entryScopeInputsKey(): string {
  return `${getAddressDefaultsSnapshotVersion()}:${getAppBootSnapshot().status}:${getAppBootSettleSeq()}`;
}

/**
 * 진입 주소 입력(주소록·로그인 상태)이 바뀔 때 바뀌는 값 — 하단 탭 링크 주소 memo 의존값으로 쓴다.
 * 서버·hydration 첫 렌더는 "ssr" (링크 주소 불일치 방지는 호출처의 `shellHydrated` 규칙이 맡는다).
 */
export function useTradeMarketplaceEntryScopeInputsKey(): string {
  return useSyncExternalStore(subscribeEntryScopeInputs, entryScopeInputsKey, () => "ssr");
}
