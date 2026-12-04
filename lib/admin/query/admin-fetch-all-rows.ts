/**
 * 관리자 집계용 — 행 상한 없이 1,000행씩 끝까지 읽는다 (플랫폼 감사 v3 재감사 2026-12-02).
 * `.limit(N)` 으로 자르고 세면 데이터가 늘 때 숫자가 조용히 틀린다. 건수만 필요하면 `count: "exact", head: true` 를 쓴다.
 * `fetchChunk(from, to)` 는 같은 정렬(고유 키 포함)로 `range(from, to)` 를 건 질의를 돌려준다.
 */
import type { PostgrestError } from "@supabase/supabase-js";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export const ADMIN_FETCH_ALL_CHUNK = 1000;

type ChunkResult<T> = PromiseLike<{ data: T[] | null; error: PostgrestError | null }>;

export async function adminFetchAllRows<T>(
  fetchChunk: (from: number, to: number) => ChunkResult<T>
): Promise<{ ok: true; rows: T[] } | { ok: false; error: string }> {
  const rows: T[] = [];
  for (let from = 0; ; from += ADMIN_FETCH_ALL_CHUNK) {
    const { data, error } = await fetchChunk(from, from + ADMIN_FETCH_ALL_CHUNK - 1);
    if (error) return { ok: false, error: dbErrorCode("load_failed", "[admin-fetch-all-rows]", error) };
    const chunk = data ?? [];
    rows.push(...chunk);
    if (chunk.length < ADMIN_FETCH_ALL_CHUNK) return { ok: true, rows };
  }
}

/** id 목록을 묶음(기본 200개)으로 나눠 `in()` 질의 — 묶음마다 1,000행씩 끝까지 읽는다. */
export async function adminFetchAllRowsByIds<T>(
  ids: readonly string[],
  fetchBatch: (batch: string[], from: number, to: number) => ChunkResult<T>,
  batchSize = 200
): Promise<{ ok: true; rows: T[] } | { ok: false; error: string }> {
  const unique = [...new Set(ids.filter(Boolean))];
  const rows: T[] = [];
  for (let i = 0; i < unique.length; i += batchSize) {
    const batch = unique.slice(i, i + batchSize);
    const read = await adminFetchAllRows<T>((from, to) => fetchBatch(batch, from, to));
    if (!read.ok) return read;
    rows.push(...read.rows);
  }
  return { ok: true, rows };
}
