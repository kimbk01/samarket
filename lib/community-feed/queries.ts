import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { fetchNicknamesForUserIds } from "@/lib/chats/resolve-author-nickname";
import { resolveCommunityAuthorForFeedRow } from "@/lib/community/resolve-community-author";
import { normalizeCommunityPostOriginKind } from "@/lib/community/community-post-origin";
import type {
  CommunityCommentDTO,
  CommunityFeedPostDTO,
  CommunityPostDetailDTO,
  CommunitySectionAdminRow,
  CommunitySectionDTO,
  CommunityTopicDTO,
} from "./types";
import { normalizeSectionSlug, type CommunityFeedSortMode } from "./constants";
import { getPhilifeNeighborhoodSectionSlugServer } from "@/lib/community-feed/philife-neighborhood-section";
import { fetchLikedCommentIdsSetForUser } from "@/lib/community/comment-likes.query";
import { fetchBlockDirectionsForViewerSb } from "@/lib/social/user-block-ssot";
import { countPublicComments, selectCommentDisplayRows } from "@/lib/community-feed/comment-display";
import {
  resolvePublicMemberIdentity,
  type MemberIdentityProfileFields,
} from "@/lib/users/public-member-identity";
import { rankByRecommended } from "./feed-ranking";
import { isMissingDbColumnError } from "./supabase-column-error";
import { normalizeCommunityFeedListSkin } from "./topic-feed-skin";
import { parsePostgresBool } from "./parse-postgres-bool";
import { parseCommunityTopicFeedSortMode } from "./feed-sort-mode";
import { summarizeCommunityPostContent } from "@/lib/philife/interleaved-body-markdown";
import { communityPostPublicRegionLabel, communityPostRegionLguIdOf } from "@/lib/community/community-post-public-region";
import { communityPostPublicPublishedAt } from "@/lib/community/community-publication-time";
import { selectMemberIdentityProfilesShared } from "@/lib/users/public-member-identity-shared-cache.server";

const COMMUNITY_ORIGIN_SELECT =
  "origin_kind, display_author_name, display_author_avatar_url";

function memberAuthorNameFallback(uid: string): string {
  /** 작성자 id 가 없으면 빈 값 — 화면이 「익명」 키로 그린다 (재감사 2026-11-27) */
  return uid ? uid.slice(0, 8) : "";
}

function mapCommunityPostAuthorFields(
  row: Record<string, unknown>,
  nickMap: Map<string, string>
): Pick<CommunityFeedPostDTO, "author_name" | "origin_kind"> & {
  author_id: string;
  author_avatar_url?: string | null;
} {
  const uid = String(row.user_id ?? "");
  const author = resolveCommunityAuthorForFeedRow(
    {
      origin_kind: row.origin_kind,
      user_id: uid,
      display_author_name: row.display_author_name,
      display_author_avatar_url: row.display_author_avatar_url,
      profile_display_name: nickMap.get(uid) ?? null,
      profile_avatar_url: null,
    },
    memberAuthorNameFallback
  );
  return {
    author_id: author.owner_user_id,
    author_name: author.display_name,
    author_avatar_url: author.avatar_url,
    origin_kind: author.origin_kind,
  };
}

/** `community_topics` 행 → DTO (RPC·리스트 조회 공통) */
export function mapCommunityTopicRowsToDto(rows: Record<string, unknown>[]): CommunityTopicDTO[] {
  return rows.map((row) => ({
    id: String(row.id),
    section_id: String(row.section_id ?? ""),
    name: String(row.name ?? ""),
    name_en: row.name_en != null && String(row.name_en).trim() ? String(row.name_en) : null,
    slug: String(row.slug ?? ""),
    color: row.color != null ? String(row.color) : null,
    icon: row.icon != null ? String(row.icon) : null,
    sort_order: Number(row.sort_order ?? 0),
    is_visible: parsePostgresBool(row.is_visible, false),
    is_feed_sort: parsePostgresBool(row.is_feed_sort, false),
    allow_question: parsePostgresBool(row.allow_question, false),
    feed_sort_mode: parseCommunityTopicFeedSortMode(row.feed_sort_mode),
    feed_list_skin: normalizeCommunityFeedListSkin(row.feed_list_skin),
  }));
}

type Sb = ReturnType<typeof getSupabaseServer>;

export { normalizeSectionSlug } from "./constants";

/** `loadPhilifeDefaultSectionTopics` 진단용 — `listTopicsForSectionSlug` 가 선택적으로 채움 */
export type PhilifeTopicsListQueryTimings = {
  topics_topics_query_ms: number;
  topics_topics_fallback_ms: number;
  communityTopicsQueryRounds: number;
};

export async function listCommunitySections(): Promise<CommunitySectionDTO[]> {
  try {
    const sb = getSupabaseServer();
    const { data, error } = await sb
      .from("community_sections")
      .select("id, name, slug, sort_order")
      .eq("is_active", true)
      .order("sort_order", { ascending: true });
    if (error || !data?.length) return [];
    return data as CommunitySectionDTO[];
  } catch {
    return [];
  }
}

/** 관리자: 비활성 포함 전체 섹션 */
export async function listAllCommunitySectionsForAdmin(): Promise<CommunitySectionAdminRow[]> {
  return (await loadAllCommunitySectionsForAdmin()).rows;
}

/** 관리자 화면용 — 조회 실패(`error`)를 「섹션 없음」과 구분한다. */
export async function loadAllCommunitySectionsForAdmin(): Promise<{
  rows: CommunitySectionAdminRow[];
  error: string | null;
}> {
  try {
    const sb = getSupabaseServer();
    const { data, error } = await sb
      .from("community_sections")
      .select("id, name, slug, sort_order, is_active, updated_at")
      .order("sort_order", { ascending: true });
    if (error) return { rows: [], error: "load_failed" };
    return { rows: (data ?? []) as CommunitySectionAdminRow[], error: null };
  } catch {
    return { rows: [], error: "load_failed" };
  }
}

export async function listTopicsForSectionSlug(
  sectionSlug: string,
  opts?: { sectionId?: string | null; timings?: PhilifeTopicsListQueryTimings }
): Promise<CommunityTopicDTO[]> {
  try {
    const sb = getSupabaseServer();
    const tim = opts?.timings;
    let sectionId: string;
    const preId = opts?.sectionId != null ? String(opts.sectionId).trim() : "";
    if (preId) {
      sectionId = preId;
    } else {
      const { data: sec, error: e1 } = await sb
        .from("community_sections")
        .select("id")
        .eq("slug", sectionSlug)
        .eq("is_active", true)
        .maybeSingle();
      if (e1 || !sec) return [];
      sectionId = (sec as { id: string }).id;
    }

    const selectAttempts = [
      "id, section_id, name, name_en, slug, color, icon, sort_order, is_visible, is_feed_sort, allow_question, feed_list_skin, feed_sort_mode",
      "id, section_id, name, slug, color, icon, sort_order, is_visible, is_feed_sort, allow_question, feed_list_skin, feed_sort_mode",
      "id, section_id, name, slug, color, icon, sort_order, is_visible, is_feed_sort, allow_question, feed_list_skin",
      "id, section_id, name, slug, color, icon, sort_order, is_visible, is_feed_sort, allow_question, feed_sort_mode",
      "id, section_id, name, slug, color, icon, sort_order, is_visible, is_feed_sort, allow_question",
    ] as const;
    const tq1 = tim ? performance.now() : 0;
    let topicRows: unknown[] | null = null;
    for (let i = 0; i < selectAttempts.length; i++) {
      const tRound = tim ? performance.now() : 0;
      const r = await sb
        .from("community_topics")
        .select(selectAttempts[i])
        .eq("section_id", sectionId)
        .eq("is_active", true)
        .eq("is_visible", true)
        .order("sort_order", { ascending: true });
      if (tim) {
        tim.communityTopicsQueryRounds = (tim.communityTopicsQueryRounds ?? 0) + 1;
        if (i > 0) {
          tim.topics_topics_fallback_ms += performance.now() - tRound;
        }
      }
      if (!r.error && Array.isArray(r.data)) {
        topicRows = r.data;
        break;
      }
    }
    if (tim) {
      tim.topics_topics_query_ms += performance.now() - tq1;
    }
    if (!topicRows) return [];
    return mapCommunityTopicRowsToDto(topicRows as Record<string, unknown>[]);
  } catch {
    return [];
  }
}

export async function listCommunityFeedPosts(options: {
  sectionSlug: string;
  topicSlug?: string | null;
  /** 기본 최신순. 드롭다운·URL `sort`와 연동 */
  feedSort?: CommunityFeedSortMode;
  limit?: number;
  /** 페이지 상단에서 이미 topic slug 유효성 검사를 끝낸 경우 중복 조회 생략 */
  skipTopicValidation?: boolean;
}): Promise<CommunityFeedPostDTO[]> {
  let sb: Sb;
  try {
    sb = getSupabaseServer();
  } catch {
    return [];
  }

  let sectionSlug = normalizeSectionSlug(options.sectionSlug);
  if (!sectionSlug) {
    sectionSlug = await getPhilifeNeighborhoodSectionSlugServer(sb);
  }
  const limit = Math.min(Math.max(options.limit ?? 40, 1), 80);
  const rawTopic = options.topicSlug?.trim().toLowerCase() || null;
  const feedSort: CommunityFeedSortMode = options.feedSort ?? "latest";
  const skipTopicValidation = options.skipTopicValidation === true;

  const sortPopular = feedSort === "popular";
  const sortRecommended = feedSort === "recommended";
  let topicFilter: string | null = null;

  if (rawTopic && skipTopicValidation) {
    topicFilter = rawTopic;
  } else if (rawTopic) {
    const { data: sec } = await sb
      .from("community_sections")
      .select("id")
      .eq("slug", sectionSlug)
      .maybeSingle();
    if (sec) {
      const { data: trow } = await sb
        .from("community_topics")
        .select("slug, is_feed_sort")
        .eq("section_id", (sec as { id: string }).id)
        .eq("slug", rawTopic)
        .eq("is_active", true)
        .maybeSingle();
      const tr = trow as { slug?: string; is_feed_sort?: boolean } | null;
      if (tr && !tr.is_feed_sort) {
        topicFilter = rawTopic;
      }
    }
  }

  const poolCap = sortRecommended ? Math.min(Math.max(limit * 5, limit), 200) : limit;

  const runFeedSelect = (topicCols: string, withOrigin: boolean, withPublishedAt: boolean) => {
    const origin = withOrigin ? `, ${COMMUNITY_ORIGIN_SELECT}` : "";
    const published = withPublishedAt ? ", published_at" : "";
    const chronologyCol = withPublishedAt ? "published_at" : "created_at";
    let q = sb
      .from("community_posts")
      .select(
        `id, section_slug, topic_slug, title, summary, region_label, region_lgu_id, is_question, view_count:display_view_count, like_count:display_like_count, comment_count, created_at${published}, user_id${origin}, community_topics ( ${topicCols} )`
      )
      .eq("section_slug", sectionSlug)
      .eq("is_hidden", false);
    if (topicFilter) {
      q = q.eq("topic_slug", topicFilter);
    }
    if (sortPopular) {
      q = q
        .order("display_like_count", { ascending: false })
        .order("comment_count", { ascending: false })
        .order("display_view_count", { ascending: false })
        .order(chronologyCol, { ascending: false });
    } else {
      q = q.order(chronologyCol, { ascending: false });
    }
    return q.limit(poolCap);
  };

  let fr1 = await runFeedSelect("name, slug, color, feed_list_skin", true, true);
  let postsRaw: unknown = fr1.data;
  let error = fr1.error;
  let withPublishedAt = true;
  if (error && isMissingDbColumnError(error, "published_at")) {
    withPublishedAt = false;
    fr1 = await runFeedSelect("name, slug, color, feed_list_skin", true, false);
    postsRaw = fr1.data;
    error = fr1.error;
  }
  if (error && isMissingDbColumnError(error, "origin_kind")) {
    fr1 = await runFeedSelect("name, slug, color, feed_list_skin", false, withPublishedAt);
    postsRaw = fr1.data;
    error = fr1.error;
  }
  if (error && isMissingDbColumnError(error, "feed_list_skin")) {
    const fr2 = await runFeedSelect("name, slug, color", true, withPublishedAt);
    postsRaw = fr2.data;
    error = fr2.error;
    if (error && isMissingDbColumnError(error, "origin_kind")) {
      const fr3 = await runFeedSelect("name, slug, color", false, withPublishedAt);
      postsRaw = fr3.data;
      error = fr3.error;
    }
  }
  if (error || !Array.isArray(postsRaw) || postsRaw.length === 0) return [];

  let rows = postsRaw as Record<string, unknown>[];
  if (sortRecommended) {
    rows = rankByRecommended(rows, limit);
  } else if (sortPopular && rows.length > limit) {
    rows = rows.slice(0, limit);
  }
  const uids = [...new Set(rows.map((r) => String(r.user_id ?? "")).filter(Boolean))];
  const nickMap = await fetchNicknamesForUserIds(sb as never, uids);

  const thumbIds = rows.map((r) => String(r.id));
  const { data: thumbs } = await sb
    .from("community_post_images")
    .select("post_id, image_url, sort_order")
    .in("post_id", thumbIds)
    .order("sort_order", { ascending: true });

  const thumbByPost = new Map<string, string | null>();
  if (Array.isArray(thumbs)) {
    for (const im of thumbs as { post_id?: string; image_url?: string | null }[]) {
      const pid = String(im.post_id ?? "");
      const u = im.image_url ?? null;
      if (pid && !thumbByPost.has(pid) && u) thumbByPost.set(pid, u);
    }
  }

  return rows.map((r) => {
    const topic = r.community_topics as {
      name?: string;
      name_en?: string | null;
      slug?: string;
      color?: string | null;
      feed_list_skin?: unknown;
    } | null;
    const summaryRaw = summarizeCommunityPostContent(
      r.summary != null ? String(r.summary) : "",
      160
    );
    const author = mapCommunityPostAuthorFields(r, nickMap);
    return {
      id: String(r.id),
      section_slug: String(r.section_slug ?? sectionSlug),
      topic_slug: String(r.topic_slug ?? ""),
      topic_name: String(topic?.name ?? r.topic_slug ?? ""),
      topic_name_en: topic?.name_en != null && String(topic.name_en).trim() ? String(topic.name_en) : null,
      topic_color: topic?.color ?? null,
      feed_list_skin: normalizeCommunityFeedListSkin(topic?.feed_list_skin),
      title: String(r.title ?? ""),
      content: summaryRaw,
      summary: summaryRaw || "",
      region_label: communityPostPublicRegionLabel({
        regionLguId: communityPostRegionLguIdOf(r),
        regionLabel: String(r.region_label ?? ""),
      }),
      is_question: !!r.is_question,
      view_count: Number(r.view_count ?? 0),
      like_count: Number(r.like_count ?? 0),
      comment_count: Number(r.comment_count ?? 0),
      created_at: communityPostPublicPublishedAt({
        published_at: r.published_at != null ? String(r.published_at) : null,
        created_at: r.created_at != null ? String(r.created_at) : null,
      }),
      author_name: author.author_name,
      origin_kind: author.origin_kind ?? normalizeCommunityPostOriginKind(r.origin_kind),
      thumbnail_url: thumbByPost.get(String(r.id)) ?? null,
    };
  });
}

/**
 * 피드 글 id 또는 이관 전 `posts.id`(source_legacy_post_id) → 실제 community_posts.id
 */
export async function resolveCanonicalCommunityPostId(rawId: string | undefined | null): Promise<string | null> {
  const id = rawId?.trim();
  if (!id) return null;
  try {
    const sb = getSupabaseServer();
    const { data: direct } = await sb
      .from("community_posts")
      .select("id")
      .eq("id", id)
      .eq("is_hidden", false)
      .neq("status", "deleted")
      .maybeSingle();
    if ((direct as { id?: string } | null)?.id) return String((direct as { id: string }).id);

    const { data: migrated, error } = await sb
      .from("community_posts")
      .select("id")
      .eq("source_legacy_post_id", id)
      .eq("is_hidden", false)
      .neq("status", "deleted")
      .maybeSingle();
    if (error) {
      const m = String(error.message ?? "");
      if (m.includes("source_legacy_post_id") || m.includes("column")) return null;
      return null;
    }
    if ((migrated as { id?: string } | null)?.id) return String((migrated as { id: string }).id);
    return null;
  } catch {
    return null;
  }
}

/**
 * 글 id 확인 + 그 글의 판정 칸 읽기를 요청 1번으로 (라운지 호출 줄이기 설계 2026-12-06 단계 1 ①).
 *
 * `resolveCanonicalCommunityPostId` 와 같은 조건·같은 순서(바로 조회 → 옛 id `source_legacy_post_id`
 * 조회, 둘 다 `is_hidden = false` · `status != deleted`)로 찾고, 찾은 행의 `columns` 를 함께 돌려준다.
 * 예전에는 id 확인 1번 + 같은 글 다시 읽기 1번 = 2번이었다.
 *
 * 오류 처리도 기존 함수와 같다 — 조회 오류·예외는 「없음」(null). 기존 라우트는 id 확인이 오류를
 * 「없음」으로 삼켜 404 를 먼저 돌려주었으므로 라우트 응답도 그대로다.
 */
export async function resolveCommunityPostGateRow<Row extends { id?: string | null }>(
  rawId: string | undefined | null,
  columns: string
): Promise<{ id: string; row: Row } | null> {
  const id = rawId?.trim();
  if (!id) return null;
  const select = /(^|,)\s*id\s*(,|$)/.test(columns) ? columns : `id, ${columns}`;
  try {
    const sb = getSupabaseServer();
    const { data: direct } = await sb
      .from("community_posts")
      .select(select)
      .eq("id", id)
      .eq("is_hidden", false)
      .neq("status", "deleted")
      .maybeSingle();
    const directRow = direct as Row | null;
    if (directRow?.id) return { id: String(directRow.id), row: directRow };

    const { data: migrated, error } = await sb
      .from("community_posts")
      .select(select)
      .eq("source_legacy_post_id", id)
      .eq("is_hidden", false)
      .neq("status", "deleted")
      .maybeSingle();
    if (error) return null;
    const migratedRow = migrated as Row | null;
    if (migratedRow?.id) return { id: String(migratedRow.id), row: migratedRow };
    return null;
  } catch {
    return null;
  }
}

export async function getCommunityPostDetail(postId: string): Promise<CommunityPostDetailDTO | null> {
  let sb: Sb;
  try {
    sb = getSupabaseServer();
  } catch {
    return null;
  }

  const selDetail = (topicCols: string, withOrigin: boolean, withPublishedAt: boolean) => {
    const origin = withOrigin ? `, ${COMMUNITY_ORIGIN_SELECT}` : "";
    const published = withPublishedAt ? ", published_at" : "";
    return `id, section_slug, topic_slug, title, content, summary, region_label, region_lgu_id, is_question, view_count:display_view_count, like_count:display_like_count, comment_count, created_at${published}, user_id${origin}, community_topics ( ${topicCols} ), community_post_images ( id, image_url, sort_order )`;
  };

  let withPublishedAt = true;
  let d1 = await sb
    .from("community_posts")
    .select(selDetail("name, name_en, slug, color, feed_list_skin", true, true))
    .eq("id", postId)
    .eq("is_hidden", false)
    .maybeSingle();
  let detailRaw: unknown = d1.data;
  let error = d1.error;
  if (error && isMissingDbColumnError(error, "published_at")) {
    withPublishedAt = false;
    d1 = await sb
      .from("community_posts")
      .select(selDetail("name, name_en, slug, color, feed_list_skin", true, false))
      .eq("id", postId)
      .eq("is_hidden", false)
      .maybeSingle();
    detailRaw = d1.data;
    error = d1.error;
  }
  if (error && isMissingDbColumnError(error, "origin_kind")) {
    d1 = await sb
      .from("community_posts")
      .select(selDetail("name, name_en, slug, color, feed_list_skin", false, withPublishedAt))
      .eq("id", postId)
      .eq("is_hidden", false)
      .maybeSingle();
    detailRaw = d1.data;
    error = d1.error;
  }
  if (error && isMissingDbColumnError(error, "feed_list_skin")) {
    let d2 = await sb
      .from("community_posts")
      .select(selDetail("name, name_en, slug, color", true, withPublishedAt))
      .eq("id", postId)
      .eq("is_hidden", false)
      .maybeSingle();
    detailRaw = d2.data;
    error = d2.error;
    if (error && isMissingDbColumnError(error, "origin_kind")) {
      d2 = await sb
        .from("community_posts")
        .select(selDetail("name, name_en, slug, color", false, withPublishedAt))
        .eq("id", postId)
        .eq("is_hidden", false)
        .maybeSingle();
      detailRaw = d2.data;
      error = d2.error;
    }
  }
  if (error || detailRaw == null || typeof detailRaw !== "object") return null;

  const row = detailRaw as Record<string, unknown>;
  const uid = String(row.user_id ?? "");
  const nickMap = await fetchNicknamesForUserIds(sb as never, [uid]);
  const topic = row.community_topics as {
    name?: string;
    name_en?: string | null;
    slug?: string;
    color?: string | null;
    feed_list_skin?: unknown;
  } | null;
  const content = String(row.content ?? "");
  const storedSummary = summarizeCommunityPostContent(
    row.summary != null ? String(row.summary) : "",
    160
  );
  const imgsRaw = row.community_post_images;
  const images = Array.isArray(imgsRaw)
    ? (imgsRaw as Record<string, unknown>[])
        .filter((x) => x.id)
        .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
        .map((x) => ({
          id: String(x.id),
          url: x.image_url != null ? String(x.image_url) : null,
          sort_order: Number(x.sort_order ?? 0),
        }))
    : [];
  const author = mapCommunityPostAuthorFields(row, nickMap);

  return {
    id: String(row.id),
    section_slug: String(row.section_slug ?? ""),
    topic_slug: String(row.topic_slug ?? ""),
    topic_name: String(topic?.name ?? row.topic_slug ?? ""),
    topic_name_en: topic?.name_en != null && String(topic.name_en).trim() ? String(topic.name_en) : null,
    topic_color: topic?.color ?? null,
    feed_list_skin: normalizeCommunityFeedListSkin(topic?.feed_list_skin),
    title: String(row.title ?? ""),
    content,
    summary: storedSummary || summarizeCommunityPostContent(content, 160),
    region_label: communityPostPublicRegionLabel({
      regionLguId: communityPostRegionLguIdOf(row),
      regionLabel: String(row.region_label ?? ""),
    }),
    is_question: !!row.is_question,
    view_count: Number(row.view_count ?? 0),
    like_count: Number(row.like_count ?? 0),
    comment_count: Number(row.comment_count ?? 0),
    created_at: communityPostPublicPublishedAt({
      published_at: row.published_at != null ? String(row.published_at) : null,
      created_at: row.created_at != null ? String(row.created_at) : null,
    }),
    author_id: author.author_id,
    author_name: author.author_name,
    author_avatar_url: author.author_avatar_url ?? null,
    origin_kind: author.origin_kind ?? normalizeCommunityPostOriginKind(row.origin_kind),
    thumbnail_url: images[0]?.url ?? null,
    images,
  };
}

/** 댓글 목록 조회 실패 — 라우트가 500 `comments_load_failed` 로 돌려준다 (빈 목록으로 감추지 않음 · 감사 L12) */
export class CommunityCommentsLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CommunityCommentsLoadError";
  }
}

const COMMENT_LIST_SELECT =
  "id, post_id, user_id, parent_id, content, created_at, updated_at, edited_at, pinned_at, is_deleted, is_hidden, status, like_count, moderated_by";

/**
 * 글 댓글 목록 — 표시 상태는 서버가 정한다 (`comment-display.ts`, 설계 §6.2).
 * `count` = DB `comment_count` 와 같은 정의(공개 댓글 수).
 */
export async function listCommunityPostComments(
  postId: string,
  viewerUserId?: string | null,
  opts?: {
    postAuthorUserId?: string | null;
    /** 같은 요청에서 이미 읽은 차단 방향(라우트가 글 작성자 차단 확인에 쓴 값) — 다시 읽지 않는다 */
    blocks?: { blockedByMe: Set<string>; blockedMe: Set<string> };
  }
): Promise<{ comments: CommunityCommentDTO[]; count: number }> {
  const v = viewerUserId?.trim() ?? "";
  const postAuthor = opts?.postAuthorUserId?.trim() ?? "";
  const sb = getSupabaseServer();
  const { data, error } = await sb
    .from("community_comments")
    .select(COMMENT_LIST_SELECT)
    .eq("post_id", postId)
    .order("created_at", { ascending: true });
  if (error) throw new CommunityCommentsLoadError(error.message);
  const allRows = (data ?? []) as unknown as Array<{
    id: string;
    post_id: string;
    user_id: string | null;
    parent_id: string | null;
    content: string | null;
    created_at: string;
    updated_at: string | null;
    edited_at: string | null;
    pinned_at: string | null;
    is_deleted: boolean | null;
    is_hidden: boolean | null;
    status: string | null;
    like_count: number | null;
    moderated_by: string | null;
  }>;
  const count = countPublicComments(allRows);
  if (allRows.length === 0) return { comments: [], count };

  const blocks = !v
    ? { blockedByMe: new Set<string>(), blockedMe: new Set<string>() }
    : (opts?.blocks ?? (await fetchBlockDirectionsForViewerSb(sb as never, v)));
  const kept = selectCommentDisplayRows(allRows, blocks);
  if (kept.length === 0) return { comments: [], count };

  const visibleIds = kept.filter((k) => k.state === "visible").map((k) => String(k.row.id));
  const uids = [
    ...new Set(
      kept
        .filter((k) => k.state === "visible")
        .map((k) => String(k.row.user_id ?? ""))
        .filter(Boolean)
    ),
  ];
  const [identity, likedSet] = await Promise.all([
    loadCommentAuthorIdentity(sb, uids),
    v && visibleIds.length > 0
      ? fetchLikedCommentIdsSetForUser(sb, v, visibleIds)
      : Promise.resolve(new Set<string>()),
  ]);

  const comments = kept.map(({ row: r, state }): CommunityCommentDTO => {
    const id = String(r.id);
    const created = String(r.created_at ?? "");
    const base = {
      id,
      post_id: String(r.post_id ?? ""),
      parent_id: r.parent_id != null ? String(r.parent_id) : null,
      created_at: created,
      display_state: state,
    };
    if (state !== "visible") {
      return {
        ...base,
        user_id: "",
        content: "",
        author_name: "",
        author_avatar_url: null,
        is_post_author: false,
        like_count: 0,
        liked_by_viewer: false,
        updated_at: created,
        is_edited: false,
        is_pinned: false,
      };
    }
    const u = String(r.user_id ?? "");
    const who = identity.get(u);
    return {
      ...base,
      user_id: u,
      content: String(r.content ?? ""),
      author_name: who?.name ?? "",
      author_avatar_url: who?.avatarUrl ?? null,
      is_post_author: postAuthor.length > 0 && u === postAuthor,
      like_count: Math.max(0, Number(r.like_count ?? 0)),
      liked_by_viewer: v.length > 0 && likedSet.has(id),
      updated_at: String(r.updated_at ?? created),
      is_edited: Boolean(r.edited_at),
      is_pinned: Boolean(r.pinned_at),
    };
  });
  return { comments, count };
}

/** 댓글 작성자 이름·사진 — 회원 표 1회(+ 없는 id 만 시험 회원 표). 닉네임·@아이디가 없으면 빈 값 → 화면 「익명」 (감사 L14) */
async function loadCommentAuthorIdentity(
  sb: ReturnType<typeof getSupabaseServer>,
  userIds: string[]
): Promise<Map<string, { name: string; avatarUrl: string | null }>> {
  const out = new Map<string, { name: string; avatarUrl: string | null }>();
  if (userIds.length === 0) return out;
  const { data } = await selectMemberIdentityProfilesShared(sb, userIds);
  for (const row of (data ?? []) as unknown as MemberIdentityProfileFields[]) {
    const id = String((row as { id?: string }).id ?? "");
    if (!id) continue;
    /** 일반 대체 이름(「회원」)은 쓰지 않는다 — 서버는 문장을 보내지 않고 화면이 「익명」을 고른다 (i18n SSOT §3-3) */
    const who = resolvePublicMemberIdentity(row, { userId: id });
    out.set(id, { name: who?.nickname ?? who?.handleLabel ?? "", avatarUrl: who?.avatarUrl ?? null });
  }
  /** 프로필 행이 없는 작성자(탈퇴·정리된 계정 등) — 시험 회원 표만 한 번 더 본다. 없으면 빈 이름 */
  const missing = userIds.filter((id) => !out.has(id));
  if (missing.length > 0) {
    const { data: testRows } = await sb.from("test_users").select("id, display_name").in("id", missing);
    const testName = new Map(
      ((testRows ?? []) as Array<{ id?: string; display_name?: string | null }>).map((r) => [
        String(r.id ?? ""),
        String(r.display_name ?? "").trim(),
      ])
    );
    for (const id of missing) out.set(id, { name: testName.get(id) ?? "", avatarUrl: null });
  }
  return out;
}

export { listCommunityPostsForUser } from "@/lib/community-feed/list-community-posts-for-user";

export async function resolveTopicMeta(
  sectionSlug: string,
  topicSlug: string
): Promise<{
  id: string;
  is_feed_sort: boolean;
  allow_question: boolean;
  feed_list_skin: ReturnType<typeof normalizeCommunityFeedListSkin>;
} | null> {
  try {
    const sb = getSupabaseServer();
    const { data: sec } = await sb
      .from("community_sections")
      .select("id")
      .eq("slug", sectionSlug)
      .maybeSingle();
    if (!sec) return null;
    const m1 = await sb
      .from("community_topics")
      .select("id, is_feed_sort, allow_question, feed_list_skin")
      .eq("section_id", (sec as { id: string }).id)
      .eq("slug", topicSlug.toLowerCase())
      .eq("is_active", true)
      .maybeSingle();
    let metaRow: unknown = m1.data;
    let te = m1.error;
    if (te && isMissingDbColumnError(te, "feed_list_skin")) {
      const m2 = await sb
        .from("community_topics")
        .select("id, is_feed_sort, allow_question")
        .eq("section_id", (sec as { id: string }).id)
        .eq("slug", topicSlug.toLowerCase())
        .eq("is_active", true)
        .maybeSingle();
      metaRow = m2.data;
      te = m2.error;
    }
    if (te || metaRow == null || typeof metaRow !== "object") return null;
    const tr = metaRow as {
      id: string;
      is_feed_sort?: boolean;
      allow_question?: boolean;
      feed_list_skin?: unknown;
    };
    return {
      id: String(tr.id),
      is_feed_sort: !!tr.is_feed_sort,
      allow_question: !!tr.allow_question,
      feed_list_skin: normalizeCommunityFeedListSkin(tr.feed_list_skin),
    };
  } catch {
    return null;
  }
}
