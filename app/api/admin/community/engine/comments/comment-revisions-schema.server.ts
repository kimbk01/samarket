import "server-only";

/**
 * 댓글 수정 이력 표·함수가 운영 DB 에 아직 없을 때(마이그레이션 `20271202200000_community_comment_revisions_deleted_at.sql` 적용 전)의 오류 판정.
 * - 42P01 표 없음 · 42883 함수 없음 (Postgres)
 * - PGRST202 함수를 찾을 수 없음 · PGRST205 표를 찾을 수 없음 (PostgREST 스키마 캐시)
 */
const MISSING_CODES = new Set(["42P01", "42883", "PGRST202", "PGRST205"]);

export function isMissingDbObjectError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = String((err as { code?: unknown }).code ?? "");
  return MISSING_CODES.has(code);
}
