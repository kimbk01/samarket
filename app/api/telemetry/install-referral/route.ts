import {
  INSTALL_REFERRAL_MAX_BODY_BYTES,
  sanitizeInstallReferralBody,
} from "@/lib/ads-measurement/install-referral-contract";
import { persistInstallReferral } from "@/lib/ads-measurement/install-referral-store.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 설치 출처 첫 실행 기록 (docs/audit/install-referral-first-open-design-2026-12-02.md).
 *
 * - 인증 0 — 로그인 전 첫 실행에 부른다 (proxy 회원 게이트 제외 경로 `/api/telemetry/`).
 * - 값 = 설치 키(앱이 만든 무작위) + 광고 캠페인 utm 4개 + 클릭 ID 유무. IP·User-Agent·쿠키는 저장하지 않는다.
 * - 응답은 항상 204 — 앱은 응답 본문을 보지 않고, 실패가 앱 동작에 영향을 주지 않는다.
 */

function noContent(): Response {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request): Promise<Response> {
  try {
    const declared = Number(req.headers.get("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > INSTALL_REFERRAL_MAX_BODY_BYTES) return noContent();
    const text = await req.text();
    if (!text || text.length > INSTALL_REFERRAL_MAX_BODY_BYTES) return noContent();
    const body = sanitizeInstallReferralBody(JSON.parse(text));
    if (!body) return noContent();
    // 남용 제한 키 — 첫 번째 전달 IP. 메모리 키로만 쓰고 저장·로그하지 않는다.
    const clientKey = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || null;
    await persistInstallReferral(body, Date.now(), clientKey);
  } catch {
    /* 잘못된 본문 — 기록하지 않음 */
  }
  return noContent();
}
