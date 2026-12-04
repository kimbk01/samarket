import { createAccountShapeMemory, intInRange } from "@/lib/home/account-shape-memory";
import type { MypageRequiredRow, MypageRequiredRowTone } from "@/lib/mypage/mypage-home-required-items";

/**
 * MY(`/mypage`) 첫 화면 모양 기억 — 계정별 (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` M1·M3·M4 · §9-3-7·12).
 * 하단 탭 뼈대·`loading.tsx`(`MypageHubFirstFold`)와 내정보 화면 자체 대기가 같은 값으로 같은 높이를 그린다.
 * 값 = 칸 모양만(아이디 줄 유무 · 필수 정보 행 색·아래 버튼 유무 · CMS 배너 높이 · 손님 로그인 카드 높이). 글자·개인 정보 없음.
 *
 * 참고(감사 M6 정정): 분류 카드 수는 지금 코드에서 계정과 무관하게 6개 고정이다
 * (`MYPAGE_IA_CATEGORIES` 중 머리글 진입 `settings` 제외 · `MyInfoHomeCategoryGrid`). 그래서 카드 수는 기억하지 않는다.
 */
/** 필수 정보 한 행 — 색(상태) · 아래 전체 폭 버튼 유무 · 그려진 높이(px, 버튼 포함) */
export type MypageRequiredRowShape = { tone: MypageRequiredRowTone; cta: boolean; px: number };

export type MypageFirstFoldShape = {
  /** 프로필 카드에 아이디(@) 줄이 있었나 */
  handle: boolean;
  /** 필수 정보 3행(아이디·전화·주소 순) 색·버튼·높이 — 없으면 모름(회색 행 68px) */
  required: MypageRequiredRowShape[] | null;
  /** CMS 배너 카드 높이(px) — 0 = 배너 없음 */
  cmsBannerPx: number;
  /** 손님 로그인 카드 높이(px) — 0 = 모름 */
  guestLoginPx: number;
};

const STORAGE_KEY = "dibay:mypage-first-fold:v1";
const TONES: readonly MypageRequiredRowTone[] = ["missing", "progress", "complete", "action", "error"];
const PX_MAX = 1200;

export const EMPTY_MYPAGE_FIRST_FOLD_SHAPE: MypageFirstFoldShape = {
  handle: true,
  required: null,
  cmsBannerPx: 0,
  guestLoginPx: 0,
};

function parseRequired(v: unknown): MypageRequiredRowShape[] | null | undefined {
  if (v === null) return null;
  if (!Array.isArray(v) || v.length !== 3) return undefined;
  const out: MypageRequiredRowShape[] = [];
  for (const r of v) {
    if (!r || typeof r !== "object") return undefined;
    const o = r as Record<string, unknown>;
    const px = intInRange(o.px, 40, 400);
    if (!TONES.includes(o.tone as MypageRequiredRowTone) || typeof o.cta !== "boolean" || px === undefined) return undefined;
    out.push({ tone: o.tone as MypageRequiredRowTone, cta: o.cta, px });
  }
  return out;
}

export function parseMypageFirstFoldShape(v: unknown): MypageFirstFoldShape | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const handle = typeof o.handle === "boolean" ? o.handle : undefined;
  const required = parseRequired(o.required);
  const cmsBannerPx = intInRange(o.cmsBannerPx, 0, PX_MAX);
  const guestLoginPx = intInRange(o.guestLoginPx, 0, PX_MAX);
  if (handle === undefined || required === undefined || cmsBannerPx === undefined || guestLoginPx === undefined) {
    return null;
  }
  return { handle, required, cmsBannerPx, guestLoginPx };
}

/**
 * 확정된 필수 정보 행 + 그려진 행 높이 → 기억 모양
 * (완료 행은 오른쪽 글자 버튼, 나머지는 아래 전체 폭 버튼 — `RequiredRow` 와 같은 규칙)
 */
export function requiredRowsToShape(
  rows: readonly MypageRequiredRow[],
  heightsPx: readonly number[],
): MypageRequiredRowShape[] | null {
  if (rows.length !== 3 || heightsPx.length !== 3) return null;
  const out = rows.map((r, i) => ({
    tone: r.tone,
    cta: r.tone !== "complete" && r.ctaKey != null,
    px: Math.round(heightsPx[i] ?? 0),
  }));
  return out.every((r) => r.px >= 40 && r.px <= 400) ? out : null;
}

export const mypageFirstFoldMemory = createAccountShapeMemory(STORAGE_KEY, parseMypageFirstFoldShape);

/** 지금 계정 기억에 일부만 덧쓴다 */
export function patchMypageFirstFoldShape(patch: Partial<MypageFirstFoldShape>): void {
  const base = mypageFirstFoldMemory.read() ?? EMPTY_MYPAGE_FIRST_FOLD_SHAPE;
  mypageFirstFoldMemory.write({ ...base, ...patch });
}
