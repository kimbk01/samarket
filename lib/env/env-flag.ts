/**
 * 환경변수 켜기 판정 — 단일 정의 (어드민 재감사 v2 §2-8).
 *
 * 값 앞뒤 공백·줄바꿈을 지운 뒤 `"1"` 또는 `"true"`(대소문자 무관)만 켜짐으로 본다.
 * Vercel 화면에 붙여 넣은 값 끝에 줄바꿈이 붙어도 조용히 꺼지지 않게 한다
 * (2026-12-04 `ADMIN_NOTIFICATION_ARCHIVE_ENABLED === "1"` 만 trim 이 없었다).
 *
 * 어드민·cron 경로에서 `process.env.X === "1"` 같은 직접 비교는 eslint `no-restricted-syntax` 가 막는다.
 * 푸시 경로(`lib/push/**`·`app/api/admin/push/**`)는 통화·푸시 단독 PR(§9)에서 옮긴다.
 */
export function isEnvFlagOn(name: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[name];
  if (typeof raw !== "string") return false;
  const v = raw.trim().toLowerCase();
  return v === "1" || v === "true";
}
