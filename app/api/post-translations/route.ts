import { NextRequest, NextResponse } from "next/server";
import { getOptionalAuthenticatedUserId } from "@/lib/auth/api-session";
import { enforceRateLimit } from "@/lib/http/api-route";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { resolvePostsReadClients } from "@/lib/supabase/resolve-posts-read-clients";
import { isUuidString } from "@/lib/shared/uuid-string";
import {
  POST_TRANSLATION_USER_PER_MINUTE,
  isPostTranslationDomain,
  isPostTranslationTargetLang,
  type PostTranslationErrorCode,
  type PostTranslationResponse,
} from "@/lib/post-translation/post-translation-contract";
import {
  finishTranslationCall,
  loadPostForTranslation,
  planTranslationFor,
  reserveTranslationCall,
  postTranslationSourceHash,
  readStoredPostTranslation,
  translateAndStorePost,
} from "@/lib/post-translation/post-translation-service.server";
import { isPostTranslationConfigured } from "@/lib/post-translation/translate-segments.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** 긴 정보 공유 글(최대 약 1만 5천 자)도 묶음 병렬 번역으로 끝나도록 */
export const maxDuration = 60;

const STATUS: Record<PostTranslationErrorCode, number> = {
  invalid_request: 400,
  unauthorized: 401,
  post_not_found: 404,
  same_language: 409,
  nothing_to_translate: 409,
  rate_limited: 429,
  daily_limit: 429,
  translation_unavailable: 503,
  translation_not_configured: 503,
  translation_failed: 502,
};

function fail(code: PostTranslationErrorCode) {
  const body: PostTranslationResponse = { ok: false, code };
  return NextResponse.json(body, {
    status: STATUS[code],
    headers: { "Cache-Control": "no-store" },
  });
}

/**
 * POST /api/post-translations — 게시물 「번역 보기」 (정보 공유 글 · 마켓 글).
 * 본문: { domain: "community" | "trade", postId: uuid, targetLang: "ko" | "en" }
 * 순서: 로그인 → 1분 요청 한도 → 글 읽기(상세와 같은 보기 자격) → 원래 언어 = 목표 언어면 거절
 *      → 같은 원문 지문의 저장본이 있으면 바로 → 없으면 보낼 조각 확인 → 하루 한도(회원·전체, 운영 DB 호출 기록으로 셈)·호출 기록 → 번역·저장.
 * 응답 문구 없음 — 코드만(i18n SSOT §3-3).
 */
export async function POST(req: NextRequest) {
  const userId = await getOptionalAuthenticatedUserId();
  if (!userId) return fail("unauthorized");

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail("invalid_request");
  }
  const domain = body?.domain;
  const postId = typeof body?.postId === "string" ? body.postId.trim() : "";
  const targetLang = body?.targetLang;
  if (
    !isPostTranslationDomain(domain) ||
    !isUuidString(postId) ||
    !isPostTranslationTargetLang(targetLang)
  ) {
    return fail("invalid_request");
  }

  const minute = await enforceRateLimit({
    key: `post-translate:minute:${userId}`,
    limit: POST_TRANSLATION_USER_PER_MINUTE,
    windowMs: 60_000,
  });
  if (!minute.ok) return fail("rate_limited");

  if (!isPostTranslationConfigured()) return fail("translation_not_configured");
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return fail("translation_not_configured");

  const loaded = await loadPostForTranslation(
    domain,
    postId,
    userId,
    domain === "trade" ? resolvePostsReadClients(req) : null
  );
  if (!loaded) return fail("post_not_found");
  if (!loaded.sourceLang) return fail("nothing_to_translate");
  if (loaded.sourceLang === targetLang) return fail("same_language");

  const sourceHash = postTranslationSourceHash(loaded.source);
  const stored = await readStoredPostTranslation(
    sb,
    domain,
    postId,
    targetLang,
    sourceHash
  );
  if (!stored.ok) return fail(stored.code);
  if (stored.payload) {
    const res: PostTranslationResponse = {
      ok: true,
      sourceLang: loaded.sourceLang,
      targetLang,
      translation: stored.payload,
    };
    return NextResponse.json(res, {
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  // 보낼 조각이 없으면(고정 안내 줄·주소뿐) 하루 한도를 쓰지 않는다
  const plan = planTranslationFor(loaded);
  if (!plan) return fail("nothing_to_translate");

  // 유료 호출 — 지난 24시간 호출 수(회원·전체)를 운영 DB 로 세고 1행을 먼저 기록
  const reserved = await reserveTranslationCall(sb, {
    userId,
    domain,
    postId,
    target: targetLang,
  });
  if (!reserved.ok) return fail(reserved.code);

  // 예외가 나도 호출 기록은 반드시 마감한다(쓴 토큰 포함)
  let fresh: Awaited<ReturnType<typeof translateAndStorePost>> | null = null;
  try {
    fresh = await translateAndStorePost(
      sb,
      domain,
      postId,
      targetLang,
      loaded,
      plan,
      sourceHash
    );
  } finally {
    await finishTranslationCall(sb, reserved.callId, {
      status: fresh?.ok ? "ok" : "failed",
      inputTokens: fresh?.inputTokens ?? 0,
      outputTokens: fresh?.outputTokens ?? 0,
    });
  }
  if (!fresh.ok) return fail(fresh.code);

  console.info("[post-translation] translated", {
    domain,
    postId,
    targetLang,
    sourceLang: loaded.sourceLang,
    inputTokens: fresh.inputTokens,
    outputTokens: fresh.outputTokens,
    keptOriginal: fresh.fallbackCount,
  });
  const res: PostTranslationResponse = {
    ok: true,
    sourceLang: loaded.sourceLang,
    targetLang,
    translation: fresh.payload,
  };
  return NextResponse.json(res, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
