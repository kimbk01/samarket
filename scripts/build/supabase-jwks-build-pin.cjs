/**
 * 빌드 때 Supabase 로그인 공개 키(JWKS)를 받아 proxy 번들에 넣을 문자열을 만든다 (2026-12-05 · 재감사 D2 · Auth Amendment 2026-12-05 (2)).
 *
 * 왜: proxy 는 함수 지역(bom1)이 아니라 사용자 가까운 지역에서 돌아 Next 공유 기억(unstable_cache)이 없다
 * → 새 proxy 서버마다 라이브러리가 JWKS 를 직접 받는다(12-05 01~19시 778건, 싱가포르·서울·일본 주소).
 *
 * 규칙:
 * - 비대칭 공개 키(EC·RSA, kid 있음)만 넣는다. 받기 실패·시간 초과·빈 값이면 "" → 런타임은 지금 경로 그대로.
 * - 받은 시각(pinnedAt)을 함께 넣는다 — 런타임은 72시간이 지난 묶음을 쓰지 않는다.
 * - 빌드를 실패시키지 않는다(공개 키는 성능 최적화일 뿐, 없으면 라이브러리가 받는다).
 */

const SUPABASE_JWKS_BUILD_PIN_TIMEOUT_MS = 5000;

function pickAsymmetricKeys(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.keys)) return [];
  return raw.keys.filter(
    (k) =>
      k &&
      typeof k === "object" &&
      typeof k.kid === "string" &&
      k.kid.length > 0 &&
      (k.kty === "EC" || k.kty === "RSA")
  );
}

/**
 * @param {{ NEXT_PUBLIC_SUPABASE_URL?: string, NEXT_PUBLIC_SUPABASE_ANON_KEY?: string }} env
 * @param {typeof fetch} [fetchImpl]
 * @param {number} [nowMs]
 * @returns {Promise<string>} JSON 문자열 `{"pinnedAt":…,"keys":[…]}` 또는 ""
 */
async function resolveSupabaseJwksBuildPin(env, fetchImpl, nowMs) {
  const url = String((env && env.NEXT_PUBLIC_SUPABASE_URL) || "").trim().replace(/\/+$/, "");
  const anonKey = String((env && env.NEXT_PUBLIC_SUPABASE_ANON_KEY) || "").trim();
  const doFetch = fetchImpl || globalThis.fetch;
  if (!url || !anonKey || typeof doFetch !== "function") return "";
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), SUPABASE_JWKS_BUILD_PIN_TIMEOUT_MS) : null;
  try {
    const res = await doFetch(`${url}/auth/v1/.well-known/jwks.json`, {
      headers: { apikey: anonKey },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res || !res.ok) return "";
    const keys = pickAsymmetricKeys(await res.json());
    if (keys.length === 0) return "";
    return JSON.stringify({ pinnedAt: typeof nowMs === "number" ? nowMs : Date.now(), keys });
  } catch {
    return "";
  } finally {
    if (timer) clearTimeout(timer);
  }
}

module.exports = { resolveSupabaseJwksBuildPin, SUPABASE_JWKS_BUILD_PIN_TIMEOUT_MS };
