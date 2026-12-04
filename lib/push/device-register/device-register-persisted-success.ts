"use client";

/**
 * 기기 등록 성공 기록 — 문서가 바뀌어도(앱 실행·OS 복원·새로고침) 남도록 기기 저장소에 둔다.
 * 진입 재감사 2단계 (Owner 「승인, 구현」 2026-12-04): 같은 사용자·기기·토큰·앱 버전이면 성공 TTL 동안 POST 를 건너뛴다.
 *
 * - 발송 종류(fcm·apns·voip_apns)마다 1개만 둔다. 토큰·사용자 원문은 저장하지 않고 해시만 둔다.
 * - 저장소를 읽지 못하면 기록 없음으로 본다 → 지금처럼 등록한다(실패 쪽이 안전).
 */

const STORAGE_KEY = "dibay.deviceRegister.ok.v1";

type PersistedEntry = {
  /** 등록 식별 열쇠 해시 */
  k: string;
  /** 사용자 id 해시 */
  u: string;
  /** 성공 시각 (ms) */
  at: number;
};

type PersistedMap = Record<string, PersistedEntry>;

/** FNV-1a 32bit 두 번(씨앗 다름) — 저장 비교용, 보안 목적 아님 */
export function hashDeviceRegisterValue(value: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < value.length; i += 1) {
    const c = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x01000193);
  }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

function storage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function readMap(): PersistedMap {
  const ls = storage();
  if (!ls) return {};
  try {
    const raw = ls.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: PersistedMap = {};
    for (const [provider, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object") continue;
      const e = entry as Record<string, unknown>;
      if (typeof e.k === "string" && typeof e.u === "string" && typeof e.at === "number" && Number.isFinite(e.at)) {
        out[provider] = { k: e.k, u: e.u, at: e.at };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeMap(map: PersistedMap): void {
  const ls = storage();
  if (!ls) return;
  try {
    if (Object.keys(map).length === 0) {
      ls.removeItem(STORAGE_KEY);
    } else {
      ls.setItem(STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    /* 저장 실패 → 다음 문서에서 다시 등록(지금 동작) */
  }
}

function providerSlot(pushProvider: string): string {
  return pushProvider.trim().toLowerCase() || "fcm";
}

export function writePersistedDeviceRegisterSuccess(
  pushProvider: string,
  identityKey: string,
  userId: string,
  at: number,
): void {
  const uid = userId.trim();
  if (!uid) return;
  const map = readMap();
  map[providerSlot(pushProvider)] = {
    k: hashDeviceRegisterValue(identityKey),
    u: hashDeviceRegisterValue(uid),
    at,
  };
  writeMap(map);
}

/** 같은 열쇠의 성공 시각. 없거나 미래 시각(시계 되돌림)이면 null. */
export function readPersistedDeviceRegisterSuccessAt(
  pushProvider: string,
  identityKey: string,
  now: number,
): number | null {
  const entry = readMap()[providerSlot(pushProvider)];
  if (!entry) return null;
  if (entry.k !== hashDeviceRegisterValue(identityKey)) return null;
  if (entry.at > now) return null;
  return entry.at;
}

/** 이 기기에 이 사용자의 등록 성공 기록이 하나라도 있는가 (발송 종류 무관). */
export function hasPersistedDeviceRegisterForUser(userId: string): boolean {
  const uid = userId.trim();
  if (!uid) return false;
  const hu = hashDeviceRegisterValue(uid);
  return Object.values(readMap()).some((e) => e.u === hu);
}

/** userId 없음 → 전부 지움. 있음 → 그 사용자 기록만 지움. */
export function clearPersistedDeviceRegisterSuccess(userId?: string): void {
  const uid = userId?.trim() ?? "";
  if (!uid) {
    writeMap({});
    return;
  }
  const hu = hashDeviceRegisterValue(uid);
  const map = readMap();
  for (const [provider, entry] of Object.entries(map)) {
    if (entry.u === hu) delete map[provider];
  }
  writeMap(map);
}

/** 발송 종류 한 칸만 지움 (예: VoIP 토큰 무효 처리 → voip_apns 행만 꺼짐). */
export function clearPersistedDeviceRegisterProvider(pushProvider: string): void {
  const map = readMap();
  const slot = providerSlot(pushProvider);
  if (!(slot in map)) return;
  delete map[slot];
  writeMap(map);
}
