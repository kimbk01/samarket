/**
 * 상품권 현황 합계용 — 행 상한 없이 끝까지 읽는다 (플랫폼 감사 v3 §3-4).
 * 예전 현황은 `.limit(5000)`·`.limit(20000)` 까지만 읽고 셌다 → 데이터가 늘면 숫자가 조용히 틀렸다.
 * 건수는 `count: "exact", head: true`(행 안 읽음)로, 금액 합계는 이 함수로 1,000행씩 끝까지 읽어 더한다.
 * (현황 기간별 합계를 DB 함수로 옮기는 것은 운영 DB 변경이라 별도 승인 — 그 전까지 이 방식)
 */
import type { PostgrestError } from "@supabase/supabase-js";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export const ADMIN_GIFT_SCAN_CHUNK = 1000;

type ChunkResult<T> = PromiseLike<{ data: T[] | null; error: PostgrestError | null }>;

/** `fetchChunk(from, to)` 는 같은 정렬(고유 키 포함)로 `range(from, to)` 를 건 질의를 돌려준다. */
export async function adminGiftFetchAllRows<T>(
  fetchChunk: (from: number, to: number) => ChunkResult<T>
): Promise<{ ok: true; rows: T[] } | { ok: false; error: string }> {
  const rows: T[] = [];
  for (let from = 0; ; from += ADMIN_GIFT_SCAN_CHUNK) {
    const { data, error } = await fetchChunk(from, from + ADMIN_GIFT_SCAN_CHUNK - 1);
    if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-gift-full-scan]", error) };
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < ADMIN_GIFT_SCAN_CHUNK) return { ok: true, rows };
  }
}

/** id 목록을 나눠 `in()` 질의 (주소 길이 한도 회피) — 묶음마다 1,000행씩 끝까지 읽는다(서버 한 번 응답 상한 회피). */
export async function adminGiftFetchByIds<T>(
  ids: readonly string[],
  fetchBatch: (batch: string[], from: number, to: number) => ChunkResult<T>,
  batchSize = 200
): Promise<{ ok: true; rows: T[] } | { ok: false; error: string }> {
  const unique = [...new Set(ids.filter(Boolean))];
  const rows: T[] = [];
  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    const read = await adminGiftFetchAllRows<T>((from, to) => fetchBatch(batch, from, to));
    if (!read.ok) return read;
    rows.push(...read.rows);
  }
  return { ok: true, rows };
}
