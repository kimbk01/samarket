import type { AddressDefaultsSnapshot } from "@/lib/addresses/address-defaults-snapshot";
import { isDeliveryRoutableMasterAddress } from "@/lib/addresses/delivery-routable-address";
import { pickAddressRowForDeliveryRouting } from "@/lib/addresses/pick-address-row-for-delivery-routing";
import type { UserAddressDefaultsDTO } from "@/lib/addresses/user-address-types";

/**
 * 배달 주소 문지기(`DeliveryRoutableAddressGate`) 판정 — 순수 함수 + 마지막 판정 기억.
 *
 * 결함 D1 (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` §3-1 · Owner 「승인, 구현」 2026-12-05):
 * 문지기는 판정 전(`checking`)에 본문을 빈 상자로 바꿨고, 첫 판정은 모듈 변수에만 있어 복귀 새로고침(`location.reload()`)
 * 뒤에는 사라졌다 → 실기 12-05 00:33 PHT 빈 화면 약 0.15초.
 * - 첫 상태는 이번 실행의 주소 스냅샷(헤더와 같은 캐시)이 있으면 그것으로 바로 정한다.
 * - 없으면 마지막 판정(`sessionStorage`, 회원 id 와 함께)을 쓴다. 회원 id 를 아직 모르면 계정과 무관한 마지막 판정을 쓴다.
 * - 어느 쪽이든 화면이 붙은 뒤 다시 판정한다(낡은 판정은 바로 바로잡힘).
 * - 로그아웃은 `sessionStorage` 전체를 지운다(`client-session-wipe`). 계정이 바뀌면 id 가 달라 쓰지 않는다. 주소 변경 이벤트 때 지운다.
 */

export type DeliveryRoutableGateVerdict = "pass" | "repair";

/** 판정 규칙 — 문지기의 효과 판정과 첫 상태가 같은 함수를 쓴다 */
export function deliveryRoutableGateVerdictFromSnapshot(
  snapshot: AddressDefaultsSnapshot | null
): DeliveryRoutableGateVerdict {
  if (snapshot == null) return "pass";
  if (snapshot.status === 401) return "pass";
  /** Incomplete load — do not invent GPS; leave MandatoryAddressGate / browse fail-closed. */
  if (!snapshot.ok || snapshot.defaults == null) return "pass";
  const row = pickAddressRowForDeliveryRouting(snapshot.defaults as UserAddressDefaultsDTO);
  /** No master — ADDRESS_COMPLETE / MandatoryAddressGate owns this. */
  if (!row?.id) return "pass";
  return isDeliveryRoutableMasterAddress(row) ? "pass" : "repair";
}

const STORAGE_KEY = "dibay:delivery-routable-gate:v1";

type StoredVerdict = { uid: string | null; verdict: DeliveryRoutableGateVerdict };

/** 이번 문서(새로고침 전까지)의 마지막 판정 — 저장소를 못 쓰는 기기용 */
let memoryVerdict: StoredVerdict | null = null;

function parseStored(raw: string | null): StoredVerdict | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { uid?: unknown; verdict?: unknown };
    if (o.verdict !== "pass" && o.verdict !== "repair") return null;
    const uid = typeof o.uid === "string" && o.uid.trim() ? o.uid.trim() : null;
    return { uid, verdict: o.verdict };
  } catch {
    return null;
  }
}

function readStored(): StoredVerdict | null {
  if (typeof window === "undefined") return null;
  try {
    return parseStored(window.sessionStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

export function writeDeliveryRoutableGateVerdict(uid: string | null, verdict: DeliveryRoutableGateVerdict): void {
  const next: StoredVerdict = { uid: uid?.trim() || null, verdict };
  memoryVerdict = next;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* 저장 못 하면 모듈 기억만 */
  }
}

export function clearDeliveryRoutableGateVerdict(): void {
  memoryVerdict = null;
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

function usable(entry: StoredVerdict | null, uid: string | null): DeliveryRoutableGateVerdict | null {
  if (!entry) return null;
  /** 회원 id 를 아직 모르면 계정 무관 마지막 판정 · 알면 같은 계정 판정만 */
  if (uid != null && entry.uid != null && entry.uid !== uid) return null;
  return entry.verdict;
}

/**
 * 그리기 전에 동기로 읽는 첫 판정 — 없으면 null(= 확인 중).
 * 순서: 이번 실행 주소 스냅샷 → 이번 문서 기억 → `sessionStorage`(복귀 새로고침 뒤).
 */
export function peekDeliveryRoutableGateVerdict(input: {
  snapshot: AddressDefaultsSnapshot | null;
  uid: string | null;
}): DeliveryRoutableGateVerdict | null {
  if (input.snapshot) return deliveryRoutableGateVerdictFromSnapshot(input.snapshot);
  const uid = input.uid?.trim() || null;
  return usable(memoryVerdict, uid) ?? usable(readStored(), uid);
}

/** @internal vitest */
export function resetDeliveryRoutableGateVerdictForTests(): void {
  memoryVerdict = null;
  clearDeliveryRoutableGateVerdict();
}
