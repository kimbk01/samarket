import { NextRequest } from "next/server";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { jsonErrorWithRequest, jsonOkWithRequest, parseJsonBody } from "@/lib/http/api-route";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { isAppReviewToken, parseAppReviewClaimResult } from "@/lib/app-review/app-review-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 앱 스토어 리뷰 요청 선점 — 계정당 평생 1번 (설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §4-4).
 * 기기가 만든 토큰으로 DB 함수 `claim_app_review_prompt` 1번 호출(Supabase 1건). 앱은 result=claimed 일 때만 시스템 리뷰 창을 부른다.
 * 같은 토큰 재요청은 다시 claimed(응답 유실 뒤 재시도). 호출은 계정·기기당 드물다(결과마다 기기가 기다림을 기억 — 설계 §10-7).
 */
type Body = { platform?: unknown; token?: unknown };

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBody<Body>(req);
  if (!parsed.ok) return parsed.response;
  const platform = parsed.value?.platform === "android" || parsed.value?.platform === "ios" ? parsed.value.platform : null;
  if (!platform) return jsonErrorWithRequest(req, "invalid_platform", 400);
  const token = parsed.value?.token;
  if (!isAppReviewToken(token)) return jsonErrorWithRequest(req, "invalid_token", 400);

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return jsonErrorWithRequest(req, "service_unavailable", 503);

  const { data, error } = await sb.rpc("claim_app_review_prompt", { p_user_id: auth.userId, p_platform: platform, p_token: token });
  if (error) {
    console.error("[me/app-review/claim]", error.message);
    return jsonErrorWithRequest(req, "claim_failed", 500);
  }
  const row = (data ?? {}) as { result?: unknown; eligible_at?: unknown };
  const result = parseAppReviewClaimResult(row.result);
  if (!result) return jsonErrorWithRequest(req, "claim_failed", 500);
  return jsonOkWithRequest(req, {
    result,
    eligible_at: typeof row.eligible_at === "string" ? row.eligible_at : null,
  });
}
