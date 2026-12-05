import { NextRequest } from "next/server";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { jsonErrorWithRequest, jsonOkWithRequest, parseJsonBody } from "@/lib/http/api-route";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { isAppReviewToken, parseAppReviewReleaseResult } from "@/lib/app-review/app-review-policy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 앱 스토어 리뷰 요청 되돌림 — 폰이 창을 띄우지 않았다고 확인됐을 때만 앱이 부른다
 * (설계 `docs/audit/app-store-review-prompt-design-2026-12-05.md` §10-7).
 * DB 함수 `release_app_review_prompt(p_token)` 1번 호출(Supabase 1건). 그 토큰으로 선점한 기록만 비운다 —
 * 토큰은 그 기기만 아는 무작위 값이라, 폰에서 계정이 바뀐 뒤에도 지금 로그인 계정으로 되돌릴 수 있다(다른 계정 기록은 건드리지 않음).
 */
type Body = { token?: unknown };

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBody<Body>(req);
  if (!parsed.ok) return parsed.response;
  const token = parsed.value?.token;
  if (!isAppReviewToken(token)) return jsonErrorWithRequest(req, "invalid_token", 400);

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return jsonErrorWithRequest(req, "service_unavailable", 503);

  const { data, error } = await sb.rpc("release_app_review_prompt", { p_token: token });
  if (error) {
    console.error("[me/app-review/release]", error.message);
    return jsonErrorWithRequest(req, "release_failed", 500);
  }
  const row = (data ?? {}) as { result?: unknown };
  const result = parseAppReviewReleaseResult(row.result);
  if (!result) return jsonErrorWithRequest(req, "release_failed", 500);
  return jsonOkWithRequest(req, { result });
}
