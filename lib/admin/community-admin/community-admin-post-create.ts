/**
 * 정보 공유 관리자 글 쓰기 (설계 `docs/audit/info-share-admin-ssot-audit-2026-12-01.md` §4-3 C1 · §5-3 S3).
 * 게시글 「글 쓰기」(`/api/admin/community/engine/posts/create`)와 공지 작성(`/api/admin/community/notices` POST)이 같은 규칙을 쓴다.
 *
 * - 작성자 = 기존 공지와 같은 운영 계정 규칙: user_id = 작성한 관리자, origin_kind='admin', display_author_name = `COMMUNITY_NOTICE_AUTHOR_NAME_KEY` 의 한국어 문구(저장값 「DIBAY 운영팀」 그대로).
 * - 앱 피드에 바로 보이게 하는 칸은 회원 글쓰기(`/api/community/neighborhood-posts` POST)와 같은 값:
 *   섹션 = `getPhilifeNeighborhoodSectionSlugServer` 의 활성 섹션, 주제 = `resolveTopicMeta`(정렬용 주제 제외), category = `deriveCommunityPostCategoryBucket`,
 *   status='active', is_sample_data=false, 사진 = 회원 글쓰기와 같은 `resolveMemberPostImages`(본문 `![](url)` 순서 우선 + 첨부 후보 ·
 *   본인(작성 관리자) 폴더의 DIBAY post-images 만 · 30장) → images + `community_post_images` 행(같은 순서) · 3단계 재감사 7.
 * - 동네를 고르면 회원 글과 같은 시/군 LGU 저장값, 안 고르면 기존 공지와 같은 공개 지역 기본값.
 * - 질문 표시는 주제 allow_question 일 때만. 공지·상단 고정은 공지 화면과 같은 기간 검증·고정 DB 함수(`admin_set_community_post_pin`).
 * 서버 전용.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { scheduleCommunityKeywordAlertsForNewPost } from "@/lib/community/keyword-alerts/keyword-alerts.server";
import { translate } from "@/lib/i18n/messages";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { normalizeCommunityAdminReason } from "@/lib/admin/community-admin/community-admin-reason";
import {
  COMMUNITY_NOTICE_AUTHOR_NAME_KEY,
  COMMUNITY_NOTICE_LIST_SELECT,
  parseNoticeWindow,
} from "@/lib/admin/community-admin/community-notice-admin";
import { parseCommunityPinScope, setCommunityPostPin } from "@/lib/admin/community-admin/community-post-pin";
import {
  parseAdminPostImages,
  resolveAdminPostLocation,
  syncAdminPostImageRows,
  validateAdminMergedImages,
} from "@/lib/admin/community-admin/community-admin-post-fields";
import { resolveMemberPostImages } from "@/lib/philife/post-body-images";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { invalidateCommunityFeedPageSharedCache } from "@/lib/neighborhood/community-feed-page-shared.server";
import { dbErrorCode } from "@/lib/security/internal-error-code";

export type CommunityAdminPostCreateResult = { status: number; body: Record<string, unknown> };

type PinReq = { scope: "feed" | "topic"; until: string | null; rank: number };

function parsePin(raw: unknown): { ok: true; pin: PinReq | null } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object") return { ok: true, pin: null };
  const pin = raw as Record<string, unknown>;
  const scope = parseCommunityPinScope(pin.scope);
  if (!scope) return { ok: false, error: "invalid_scope" };
  let until: string | null = null;
  if (typeof pin.until === "string" && pin.until.trim()) {
    const t = Date.parse(pin.until);
    if (Number.isNaN(t)) return { ok: false, error: "invalid_until" };
    until = new Date(t).toISOString();
  }
  const rank = Number(pin.rank ?? 0);
  return { ok: true, pin: { scope, until, rank: Number.isFinite(rank) ? Math.max(0, Math.min(100, Math.floor(rank))) : 0 } };
}

/**
 * body: { title, content, topicId, topicSlug, isNotice?: boolean, startsAt?: ISO|null, endsAt?: ISO|null,
 *         pin?: { scope:'feed'|'topic', until?: ISO|null, rank?: number }, images?: string[], locationLguId?: string,
 *         isQuestion?: boolean, reason?: string }
 * → 201 { ok, post, pin?: {ok, limit, count} | {ok:false, error, limit?}, auditOk }
 */
export async function createCommunityAdminPost(
  sb: SupabaseClient,
  req: Request | null,
  input: {
    actorId: string;
    body: Record<string, unknown>;
    /** 공지 작성 화면 — 항상 공지 */
    forceNotice?: boolean;
    /** 고정 사유를 안 보냈을 때 고정 DB 함수에 넘길 값 (호출부가 정한다) */
    pinReasonFallback: string;
  }
): Promise<CommunityAdminPostCreateResult> {
  const { body } = input;
  const bad = (error: string, extra: Record<string, unknown> = {}) => ({ status: 400, body: { ok: false, error, ...extra } });

  const title = typeof body.title === "string" ? body.title.trim() : "";
  const content = typeof body.content === "string" ? body.content : "";
  if (!title) return bad("title_required");
  if (!content.trim()) return bad("content_required");
  const topicId = typeof body.topicId === "string" ? body.topicId.trim() : "";
  const topicSlug = typeof body.topicSlug === "string" ? body.topicSlug.trim().toLowerCase() : "";
  if (!topicId || !topicSlug) return bad("topic_required");

  if (body.isNotice !== undefined && typeof body.isNotice !== "boolean") return bad("invalid_is_notice");
  const isNotice = input.forceNotice === true || body.isNotice === true;
  const win = isNotice ? parseNoticeWindow(body.startsAt, body.endsAt) : ({ ok: true, startsAt: null, endsAt: null } as const);
  if (!win.ok) return bad(win.error);

  const pinParsed = parsePin(body.pin);
  if (!pinParsed.ok) return bad(pinParsed.error);
  const pinReq = pinParsed.pin;

  let candidates: string[] = [];
  if (body.images !== undefined) {
    const parsed = parseAdminPostImages(body.images);
    if (!parsed.ok) return bad(parsed.error, parsed.max ? { params: { max: parsed.max } } : {});
    candidates = parsed.images;
  }
  // 회원 글쓰기와 같은 images SSOT — 본문 안 사진도 합치고 같은 규칙으로 검사 (작성자 = 이 관리자)
  const imagesRes = resolveMemberPostImages({ userId: input.actorId, content, candidates });
  if (!imagesRes.ok) return bad(imagesRes.error, imagesRes.params ? { params: imagesRes.params } : {});
  if (!validateAdminMergedImages(imagesRes.images, [])) return bad("image_not_allowed");
  const images = imagesRes.images;
  if (body.isQuestion !== undefined && typeof body.isQuestion !== "boolean") return bad("invalid_is_question");
  const isQuestion = body.isQuestion === true;

  const { getPhilifeNeighborhoodSectionSlugServer } = await import("@/lib/community-feed/philife-neighborhood-section");
  const { resolveTopicMeta } = await import("@/lib/community-feed/queries");
  const { deriveCommunityPostCategoryBucket } = await import("@/lib/neighborhood/derive-community-post-category-bucket");
  const { summarizeCommunityPostContent } = await import("@/lib/philife/interleaved-body-markdown");
  const { COMMUNITY_PUBLIC_REGION_FALLBACK } = await import("@/lib/addresses/community-public-region-label");

  const sectionSlug = await getPhilifeNeighborhoodSectionSlugServer(sb, { fresh: true });
  const meta = await resolveTopicMeta(sectionSlug, topicSlug);
  if (!meta || meta.is_feed_sort || meta.id !== topicId) return bad("invalid_topic");
  if (isQuestion && meta.allow_question !== true) return bad("question_not_allowed");

  let location: { locationId: string; regionLabel: string; regionLguId: string } | null = null;
  if (body.locationLguId !== undefined && body.locationLguId !== null && body.locationLguId !== "") {
    const loc = await resolveAdminPostLocation(sb, body.locationLguId);
    if (!loc.ok) return { status: loc.error === "location_invalid" ? 400 : 500, body: { ok: false, error: loc.error } };
    location = { locationId: loc.locationId, regionLabel: loc.regionLabel, regionLguId: loc.regionLguId };
  }

  const { data: sec } = await sb
    .from("community_sections")
    .select("id, slug")
    .eq("slug", sectionSlug)
    .eq("is_active", true)
    .maybeSingle();
  if (!sec) return { status: 500, body: { ok: false, error: "section_missing" } };

  const insertRow: Record<string, unknown> = {
    user_id: input.actorId,
    section_id: (sec as { id: string }).id,
    section_slug: (sec as { slug: string }).slug,
    topic_id: meta.id,
    topic_slug: topicSlug,
    title,
    content,
    summary: summarizeCommunityPostContent(content),
    region_label: location?.regionLabel ?? COMMUNITY_PUBLIC_REGION_FALLBACK,
    ...(location ? { location_id: location.locationId, region_lgu_id: location.regionLguId } : {}),
    category: deriveCommunityPostCategoryBucket({ topicOrCategoryRaw: topicSlug }),
    is_question: isQuestion,
    status: "active",
    is_sample_data: false,
    origin_kind: "admin",
    display_author_name: translate("ko", COMMUNITY_NOTICE_AUTHOR_NAME_KEY),
    is_notice: isNotice,
    notice_starts_at: win.startsAt,
    notice_ends_at: win.endsAt,
    ...(images.length ? { images } : {}),
  };
  const { data: inserted, error } = await sb
    .from("community_posts")
    .insert(insertRow)
    .select(COMMUNITY_NOTICE_LIST_SELECT)
    .single();
  if (error || !inserted) {
    return { status: 500, body: { ok: false, error: dbErrorCode("insert_failed", "[community-admin-post-create]", error) } };
  }
  const post = inserted as unknown as Record<string, unknown>;
  const postId = String(post.id);

  if (images.length > 0) {
    const synced = await syncAdminPostImageRows(sb, postId, images);
    if (!synced) {
      // 회원 글쓰기와 같이 사진 행 저장에 실패하면 글을 남기지 않는다
      await sb.from("community_posts").delete().eq("id", postId);
      return { status: 500, body: { ok: false, error: "image_save_failed" } };
    }
  }
  /** 새 글·공지 — 동네 피드 상단 후보 공유 캐시 즉시 만료(고정이면 setCommunityPostPin 도 만료) */
  invalidateCommunityFeedTopCandidatesCache();
  const reason = normalizeCommunityAdminReason(body.reason);

  let pinResult: Record<string, unknown> | null = null;
  if (pinReq) {
    const r = await setCommunityPostPin(sb, {
      postId,
      actorId: input.actorId,
      ...pinReq,
      reason: reason ?? input.pinReasonFallback,
    });
    pinResult = r.ok
      ? { ok: true, limit: r.limit, count: r.count }
      : { ok: false, error: r.error, ...(r.limit != null ? { limit: r.limit } : {}) };
  }

  const audit = await appendCommunityAdminAudit(sb, req, {
    actorId: input.actorId,
    targetType: "community_post",
    targetId: postId,
    action: isNotice ? "community_notice.create" : "community_post.create",
    reason,
    before: null,
    after: { ...insertRow, pin: pinReq, pin_result: pinResult },
  });

  /** 새 글 — 동네 피드 글 목록 공유 캐시 지움 (공개 콘텐츠 공유 캐시 2단계) */
  invalidateCommunityFeedPageSharedCache();
  /** 키워드 알림 — 회원 글과 같은 대조·발송 (관리자 글·공지도 새 글이다 · info-share-read 2026-12-05) */
  scheduleCommunityKeywordAlertsForNewPost(sb, { postId, authorId: input.actorId, title, content });
  return { status: 201, body: { ok: true, post, ...(pinResult ? { pin: pinResult } : {}), auditOk: audit.ok } };
}
