import { sanitizeInstallFunnelStepBody } from "@/lib/ads-measurement/install-referral-contract";
import { recordInstallFunnelStep } from "@/lib/ads-measurement/install-referral-store.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 설치 1건 단위 「첫 화면 → 로그인」 단계 기록 (docs/marketing/install-funnel-measurement-design-2026-12-04.md M2).
 *
 * - 로그인 불필요(비회원 단계 측정). 설치 키·단계·이름표만 받는다 — IP·기기 정보 저장 안 함.
 * - 각 단계는 비어 있을 때만 채운다. 응답은 항상 204.
 */

function noContent(): Response {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request): Promise<Response> {
  try {
    const text = await req.text();
    if (!text || text.length > 256) return noContent();
    const body = sanitizeInstallFunnelStepBody(JSON.parse(text));
    if (!body) return noContent();
    // 남용 제한 키 — 첫 번째 전달 IP. 메모리 키로만 쓰고 저장·로그하지 않는다.
    const clientKey = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || null;
    await recordInstallFunnelStep(body, Date.now(), clientKey);
  } catch {
    /* 잘못된 본문 — 기록하지 않음 */
  }
  return noContent();
}
