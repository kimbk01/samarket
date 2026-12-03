/**
 * 광고 조치 범위 검사 (정보 공유 어드민 5단계 D1 · 설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-4 D1).
 * 범위판(`/admin/community/ads/**`)이 조치 API 에 `scope` 를 보내면 서버가 원장 한 건 행(`admin_ads_ledger_row`)의
 * 도메인과 대조해 범위 밖이면 403 `out_of_scope` 로 거부한다. 화면 거름만으로 막던 것을 서버에서도 막는다.
 * Client-safe 순수 정의만.
 */
import { ADS_CONSOLE_LOCKED_DOMAINS, type AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";
import type { MessageKey } from "@/lib/i18n/messages";

/** 조치 범위 값 = 범위판 도메인 전부 (어드민 감사 6단계: 마켓·배달 추가) */
export const ADS_CONSOLE_ACTION_SCOPES: readonly AdsConsoleLockedDomain[] = ADS_CONSOLE_LOCKED_DOMAINS;

export const ADS_CONSOLE_OUT_OF_SCOPE_ERROR = "out_of_scope" as const;

/** 범위 밖 조치 거부 문구 (목록·상세·승인 대기·삭제 흐름 공용) */
export const ADS_CONSOLE_OUT_OF_SCOPE_MESSAGE_KEY = "admin_info_share_ads_action_out_of_scope" as MessageKey;

/**
 * 몸통의 `scope` 읽기 — 없음(undefined·null·"") = 범위 검사 없음(공통 광고 화면) · 허용값 = 그 범위 ·
 * 그 밖 값 = invalid (조치 API 가 400 으로 거부).
 */
export function parseAdsConsoleActionScope(
  v: unknown
): { ok: true; scope: AdsConsoleLockedDomain | null } | { ok: false } {
  if (v === undefined || v === null || v === "") return { ok: true, scope: null };
  if (typeof v === "string" && (ADS_CONSOLE_ACTION_SCOPES as readonly string[]).includes(v)) {
    return { ok: true, scope: v as AdsConsoleLockedDomain };
  }
  return { ok: false };
}

/** 원장 행 도메인이 범위 밖인지 (범위 없음 = 항상 안) */
export function adsConsoleRowOutOfScope(
  // 도메인 값만 비교한다 — 광고 종류 타입 묶음(types.ts → 어드민 운영 상태 문구)을 회원 묶음에 끌어오지 않게 string (분리 계약)
  row: { domain: string },
  scope: AdsConsoleLockedDomain | null | undefined
): boolean {
  return Boolean(scope) && row.domain !== scope;
}

/**
 * 범위별 팝업·당겨서 새로고침 노출 위치 표 — 원장 분류와 같은 규칙.
 * 정보 공유 = COMMUNITY·MOIM (마이그레이션 20271202250100) · 마켓 = TRADE 뿐 · 배달 = DELIVERY 뿐
 * (어드민 감사 6단계 — `adsConsoleDomainOfLedgerRow` 와 같은 표). GLOBAL·HOME 등이 섞이면 어느 범위도 아니다.
 */
export const ADS_SCOPE_POPUP_SURFACES: Readonly<Record<AdsConsoleLockedDomain, readonly string[]>> = {
  community: ["COMMUNITY", "MOIM"],
  trade: ["TRADE"],
  delivery: ["DELIVERY"],
};

/** 정보 공유 범위의 팝업·당겨서 새로고침 노출 위치 (옛 이름 — 표의 community 칸) */
export const ADS_COMMUNITY_POPUP_SURFACES: readonly string[] = ADS_SCOPE_POPUP_SURFACES.community;

/**
 * 범위판 수정 저장 뒤 노출 위치가 아직 그 범위인지 (정보 공유 5단계 D7 재감사 1번) —
 * 비어 있지 않고 전부 그 범위 표의 위치여야 범위 안. 범위 없음 = 항상 안.
 */
export function adsPopupSurfacesInScope(
  surfaces: readonly string[] | null | undefined,
  scope: AdsConsoleLockedDomain | null | undefined
): boolean {
  if (!scope) return true;
  const allowed = ADS_SCOPE_POPUP_SURFACES[scope] ?? [];
  const list = (surfaces ?? []).map((s) => String(s ?? "").trim().toUpperCase()).filter(Boolean);
  return list.length > 0 && list.every((s) => allowed.includes(s));
}

/** 조치 요청 몸통에 범위 붙이기 — 범위판일 때만 */
export function withAdsConsoleActionScope<T extends object>(
  body: T,
  scope: AdsConsoleLockedDomain | null | undefined
): T & { scope?: AdsConsoleLockedDomain } {
  return scope ? { ...body, scope } : body;
}

/** 실패 응답이 범위 밖 거부인지 */
export function isAdsConsoleOutOfScopeError(body: Record<string, unknown> | null | undefined): boolean {
  return body?.error === ADS_CONSOLE_OUT_OF_SCOPE_ERROR;
}
