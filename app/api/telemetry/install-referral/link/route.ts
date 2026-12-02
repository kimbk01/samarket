import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { isInstallKey } from "@/lib/ads-measurement/install-referral-contract";
import { linkInstallReferral } from "@/lib/ads-measurement/install-referral-store.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 설치 출처 ↔ 로그인 회원 연결 (docs/audit/install-referral-first-open-design-2026-12-02.md §2-2).
 *
 * - 로그인 세션 필요. 약관 동의 전에도 연결한다 — Owner 결정 1 「허용」 2026-12-02
 *   (약관에서 멈춘 사람이 어느 광고에서 왔는지 측정). 회원 데이터를 만들거나 바꾸지 않는 측정 기록이라 `/api/telemetry/` 아래.
 * - 비어 있는 행만 채운다. 응답은 항상 204.
 */

function noContent(): Response {
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}

export async function POST(req: Request): Promise<Response> {
  try {
    const text = await req.text();
    if (!text || text.length > 256) return noContent();
    const raw = JSON.parse(text) as { install_key?: unknown } | null;
    const installKey = raw?.install_key;
    if (!isInstallKey(installKey)) return noContent();
    const auth = await requireAuthenticatedUserId();
    if (!auth.ok) return noContent();
    await linkInstallReferral(installKey, auth.userId);
  } catch {
    /* 잘못된 본문 — 기록하지 않음 */
  }
  return noContent();
}
