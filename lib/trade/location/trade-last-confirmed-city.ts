/**
 * 마지막 확정 동네 — 처음 실행 때 「동네 확인 중」 흰 스피너 대신 그 동네의 기기 저장 목록을 먼저 그린다.
 * 설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D8 · Owner 「PR C 구현」 2026-12-03
 * (거래 위치 하드락 새 단계 — `docs/dibay-marketplace-trade-guest-location-hard-lock.md` CUT LOC-PREVIEW).
 *
 * 계약:
 * - 저장 = 동네 없는 `/market` 이 회원 주소(master) 동네로 **확정될 때만**(hydrate commit). 사용자가 따로 고른 동네는 저장하지 않는다
 *   (다음 처음 실행도 hydrate 는 master 동네로 확정하므로 같은 값을 미리 보여 주기 위함).
 * - 읽기 = 보여 주기 전용. 주소·URL 확정 권한은 지금과 같이 hydrate 만 갖는다. 이 값으로 요청을 보내지 않는다(기기 저장 목록만).
 * - 지움 = 주소 변경 이벤트 · 로그아웃(기기 설정 외 localStorage 전부 지우는 기존 정리에 포함) · 다른 회원(저장 회원 ID 불일치).
 * - 비회원은 저장하지 않는다(비회원은 hydrate 가 전체로 확정).
 */
import type { TradeLocationScope } from "@/lib/trade/location/trade-location-scope";

export const TRADE_LAST_CONFIRMED_CITY_KEY = "samarket:trade-last-confirmed-city:v1";

export type TradeCityScope = Extract<TradeLocationScope, { mode: "city" }>;

export type TradeLastConfirmedCity = {
  userId: string;
  scope: TradeCityScope;
  label: string | null;
  savedAt: number;
};

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function isCityScope(v: unknown): v is TradeCityScope {
  if (!v || typeof v !== "object") return false;
  const s = v as Record<string, unknown>;
  return (
    s.mode === "city" &&
    typeof s.lguId === "string" &&
    s.lguId.length > 0 &&
    typeof s.canonicalId === "string" &&
    s.canonicalId.length > 0 &&
    (s.radiusKm === null || typeof s.radiusKm === "number")
  );
}

export function rememberLastConfirmedTradeCity(input: {
  userId: string | null | undefined;
  scope: TradeLocationScope;
  label: string | null | undefined;
  now?: number;
}): void {
  const uid = String(input.userId ?? "").trim();
  if (!uid || input.scope.mode !== "city") return;
  const st = storage();
  if (!st) return;
  const value: TradeLastConfirmedCity = {
    userId: uid,
    scope: {
      mode: "city",
      lguId: input.scope.lguId,
      canonicalId: input.scope.canonicalId,
      radiusKm: input.scope.radiusKm,
    },
    label: input.label?.trim() || null,
    savedAt: input.now ?? Date.now(),
  };
  try {
    st.setItem(TRADE_LAST_CONFIRMED_CITY_KEY, JSON.stringify(value));
  } catch {
    /* 저장 실패 — 미리 보기만 없음 */
  }
}

/**
 * 저장값 읽기. `currentUserId` 를 알고 있고 저장 회원과 다르면 버린다(다른 회원 동네를 보여 주지 않음).
 * 처음 실행 직후 회원 ID 를 아직 모르면(프로필 캐시 전) 저장값을 쓴다 — 로그아웃 때 이 키는 지워진다.
 */
export function peekLastConfirmedTradeCity(currentUserId: string | null | undefined): TradeLastConfirmedCity | null {
  const st = storage();
  if (!st) return null;
  try {
    const raw = st.getItem(TRADE_LAST_CONFIRMED_CITY_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<TradeLastConfirmedCity>;
    if (!v || typeof v.userId !== "string" || !v.userId || !isCityScope(v.scope)) return null;
    const uid = String(currentUserId ?? "").trim();
    if (uid && uid !== v.userId) return null;
    return {
      userId: v.userId,
      scope: v.scope,
      label: typeof v.label === "string" && v.label.trim() ? v.label.trim() : null,
      savedAt: typeof v.savedAt === "number" ? v.savedAt : 0,
    };
  } catch {
    return null;
  }
}

export function forgetLastConfirmedTradeCity(): void {
  const st = storage();
  if (!st) return;
  try {
    st.removeItem(TRADE_LAST_CONFIRMED_CITY_KEY);
  } catch {
    /* ignore */
  }
}

/** 저장할 때 동네 이름을 몰랐으면(이름 조회 전) 나중에 같은 동네 이름이 오면 채운다 */
export function fillLastConfirmedTradeCityLabel(canonicalId: string, label: string): void {
  const st = storage();
  const name = label.trim();
  if (!st || !name) return;
  try {
    const raw = st.getItem(TRADE_LAST_CONFIRMED_CITY_KEY);
    if (!raw) return;
    const v = JSON.parse(raw) as TradeLastConfirmedCity;
    if (!v || !isCityScope(v.scope) || v.scope.canonicalId !== canonicalId || v.label === name) return;
    st.setItem(TRADE_LAST_CONFIRMED_CITY_KEY, JSON.stringify({ ...v, label: name }));
  } catch {
    /* ignore */
  }
}
