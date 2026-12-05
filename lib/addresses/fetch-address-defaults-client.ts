"use client";

import type { LifeDefaultLocationSummary } from "@/lib/addresses/life-default-location-summary";
import {
  ADDRESS_DEFAULTS_SNAPSHOT_TTL_MS,
  type AddressDefaultsSnapshot,
} from "@/lib/addresses/address-defaults-snapshot";
import type {
  AddressDefaultsFetchCaller,
  AddressDefaultsFetchReason,
} from "@/lib/addresses/address-defaults-fetch-caller";
import { getCurrentUser } from "@/lib/auth/get-current-user";
import { getAppBootSnapshot } from "@/lib/app-boot/app-boot-store";
import {
  isRecoverableGuestAuthEstablished,
  isTerminalGuestAuthEstablished,
} from "@/lib/auth/guest-auth-state";
import {
  captureCallerStack,
  nextMypageNetRequestId,
  pushMypageNetMarker,
} from "@/lib/runtime/mypage-network-markers";

const ADDRESS_DEFAULTS_SNAPSHOT_FLIGHT = "me:address-defaults:snapshot";
const GLOBAL_KEY = "__SAMARKET_ADDRESS_DEFAULTS_CANONICAL__" as const;

type Cached =
  | {
      expiresAt: number;
      value: AddressDefaultsSnapshot;
    }
  | null;

type AddressDefaultsCanonical = {
  cached: Cached;
  flight: Promise<AddressDefaultsSnapshot> | null;
  generation: number;
  /** 이번 실행 마지막 정상 스냅샷(TTL·force 와 무관, invalidate 때만 비움) — `peekAddressDefaultsSnapshotAnyAge` 전용 */
  lastOk?: AddressDefaultsSnapshot | null;
  /**
   * O6 — 로그인 없는 상태에서 받은 401 을 기억(이번 실행 · 로그인 상태가 바뀔 때까지).
   * 값 = 그때의 보는 사람 키(`viewerKey()`). 키가 같으면 다시 묻지 않는다. 로그인하면 키가 바뀌어 새로 묻는다.
   */
  unauthorizedViewerKey?: string | null;
};

type GlobalHost = typeof globalThis & {
  [GLOBAL_KEY]?: AddressDefaultsCanonical;
};

function canonical(): AddressDefaultsCanonical {
  const g = globalThis as GlobalHost;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = { cached: null, flight: null, generation: 0 };
  }
  return g[GLOBAL_KEY]!;
}

/**
 * 스냅샷이 바뀔 때(채움·비움) 알림 — 하단 탭 마켓 진입 주소(`trade-marketplace-entry-scope`)가 주소를 받은 뒤 다시 계산되게.
 * 설계 `docs/audit/lounge-entry-full-audit-2026-12-03.md` 1단계.
 */
const snapshotListeners = new Set<() => void>();
let snapshotVersion = 0;

function notifyAddressDefaultsSnapshotChanged(): void {
  snapshotVersion += 1;
  for (const l of [...snapshotListeners]) {
    try {
      l();
    } catch {
      /* ignore */
    }
  }
}

export function subscribeAddressDefaultsSnapshot(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

export function getAddressDefaultsSnapshotVersion(): number {
  return snapshotVersion;
}

function cloneSnapshot(value: AddressDefaultsSnapshot): AddressDefaultsSnapshot {
  return {
    ok: value.ok,
    status: value.status,
    defaults: value.defaults ? { ...value.defaults } : null,
    neighborhoodFromLife: value.neighborhoodFromLife ? { ...value.neighborhoodFromLife } : null,
  };
}

export function invalidateAddressDefaultsSnapshotCache(): void {
  const c = canonical();
  c.generation += 1;
  c.cached = null;
  c.flight = null;
  c.lastOk = null;
  c.unauthorizedViewerKey = null;
  notifyAddressDefaultsSnapshotChanged();
}

/**
 * RSC·프로필 편집·주소 저장 응답 — 클라 TTL 캐시에 스냅샷 주입(첫 페인트 깜빡임 방지 · 저장 뒤 재요청 없음 O5).
 * 진행 중이던 요청은 버린다(세대 올림) — 주입보다 먼저 시작한 요청의 답이 주입값을 덮지 않게.
 */
export function seedAddressDefaultsSnapshotCache(snapshot: AddressDefaultsSnapshot): void {
  const c = canonical();
  c.generation += 1;
  c.flight = null;
  if (snapshot.ok) c.unauthorizedViewerKey = null;
  c.cached = {
    value: cloneSnapshot(snapshot),
    expiresAt: Date.now() + ADDRESS_DEFAULTS_SNAPSHOT_TTL_MS,
  };
  if (snapshot.ok) c.lastOk = cloneSnapshot(snapshot);
  notifyAddressDefaultsSnapshotChanged();
}

/**
 * 이번 실행에 받은 마지막 정상 스냅샷 — TTL 무시(진입 주소 선결정 전용).
 * 로그아웃·계정 동기화·주소 변경 때 `invalidateAddressDefaultsSnapshotCache` 로 비워지므로 다른 계정 값은 남지 않는다.
 * 다른 기기에서 바뀐 주소는 동네 확인(hydrate)이 진입 뒤 확인해 바로잡는다.
 */
export function peekAddressDefaultsSnapshotAnyAge(): AddressDefaultsSnapshot | null {
  const last = canonical().lastOk;
  return last ? cloneSnapshot(last) : null;
}

/** TTL 안 스냅샷 — 동기 읽기(탭 전환 시 주소 알약 깜빡임 방지). */
export function peekFreshAddressDefaultsSnapshot(): AddressDefaultsSnapshot | null {
  const now = Date.now();
  const cached = canonical().cached;
  if (!cached || cached.expiresAt <= now) return null;
  return cloneSnapshot(cached.value);
}

/** 지금 보는 사람 — 로그인 회원 id, 없으면 "anon" (401 기억 키) */
function viewerKey(): string {
  return getCurrentUser()?.id?.trim() || "anon";
}

/**
 * O6 — 비회원 확정(로그인 정보 없음 + 앱 시작이 「비로그인」으로 끝났거나 비회원 확정)이면 요청하지 않는다.
 * 세션이 아직 복구 중일 수 있는 상태(복구 가능 비회원·앱 시작 중)는 비회원으로 보지 않는다 — 기존 401 처리(로그인 대기) 그대로.
 */
function isConfirmedGuestViewer(): boolean {
  if (getCurrentUser()?.id?.trim()) return false;
  if (isRecoverableGuestAuthEstablished()) return false;
  if (isTerminalGuestAuthEstablished()) return true;
  return getAppBootSnapshot().status === "anonymous";
}

function unauthorizedSnapshot(): AddressDefaultsSnapshot {
  return { ok: false, status: 401, defaults: null, neighborhoodFromLife: null };
}

export type FetchAddressDefaultsOpts = {
  force?: boolean;
  timeoutMs?: number;
  caller?: AddressDefaultsFetchCaller;
  reason?: AddressDefaultsFetchReason;
};

export async function fetchAddressDefaultsSnapshot(
  opts?: FetchAddressDefaultsOpts
): Promise<AddressDefaultsSnapshot | null> {
  const caller = opts?.caller ?? "unknown";
  const reason = opts?.reason ?? "unspecified";
  const force = opts?.force === true;
  const viewerId = getCurrentUser()?.id?.trim() ?? null;
  const store = canonical();
  const generation = store.generation;
  const requestViewerKey = viewerKey();
  const cacheAgeMs =
    store.cached != null ? Math.max(0, store.cached.expiresAt - Date.now()) : null;

  /**
   * O6 — 비회원은 요청하지 않는다(예전: 배달 화면을 넘길 때마다 401). 로그인 없이 받은 401 은 로그인 상태가 바뀔 때까지 기억한다.
   * 결과 모양은 서버 401 과 같다 — 호출 측 판정(「주소 없음」·비회원 전체 보기)은 그대로.
   */
  if (isConfirmedGuestViewer() || (store.unauthorizedViewerKey != null && store.unauthorizedViewerKey === viewerKey())) {
    pushMypageNetMarker({
      event: "address_defaults_cache_hit",
      viewerId,
      caller,
      reason,
      force,
      detail: "guest_or_remembered_401",
    });
    return unauthorizedSnapshot();
  }

  if (force) {
    /**
     * Clear TTL only. Never drop an in-flight GET — parallel force callers must
     * await the same network (Xiaomi cold address-defaults ×4 at identical ts).
     */
    store.cached = null;
  }

  const now = Date.now();
  if (!force && store.cached && store.cached.expiresAt > now) {
    pushMypageNetMarker({
      event: "address_defaults_cache_hit",
      viewerId,
      caller,
      reason,
      force,
      hasFreshMemorySnapshot: true,
      cacheAgeMs: Math.max(0, store.cached.expiresAt - now),
      hasInflight: Boolean(store.flight),
      inflightKey: ADDRESS_DEFAULTS_SNAPSHOT_FLIGHT,
    });
    return cloneSnapshot(store.cached.value);
  }

  if (store.flight) {
    pushMypageNetMarker({
      event: "address_defaults_deduped",
      viewerId,
      caller,
      reason,
      force,
      hasInflight: true,
      inflightKey: ADDRESS_DEFAULTS_SNAPSHOT_FLIGHT,
      hasFreshMemorySnapshot: false,
      cacheAgeMs,
      stack: captureCallerStack(),
      detail: force ? "force_await_inflight" : "await_inflight",
    });
    try {
      const snapshot = await store.flight;
      return cloneSnapshot(snapshot);
    } catch {
      pushMypageNetMarker({
        event: "address_defaults_result_dropped",
        viewerId,
        caller,
        reason,
        force,
        detail: "inflight_rejected",
      });
      return null;
    }
  }

  try {
    const flight = (async () => {
      const requestId = nextMypageNetRequestId("addr");
      pushMypageNetMarker({
        event: "address_defaults_network_start",
        requestId,
        viewerId,
        caller,
        reason,
        force,
        hasInflight: false,
        inflightKey: ADDRESS_DEFAULTS_SNAPSHOT_FLIGHT,
        hasFreshMemorySnapshot: false,
        cacheAgeMs,
        stack: captureCallerStack(),
      });
      const timeoutMs = Math.max(1_000, Number(opts?.timeoutMs ?? 8_000));
      const ac = new AbortController();
      const t = globalThis.setTimeout(() => ac.abort(), timeoutMs);
      type AddressDefaultsJson = {
        ok?: boolean;
        defaults?: {
          master?: unknown;
          life?: unknown;
          trade?: unknown;
          delivery?: unknown;
        };
        neighborhoodFromLife?: LifeDefaultLocationSummary;
      };
      let res: Response;
      let json: AddressDefaultsJson;
      /** 마감 시간은 본문 읽기 완료까지 — 헤더 뒤 본문이 멈춰도 flight 가 끝나야 다음 호출이 새 요청을 보낸다 */
      try {
        res = await fetch("/api/me/address-defaults", {
          credentials: "include",
          cache: "no-store",
          signal: ac.signal,
        });
        try {
          json = (await res.json()) as AddressDefaultsJson;
        } catch (bodyErr) {
          if (ac.signal.aborted) throw bodyErr;
          json = {};
        }
      } catch (err) {
        const aborted = ac.signal.aborted;
        pushMypageNetMarker({
          event: aborted ? "address_defaults_network_abort" : "address_defaults_network_error",
          requestId,
          viewerId,
          caller,
          reason,
          force,
          detail: aborted ? "timeout_or_abort" : "fetch_throw",
        });
        throw err;
      } finally {
        globalThis.clearTimeout(t);
      }
      const neighborhoodFromLife =
        json?.neighborhoodFromLife &&
        typeof json.neighborhoodFromLife === "object" &&
        typeof json.neighborhoodFromLife.complete === "boolean" &&
        typeof json.neighborhoodFromLife.label === "string"
          ? json.neighborhoodFromLife
          : null;
      const value: AddressDefaultsSnapshot = {
        ok: Boolean(res.ok && json?.ok),
        status: res.status,
        defaults:
          json?.defaults && typeof json.defaults === "object" ? { ...json.defaults } : null,
        neighborhoodFromLife,
      };
      /**
       * 로그인 정보 없이, 앱 시작이 끝난 뒤(ready·anonymous) 받은 401 만 기억 — 회원 id 가 있는데 401(토큰 갱신 중)이거나
       * 앱 시작 중·시작 오류·복구 가능 비회원(세션이 아직 돌아올 수 있음)이면 기억하지 않는다 — 그때는 마켓 동네 확인의 제한 재시도가 다시 묻는다.
       */
      const bootSettled = ["ready", "anonymous"].includes(getAppBootSnapshot().status);
      if (
        value.status === 401 &&
        requestViewerKey === "anon" &&
        bootSettled &&
        !isRecoverableGuestAuthEstablished() &&
        canonical().generation === generation
      ) {
        store.unauthorizedViewerKey = requestViewerKey;
      }
      if (value.ok && value.status === 200 && canonical().generation === generation) {
        store.cached = {
          value,
          expiresAt: Date.now() + ADDRESS_DEFAULTS_SNAPSHOT_TTL_MS,
        };
        store.lastOk = cloneSnapshot(value);
        notifyAddressDefaultsSnapshotChanged();
      }
      pushMypageNetMarker({
        event: "address_defaults_network_success",
        requestId,
        viewerId,
        caller,
        reason,
        force,
        detail: `status=${value.status};ok=${value.ok};master=${value.defaults?.master != null}`,
      });
      return value;
    })();

    store.flight = flight;
    try {
      const snapshot = await flight;
      return cloneSnapshot(snapshot);
    } finally {
      if (store.flight === flight) store.flight = null;
    }
  } catch {
    return null;
  }
}

export type { AddressDefaultsSnapshot };
