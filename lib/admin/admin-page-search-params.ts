/**
 * 관리자 화면 `searchParams` 타입 (Next.js 16 — Promise 로 받는다).
 * 어드민 감사 7단계 2부: 옛 주소 이동 전용 화면이 같은 타입을 한 곳에서 쓴다.
 */
export type AdminPageSearchParams = Record<string, string | string[] | undefined>;
export type AdminPageSearchParamsPromise = Promise<AdminPageSearchParams>;
