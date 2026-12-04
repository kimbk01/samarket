/**
 * 재감사 v2 §5-5 — 요청당 DB 호출 수·응답 동일 시험용 가짜 Supabase.
 * PostgREST 거름(eq·neq·is·in·not.in·not.is·ilike·not.ilike·gte·lt·or(…and(…)…))을 메모리 표에 그대로 적용하고,
 * select 의 `count: "exact"`·`head`·order·range·limit 를 흉내 낸다. 모든 `from`·`rpc` 호출을 센다.
 */
export type MemRow = Record<string, unknown>;
export type MemCall = { kind: "from" | "rpc" | "auth"; name: string; ops: Array<[string, unknown[]]> };

type Pred = (row: MemRow) => boolean | null;

function likeToRegex(pattern: string): RegExp {
  let out = "";
  let escaped = false;
  for (const ch of pattern) {
    if (escaped) {
      out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === "%") out += ".*";
    else if (ch === "_") out += ".";
    else out += ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`, "is");
}

/** SQL 3값 논리: null = 알 수 없음 */
/** `a->>b` = JSON 칸 a 의 키 b (문자열) */
function readCol(row: MemRow, col: string): unknown {
  const i = col.indexOf("->>");
  if (i < 0) return row[col];
  const obj = row[col.slice(0, i)];
  if (!obj || typeof obj !== "object") return null;
  const v = (obj as Record<string, unknown>)[col.slice(i + 3)];
  return v === undefined || v === null ? null : typeof v === "string" ? v : JSON.stringify(v);
}

function cmp(row: MemRow, col: string, op: string, raw: string): boolean | null {
  const v = readCol(row, col);
  if (op === "is") {
    if (raw === "null") return v === null || v === undefined;
    if (raw === "true") return v === true;
    if (raw === "false") return v === false;
  }
  if (v === null || v === undefined) return null;
  const s = typeof v === "string" ? v : String(v);
  const unq = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
  if (op === "eq") return typeof v === "boolean" ? String(v) === unq : s === unq;
  if (op === "neq") return typeof v === "boolean" ? String(v) !== unq : s !== unq;
  if (op === "ilike") return likeToRegex(unq).test(s);
  if (op === "in") {
    const list = splitTop(unq.replace(/^\(/, "").replace(/\)$/, "")).map((x) => {
      const t = x.trim();
      return t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t;
    });
    return list.includes(s);
  }
  if (op === "gte") return s >= unq;
  if (op === "gt") return s > unq;
  if (op === "lt") return s < unq;
  throw new Error(`unsupported op ${op}`);
}

function not3(v: boolean | null): boolean | null {
  return v === null ? null : !v;
}
function and3(vs: Array<boolean | null>): boolean | null {
  if (vs.some((v) => v === false)) return false;
  if (vs.some((v) => v === null)) return null;
  return true;
}
function or3(vs: Array<boolean | null>): boolean | null {
  if (vs.some((v) => v === true)) return true;
  if (vs.some((v) => v === null)) return null;
  return false;
}

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = false;
  let cur = "";
  for (const ch of s) {
    if (ch === '"') quote = !quote;
    if (!quote && ch === "(") depth += 1;
    if (!quote && ch === ")") depth -= 1;
    if (!quote && depth === 0 && ch === ",") {
      out.push(cur);
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function parseItem(item: string): Pred {
  const t = item.trim();
  const m = /^(and|or|not\.and|not\.or)\(([\s\S]*)\)$/.exec(t);
  if (m) {
    const kids = splitTop(m[2]).map(parseItem);
    const combine = m[1].endsWith("and") ? and3 : or3;
    const neg = m[1].startsWith("not.");
    return (row) => {
      const v = combine(kids.map((k) => k(row)));
      return neg ? not3(v) : v;
    };
  }
  const firstDot = t.indexOf(".");
  const col = t.slice(0, firstDot);
  let rest = t.slice(firstDot + 1);
  let neg = false;
  if (rest.startsWith("not.")) {
    neg = true;
    rest = rest.slice(4);
  }
  const dot = rest.indexOf(".");
  const op = rest.slice(0, dot);
  const val = rest.slice(dot + 1);
  return (row) => {
    const v = cmp(row, col, op, val);
    return neg ? not3(v) : v;
  };
}

export function postgrestOrPredicate(expr: string): Pred {
  const kids = splitTop(expr).map(parseItem);
  return (row) => or3(kids.map((k) => k(row)));
}

export function makeMemorySupabase(opts: {
  tables: Record<string, MemRow[]>;
  rpc?: Record<
    string,
    (args: Record<string, unknown>) =>
      | { data: unknown; error: { message: string } | null }
      | Promise<{ data: unknown; error: { message: string } | null }>
  >;
  authUsers?: Record<string, MemRow>;
}) {
  const calls: MemCall[] = [];

  function evaluate(call: MemCall): { rows: MemRow[]; count: number } {
    let rows = [...(opts.tables[call.name] ?? [])];
    const filters: Pred[] = [];
    let order: { col: string; asc: boolean; nullsFirst: boolean } | null = null;
    let range: [number, number] | null = null;
    let limit: number | null = null;
    for (const [op, args] of call.ops) {
      const col = String(args[0]);
      if (op === "eq") filters.push((r) => cmp(r, col, "eq", String(args[1])));
      else if (op === "neq") filters.push((r) => cmp(r, col, "neq", String(args[1])));
      else if (op === "is") filters.push((r) => cmp(r, col, "is", String(args[1])));
      else if (op === "in") {
        const list = (args[1] as unknown[]).map(String);
        filters.push((r) => {
          const v = readCol(r, col);
          return v == null ? null : list.includes(String(v));
        });
      } else if (op === "ilike") filters.push((r) => cmp(r, col, "ilike", String(args[1])));
      else if (op === "gte") filters.push((r) => cmp(r, col, "gte", String(args[1])));
      else if (op === "gt") filters.push((r) => cmp(r, col, "gt", String(args[1])));
      else if (op === "lt") filters.push((r) => cmp(r, col, "lt", String(args[1])));
      else if (op === "not") filters.push((r) => not3(cmp(r, col, String(args[1]), String(args[2]))));
      else if (op === "or") filters.push(postgrestOrPredicate(String(args[0])));
      else if (op === "order") {
        const o = (args[1] ?? {}) as { ascending?: boolean; nullsFirst?: boolean };
        order = { col, asc: o.ascending !== false, nullsFirst: o.nullsFirst === true };
      } else if (op === "range") range = [Number(args[0]), Number(args[1])];
      else if (op === "limit") limit = Number(args[0]);
    }
    rows = rows.filter((r) => filters.every((f) => f(r) === true));
    if (order) {
      const { col, asc, nullsFirst } = order;
      rows.sort((a, b) => {
        const av = a[col];
        const bv = b[col];
        if (av == null && bv == null) return 0;
        if (av == null) return nullsFirst ? -1 : 1;
        if (bv == null) return nullsFirst ? 1 : -1;
        const c = String(av) < String(bv) ? -1 : String(av) > String(bv) ? 1 : 0;
        return asc ? c : -c;
      });
    }
    const count = rows.length;
    if (range) rows = rows.slice(range[0], range[1] + 1);
    if (limit != null) rows = rows.slice(0, limit);
    return { rows, count };
  }

  const sb = {
    from(table: string) {
      const call: MemCall = { kind: "from", name: table, ops: [] };
      calls.push(call);
      let head = false;
      const builder: Record<string, unknown> = new Proxy(
        {},
        {
          get(_t, prop) {
            if (prop === "then") {
              return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
                const { rows, count } = evaluate(call);
                return Promise.resolve({ data: head ? null : rows, error: null, count }).then(resolve, reject);
              };
            }
            if (prop === "maybeSingle" || prop === "single") {
              return () => Promise.resolve({ data: evaluate(call).rows[0] ?? null, error: null });
            }
            return (...args: unknown[]) => {
              if (prop === "select") {
                const o = (args[1] ?? {}) as { head?: boolean };
                head = o.head === true;
              }
              call.ops.push([String(prop), args]);
              return builder;
            };
          },
        }
      );
      return builder;
    },
    rpc(name: string, args: Record<string, unknown> = {}) {
      calls.push({ kind: "rpc", name, ops: [["args", [args]]] });
      const h = opts.rpc?.[name];
      return Promise.resolve(h ? h(args) : { data: null, error: { message: `no rpc ${name}` } });
    },
    auth: {
      admin: {
        getUserById(id: string) {
          calls.push({ kind: "auth", name: "getUserById", ops: [["id", [id]]] });
          const u = opts.authUsers?.[id] ?? null;
          return Promise.resolve({ data: { user: u }, error: null });
        },
      },
    },
  };
  return { sb, calls };
}
