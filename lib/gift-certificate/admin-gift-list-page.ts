/**
 * 상품권 관리 목록 서버 쪽 넘김·검색 (플랫폼 감사 v3 §3-4) — 예전에는 100~300행에서 잘리고 쪽 넘김이 없었다.
 * 주소 `page`(1부터)·`size`(20·50·100)·`q`(검색어) → Supabase `range(from, to)` · `count: "exact"`.
 * 클라이언트·서버 공용 (서버 모듈 import 없음).
 */
import {
  normalizeAdminListPage,
  normalizeAdminListPageSize,
  normalizeAdminListSearch,
  type AdminListPageSize,
} from "@/lib/admin/list-query/admin-list-query";

export type AdminGiftListPage = {
  page: number;
  size: AdminListPageSize;
  from: number;
  to: number;
  q: string;
};

export function parseAdminGiftListPage(sp: URLSearchParams): AdminGiftListPage {
  const page = normalizeAdminListPage(sp.get("page"));
  const size = normalizeAdminListPageSize(sp.get("size"));
  const from = (page - 1) * size;
  return { page, size, from, to: from + size - 1, q: normalizeAdminListSearch(sp.get("q")) };
}

/** PostgREST `ilike` 값 — `%`·`_`·`\` 는 글자 그대로, `or()` 문법을 깨는 `,()` 는 지운다. */
export function adminGiftIlikePattern(q: string): string {
  const cleaned = q.replace(/[,()]/g, " ").trim();
  return `%${cleaned.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** 목록 API 주소 쿼리 (page·size·q + 그 밖의 거름) */
export function buildAdminGiftListQuery(input: {
  page: number;
  size: AdminListPageSize;
  q?: string;
  extra?: Record<string, string | null | undefined>;
}): string {
  const qs = new URLSearchParams();
  qs.set("page", String(input.page));
  qs.set("size", String(input.size));
  if (input.q?.trim()) qs.set("q", input.q.trim());
  for (const [k, v] of Object.entries(input.extra ?? {})) {
    if (v != null && String(v).trim()) qs.set(k, String(v).trim());
  }
  return qs.toString();
}

/**
 * 거름별 쪽 번호 — 거름(또는 다른 조건)이 바뀌면 1쪽부터 (재감사 2026-12-02: 사용 내역 거름을 바꿔도 예전 쪽에 남아 빈 목록이 보이던 결함).
 * 상태에 「어느 조건에서 고른 쪽인지」를 같이 두고, 조건이 다르면 1 을 돌려준다.
 */
export type AdminGiftScopedPage = { scope: string; page: number };

export function resolveAdminGiftScopedPage(state: AdminGiftScopedPage, scope: string): number {
  return state.scope === scope ? state.page : 1;
}
