import { stringFromBase64URL } from "@supabase/ssr";

/**
 * 깨진 Supabase 로그인 쿠키를 서버 Supabase 클라이언트에 넘기지 않는다 (2026-12-03 · Auth HARD LOCK Amendment 2026-12-03).
 *
 * First Break (운영 Vercel 기록 11-28 15:40 PHT `/api/exchange-rates` · 12-03 01:04 PHT `/api/me/devices/register`):
 * 로그인 쿠키 `sb-<ref>-auth-token`(조각 `.0 .1 …`, `base64-` 인코딩)을 합친 글자가 JSON 이 아니면
 * `@supabase/auth-js` `getItemAsync` 가 글자를 문자열 그대로 돌려주고, 서버 클라이언트 초기화의 `_recoverAndRefresh` 가
 * `currentSession.user = …` 에서 TypeError — 오류 문구에 쿠키 글자 전체(접근 토큰·이메일·이름)가 들어가
 * 라이브러리가 `console.error(err)` 로 서버 기록에 남겼다. 같은 요청에서 세션이 지워져 가입 직후 로그아웃도 났다.
 *
 * 규칙: 라이브러리와 같은 순서로 조각을 합쳐(`key` 가 있으면 그것, 없으면 `.0`부터 빈 번호 전까지) `base64-` 를 풀고
 * JSON 으로 읽어 객체가 아니면 그 쿠키 묶음(본체·조각 전부)의 값을 비워 넘긴다 = 읽기는 로그인 안 된 요청과 같고,
 * 이름은 남아 새 세션을 쓸 때 라이브러리가 옛 조각을 지운다.
 * 객체이기만 하면 그대로 둔다(유효성·만료 판단은 라이브러리 몫 — 의미 변화 없음). PKCE `…-code-verifier` 는 건드리지 않는다.
 * 깨진 경우에는 값 없이 모양만 한 줄 남긴다(조각 수·길이·인코딩·실패 종류) — 쿠키가 깨지는 원인 특정용.
 */

type CookieLike = { name: string; value: string };

const AUTH_COOKIE_RE = /^(sb-[^.]+-auth-token)(?:\.(\d+))?$/;

export type CorruptSupabaseAuthCookie = {
  /** 본체 이름 (`sb-<ref>-auth-token`) */
  key: string;
  /** 값을 비우는 쿠키 이름 — 본체와 모든 조각 */
  names: string[];
  /** 값 없는 모양 정보 */
  shape: {
    chunkIndexes: number[];
    hasUnchunked: boolean;
    chunkLengths: number[];
    base64: boolean;
    reason: "json_parse_failed" | "not_object" | "base64_decode_failed";
    startsWithBrace: boolean;
  };
};

function combineLikeSupabase(key: string, byName: Map<string, string>): { value: string | null; used: number[] } {
  const direct = byName.get(key);
  if (direct) return { value: direct, used: [] };
  const parts: string[] = [];
  const used: number[] = [];
  for (let i = 0; ; i++) {
    const v = byName.get(`${key}.${i}`);
    if (!v) break;
    parts.push(v);
    used.push(i);
  }
  return { value: parts.length ? parts.join("") : null, used };
}

/** 깨진 로그인 쿠키 묶음 찾기 (값은 돌려주지 않는다) */
export function findCorruptSupabaseAuthCookies(cookies: readonly CookieLike[]): CorruptSupabaseAuthCookie[] {
  const byName = new Map<string, string>();
  const groups = new Map<string, { names: string[]; chunkIndexes: number[]; hasUnchunked: boolean }>();
  for (const c of cookies) {
    const m = AUTH_COOKIE_RE.exec(c.name);
    if (!m) continue;
    byName.set(c.name, c.value);
    const key = m[1]!;
    const g = groups.get(key) ?? { names: [], chunkIndexes: [], hasUnchunked: false };
    g.names.push(c.name);
    if (m[2] == null) g.hasUnchunked = true;
    else g.chunkIndexes.push(Number(m[2]));
    groups.set(key, g);
  }
  const out: CorruptSupabaseAuthCookie[] = [];
  for (const [key, g] of groups) {
    const { value } = combineLikeSupabase(key, byName);
    if (!value) continue; // 라이브러리도 세션 없음으로 본다 (조각 .0 없이 .1 만 등)
    const base64 = value.startsWith("base64-");
    let decoded = value;
    let reason: CorruptSupabaseAuthCookie["shape"]["reason"] | null = null;
    if (base64) {
      try {
        decoded = stringFromBase64URL(value.substring("base64-".length));
      } catch {
        reason = "base64_decode_failed";
      }
    }
    if (!reason) {
      try {
        const parsed: unknown = JSON.parse(decoded);
        if (typeof parsed !== "object" || parsed === null) reason = "not_object";
      } catch {
        reason = "json_parse_failed";
      }
    }
    if (!reason) continue;
    out.push({
      key,
      names: [...g.names].sort(),
      shape: {
        chunkIndexes: [...g.chunkIndexes].sort((a, b) => a - b),
        hasUnchunked: g.hasUnchunked,
        chunkLengths: [...g.chunkIndexes]
          .sort((a, b) => a - b)
          .map((i) => byName.get(`${key}.${i}`)?.length ?? 0),
        base64,
        reason,
        startsWithBrace: decoded.trimStart().startsWith("{"),
      },
    });
  }
  return out;
}

/**
 * 깨진 로그인 쿠키 묶음의 값을 비운 목록 (정상이면 같은 배열을 그대로 돌려준다).
 * 이름은 남긴다 — 라이브러리는 빈 값을 세션 없음으로 보면서도, 새 세션을 쓸 때 `getAll` 의 이름으로
 * 남은 옛 조각을 지운다(maxAge 0). 이름까지 빼면 새 로그인 뒤 옛 조각(.2 등)이 남아 다시 깨진다(재감사 2026-12-03).
 */
export function withoutCorruptSupabaseAuthCookies<T extends CookieLike>(
  cookies: T[],
  corrupt: readonly CorruptSupabaseAuthCookie[]
): T[] {
  if (corrupt.length === 0) return cookies;
  const blank = new Set(corrupt.flatMap((c) => c.names));
  return cookies.map((c) => (blank.has(c.name) ? { ...c, value: "" } : c));
}

/** 같은 모양은 1분에 한 번만 기록 (깨진 쿠키가 남아 있으면 요청마다 불린다) */
const WARN_WINDOW_MS = 60_000;
const WARN_MAX_KEYS = 200;
const warnedAt = new Map<string, number>();

/** 값 없는 진단 한 줄 */
export function logCorruptSupabaseAuthCookies(
  source: string,
  corrupt: readonly CorruptSupabaseAuthCookie[],
  meta?: { path?: string | null; app?: boolean | null }
): void {
  if (corrupt.length === 0) return;
  const sig = `${source}|${meta?.path ?? ""}|${corrupt.map((c) => `${c.key}:${c.shape.chunkLengths.join(",")}`).join(";")}`;
  const now = Date.now();
  const last = warnedAt.get(sig);
  if (last != null && now - last < WARN_WINDOW_MS) return;
  if (warnedAt.size >= WARN_MAX_KEYS) warnedAt.clear();
  warnedAt.set(sig, now);
  console.warn(
    "[auth-cookie-corrupt]",
    JSON.stringify({
      source,
      path: meta?.path ?? null,
      app: meta?.app ?? null,
      groups: corrupt.map((c) => ({ names: c.names.length, ...c.shape })),
    })
  );
}

/**
 * 서버 Supabase 클라이언트 `cookies.getAll` 에 넣는 공통 감싸기 — 깨진 로그인 쿠키 값을 비우고 진단을 남긴다.
 * 응답에서 쿠키를 지우지 않는다: 요청이 나간 뒤 브라우저가 새 정상 쿠키를 이미 썼을 수 있어(갱신 직후 경합),
 * 지우면 정상 세션까지 날려 가입 직후 로그아웃이 그대로 난다. 값을 비워 넘기면 라이브러리는 세션 없음으로 보고 읽기에서는 아무것도 쓰지 않는다.
 */
export function sanitizeSupabaseAuthCookiesForServer<T extends CookieLike>(
  cookies: T[],
  source: string,
  meta?: { path?: string | null; app?: boolean | null }
): T[] {
  const corrupt = findCorruptSupabaseAuthCookies(cookies);
  if (corrupt.length === 0) return cookies;
  logCorruptSupabaseAuthCookies(source, corrupt, {
    path: meta?.path ?? null,
    app: meta?.app ?? cookies.some((c) => c.name === "dibay_app"),
  });
  return withoutCorruptSupabaseAuthCookies(cookies, corrupt);
}
