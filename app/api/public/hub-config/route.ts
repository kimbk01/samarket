import { NextResponse } from "next/server";
import { loadHubPublicConfig } from "@/lib/hub/load-hub-public-config.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 허브 첫 화면 자리용 공개 설정 묶음 (남은 위험 설계 판 2 §7-1-2) — 로그인 정보를 보지 않는 공용 응답.
 * 앱이 첫 그림 뒤 쉬는 시간·복귀 때 받는다(통화·메신저 방 경로 제외). 엣지 60초 공유 캐시.
 */
export async function GET() {
  const config = await loadHubPublicConfig();
  return NextResponse.json(
    { ok: true as const, config },
    { headers: { "Cache-Control": "public, max-age=0, s-maxage=60, stale-while-revalidate=60" } }
  );
}
