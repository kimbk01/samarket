/**
 * 정보 공유 어드민 댓글 목록 조건 — 목록 GET·탭 건수·서버 일괄(「검색 결과 전체」)이 **같은 함수**로 DB 목록 함수
 * `admin_community_comments_page` 인자를 만든다 (설계 §4-3 C6 · 3단계 재감사 14 — 게시글 `community-post-list-filter` 와 같은 방식).
 *
 * 일괄의 「검색 결과 전체」는 절대 기간(createdFrom·createdTo ISO)만 받는다 — `period=today` 같은 상대 기간은
 * 실행 시점에 범위가 바뀌므로 400 `relative_period`. 화면이 본 건수(expectedTotal)와 다시 센 수가 다르면 409 `stale_selection`.
 */
import {
  COMMENT_STATUSES,
  isCommunityListUuid,
  parseCommunityListSearch,
  pickAllowed,
  type CommunityListSearch,
} from "@/lib/admin/community-admin/community-list-query";

export type CommunityCommentListFilter = {
  postId: string;
  topicSlug: string;
  userId: string;
  status: (typeof COMMENT_STATUSES)[number] | "";
  search: CommunityListSearch;
  /** 상대 기간 이름(today 등) — 목록 GET 만 쓴다 */
  period: string;
  createdFrom: string;
  createdTo: string;
  kind: "comment" | "reply" | null;
  reportedOnly: boolean;
};

export function parseCommunityCommentListFilter(sp: URLSearchParams): CommunityCommentListFilter {
  const reportedFilter = sp.get("reported")?.trim().toLowerCase() || "";
  const typeFilter = sp.get("type")?.trim().toLowerCase() || "";
  return {
    postId: sp.get("postId")?.trim() || "",
    topicSlug: sp.get("topicSlug")?.trim().toLowerCase() || "",
    userId: sp.get("userId")?.trim() || "",
    status: pickAllowed(sp.get("status"), COMMENT_STATUSES),
    search: parseCommunityListSearch(sp.get("q")),
    period: sp.get("period")?.trim().toLowerCase() || "",
    createdFrom: sp.get("createdFrom")?.trim() || "",
    createdTo: sp.get("createdTo")?.trim() || "",
    kind: typeFilter === "comment" || typeFilter === "reply" ? typeFilter : null,
    reportedOnly: reportedFilter === "1" || reportedFilter === "true" || reportedFilter === "only",
  };
}

/** 글·회원 id 가 UUID 가 아니면 일치하는 댓글이 없다 */
export function communityCommentFilterMatchesNothing(f: CommunityCommentListFilter): boolean {
  return Boolean((f.postId && !isCommunityListUuid(f.postId)) || (f.userId && !isCommunityListUuid(f.userId)));
}

/** DB 목록 함수 인자 — `override` 로 탭 건수(상태·신고만 바꿈)를 같은 조건으로 센다 */
export function communityCommentPageRpcArgs(
  f: CommunityCommentListFilter,
  page: { limit: number; offset: number },
  override: { status?: string | null; reportedOnly?: boolean } = {}
): Record<string, unknown> {
  return {
    p_post_id: f.postId || null,
    p_topic_slug: f.topicSlug || null,
    p_user_id: f.userId || null,
    p_status: override.status !== undefined ? override.status : f.status || null,
    p_from: f.createdFrom || null,
    p_to: f.createdTo || null,
    p_kind: f.kind,
    p_reported_only: override.reportedOnly !== undefined ? override.reportedOnly : f.reportedOnly,
    p_q_pattern: f.search.pattern,
    p_q_uuid: f.search.uuid,
    p_limit: page.limit,
    p_offset: page.offset,
  };
}
