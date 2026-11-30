/**
 * 제재 시험용 가짜 Supabase 클라이언트 — 표 이름별 응답 함수 + rpc 응답 함수. 호출 기록을 남긴다.
 * 쿼리 사슬(select·eq·in·is·not·or·order·range·limit·insert·update)은 기록만 하고, 끝(await · maybeSingle · single)에서 응답한다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

export type FakeQuery = {
  table: string;
  op: "select" | "insert" | "update";
  filters: [string, string, unknown][];
  payload?: unknown;
  single: boolean;
};

export type FakeResult = { data: unknown; error: { message: string; code?: string } | null; count?: number | null };

export function createFakeSb(opts: {
  tables?: Record<string, (q: FakeQuery) => FakeResult>;
  rpc?: (fn: string, args: Record<string, unknown>) => FakeResult;
}) {
  const queries: FakeQuery[] = [];
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];

  const from = (table: string) => {
    const q: FakeQuery = { table, op: "select", filters: [], single: false };
    const run = (): FakeResult => {
      queries.push(q);
      const h = opts.tables?.[table];
      return h ? h(q) : { data: q.single ? null : [], error: null };
    };
    const chain: Record<string, unknown> = {};
    const add = (name: string) => (col: string, val?: unknown) => {
      q.filters.push([name, col, val]);
      return chain;
    };
    chain.select = () => chain;
    chain.eq = add("eq");
    chain.in = add("in");
    chain.is = add("is");
    chain.not = (col: string, _op: string, val: unknown) => {
      q.filters.push(["not", col, val]);
      return chain;
    };
    chain.or = (expr: string) => {
      q.filters.push(["or", expr, null]);
      return chain;
    };
    chain.ilike = add("ilike");
    chain.order = () => chain;
    chain.range = () => chain;
    chain.limit = () => chain;
    chain.insert = (payload: unknown) => {
      q.op = "insert";
      q.payload = payload;
      return chain;
    };
    chain.update = (payload: unknown) => {
      q.op = "update";
      q.payload = payload;
      return chain;
    };
    chain.upsert = chain.insert;
    chain.maybeSingle = async () => {
      q.single = true;
      return run();
    };
    chain.single = async () => {
      q.single = true;
      return run();
    };
    chain.then = (resolve: (v: FakeResult) => unknown, reject?: (e: unknown) => unknown) => {
      try {
        return Promise.resolve(run()).then(resolve, reject);
      } catch (e) {
        return reject ? reject(e) : Promise.reject(e);
      }
    };
    return chain;
  };

  const rpc = async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    return opts.rpc ? opts.rpc(fn, args) : { data: null, error: null };
  };

  const sb = { from, rpc } as unknown as SupabaseClient;
  return { sb, queries, rpcCalls };
}

export function filterValue(q: FakeQuery, op: string, col: string): unknown {
  return q.filters.find(([o, c]) => o === op && c === col)?.[2];
}
