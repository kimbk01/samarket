import "server-only";
import { unstable_cache } from "next/cache";
import { MEMBER_IDENTITY_PROFILE_SELECT } from "@/lib/users/public-member-identity";

/**
 * 다른 회원 이름·사진(공개 신원) — 서버 공유 기억 (2026-12-05 · Owner 「승인, 진행」 2026-12-04).
 * 설계: docs/audit/supabase-request-surge-2026-12-04/request-overhead-shared-cache-design-2026-12-04.md §4-3 (로컬)
 *
 * 운영 근거(12-03~04): 다른 회원 이름·사진 조회 하루 약 4,600번 — 요청마다 DB 를 읽거나 서버 한 대에 5초만 기억했다.
 * Vercel 이 서버를 새로 띄울 때마다 기억이 사라진다.
 *
 * 계약:
 * - 회원 1명당 공유 기억 1칸(Next Data Cache) · 칸 = `MEMBER_IDENTITY_SHARED_COLUMNS`(id·nickname·dibay_id·avatar_url)
 *   · revalidate 60초 · 태그 `member-identity:<id>`.
 * - Next 공유 기억은 만료 뒤에도 옛 값을 먼저 주고 뒤에서 새로 받는다(stale-while-revalidate) → 값에 읽은 시각
 *   (`fetchedAt`)을 넣고 60초가 넘은 값은 쓰지 않고 DB 묶음으로 읽는다 → 늦게 보이는 상한은 실제로 60초.
 *   (삭제된 회원의 옛 칸도 60초 뒤에는 쓰지 않는다.)
 * - 돌려줄 때는 호출처가 요청한 칸만 남긴다.
 * - 없는 회원(행 없음)·DB 오류는 기억하지 않는다.
 * - 기억에 없는 회원이 1명이라도 있으면 DB 를 **한 번**(`.in`) 읽어 채운다 — 지금보다 DB 왕복이 늘지 않는다.
 * - 한 번에 50명 넘게 요청하면 넘는 몫은 기억하지 않고, 같은 DB 한 번(.in 전체)에 함께 읽는다.
 * - 공유 기억 자체가 실패(요청 밖·캐시 없음)하면 지금처럼 DB 한 번.
 * - 이름·사진·아이디를 바꾸는 저장 경로는 성공 뒤 `invalidateTradeSellerPublicSharedCache([userId])`
 *   (`lib/posts/post-detail-shared-cache.server.ts`) 를 부르고, 그 함수가 이 칸의 태그도 지운다(목록 시험으로 고정).
 *   그 밖의 경로로 바뀐 이름·사진은 다른 회원 화면에 최대 60초 늦게 보인다(Owner 승인 2026-12-04).
 * - 차단·탈퇴·상태 칸은 여기 없다 — 보여 줄지 판정은 호출처 코드 그대로.
 */

/** 공개 신원 4칸 — `MEMBER_IDENTITY_PROFILE_SELECT` 와 같다 (메신저 7칸 조회는 수신 전화 푸시에도 쓰여 통화 규정 대상 — 이번 범위 밖) */
export const MEMBER_IDENTITY_SHARED_COLUMNS = MEMBER_IDENTITY_PROFILE_SELECT;
export const MEMBER_IDENTITY_SHARED_REVALIDATE_SEC = 60;
export const MEMBER_IDENTITY_SHARED_MAX_IDS = 50;
const KEY_VERSION = "member-identity-shared:v3";
const MAX_AGE_MS = MEMBER_IDENTITY_SHARED_REVALIDATE_SEC * 1000;

const SHARED_COLUMN_LIST = MEMBER_IDENTITY_SHARED_COLUMNS.split(",").map((c) => c.trim());

export type MemberIdentitySharedRow = {
  id: string;
  nickname: string | null;
  dibay_id: string | null;
  avatar_url: string | null;
};

type ProfilesSelectClient = {
  from: (table: string) => {
    select: (cols: string) => {
      in: (col: string, values: string[]) => PromiseLike<{ data: unknown; error: unknown }>;
    };
  };
};

export function memberIdentitySharedTag(userId: string): string {
  return `member-identity:${userId.trim().toLowerCase()}`;
}

/** profiles.id 는 uuid — 기억 키·태그·결과 대조는 소문자로 맞춘다 */
function trimId(v: unknown): string {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

function supabaseUrlKey(): string {
  return String(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
}

function parseColumns(select: string): string[] | null {
  const cols = select.split(",").map((c) => c.trim()).filter(Boolean);
  if (!cols.length) return null;
  for (const c of cols) if (!SHARED_COLUMN_LIST.includes(c)) return null;
  return cols;
}

function project(row: MemberIdentitySharedRow, cols: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const c of cols) out[c] = (row as Record<string, unknown>)[c] ?? null;
  return out;
}

function toSharedRow(raw: unknown): MemberIdentitySharedRow | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = trimId(r.id);
  if (!id) return null;
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    id,
    nickname: s(r.nickname),
    dibay_id: s(r.dibay_id),
    avatar_url: s(r.avatar_url),
  };
}

class MemberIdentityNotCacheable extends Error {}

type SharedEntry = { fetchedAt: number; row: MemberIdentitySharedRow };

async function readBatchFromDb(
  sb: ProfilesSelectClient,
  ids: string[]
): Promise<{ rows: Map<string, MemberIdentitySharedRow>; error: unknown }> {
  const rows = new Map<string, MemberIdentitySharedRow>();
  if (!ids.length) return { rows, error: null };
  const { data, error } = await sb.from("profiles").select(MEMBER_IDENTITY_SHARED_COLUMNS).in("id", ids);
  if (error) return { rows, error };
  for (const raw of Array.isArray(data) ? data : []) {
    const row = toSharedRow(raw);
    if (row) rows.set(row.id, row);
  }
  return { rows, error: null };
}

/**
 * 공개 신원 행 — 공유 기억 우선. 결과 모양은 supabase `.select(cols).in("id", ids)` 와 같다(`{ data, error }`).
 * `select` 는 `MEMBER_IDENTITY_SHARED_COLUMNS` 의 부분집합만(아니면 지금처럼 DB 직접).
 */
export async function selectMemberIdentityProfilesShared(
  sb: unknown,
  userIds: readonly string[],
  select: string = MEMBER_IDENTITY_PROFILE_SELECT
): Promise<{ data: Record<string, unknown>[] | null; error: unknown }> {
  const client = sb as ProfilesSelectClient;
  const ids = [...new Set(userIds.map(trimId).filter(Boolean))];
  if (!ids.length) return { data: [], error: null };

  const cols = parseColumns(select);
  if (!cols) {
    const { data, error } = await client.from("profiles").select(select).in("id", ids);
    return { data: (Array.isArray(data) ? data : null) as Record<string, unknown>[] | null, error };
  }

  const cachedIds = ids.slice(0, MEMBER_IDENTITY_SHARED_MAX_IDS);
  const overflowIds = ids.slice(MEMBER_IDENTITY_SHARED_MAX_IDS);

  // DB 는 요청 하나에 최대 한 번 — 기억에 없는 회원이 있거나 50명을 넘으면 요청한 회원 전체를 .in 한 번으로 읽는다
  let batch: Promise<{ rows: Map<string, MemberIdentitySharedRow>; error: unknown }> | null = null;
  const loadBatch = () => (batch ??= readBatchFromDb(client, ids));

  const urlKey = supabaseUrlKey();
  const found = new Map<string, MemberIdentitySharedRow>();
  let sharedBroken = false;

  await Promise.all(
    cachedIds.map(async (id) => {
      try {
        const loader = unstable_cache(
          async (): Promise<SharedEntry> => {
            const { rows, error } = await loadBatch();
            if (error) throw new MemberIdentityNotCacheable("db_error");
            const row = rows.get(id);
            // 없는 회원은 기억하지 않는다 (throw → 저장 안 됨)
            if (!row) throw new MemberIdentityNotCacheable("not_found");
            return { fetchedAt: Date.now(), row };
          },
          [KEY_VERSION, urlKey, id],
          { revalidate: MEMBER_IDENTITY_SHARED_REVALIDATE_SEC, tags: [memberIdentitySharedTag(id)] }
        );
        const entry = (await loader()) as Partial<SharedEntry> | null;
        const fetchedAt = typeof entry?.fetchedAt === "number" ? entry.fetchedAt : NaN;
        // 60초 넘은 옛 값(stale 응답)은 쓰지 않는다 → 아래 DB 묶음
        if (!Number.isFinite(fetchedAt) || Date.now() - fetchedAt >= MAX_AGE_MS) return;
        const row = toSharedRow(entry?.row);
        if (row && row.id === id) found.set(id, row);
      } catch (e) {
        if (!(e instanceof MemberIdentityNotCacheable)) sharedBroken = true;
      }
    })
  );

  let error: unknown = null;
  if (sharedBroken || found.size < cachedIds.length || overflowIds.length > 0) {
    // 공유 기억 실패·없는 회원·옛 값·50명 초과 — 같은 묶음 결과(이미 읽었으면 재사용, 아니면 1회)
    const res = await loadBatch();
    if (res.error) error = res.error;
    for (const [id, row] of res.rows) if (!found.has(id)) found.set(id, row);
  }

  if (error && found.size === 0) return { data: null, error };
  const data: Record<string, unknown>[] = [];
  for (const id of ids) {
    const row = found.get(id);
    if (row) data.push(project(row, cols));
  }
  return { data, error };
}

/** 한 명 — supabase `.eq("id", id).maybeSingle()` 와 같은 모양 */
export async function selectMemberIdentityProfileShared(
  sb: unknown,
  userId: string,
  select: string = MEMBER_IDENTITY_PROFILE_SELECT
): Promise<{ data: Record<string, unknown> | null; error: unknown }> {
  const { data, error } = await selectMemberIdentityProfilesShared(sb, [userId], select);
  return { data: data?.[0] ?? null, error };
}
