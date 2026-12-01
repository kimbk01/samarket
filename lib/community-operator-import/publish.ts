/**
 * PUBLISH / UPDATE: quality gate → content policy → image ingest → one DB transaction
 * (`community_import_publish` RPC: post + images + provenance link + draft + inbox).
 * Never auto-invoked by collection; always an explicit operator action (single or bulk job).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { createHash } from "crypto";
import {
  COMMUNITY_PUBLIC_REGION_FALLBACK,
  resolveCommunityPublicRegionLabelForUser,
} from "@/lib/addresses/community-public-region-label";
import { sanitizeImportedContentBlocks } from "@/lib/community/imported-content-blocks";
import { loadCommunityImportPrincipalUserId } from "@/lib/community/community-import-principal";
import { getPhilifeNeighborhoodSectionSlugServer } from "@/lib/community-feed/philife-neighborhood-section";
import { resolveTopicMeta } from "@/lib/community-feed/queries";
import { removeCanonicalImageAsset } from "@/lib/media/canonical-image-upload.server";
import { deriveCommunityPostCategoryBucket } from "@/lib/neighborhood/derive-community-post-category-bucket";
import { summarizeCommunityPostContent } from "@/lib/philife/interleaved-body-markdown";
import { blocksToCommunityMarkdown, remapBlockImageUrls } from "./draft-apply";
import { ingestOperatorImageUrlList } from "./ingest-operator-images.server";
import { buildPublishContent } from "./publish-content";
import { mapPublishRpcError } from "./publish-errors";
import { assessArticleQuality } from "./quality";
import { type ImportRule, rulesFor } from "./rules";
import { loadManagedSource } from "./source-store";
import type { ContentPolicy, OperatorDraftEdit, OperatorNormalizedArticle } from "./types";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";

export type PublishMode = "create" | "update";

export type PublishInput = {
  article: OperatorNormalizedArticle;
  edit: OperatorDraftEdit;
  mode: PublishMode;
  adminUserId: string;
  /** Operator explicitly accepts a PARTIAL quality verdict. FAILED is never publishable. */
  acceptPartial?: boolean;
  rules: ImportRule[];
};

export type PublishResult =
  | {
      ok: true;
      postId: string;
      mode: PublishMode;
      policy: ContentPolicy;
      topicSlug: string;
      imageCount: number;
      warnings: string[];
    }
  | { ok: false; code: string; message: string; detail?: string };

/**
 * 실패 = 코드만(`message` 도 코드 — 언어 재감사 2026-11-27). 관리자 진단용 원문·근거는 `detail` 에만 둔다
 * (관리자 화면이 「키 문구 (detail)」로 보여 준다).
 */
const fail = (code: string, detail?: string): PublishResult =>
  detail ? { ok: false, code, message: code, detail } : { ok: false, code, message: code };

export function toIsoDisplayDate(edit: OperatorDraftEdit, article: OperatorNormalizedArticle): string | null {
  if (edit.dateMode === "publish") return null;
  const raw = String(edit.displayDate || "").trim();
  if (raw) {
    const m = raw.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
    if (m) {
      const iso = `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}T${(m[4] || "00").padStart(2, "0")}:${m[5] || "00"}:00+08:00`;
      const t = Date.parse(iso);
      if (!Number.isNaN(t)) return new Date(t).toISOString();
    }
  }
  const t = Date.parse(String(article.sourcePublishedDate || ""));
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

export async function publishImportedArticle(sb: SupabaseClient, input: PublishInput): Promise<PublishResult> {
  const { article, edit } = input;
  const warnings: string[] = [];

  const quality = assessArticleQuality(article);
  if (quality.verdict === "FAILED") return fail("quality_failed", `FAILED: ${quality.reasons.join(", ")}`);
  if (quality.verdict === "PARTIAL" && !input.acceptPartial) {
    return fail("quality_partial_needs_confirm", `PARTIAL: ${quality.reasons.join(", ")}`);
  }

  const source = await loadManagedSource(sb, article.sourceSite);
  if (!source) return fail("source_not_found");
  const board = source.boards.find((b) => b.boardId === article.sourceBoard);
  if (!board) return fail("board_not_found");

  const sectionSlug = await getPhilifeNeighborhoodSectionSlugServer(sb);
  let topicId = String(edit.topicId || "").trim();
  let topicSlug = String(edit.topicSlug || "").trim().toLowerCase();
  if (!topicId && board.defaultTopicId) {
    const { data: t } = await sb.from("community_topics").select("id, slug").eq("id", board.defaultTopicId).maybeSingle();
    if (t) {
      topicId = String((t as { id: string }).id);
      topicSlug = String((t as { slug: string }).slug);
    }
  }
  if (!topicId || !topicSlug) return fail("topic_required");
  const meta = await resolveTopicMeta(sectionSlug, topicSlug);
  if (!meta || meta.is_feed_sort || meta.id !== topicId) return fail("invalid_topic");

  const principalId = await loadCommunityImportPrincipalUserId(sb);
  if (!principalId) return fail("import_principal_missing");

  const { data: sec, error: se } = await sb
    .from("community_sections")
    .select("id, slug")
    .eq("slug", sectionSlug)
    .eq("is_active", true)
    .maybeSingle();
  if (se || !sec) return fail("section_missing");

  const content = buildPublishContent({
    article,
    edit: { ...edit, topicId, topicSlug },
    sourcePolicy: source.contentPolicy,
    sourceName: source.displayName,
    rules: rulesFor(input.rules, article.sourceSite, article.sourceBoard),
    rights: source.rights,
  });
  if (content.cappedByRights) warnings.push("policy_capped_by_rights");
  if (edit.showAttribution === false && content.attributionVisible) warnings.push("attribution_required");
  if (!content.title) return fail("empty_content", "title");

  // The same original collected through another board/key must never become a second post. The RPC
  // also checks the public 출처 URL, but that column is empty when the operator hides the 출처 block,
  // so provenance links (always written) are the authority here.
  if (input.mode === "create" && article.canonicalUrl) {
    const { data: other } = await sb
      .from("community_import_post_links")
      .select("post_id, source_site, source_board, source_article_key")
      .eq("canonical_url", article.canonicalUrl)
      .limit(5);
    const dup = (other ?? []).find((r) => {
      const x = r as { source_site: string; source_board: string; source_article_key: string };
      return !(x.source_site === article.sourceSite && x.source_board === article.sourceBoard && x.source_article_key === article.sourceArticleKey);
    }) as { post_id?: string } | undefined;
    if (dup?.post_id) {
      const { data: live } = await sb.from("community_posts").select("id").eq("id", dup.post_id).neq("status", "deleted").maybeSingle();
      if (live) return fail("published_under_other_key", `post ${dup.post_id}`);
    }
  }
  const showAttribution = content.attributionVisible;

  // Images become DIBAY-owned copies; a failed image is dropped, never hot-linked.
  const ingested = await ingestOperatorImageUrlList({
    sb,
    ownerUserId: principalId,
    urls: content.imageUrls,
    pageReferer: article.canonicalUrl,
  });
  for (const f of ingested.failures) warnings.push(`image_dropped: ${f.error}`);
  if (content.policy === "full" && content.imageUrls.length > 0 && ingested.mapped.length === 0) {
    return fail("image_ingest_failed");
  }
  const urlMap = new Map(ingested.mapped.map((m) => [m.sourceUrl, m]));
  const ingestedUrls = new Map(ingested.mapped.map((m) => [m.sourceUrl, m.publicUrl]));
  const blocks = remapBlockImageUrls(content.blocks, ingestedUrls).filter(
    (b) => b.type !== "image" || ingested.mapped.some((m) => m.publicUrl === b.url),
  );
  const imageRows = content.imageUrls
    .map((u) => urlMap.get(u))
    .filter((m): m is NonNullable<typeof m> => Boolean(m))
    .slice(0, 40)
    .map((m, i) => ({ image_url: m.publicUrl, storage_path: m.storagePath, sort_order: i }));

  const markdown = blocksToCommunityMarkdown(blocks);
  if (!markdown) return fail("empty_content", "body");
  // Detail structure: only DIBAY copies survive the sanitizer (a failed image is dropped, never hot-linked).
  const contentBlocks = content.richBlocks
    ? sanitizeImportedContentBlocks(
        content.richBlocks.map((b) => (b.t === "img" ? { ...b, url: ingestedUrls.get(b.url) ?? "" } : b)),
      )
    : null;

  /** NOT NULL 호환 기본값 — 화면은 `communityRegionLabelText` 가 화면 언어로 그린다 (재감사 2026-11-27) */
  let regionLabel = COMMUNITY_PUBLIC_REGION_FALLBACK;
  try {
    regionLabel = await resolveCommunityPublicRegionLabelForUser(sb, principalId);
  } catch {
    /* keep default */
  }

  const payload = {
    mode: input.mode,
    source_site: article.sourceSite,
    source_board: article.sourceBoard,
    source_article_key: article.sourceArticleKey,
    canonical_url: article.canonicalUrl,
    content_policy: content.policy,
    content_hash: createHash("sha1").update(`${content.title}\n${markdown}`).digest("hex"),
    actor_id: input.adminUserId,
    post: {
      user_id: principalId,
      section_id: (sec as { id: string }).id,
      section_slug: (sec as { slug: string }).slug,
      topic_id: meta.id,
      topic_slug: topicSlug,
      title: content.title,
      content: markdown,
      summary: summarizeCommunityPostContent(markdown),
      region_label: regionLabel,
      category: deriveCommunityPostCategoryBucket({ topicOrCategoryRaw: topicSlug }),
      display_author_name: String(edit.displayAuthor || article.author || "").trim() || content.attributionName,
      display_date: toIsoDisplayDate(edit, article),
      public_attribution_name: showAttribution ? content.attributionName : null,
      public_attribution_url: showAttribution ? content.attributionUrl : null,
      content_blocks: contentBlocks && contentBlocks.length ? contentBlocks : null,
    },
    image_rows: imageRows,
    draft: { original: article, edit: { ...edit, topicId: meta.id, topicSlug } },
  };

  // Update replaces the post's image rows: remember this post's current copies so the ones no longer
  // referenced can be removed after the transaction commits (no orphaned copies per update).
  let previousImagePaths: string[] = [];
  if (input.mode === "update") {
    const { data: link } = await sb
      .from("community_import_post_links")
      .select("post_id")
      .match({ source_site: article.sourceSite, source_board: article.sourceBoard, source_article_key: article.sourceArticleKey })
      .maybeSingle();
    const linkedPostId = (link as { post_id?: string } | null)?.post_id;
    if (linkedPostId) {
      const { data: prevRows } = await sb.from("community_post_images").select("storage_path").eq("post_id", linkedPostId);
      previousImagePaths = (prevRows ?? [])
        .map((r) => String((r as { storage_path?: string | null }).storage_path || ""))
        .filter((path) => path.includes("/community/import/"));
    }
  }

  const { data, error } = await sb.rpc("community_import_publish", { p: payload });
  if (error) {
    // Nothing was written by the RPC (single transaction): drop the copies made for this attempt.
    await Promise.all(
      ingested.mapped.map((m) =>
        removeCanonicalImageAsset({ sb, bucket: "post-images", originalPath: m.storagePath }).catch(() => undefined),
      ),
    );
    const m = mapPublishRpcError(error.message);
    return fail(m.code, m.code === "publish_failed" ? error.message : undefined);
  }
  const postId = String((data as { post_id?: string } | null)?.post_id || "");
  if (!postId) return fail("publish_readback_failed");
  const keep = new Set(imageRows.map((r) => r.storage_path));
  const stale = previousImagePaths.filter((path) => !keep.has(path));
  if (stale.length) {
    const removed = await Promise.all(
      stale.map((path) =>
        removeCanonicalImageAsset({ sb, bucket: "post-images", originalPath: path }).then(
          () => true,
          () => false,
        ),
      ),
    );
    if (removed.includes(false)) warnings.push(`old_image_cleanup_failed: ${removed.filter((x) => !x).length}`);
  }
  invalidateCommunityPostDetailSharedCache([postId]);
  return {
    ok: true,
    postId,
    mode: input.mode,
    policy: content.policy,
    topicSlug,
    imageCount: imageRows.length,
    warnings,
  };
}
