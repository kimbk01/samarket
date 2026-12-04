import { createAccountShapeMemory, intInRange } from "@/lib/home/account-shape-memory";
import { readShapeMemoryCondition } from "@/lib/ui/shape-memory-condition";

/**
 * MY(`/mypage`) 첫 화면 모양 기억 — 계정별 (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` M3 ·
 * 남은 위험 설계 판 2 §2-E-2·E-4·E-5·§7-2-7).
 *
 * 판 2 부터 칸 크기를 내용과 무관하게 고정해 px 기억을 없앴다:
 * - 손님 로그인 카드 = 로그인 방법 수(공개 설정 묶음)로 같은 높이 → 기억 없음.
 * - 필수 정보 행 = 상태와 무관하게 한 높이(버튼은 행 오른쪽) → 기억 없음.
 * - 프로필 아이디 줄 = 항상 한 줄 자리 → 기억 없음.
 *
 * 남은 기억은 CMS 배너 카드 높이 하나다(요약을 받기 전에는 배너 유무·높이를 모른다).
 * 폭·언어·글자 배율이 다르면 높이가 달라지므로 `readShapeMemoryCondition()` 키별로 둔다 — 다른 조건에서 잰 값은 쓰지 않는다.
 * 값 = px 만(글자·개인 정보 없음).
 */
export type MypageFirstFoldShape = {
  /** 조건 키(`readShapeMemoryCondition`) → CMS 배너 카드 높이(px, 0 = 배너 없음) */
  cmsBannerPxByCondition: Record<string, number>;
};

const STORAGE_KEY = "dibay:mypage-first-fold:v2";
const PX_MAX = 1200;
/** 조건 키 최대 수(회전·언어 전환 정도) — 넘으면 오래된 것부터 버린다 */
const CONDITIONS_MAX = 6;
const CONDITION_KEY_MAX_LEN = 40;

export function parseMypageFirstFoldShape(v: unknown): MypageFirstFoldShape | null {
  if (!v || typeof v !== "object") return null;
  const map = (v as Record<string, unknown>).cmsBannerPxByCondition;
  if (!map || typeof map !== "object" || Array.isArray(map)) return null;
  const out: Record<string, number> = {};
  for (const [k, px] of Object.entries(map as Record<string, unknown>).slice(-CONDITIONS_MAX)) {
    const n = intInRange(px, 0, PX_MAX);
    if (n === undefined || !k || k.length > CONDITION_KEY_MAX_LEN) return null;
    out[k] = n;
  }
  return { cmsBannerPxByCondition: out };
}

export const mypageFirstFoldMemory = createAccountShapeMemory(STORAGE_KEY, parseMypageFirstFoldShape);

/** 기억 모양에서 지금 조건의 CMS 배너 높이 — 같은 조건 값이 없으면 0(자리 없음) */
export function cmsBannerPxForCondition(shape: MypageFirstFoldShape | null, condition: string | null): number {
  if (!shape || !condition) return 0;
  return shape.cmsBannerPxByCondition[condition] ?? 0;
}

/** 지금 계정·지금 조건의 CMS 배너 높이(서버·hydration = 0) */
export function useMypageRememberedCmsBannerPx(): number {
  const shape = mypageFirstFoldMemory.useShape();
  return cmsBannerPxForCondition(shape, shape ? readShapeMemoryCondition() : null);
}

/** 받은 요약으로 그린 CMS 배너 높이를 지금 조건 키로 남긴다 */
export function rememberMypageCmsBannerPx(px: number): void {
  const condition = readShapeMemoryCondition();
  if (!condition) return;
  const value = Math.max(0, Math.min(PX_MAX, Math.round(px)));
  const prev = mypageFirstFoldMemory.read()?.cmsBannerPxByCondition ?? {};
  if (prev[condition] === value) return;
  const rest = Object.entries(prev).filter(([k]) => k !== condition);
  const next = Object.fromEntries([...rest, [condition, value]].slice(-CONDITIONS_MAX));
  mypageFirstFoldMemory.write({ cmsBannerPxByCondition: next });
}
