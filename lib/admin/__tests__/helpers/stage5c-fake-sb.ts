/**
 * 어드민 감사 5단계 C 묶음 시험용 메모리 Supabase.
 * select/insert/update/upsert/delete · eq/in/is/order/limit/range · maybeSingle/single · rpc.
 * 조건은 끝(maybeSingle·single·then)에서 한꺼번에 적용한다 — `.update().eq(a).eq(b)` 가 실제 DB 처럼 두 조건을 함께 본다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type Row = Record<string, unknown>;

export type FakeSbOptions = {
  /** rpc(fn) 응답 — 없으면 { data: null, error: { code: "PGRST202" } } (함수 없음) */
  rpc?: (fn: string, args: Row) => { data: unknown; error: unknown } | undefined;
  /** 쓰기 직전 끼어들기 — 동시 저장 흉내 (예: 다른 관리자가 먼저 바꿈) */
  beforeWrite?: (table: string, mode: string, tables: Record<string, Row[]>) => void;
};

export function makeStage5cFakeSb(seed: Record<string, Row[]> = {}, opts: FakeSbOptions = {}) {
  const tables: Record<string, Row[]> = Object.fromEntries(
    Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))])
  );
  const calls: { table: string; mode: string; payload?: unknown; filters: string[] }[] = [];
  const rpcCalls: { fn: string; args: Row }[] = [];
  let seq = 0;

  function from(table: string) {
    const list = () => tables[table] ?? (tables[table] = []);
    const filters: Array<(r: Row) => boolean> = [];
    const filterText: string[] = [];
    let mode: "select" | "insert" | "update" | "upsert" | "delete" = "select";
    let payload: Row | Row[] | null = null;
    let onConflict = "id";
    let limitN: number | null = null;
    let rangeFrom: number | null = null;
    let rangeTo: number | null = null;

    const run = async (single: boolean) => {
      if (mode !== "select") opts.beforeWrite?.(table, mode, tables);
      calls.push({ table, mode, payload, filters: [...filterText] });
      if (mode === "insert") {
        const arr: Row[] = (Array.isArray(payload) ? payload : [payload as Row]).map((r) => ({ id: `${table}-${++seq}`, ...r }));
        for (const r of arr) {
          if (list().some((x) => x[onConflict] != null && x[onConflict] === r[onConflict] && onConflict !== "id")) {
            return { data: null, error: { code: "23505", message: "duplicate key value" } };
          }
          if (r.key != null && list().some((x) => x.key === r.key)) {
            return { data: null, error: { code: "23505", message: "duplicate key value" } };
          }
        }
        list().push(...arr);
        return { data: single ? arr[0] : arr, error: null };
      }
      if (mode === "upsert") {
        const arr = Array.isArray(payload) ? payload : [payload as Row];
        const out: Row[] = [];
        for (const p of arr) {
          const hit = list().find((x) => x[onConflict] === p[onConflict]);
          if (hit) {
            Object.assign(hit, p);
            out.push(hit);
          } else {
            const r = { id: `${table}-${++seq}`, ...p };
            list().push(r);
            out.push(r);
          }
        }
        return { data: single ? out[0] : out, error: null };
      }
      const hit = list().filter((r) => filters.every((f) => f(r)));
      if (mode === "update") {
        for (const r of hit) Object.assign(r, payload);
        return { data: single ? (hit[0] ?? null) : hit, error: null };
      }
      if (mode === "delete") {
        tables[table] = list().filter((r) => !hit.includes(r));
        return { data: single ? (hit[0] ?? null) : hit, error: null };
      }
      let out = limitN != null ? hit.slice(0, limitN) : hit;
      if (rangeFrom != null && rangeTo != null) out = hit.slice(rangeFrom, rangeTo + 1);
      return { data: single ? (out[0] ?? null) : out, error: null };
    };

    const api: Record<string, unknown> = {
      select: () => api,
      insert: (p: Row | Row[]) => ((mode = "insert"), (payload = p), api),
      update: (p: Row) => ((mode = "update"), (payload = p), api),
      upsert: (p: Row | Row[], o?: { onConflict?: string }) => (
        (mode = "upsert"), (payload = p), (onConflict = o?.onConflict ?? "id"), api
      ),
      delete: () => ((mode = "delete"), api),
      eq: (c: string, v: unknown) => (filterText.push(`eq:${c}=${String(v)}`), filters.push((r) => String(r[c]) === String(v)), api),
      neq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) !== String(v)), api),
      in: (c: string, vs: unknown[]) => (filters.push((r) => vs.map(String).includes(String(r[c]))), api),
      is: (c: string, v: unknown) => (
        filterText.push(`is:${c}=${String(v)}`), filters.push((r) => (v === null ? r[c] == null : r[c] === v)), api
      ),
      not: (c: string, op: string, v: unknown) => (
        filters.push((r) => !(op === "is" && v === null ? r[c] == null : r[c] === v)), api
      ),
      order: () => api,
      limit: (n: number) => ((limitN = n), api),
      range: (a: number, b: number) => ((rangeFrom = a), (rangeTo = b), api),
      maybeSingle: () => run(true),
      single: () => run(true),
    };
    (api as { then?: unknown }).then = (res: (v: unknown) => void, rej?: (e: unknown) => void) =>
      run(false).then(res, rej);
    return api;
  }

  const sb = {
    from,
    rpc: async (fn: string, args: Row) => {
      rpcCalls.push({ fn, args });
      const r = opts.rpc?.(fn, args);
      return r ?? { data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } };
    },
  } as unknown as SupabaseClient;
  return { sb, tables, calls, rpcCalls };
}
