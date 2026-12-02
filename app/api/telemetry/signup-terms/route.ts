import {
  SIGNUP_TERMS_TELEMETRY_LOG_TAG,
  SIGNUP_TERMS_TELEMETRY_MAX_BODY_BYTES,
  sanitizeSignupTermsTelemetryEvent,
} from "@/lib/telemetry/signup-terms-telemetry-contract";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 가입 약관 화면 흐름 기록 (docs/audit/signup-terms-dropoff-audit-design-2026-12-02.md S1).
 *
 * - 인증 0 · DB 0 (proxy 회원 게이트 제외 경로 `/api/telemetry/`).
 * - 계약 필드만 정규화해 Vercel 로그 1줄 `[signup-terms] {...}`. 사용자 ID·IP·User-Agent·쿠키는 기록하지 않는다.
 * - 응답은 항상 204 — 송신 쪽(sendBeacon)은 응답을 보지 않고, 실패가 가입 동작에 영향을 주지 않는다.
 */

function noContent(): Response {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request): Promise<Response> {
  try {
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > SIGNUP_TERMS_TELEMETRY_MAX_BODY_BYTES) return noContent();
    const text = await req.text();
    if (!text || text.length > SIGNUP_TERMS_TELEMETRY_MAX_BODY_BYTES) return noContent();
    const event = sanitizeSignupTermsTelemetryEvent(JSON.parse(text));
    if (!event) return noContent();
    console.info(
      `${SIGNUP_TERMS_TELEMETRY_LOG_TAG} ${JSON.stringify({
        ...event,
        serverSha: (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7) || null,
      })}`
    );
  } catch {
    /* 잘못된 본문 — 기록하지 않음 */
  }
  return noContent();
}
