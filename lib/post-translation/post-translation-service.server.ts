import "server-only";

/**
 * 게시물 「번역 보기」 서버 처리 — 글 읽기(보는 자격은 상세 화면과 같은 함수) → 원문 지문 → 저장본 재사용 또는 번역·저장.
 * 라우트: `app/api/post-translations/route.ts`. 계약: `post-translation-contract.ts`.
 */
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getNeighborhoodPostDetail } from "@/lib/neighborhood/queries";
import { loadPostDetailShared } from "@/lib/posts/load-post-detail-shared";
import type { PostsReadClients } from "@/lib/supabase/resolve-posts-read-clients";
import {
  sanitizeMemberContentBlocks,
  type ImportedContentBlock,
} from "@/lib/community/imported-content-blocks";
import {
  POST_TRANSLATION_FORMAT_VERSION,
  POST_TRANSLATION_GLOBAL_DAILY_MODEL_CALLS,
  POST_TRANSLATION_MODEL,
  POST_TRANSLATION_USER_DAILY_MODEL_CALLS,
  type PostSourceLang,
  type PostTranslationDomain,
  type PostTranslationErrorCode,
  type PostTranslationPayload,
  type PostTranslationTargetLang,
} from "@/lib/post-translation/post-translation-contract";
import {
  detectPostSourceLanguage,
  postTranslationDetectionText,
  postTranslationSourceTitle,
} from "@/lib/post-translation/detect-post-source-language";
import {
  planPostTranslation,
  type PostTranslationPlan,
  type PostTranslationSource,
} from "@/lib/post-translation/post-translation-segments";
import {
  PostTranslationModelError,
  translatePostSegments,
} from "@/lib/post-translation/translate-segments.server";

export type LoadedPostForTranslation = {
  source: PostTranslationSource;
  sourceLang: PostSourceLang | null;
};

/** 상세 화면과 같은 읽기·보기 자격(공개 글 또는 본인 글, 차단 작성자 제외). 못 보면 null */
export async function loadPostForTranslation(
  domain: PostTranslationDomain,
  postId: string,
  viewerUserId: string,
  postsClients: PostsReadClients | null
): Promise<LoadedPostForTranslation | null> {
  let source: PostTranslationSource | null = null;
  if (domain === "community") {
    const post = await getNeighborhoodPostDetail(postId, {
      viewerUserId,
      skipViewerState: true,
    });
    if (post) {
      const blocks = post.content_blocks?.length
        ? sanitizeMemberContentBlocks(post.content_blocks)
        : [];
      source = {
        title: post.title ?? "",
        content: post.content ?? "",
        contentBlocks: blocks.length ? blocks : null,
      };
    }
  } else {
    if (!postsClients) return null;
    const post = await loadPostDetailShared(postsClients, postId, viewerUserId);
    // 중고차 거래 방향 머리말은 번역하지 않는다 — 상세 헤더가 빼고 뱃지로 그림(번역문에 방향 두 번 방지)
    if (post)
      source = {
        title: postTranslationSourceTitle(post.title),
        content: post.content ?? "",
        contentBlocks: null,
      };
  }
  if (!source) return null;
  return {
    source,
    sourceLang: detectPostSourceLanguage(
      postTranslationDetectionText(source.title, source.content)
    ),
  };
}

/** 원문 지문 — 원문·형식 버전·모델이 같을 때만 저장본을 재사용한다 */
export function postTranslationSourceHash(
  source: PostTranslationSource
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        v: POST_TRANSLATION_FORMAT_VERSION,
        m: POST_TRANSLATION_MODEL,
        title: source.title,
        content: source.contentBlocks ? null : source.content,
        blocks: source.contentBlocks ?? null,
      }),
      "utf8"
    )
    .digest("hex");
}

const TABLE = "post_translations";

function targetColumn(
  domain: PostTranslationDomain
): "community_post_id" | "trade_post_id" {
  return domain === "community" ? "community_post_id" : "trade_post_id";
}

type StoredRow = { source_hash: string; payload: unknown };

function parsePayload(raw: unknown): PostTranslationPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.title !== "string" || typeof r.content !== "string") return null;
  const blocks = Array.isArray(r.contentBlocks)
    ? sanitizeMemberContentBlocks(r.contentBlocks)
    : [];
  return {
    title: r.title,
    content: r.content,
    contentBlocks: blocks.length ? (blocks as ImportedContentBlock[]) : null,
  };
}

export type StoredTranslationLookup =
  | { ok: true; payload: PostTranslationPayload | null }
  | {
      ok: false;
      code: Extract<PostTranslationErrorCode, "translation_unavailable">;
    };

/** 같은 원문 지문의 저장본. 표가 없으면(운영 DB 적용 전) translation_unavailable */
export async function readStoredPostTranslation(
  sb: SupabaseClient,
  domain: PostTranslationDomain,
  postId: string,
  target: PostTranslationTargetLang,
  sourceHash: string
): Promise<StoredTranslationLookup> {
  const { data, error } = await sb
    .from(TABLE)
    .select("source_hash, payload")
    .eq(targetColumn(domain), postId)
    .eq("target_lang", target)
    .maybeSingle();
  if (error) return { ok: false, code: "translation_unavailable" };
  const row = data as StoredRow | null;
  if (!row || row.source_hash !== sourceHash)
    return { ok: true, payload: null };
  return { ok: true, payload: parsePayload(row.payload) };
}

export type FreshTranslationResult =
  | {
      ok: true;
      payload: PostTranslationPayload;
      fallbackCount: number;
      inputTokens: number;
      outputTokens: number;
    }
  | {
      ok: false;
      code: Extract<
        PostTranslationErrorCode,
        "translation_unavailable" | "translation_failed"
      >;
    };

/** 번역 서비스로 새로 번역 → 저장(같은 글·언어 행 덮어쓰기) */
/** 번역 계획 — 보낼 조각이 없으면 null (라우트가 하루 한도를 쓰기 전에 확인) */
export function planTranslationFor(
  loaded: LoadedPostForTranslation
): PostTranslationPlan | null {
  const plan = planPostTranslation(loaded.source);
  return plan.segments.length ? plan : null;
}

export async function translateAndStorePost(
  sb: SupabaseClient,
  domain: PostTranslationDomain,
  postId: string,
  target: PostTranslationTargetLang,
  loaded: LoadedPostForTranslation,
  plan: PostTranslationPlan,
  sourceHash: string
): Promise<FreshTranslationResult> {
  let result: Awaited<ReturnType<typeof translatePostSegments>>;
  try {
    result = await translatePostSegments(plan.segments, target);
  } catch (e) {
    const reason =
      e instanceof PostTranslationModelError ? e.reason : "api_error";
    console.warn("[post-translation] model failed", {
      domain,
      postId,
      target,
      reason,
    });
    return {
      ok: false,
      code:
        reason === "not_configured"
          ? "translation_unavailable"
          : "translation_failed",
    };
  }

  const built = plan.build(result.translations);
  if (built.fallbackCount > 0) {
    console.info("[post-translation] segments kept original", {
      domain,
      postId,
      target,
      count: built.fallbackCount,
    });
  }

  const { error } = await sb.from(TABLE).upsert(
    {
      [targetColumn(domain)]: postId,
      target_lang: target,
      source_lang: loaded.sourceLang ?? "other",
      source_hash: sourceHash,
      payload: built.payload,
      model: POST_TRANSLATION_MODEL,
      input_tokens: result.inputTokens,
      output_tokens: result.outputTokens,
      updated_at: new Date().toISOString(),
    },
    { onConflict: `${targetColumn(domain)},target_lang` }
  );
  if (error) {
    // 번역은 됐으니 이번 화면에는 보여 준다 — 다음 요청이 다시 번역하게 될 뿐
    console.warn("[post-translation] store failed", {
      domain,
      postId,
      target,
      code: error.code,
    });
  }
  return {
    ok: true,
    payload: built.payload,
    fallbackCount: built.fallbackCount,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
  };
}

// ── 유료 호출 기록·하루 한도 ────────────────────────────────────────────────

const CALLS_TABLE = "post_translation_calls";
const DAY_MS = 24 * 60 * 60 * 1000;

export type ReserveTranslationCallResult =
  | { ok: true; callId: string }
  | {
      ok: false;
      code: Extract<
        PostTranslationErrorCode,
        "daily_limit" | "translation_unavailable"
      >;
    };

/**
 * 번역 서비스를 부르기 직전 — 지난 24시간 호출 수(회원·전체)를 운영 DB 로 세고, 한도 안이면 1행을 먼저 넣는다.
 * 표가 없거나 읽기 실패면 translation_unavailable(번역 서비스 부르지 않음 — 세지 못하면 쓰지 않는다).
 */
export async function reserveTranslationCall(
  sb: SupabaseClient,
  input: {
    userId: string;
    domain: PostTranslationDomain;
    postId: string;
    target: PostTranslationTargetLang;
  }
): Promise<ReserveTranslationCallResult> {
  const since = new Date(Date.now() - DAY_MS).toISOString();
  const [mine, all] = await Promise.all([
    sb
      .from(CALLS_TABLE)
      .select("id", { count: "exact", head: true })
      .eq("user_id", input.userId)
      .gte("created_at", since),
    sb
      .from(CALLS_TABLE)
      .select("id", { count: "exact", head: true })
      .gte("created_at", since),
  ]);
  if (mine.error || all.error || mine.count == null || all.count == null) {
    return { ok: false, code: "translation_unavailable" };
  }
  if (
    mine.count >= POST_TRANSLATION_USER_DAILY_MODEL_CALLS ||
    all.count >= POST_TRANSLATION_GLOBAL_DAILY_MODEL_CALLS
  ) {
    return { ok: false, code: "daily_limit" };
  }
  const { data, error } = await sb
    .from(CALLS_TABLE)
    .insert({
      user_id: input.userId,
      domain: input.domain,
      post_id: input.postId,
      target_lang: input.target,
      status: "reserved",
      model: POST_TRANSLATION_MODEL,
    })
    .select("id")
    .single();
  const callId = (data as { id?: string } | null)?.id;
  if (error || !callId) return { ok: false, code: "translation_unavailable" };
  return { ok: true, callId };
}

/** 호출 결과·토큰 수 기록 — 실패해도 응답은 그대로(기록만 남기지 못함) */
export async function finishTranslationCall(
  sb: SupabaseClient,
  callId: string,
  result: { status: "ok" | "failed"; inputTokens: number; outputTokens: number }
): Promise<void> {
  const { error } = await sb
    .from(CALLS_TABLE)
    .update({
      status: result.status,
      input_tokens: result.inputTokens,
      output_tokens: result.outputTokens,
      finished_at: new Date().toISOString(),
    })
    .eq("id", callId);
  if (error)
    console.warn("[post-translation] call record update failed", {
      callId,
      code: error.code,
    });
}
