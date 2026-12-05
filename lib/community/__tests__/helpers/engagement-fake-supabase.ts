/**
 * 라운지 공감·댓글 쓰기 시험용 메모리 Supabase — 호출 1번(= 운영 계수기 1번: REST 요청·RPC 1번)마다 센다.
 * DB 함수 `community_post_like_set`·`community_comment_guard` 는 마이그레이션
 * `supabase/migrations/20271206200000_community_engagement_single_call.sql` 과 같은 판정을 JS 로 흉내 낸다
 * (실제 SQL 은 로컬 Postgres 로 같은 경우를 따로 확인 — 보고서 참고). `rpcMissing` 이면 함수 없음(PGRST202).
 */
type Row = Record<string, unknown>;
export type EngagementDb = {
  community_posts: Row[];
  community_post_likes: Row[];
  user_social_relations: Row[];
  community_comments: Row[];
  [table: string]: Row[];
};

export type EngagementFakeState = {
  db: EngagementDb;
  /** 호출 기록 — `rest.<표>.<op>` · `rpc.<함수>` */
  calls: string[];
  rpcMissing: boolean;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let seq = 0;

function visible(row: Row): boolean {
  const s = String(row.status ?? "").trim().toLowerCase();
  if (s === "deleted" || s === "hidden") return false;
  if (s === "active") return true;
  if (s) return false;
  return row.is_deleted !== true && row.is_hidden !== true;
}

function gateFind(db: EngagementDb, raw: string): Row | null {
  if (!UUID_RE.test(raw)) return null;
  const ok = (r: Row) => r.is_hidden === false && r.status !== "deleted";
  return (
    db.community_posts.find((r) => r.id === raw && ok(r)) ??
    db.community_posts.find((r) => r.source_legacy_post_id === raw && ok(r)) ??
    null
  );
}

function activeBlock(r: Row): boolean {
  return r.relation_type === "blocked" && r.is_active !== false;
}

function likeSet(db: EngagementDb, args: Record<string, unknown>) {
  const user = String(args.p_user);
  const post = gateFind(db, String(args.p_post ?? "").trim());
  if (!post) return { ok: false, error_code: "post_not_found" };
  const author = post.user_id ? String(post.user_id) : "";
  if (!author) return { ok: false, error_code: "not_found", post_id: post.id };
  if (!visible(post) && author !== user) return { ok: false, error_code: "not_found", post_id: post.id };
  if (
    author !== user &&
    db.user_social_relations.some(
      (r) =>
        activeBlock(r) &&
        ((r.owner_user_id === user && r.target_user_id === author) || (r.owner_user_id === author && r.target_user_id === user))
    )
  ) {
    return { ok: false, error_code: "community_like_blocked_relation", post_id: post.id };
  }
  const exists = db.community_post_likes.some((l) => l.post_id === post.id && l.user_id === user);
  const liked = typeof args.p_liked === "boolean" ? args.p_liked : !exists;
  let likeId: string | null = null;
  if (liked === exists) {
    /* 변경 없음 */
  } else if (!liked) {
    db.community_post_likes = db.community_post_likes.filter((l) => !(l.post_id === post.id && l.user_id === user));
    post.like_count = Math.max(0, Number(post.like_count ?? 0) - 1);
  } else {
    if (args.p_allow_insert !== true) {
      return { ok: false, error_code: "registration_required", post_id: post.id, author_id: author };
    }
    likeId = `like-${++seq}`;
    db.community_post_likes.push({ id: likeId, post_id: post.id, user_id: user });
    post.like_count = Number(post.like_count ?? 0) + 1;
  }
  return {
    ok: true,
    post_id: post.id,
    author_id: author,
    liked,
    like_id: likeId,
    like_count: Number(post.like_count ?? 0) + Number(post.like_count_added ?? 0),
  };
}

function commentGuard(db: EngagementDb, args: Record<string, unknown>) {
  const user = String(args.p_user);
  const post = gateFind(db, String(args.p_post ?? "").trim());
  if (!post) return { found: false };
  const blocked = new Set<string>();
  for (const r of db.user_social_relations) {
    if (!activeBlock(r)) continue;
    if (r.owner_user_id === user) blocked.add(String(r.target_user_id));
    if (r.target_user_id === user) blocked.add(String(r.owner_user_id));
  }
  let latest: string | null = null;
  if (args.p_need_latest_comment === true) {
    const mine = db.community_comments.filter((c) => c.user_id === user).map((c) => String(c.created_at ?? ""));
    latest = mine.sort().reverse()[0] ?? null;
  }
  return {
    found: true,
    post: {
      id: post.id,
      user_id: post.user_id ?? null,
      is_deleted: post.is_deleted,
      status: post.status,
      is_hidden: post.is_hidden,
      is_question: post.is_question ?? false,
      topic_slug: post.topic_slug ?? null,
    },
    blocked_user_ids: [...blocked],
    latest_comment_at: latest,
  };
}

/** PostgREST 흉내 — 이 시험의 경로가 쓰는 연산만 (select/eq/neq/or/order/limit/maybeSingle/single/insert/delete) */
export function createEngagementFakeSupabase(state: EngagementFakeState, registered: () => boolean) {
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let op: "select" | "insert" | "delete" = "select";
    const pending: { insertRow: Row | null } = { insertRow: null };
    let orderDesc: string | null = null;
    let limit: number | null = null;
    const rows = () => (state.db[table] ?? []) as Row[];
    const exec = (single: "many" | "maybe" | "single") => {
      state.calls.push(`rest.${table}.${op}`);
      if (op === "insert" && pending.insertRow) {
        const row: Row = { id: `${table}-${++seq}`, created_at: new Date().toISOString(), ...pending.insertRow };
        if (
          table === "community_post_likes" &&
          rows().some((r) => r.post_id === row.post_id && r.user_id === row.user_id)
        ) {
          return { data: null, error: { code: "23505", message: "duplicate" } };
        }
        state.db[table] = [...rows(), row];
        if (table === "community_post_likes") {
          const p = state.db.community_posts.find((x) => x.id === row.post_id);
          if (p) p.like_count = Number(p.like_count ?? 0) + 1;
        }
        return { data: { id: row.id }, error: null };
      }
      let out = rows().filter((r) => filters.every((f) => f(r)));
      if (op === "delete") {
        state.db[table] = rows().filter((r) => !out.includes(r));
        if (table === "community_post_likes") {
          for (const r of out) {
            const p = state.db.community_posts.find((x) => x.id === r.post_id);
            if (p) p.like_count = Math.max(0, Number(p.like_count ?? 0) - 1);
          }
        }
        return { data: null, error: null };
      }
      if (orderDesc) {
        const k = orderDesc;
        out = [...out].sort((a, b) => (String(a[k]) < String(b[k]) ? 1 : -1));
      }
      if (limit != null) out = out.slice(0, limit);
      if (table === "community_posts") {
        out = out.map((r) => ({
          ...r,
          like_count: Number(r.like_count ?? 0) + Number(r.like_count_added ?? 0),
        }));
      }
      if (single === "many") return { data: out, error: null };
      if (out.length > 1) return { data: null, error: { message: "multiple rows" } };
      if (single === "single" && out.length === 0) return { data: null, error: { message: "no rows" } };
      return { data: out[0] ?? null, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      insert: (row: Row) => {
        op = "insert";
        pending.insertRow = row;
        return q;
      },
      delete: () => {
        op = "delete";
        return q;
      },
      eq: (c: string, v: unknown) => {
        if (UUID_RE.test(String(v)) || !["id", "source_legacy_post_id", "post_id"].includes(c)) {
          filters.push((r) => r[c] === v);
        } else {
          filters.push(() => false);
        }
        return q;
      },
      neq: (c: string, v: unknown) => {
        filters.push((r) => r[c] != null && r[c] !== v);
        return q;
      },
      /** 차단 조회의 or() — 시험 데이터는 관련 행만 두므로 조건 없이 통과 */
      or: () => q,
      order: (c: string, o?: { ascending?: boolean }) => {
        if (o?.ascending === false) orderDesc = c;
        return q;
      },
      limit: (n: number) => {
        limit = n;
        return q;
      },
      maybeSingle: async () => exec("maybe"),
      single: async () => exec("single"),
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
        Promise.resolve(exec("many")).then(res, rej),
    };
    return q;
  };
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    state.calls.push(`rpc.${fn}`);
    if (fn === "member_write_gate_snapshot") {
      return { data: { registered: registered() }, error: null };
    }
    if (state.rpcMissing && (fn === "community_post_like_set" || fn === "community_comment_guard")) {
      return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } };
    }
    if (fn === "community_post_like_set") return { data: likeSet(state.db, args), error: null };
    if (fn === "community_comment_guard") return { data: commentGuard(state.db, args), error: null };
    return { data: null, error: { message: `unknown rpc ${fn}` } };
  };
  return { from, rpc };
}
