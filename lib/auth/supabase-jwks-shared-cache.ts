import { unstable_cache } from "next/cache";

/**
 * Supabase 로그인 토큰 서명 확인용 공개 키(JWKS) — 서버 공유 기억 (2026-12-05 · Owner 「승인, 진행」 2026-12-04).
 * 설계: docs/audit/supabase-request-surge-2026-12-04/request-overhead-shared-cache-design-2026-12-04.md §4-1 (로컬)
 * 계약: docs/auth-hard-lock.md Amendment 2026-12-05 — 키를 어디서 가져오는지만 바뀐다. 서명·만료·HS 대체 규칙은 라이브러리 그대로.
 *
 * 운영 근거(12-03~04 edge_logs): `GET /auth/v1/.well-known/jwks.json` 하루 2,135번. 라이브러리(`@supabase/auth-js`
 * `GoTrueClient.fetchJwk`)는 서버 한 대 메모리에 10분만 기억 → Vercel 이 서버를 새로 띄울 때마다 다시 받는다.
 *
 * 동작:
 * - `getClaims(token, { jwks })` 로 넘길 키를 돌려준다. 토큰의 `kid` 가 이 키 묶음에 없으면 라이브러리가
 *   지금처럼 직접 받아 온다(`fetchJwk` — 넘긴 묶음 → 자기 기억 → 네트워크). 키 교체(로테이션) 때 실패 없음.
 * - 공유 기억(Next Data Cache) 300초. Next 의 공유 기억은 만료 뒤에도 옛 값을 주며 뒤에서 새로 받는다(stale-while-revalidate)
 *   → 값에 받은 시각(`fetchedAt`)을 넣고, 받은 지 600초가 넘은 값은 쓰지 않는다(키 없이 = 라이브러리 기본).
 *   서버 한 대 메모리도 `fetchedAt` 기준 600초까지만 → 폐기된 키는 어떤 경우에도 최대 600초(라이브러리 10분과 같은 상한).
 * - 공유 기억이 실패하거나(요청 밖·캐시 없음·네트워크) 모양이 틀리면 `undefined` → 호출부는 지금처럼 키 없이 부른다.
 *   실패는 서버 한 대에 60초 기억해 요청마다 다시 시도하지 않는다.
 * - 공유 기억 키에 Supabase 주소를 넣는다(다른 프로젝트 값과 섞이지 않게).
 */

export type SupabaseJwk = { kty: "RSA" | "EC" | "oct"; key_ops: string[]; kid?: string; alg?: string; [k: string]: unknown };

export const SUPABASE_JWKS_SHARED_REVALIDATE_SEC = 300;
export const SUPABASE_JWKS_SHARED_TAG = "supabase-jwks";
/** 받은 지 이보다 오래된 키 묶음은 쓰지 않는다 (폐기 키 상한) */
export const SUPABASE_JWKS_MAX_AGE_MS = 600_000;
const FAILURE_MEMORY_MS = 60_000;

type SharedJwksValue = { fetchedAt: number; keys: SupabaseJwk[] };

let memory: SharedJwksValue | null = null;
let failedAt: number | null = null;
let inflight: Promise<SupabaseJwk[] | undefined> | null = null;

class SupabaseJwksReadError extends Error {}

/** 비대칭 공개 키만 — `kid`·`kty` 가 있는 키가 1개 이상일 때만 유효 */
export function parseSupabaseJwks(raw: unknown): SupabaseJwk[] | null {
  if (!raw || typeof raw !== "object") return null;
  const keys = (raw as { keys?: unknown }).keys;
  if (!Array.isArray(keys)) return null;
  const valid = keys.filter(
    (k): k is SupabaseJwk =>
      !!k &&
      typeof k === "object" &&
      typeof (k as { kid?: unknown }).kid === "string" &&
      ((k as { kty?: unknown }).kty === "EC" || (k as { kty?: unknown }).kty === "RSA")
  );
  return valid.length > 0 ? valid : null;
}

function readEnv(): { url: string; anonKey: string } | null {
  const url = String(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const anonKey = String(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

let sharedLoader: (() => Promise<SharedJwksValue>) | null = null;

function getSharedLoader(): () => Promise<SharedJwksValue> {
  if (!sharedLoader) {
    const env = readEnv();
    if (!env) throw new SupabaseJwksReadError("supabase_env_missing");
    sharedLoader = unstable_cache(
      async (): Promise<SharedJwksValue> => {
        const res = await fetch(`${env.url}/auth/v1/.well-known/jwks.json`, {
          headers: { apikey: env.anonKey },
          cache: "no-store",
        });
        if (!res.ok) throw new SupabaseJwksReadError(`jwks_http_${res.status}`);
        const keys = parseSupabaseJwks(await res.json());
        // 빈·틀린 값은 기억하지 않는다 (throw → unstable_cache 가 저장하지 않음)
        if (!keys) throw new SupabaseJwksReadError("jwks_invalid");
        return { fetchedAt: Date.now(), keys };
      },
      ["supabase-jwks-shared:v2", env.url],
      { revalidate: SUPABASE_JWKS_SHARED_REVALIDATE_SEC, tags: [SUPABASE_JWKS_SHARED_TAG] }
    );
  }
  return sharedLoader;
}

/** 공유 기억 키 — 실패하면 undefined (호출부는 키 없이 = 지금 동작) */
export async function getSupabaseJwksShared(nowMs: number = Date.now()): Promise<SupabaseJwk[] | undefined> {
  if (memory && nowMs - memory.fetchedAt < SUPABASE_JWKS_MAX_AGE_MS) return memory.keys;
  if (failedAt !== null && nowMs - failedAt < FAILURE_MEMORY_MS) return undefined;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const raw = (await getSharedLoader()()) as Partial<SharedJwksValue> | null;
      const keys = parseSupabaseJwks({ keys: raw?.keys });
      const fetchedAt = typeof raw?.fetchedAt === "number" ? raw.fetchedAt : NaN;
      // 받은 시각이 없거나 600초가 넘은 옛 값(공유 기억의 stale 응답) → 쓰지 않는다
      if (!keys || !Number.isFinite(fetchedAt) || Date.now() - fetchedAt >= SUPABASE_JWKS_MAX_AGE_MS) {
        failedAt = Date.now();
        return undefined;
      }
      memory = { fetchedAt, keys };
      failedAt = null;
      return keys;
    } catch {
      failedAt = Date.now();
      return undefined;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/**
 * `getClaims` 두 번째 인자 — 기존 옵션(allowExpired 등)에 공유 키를 더한다.
 * 키가 없으면 기존 옵션 그대로 돌려준다(라이브러리 기본 동작).
 */
export async function withSharedSupabaseJwks<T extends { allowExpired?: boolean }>(
  base?: T
): Promise<(T & { jwks?: { keys: SupabaseJwk[] } }) | T | undefined> {
  const keys = await getSupabaseJwksShared();
  if (!keys) return base;
  return { ...(base ?? ({} as T)), jwks: { keys } };
}

/**
 * 빌드 때 넣은 공개 키 묶음 (Auth Amendment 2026-12-05 (2) · 재감사 2026-12-05 D2).
 *
 * 운영 근거(12-05 01~19시 edge_logs): JWKS 1,046번 중 778번이 라이브러리 직접 받기, 모두 proxy 지역(싱가포르·서울·일본 등)
 * 주소. proxy 는 함수 지역(bom1)이 아닌 곳에서 돌아 Next 공유 기억이 없다(`unstable_cache` → incrementalCache 없음 예외).
 *
 * - `next.config.js` 가 운영 빌드 때 `scripts/build/supabase-jwks-build-pin.cjs` 로 받아 `process.env.SUPABASE_JWKS_BUILD_PIN`
 *   에 넣는다(빌드 때 글자 그대로 바뀜 — 이 이름을 다른 식으로 읽지 말 것).
 * - 받은 지 72시간이 넘었거나(배포가 없던 기간) 미래 시각·모양 틀림·빈 값이면 쓰지 않는다 → 지금 경로.
 * - proxy 전용 호출부 3곳만 쓴다(`withProxySupabaseJwks`). 라우트 핸들러는 지금처럼 공유 기억(600초 상한)만 쓴다
 *   → proxy 가 옛 키로 사용자를 알아봐도 실제 데이터는 라우트 핸들러가 새 키로 다시 확인한다.
 */
export const SUPABASE_JWKS_BUILD_PIN_MAX_AGE_MS = 72 * 60 * 60 * 1000;
const BUILD_PIN_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export function parseSupabaseJwksBuildPin(raw: unknown, nowMs: number): SupabaseJwk[] | undefined {
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object") return undefined;
  const pinnedAt = (parsed as { pinnedAt?: unknown }).pinnedAt;
  if (typeof pinnedAt !== "number" || !Number.isFinite(pinnedAt)) return undefined;
  if (pinnedAt - nowMs > BUILD_PIN_FUTURE_TOLERANCE_MS) return undefined;
  if (nowMs - pinnedAt >= SUPABASE_JWKS_BUILD_PIN_MAX_AGE_MS) return undefined;
  return parseSupabaseJwks({ keys: (parsed as { keys?: unknown }).keys }) ?? undefined;
}

/** 빌드 묶음 — `process.env.SUPABASE_JWKS_BUILD_PIN` 은 빌드 때 글자 그대로 바뀐다 */
export function readSupabaseJwksBuildPin(nowMs: number = Date.now()): SupabaseJwk[] | undefined {
  return parseSupabaseJwksBuildPin(process.env.SUPABASE_JWKS_BUILD_PIN, nowMs);
}

/**
 * proxy 전용 `getClaims` 두 번째 인자 — 빌드 묶음(72시간 안)이 있으면 그것을, 없으면 `withSharedSupabaseJwks` 와 같다.
 * 토큰의 `kid` 가 묶음에 없으면(키 교체) 라이브러리가 지금처럼 직접 받는다.
 */
export async function withProxySupabaseJwks<T extends { allowExpired?: boolean }>(
  base?: T
): Promise<(T & { jwks?: { keys: SupabaseJwk[] } }) | T | undefined> {
  const pinned = readSupabaseJwksBuildPin();
  if (pinned) return { ...(base ?? ({} as T)), jwks: { keys: pinned } };
  return withSharedSupabaseJwks(base);
}

/** 시험 전용 */
export function resetSupabaseJwksSharedCacheForTests(): void {
  memory = null;
  failedAt = null;
  inflight = null;
  sharedLoader = null;
}
