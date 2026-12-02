import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 「탈퇴 회원 글」 단일 정의 — 재감사 v2 B-1 (docs/audit/admin-trade-market-audit-2026-12-02.md §2-4·§4-1).
 * 판매자(`posts.user_id`)의 `profiles` 행이 없는 거래글. 운영 2026-12-02: 8건(노출 2 = 「화물차」「고기」, 숨김 6).
 *
 * DB 함수 없이 읽기 2번(거래글 작성자 id → profiles 존재)으로 판정한다. 거래글 작성자 수가 커지면
 * 전용 DB 함수로 옮긴다(운영 DB 적용 = Owner 별도 승인 대상, 추가 감사 항목).
 */
const CHUNK = 200;
const PAGE = 1000;

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST builder chain */
export async function loadTradeWithdrawnSellerIds(
  sb: SupabaseClient
): Promise<{ ok: true; ids: string[] } | { ok: false; error: string }> {
  // 서버 최대 행 수(기본 1000)에 잘리지 않게 1000행씩 끝까지 읽는다.
  const seen = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data: rows, error } = await (sb as any)
      .from("posts")
      .select("id, user_id")
      .is("community_topic_id", null)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) return { ok: false, error: String(error.message ?? error) };
    const got = (rows ?? []) as { user_id: string | null }[];
    for (const r of got) if (r.user_id) seen.add(r.user_id);
    if (got.length < PAGE) break;
  }
  const authorIds = [...seen];
  if (authorIds.length === 0) return { ok: true, ids: [] };

  const present = new Set<string>();
  for (let i = 0; i < authorIds.length; i += CHUNK) {
    const part = authorIds.slice(i, i + CHUNK);
    const { data: profs, error: pErr } = await (sb as any).from("profiles").select("id").in("id", part);
    if (pErr) return { ok: false, error: String(pErr.message ?? pErr) };
    for (const p of (profs ?? []) as { id: string }[]) present.add(p.id);
  }
  return { ok: true, ids: authorIds.filter((id) => !present.has(id)) };
}
