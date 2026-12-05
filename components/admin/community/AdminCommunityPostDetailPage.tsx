"use client";

/**
 * 커뮤니티 게시글 상세 (설계 §C-6 · §C-0-1 상세 페이지 틀 · 정보 공유 설계 v2 §4-3 C2·C3·C5 · §5-4 · 시안 §4-5).
 * 머리 「← 목록(필터 유지)」·「앱에서 보기」 → ① 대상 요약 카드(작성자 조치·광고 목록(이 글)) → ③ 조치 줄
 * (상단 고정/해제 · 공지로 올리기/공지 종료 · 숨기기(경고) · 삭제(위험) · 영구 삭제(위험 L3)) → 탭(본문 편집 / 댓글 / 수정 이력 / 신고·조치 기록) → ④ 기술 정보.
 * 본문 편집 = 제목·주제·본문(서식 글은 회원 글쓰기 편집기로 서식 유지)·사진 추가/끌어서 순서(최대 30장)·동네·질문 표시 → 하단 고정 「취소 · 수정 저장」(L2, 사유 선택지+자유 입력 → 작성자 알림).
 * 모든 변경은 GET 의 updated_at 을 expectedUpdatedAt 으로 보낸다 (409 → 최신 내용 다시 불러오기).
 * 숨기기·삭제가 성공하면 서버가 그 글의 열린 신고를 함께 닫고(C5), 결과 배너에 「열린 신고 n건 함께 처리」.
 */
import { formatAdminNumber } from "@/lib/admin/ui-standard/admin-format";
import Link from "next/link";
import { CommunityPromotionFaultPicker } from "@/components/admin/community/kit/CommunityPromotionFaultPicker";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { isCommunityNoticePinReasonCode } from "@/lib/admin/community-admin/community-notice-admin";
import { useAdminMe } from "@/hooks/useAdminMe";
import {
  CommunityActionSheet,
  CommunityAuthorCell,
  CommunityStatusBadge,
  CommunitySummaryCard,
  CommunityTabs,
  communityDetailHref,
  type CommunitySheetSettle,
} from "@/components/admin/community/kit/CommunityAdminKit";
import {
  AdminErrorState,
  AdminLoadingState,
  AdminTechDetails,
} from "@/components/admin/ui/AdminStateViews";
import { AdminActionButton, AdminActionLink } from "@/components/admin/ui/AdminActionButton";
import { communityNotifyPostAuthorHref } from "@/lib/admin-community/community-notification-links";
import { AdminToneBadge } from "@/components/admin/ui/AdminToneBadge";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { invalidateCommunityFeedCachesAfterPostModeration } from "@/lib/community/invalidate-community-author-posts-client";
import { readAdminReturnToFromSearch } from "@/lib/admin/admin-operation-return-context";
import { formatAdminManilaDateTime } from "@/lib/admin/metrics/manila-period";
import { adminCommunityLabel } from "@/lib/admin/status-labels/community-status-labels";
import { communityAreaAllowed } from "@/lib/admin/community-admin/community-admin-permissions";
import { richBlocksImageUrls, type ImportedContentBlock } from "@/lib/community/imported-content-blocks";
import { extractImageUrlsFromInterleavedContent } from "@/lib/philife/interleaved-body-markdown";
import type { RichDocSnapshot } from "@/lib/philife/write-editor/rich-codec";
import { COMMUNITY_MEMBER_POST_MAX_IMAGES } from "@/lib/philife/post-body-images";
import {
  COMMUNITY_HARD_DELETE_BLOCK_KEY,
  COMMUNITY_POSTS_LIST_PATH,
  communityJsonFetch,
  manilaLocalInputToUtcIso,
  utcIsoToManilaLocalInput,
  toCommunitySheetResult,
  useCommunityTopicOptions,
  useTopicNameOf,
} from "@/components/admin/community/posts/community-post-admin-shared";
import {
  CommunityPostBlocksEditor,
  normalizeEditedBlocks,
} from "@/components/admin/community/posts/CommunityPostBlocksEditor";
import { CommunityPostRevisionsTab } from "@/components/admin/community/posts/CommunityPostRevisionsTab";
import { CommunityPostRecordsTab } from "@/components/admin/community/posts/CommunityPostRecordsTab";
import { CommunityPostCommentsTab } from "@/components/admin/community/posts/CommunityPostCommentsTab";
import { CommunityPostPhotoStrip } from "@/components/admin/community/posts/CommunityPostPhotoStrip";
import {
  CommunityPostLocationField,
  isCommunityPostLocationPickChanged,
  type CommunityPostLocationPick,
} from "@/components/admin/community/posts/CommunityPostLocationField";
import { CommunityPostRichBodyEditor } from "@/components/admin/community/posts/CommunityPostRichBodyEditor";
import { lguLocationRowIdClient } from "@/lib/neighborhood/lgu-location-row-id.client";
import { useAdminResultToast } from "@/components/admin/community/community-result-toast";
import { useAdminToast } from "@/components/admin/ui/AdminToastHost";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { CommunityPostCountsBreakdown, CommunityPostCountsHistory } from "@/components/admin/community/posts/CommunityPostCountsHistory";

type RunningPromotion = { id: string; userId?: string | null; orderStatus?: string | null; endAt?: string | null };

type PostDetail = {
  id: string;
  user_id?: string | null;
  topic_id?: string | null;
  topic_slug?: string | null;
  category?: string | null;
  title?: string | null;
  content?: string | null;
  content_blocks?: unknown;
  status?: string | null;
  origin_kind?: string | null;
  display_author_name?: string | null;
  public_attribution_name?: string | null;
  public_attribution_url?: string | null;
  like_count?: number | null;
  comment_count?: number | null;
  view_count?: number | null;
  /** 어드민이 더한 수 (앱 표시 = 실제 + 더함 · 설계 2026-12-05 §8) */
  view_count_added?: number | null;
  like_count_added?: number | null;
  report_count?: number | null;
  created_at?: string | null;
  published_at?: string | null;
  updated_at?: string | null;
  moderated_at?: string | null;
  moderation_reason?: string | null;
  moderated_by_label?: string | null;
  last_edited_role?: string | null;
  last_edit_reason?: string | null;
  last_admin_edit_at?: string | null;
  last_edited_by_label?: string | null;
  is_notice?: boolean | null;
  is_question?: boolean | null;
  region_label?: string | null;
  location_id?: string | null;
  notice_starts_at?: string | null;
  notice_ends_at?: string | null;
  pinned_at?: string | null;
  pinned_until?: string | null;
  pin_scope?: string | null;
  pin_reason?: string | null;
  pinned_by_label?: string | null;
  is_pinned_now?: boolean | null;
  author_label?: string | null;
  author_nickname?: string | null;
  author_username?: string | null;
  images?: Array<{ id: string; url: string; sort_order: number }>;
  /** `community_posts.images` (사진 SSOT · 순서) */
  image_urls?: unknown;
  running_promotions?: RunningPromotion[];
};

type Sheet =
  | "hide"
  | "delete"
  | "restore"
  | "save"
  | "pin"
  | "pin_edit"
  | "unpin"
  | "image_delete"
  | "notice_start"
  | "notice_end"
  | "hard_delete"
  | null;
type DetailTab = "edit" | "comments" | "revisions" | "records";

/**
 * 정보 공유 › 광고 (공통) › 광고 목록 범위판 · 상위노출 (설계 v2 §5-1 · B2 · §5-4 「광고 목록(이 글)」)
 * — 진행 중 주문이 1건이면 그 주문 id, 아니면 글 id 로 검색해 이 글 광고만 보인다.
 */
const COMMUNITY_PROMOTION_LIST_HREF = "/admin/community/ads?group=promotion";
function communityPromotionHref(query: string): string {
  return `${COMMUNITY_PROMOTION_LIST_HREF}&q=${encodeURIComponent(query)}`;
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

const COMMUNITY_MAX_IMAGES = COMMUNITY_MEMBER_POST_MAX_IMAGES;

const FIELD =
  "w-full rounded-ui-rect border border-sam-border bg-sam-surface px-2.5 py-1.5 text-[13px] text-sam-fg outline-none focus:border-sam-primary disabled:opacity-60";

function pht(iso: string | null | undefined): string {
  return iso ? `${formatAdminManilaDateTime(iso)} PHT` : "—";
}

function asBlocks(raw: unknown): ImportedContentBlock[] | null {
  return Array.isArray(raw) && raw.length > 0 ? (raw as ImportedContentBlock[]) : null;
}

/** 글 사진 순서 — `community_posts.images`(SSOT)가 우선, 없으면 `community_post_images` 행 순서 */
function imageUrlsOf(p: { images?: Array<{ url: string }>; image_urls?: unknown } | null): string[] {
  if (Array.isArray(p?.image_urls)) {
    return (p.image_urls as unknown[]).map((u) => (typeof u === "string" ? u.trim() : "")).filter(Boolean);
  }
  return (Array.isArray(p?.images) ? p.images : []).map((i) => i.url).filter(Boolean);
}

export function AdminCommunityPostDetailPage({ postId }: { postId: string }) {
  const { t: tr, language } = useI18n();
  const ko = language !== "en";
  const id = postId.trim();
  const sp = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const backHref = readAdminReturnToFromSearch(sp) ?? COMMUNITY_POSTS_LIST_PATH;
  /** 이 상세 주소(돌아오기 포함) — 작성자·댓글 화면으로 갈 때 returnTo */
  const selfHref = useMemo(() => {
    const qs = sp.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }, [pathname, sp]);
  const { isSuperAdmin, permissions, loading: meLoading } = useAdminMe();
  const canContent = !meLoading && communityAreaAllowed(permissions, "content", isSuperAdmin);
  const noPermTitle = canContent ? undefined : tr("admin_community_comments_no_perm");
  const { topics } = useCommunityTopicOptions();
  const topicNameOf = useTopicNameOf(topics);

  const [post, setPost] = useState<PostDetail | null>(null);
  const [loadErr, setLoadErr] = useState<{ code: string; status: number } | null>(null);
  const [loading, setLoading] = useState(true);
  /** 어드민 감사 7단계 S5 — 결과 안내는 공용 토스트 (화면 자체 결과 배너 없음) */
  const notifyResult = useAdminResultToast(ko);
  const toast = useAdminToast();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [tab, setTab] = useState<DetailTab>("edit");
  const [childReload, setChildReload] = useState(0);
  /** 마지막으로 불러온 시각 — 공지 「게시 중」 판정 기준 (렌더 중 Date.now 금지) */
  const [loadedAtMs, setLoadedAtMs] = useState(0);

  // 편집 상태
  const [editTitle, setEditTitle] = useState("");
  const [editContent, setEditContent] = useState("");
  const [editBlocks, setEditBlocks] = useState<ImportedContentBlock[] | null>(null);
  const [editTopicId, setEditTopicId] = useState("");
  const [editImages, setEditImages] = useState<string[]>([]);
  const [editLocation, setEditLocation] = useState<CommunityPostLocationPick | null>(null);
  /** 고른 동네의 `locations` 행 id (서버와 같은 결정적 계산) — 같은 이름의 다른 시/군을 구분한다 */
  const [editLocationRowId, setEditLocationRowId] = useState<{ lguId: string; rowId: string | null } | null>(null);
  useEffect(() => {
    if (!editLocation) return;
    let alive = true;
    void lguLocationRowIdClient(editLocation.lguId).then((rowId) => {
      if (alive) setEditLocationRowId({ lguId: editLocation.lguId, rowId });
    });
    return () => {
      alive = false;
    };
  }, [editLocation]);
  const [editQuestion, setEditQuestion] = useState(false);
  /** 서식 글(C3) 편집기 — 시드 번호·현재 스냅샷·처음 스냅샷(변경 감지 기준) */
  const [richSeed, setRichSeed] = useState(0);
  const [richSnap, setRichSnap] = useState<RichDocSnapshot | null>(null);
  const [richBase, setRichBase] = useState<string | null>(null);

  // 시트 추가 입력
  const [fault, setFault] = useState<"" | "operator" | "member">("");
  const [faultNeeded, setFaultNeeded] = useState(false);
  const [pinScope, setPinScope] = useState<"feed" | "topic">("feed");
  const [pinUntil, setPinUntil] = useState("");
  const [noticeEnds, setNoticeEnds] = useState("");
  const [imageTarget, setImageTarget] = useState<{ id: string; url: string } | null>(null);
  /** 숨기기·삭제 응답의 열린 신고 종결 결과 (C5) — 결과 배너에 붙인다 */
  const reportCloseRef = useRef<{ closed: number; warning: boolean } | null>(null);
  /** 상세 저장 뒤 사진 표 맞추기 실패 (서버 `imageRowsWarning`) — 결과 배너를 경고(노란색)로 (재감사 8) */
  const imageRowsWarnRef = useRef(false);

  const resetForm = useCallback((p: PostDetail) => {
    setEditTitle(String(p.title ?? ""));
    setEditContent(String(p.content ?? ""));
    setEditBlocks(p.origin_kind === "imported" ? asBlocks(p.content_blocks) : null);
    setEditTopicId(String(p.topic_id ?? ""));
    setEditImages(imageUrlsOf(p));
    setEditLocation(null);
    setEditQuestion(p.is_question === true);
    setRichSnap(null);
    setRichBase(null);
    setRichSeed((n) => n + 1);
  }, []);

  const load = useCallback(
    async (opts: { keepDraft?: boolean } = {}) => {
      if (!id) return;
      const r = await communityJsonFetch<{ post?: PostDetail }>(`/api/admin/community/engine/posts/${encodeURIComponent(id)}`);
      if (!r.ok || !r.json.post) {
        setLoadErr({ code: r.ok ? "not_found" : r.code, status: r.ok ? 404 : r.status });
        setLoading(false);
        return;
      }
      setLoadErr(null);
      setLoadedAtMs(Date.now());
      setPost(r.json.post);
      if (!opts.keepDraft) resetForm(r.json.post);
      setLoading(false);
      setChildReload((n) => n + 1);
    },
    [id, resetForm]
  );

  useEffect(() => {
    void load();
  }, [load]);

  const isImported = post?.origin_kind === "imported";
  const blocksMode = isImported && editBlocks !== null;
  /** 서식 있는 native 글 (C3) — 회원 글쓰기 편집기로 서식을 유지한 채 고친다 */
  const richBlocks = !isImported ? asBlocks(post?.content_blocks) : null;
  const richMode = richBlocks !== null;
  const original = useMemo(
    () => ({
      title: String(post?.title ?? ""),
      content: String(post?.content ?? ""),
      blocks: JSON.stringify(post?.origin_kind === "imported" ? asBlocks(post?.content_blocks) : null),
      topicId: String(post?.topic_id ?? ""),
      images: imageUrlsOf(post),
      question: post?.is_question === true,
    }),
    [post]
  );
  const onRichChange = useCallback((snap: RichDocSnapshot) => {
    setRichSnap(snap);
    const key = JSON.stringify({ c: snap.content, b: snap.blocks });
    setRichBase((prev) => prev ?? key);
  }, []);
  const titleChanged = editTitle !== original.title;
  const contentChanged = !blocksMode && !richMode && editContent !== original.content;
  const blocksChanged = blocksMode && JSON.stringify(editBlocks) !== original.blocks;
  const richChanged =
    richMode && richSnap !== null && richBase !== null && JSON.stringify({ c: richSnap.content, b: richSnap.blocks }) !== richBase;
  const topicChanged = editTopicId !== original.topicId;
  const imagesChanged = !isImported && !sameList(editImages, original.images);
  /**
   * 같은 동네를 다시 골랐으면 바뀐 것이 아니다 (재감사 9) — 고른 시/군의 `locations` 행 id(서버와 같은 결정적 계산)와
   * 지금 저장된 location_id 를 비교한다. 행 id 를 아직 못 구했으면 이름으로 비교한다(같은 이름의 다른 시/군도 저장 가능해야 하므로
   * 행 id 가 나오면 그것이 우선).
   */
  const pickRowId = editLocation && editLocationRowId?.lguId === editLocation.lguId ? editLocationRowId.rowId : null;
  const locationChanged = editLocation
    ? pickRowId
      ? pickRowId !== (post?.location_id ?? null)
      : isCommunityPostLocationPickChanged(editLocation, post?.region_label)
    : false;
  const questionChanged = editQuestion !== original.question;
  const dirty =
    titleChanged || contentChanged || blocksChanged || richChanged || topicChanged || imagesChanged || locationChanged || questionChanged;
  const richBusy = richMode && richSnap !== null && (richSnap.uploadingCount > 0 || richSnap.failedCount > 0);

  const promotions = post?.running_promotions ?? [];
  const showFault = promotions.length > 0 || faultNeeded;

  const openSheet = (s: Sheet) => {
    setFault("");
    setPinScope("feed");
    setPinUntil("");
    setNoticeEnds("");
    setSheet(s);
  };

  const settle = useCallback(
    (kind: CommunitySheetSettle, okMessage: string, opts: { keepDraft?: boolean; moderated?: boolean } = {}) => {
      setSheet(null);
      const reports = reportCloseRef.current;
      reportCloseRef.current = null;
      const imageRowsWarn = imageRowsWarnRef.current;
      imageRowsWarnRef.current = false;
      if (kind === "done") {
        if (imageRowsWarn) {
          notifyResult({ ok: true, tone: "warning", message: `${okMessage} ${tr("admin_info_share_image_rows_warning")}` });
        } else if (reports?.warning) {
          notifyResult({ ok: true, tone: "warning", message: `${okMessage} ${tr("admin_info_share_e_reports_close_warning")}` });
        } else {
          toast.success(reports && reports.closed > 0 ? `${okMessage} · ${tr("admin_info_share_e_reports_closed", { n: reports.closed })}` : okMessage);
        }
        if (opts.moderated) invalidateCommunityFeedCachesAfterPostModeration(id);
        void load({ keepDraft: false });
      } else if (kind === "stale") {
        notifyResult({ ok: false, code: tr("admin_community_post_stale") });
        void load({ keepDraft: opts.keepDraft });
      } else {
        notifyResult({ ok: false, code: tr("admin_community_post_gone") });
        void load();
      }
    },
    [id, load, tr, notifyResult, toast]
  );

  const patchPost = useCallback(
    async (body: Record<string, unknown>) => {
      const r = await communityJsonFetch<{ closedReportIds?: string[]; reportCloseWarning?: boolean; imageRowsWarning?: boolean }>(
        `/api/admin/community/engine/posts/${encodeURIComponent(id)}`,
        {
          method: "PATCH",
          body: { expectedUpdatedAt: post?.updated_at ?? "", ...body },
        }
      );
      if (r.ok) {
        const closed = Array.isArray(r.json.closedReportIds) ? r.json.closedReportIds.length : 0;
        reportCloseRef.current = closed > 0 || r.json.reportCloseWarning ? { closed, warning: r.json.reportCloseWarning === true } : null;
        imageRowsWarnRef.current = r.json.imageRowsWarning === true;
      }
      if (!r.ok && r.code === "promotion_fault_required") {
        // D-10: 서버가 상위노출 중이라고 알려 오면 이 시트 안에서 귀책을 묻는다 (아래 선택지가 나타남).
        setFaultNeeded(true);
        return { ok: false, status: 400, code: tr("admin_community_postd_promotion_fault_needed") };
      }
      if (!r.ok && r.code === "promotion_end_failed") {
        // 상위노출 종료에 실패하면 서버가 글을 바꾸지 않는다 — 최신 상태(남은 주문)를 다시 읽는다.
        void load({ keepDraft: true });
      }
      return toCommunitySheetResult(r, language);
    },
    [id, language, post?.updated_at, load, tr]
  );

  if (loading) {
    return (
      <div className="space-y-3">
        <BackLink href={backHref} />
        <AdminLoadingState ko={ko} />
      </div>
    );
  }
  if (!post) {
    return (
      <div className="space-y-3">
        <BackLink href={backHref} />
        <AdminErrorState
          ko={ko}
          code={loadErr?.code === "not_found" ? "not_found" : loadErr?.code}
          httpStatus={loadErr?.status}
          onRetry={() => {
            setLoading(true);
            void load();
          }}
        />
      </div>
    );
  }

  const status = String(post.status ?? "active");
  const title = String(post.title ?? "").trim() || tr("admin_community_comments_no_title");
  const slug = String(post.topic_slug ?? post.category ?? "").trim();
  const reportCount = Number(post.report_count ?? 0);
  const images = Array.isArray(post.images) ? post.images : [];
  const imageIdByUrl = new Map(images.filter((i) => i.id).map((i) => [i.url, i.id]));
  const pinned = post.is_pinned_now === true;
  const noticeLive =
    post.is_notice === true && (!post.notice_ends_at || Date.parse(post.notice_ends_at) > loadedAtMs);
  const selectedTopic = topics.find((t) => t.id === editTopicId);
  const editableTopics = topics.filter((t) => t.is_active || t.id === original.topicId);
  const questionAllowed = selectedTopic?.allow_question === true;
  /** 본문 안 사진 — 회원 글 images SSOT 처럼 본문 순서가 우선이라 사진 줄에서 끌어 옮기지 않는다 */
  const bodyImageUrls = new Set(
    richMode
      ? richSnap?.imageUrls ?? richBlocksImageUrls(richBlocks ?? [])
      : extractImageUrlsFromInterleavedContent(editContent)
  );

  const summaryRows: { label: string; value: ReactNode }[] = [
    {
      label: tr("admin_community_postd_row_origin"),
      value: <CommunityStatusBadge domain="origin_kind" value={post.origin_kind ?? "member"} ko={ko} />,
    },
    {
      label: tr("admin_community_comments_col_author"),
      value: (
        <span className="flex flex-col gap-0.5">
          <span className="flex flex-wrap items-center gap-2">
            <CommunityAuthorCell
              userId={post.user_id}
              nickname={post.author_nickname ?? post.author_label}
              handle={post.author_username}
              origin={post.origin_kind}
              sourceName={post.public_attribution_name}
            />
            {post.origin_kind === "member" && post.user_id ? (
              <Link
                href={communityDetailHref(`/admin/community/members/${encodeURIComponent(post.user_id)}`, selfHref)}
                className="rounded-ui-rect border border-sam-border px-1.5 py-0.5 text-[12px] font-medium text-sam-fg hover:bg-sam-app"
                data-community-post-author-action="1"
              >
                {tr("admin_info_share_e_author_action")}
              </Link>
            ) : null}
            {post.origin_kind === "member" && post.user_id ? (
              // S3·S12 「이 글 작성자」에게 알림 — 정보 공유 알림 보내기를 「이 글 작성자」+ 이 글로 연다 (§5-4 작성자 칸)
              <AdminActionLink
                href={communityNotifyPostAuthorHref(id)}
                variant="secondary"
                size="sm"
                data-community-post-author-notify="1"
              >
                {tr("admin_info_share_scope_n_notify_author")}
              </AdminActionLink>
            ) : null}
          </span>
          {post.origin_kind !== "member" && post.display_author_name ? (
            <span className="sam-text-xxs text-sam-muted">
              {tr("admin_community_post_detail_display_name", { name: post.display_author_name })}
            </span>
          ) : null}
          {post.origin_kind === "admin" && post.author_label ? (
            <span className="sam-text-xxs text-sam-muted">
              {tr("admin_community_post_detail_admin_author", { name: post.author_label })}
            </span>
          ) : null}
        </span>
      ),
    },
    ...(isImported && post.public_attribution_url
      ? [
          {
            label: tr("admin_community_postd_row_original"),
            value: (
              <a href={post.public_attribution_url} target="_blank" rel="noreferrer" className="text-sam-info hover:underline">
                {post.public_attribution_name || tr("admin_community_postd_view_original")}
              </a>
            ),
          },
        ]
      : []),
    {
      label: tr("admin_community_comments_filter_topic"),
      value: slug ? (
        <Link href={`${COMMUNITY_POSTS_LIST_PATH}?topicSlug=${encodeURIComponent(slug)}`} className="text-sam-info hover:underline">
          {topicNameOf(slug)}
        </Link>
      ) : (
        "—"
      ),
    },
    { label: tr("admin_community_comments_col_status"), value: <CommunityStatusBadge domain="content_status" value={status} ko={ko} /> },
    { label: tr("admin_community_postd_row_published_at"), value: pht(post.published_at ?? post.created_at) },
    { label: tr("admin_community_comments_col_created"), value: pht(post.created_at) },
    { label: tr("admin_community_postd_row_updated_at"), value: pht(post.updated_at) },
    {
      label: tr("admin_community_reports_col_reports"),
      value: (
        <Link href={`/admin/community/reports?targetId=${encodeURIComponent(id)}`} className="text-sam-info hover:underline">
          {tr("admin_count_items", { n: formatAdminNumber(reportCount) })}
        </Link>
      ),
    },
    {
      label: tr("admin_community_postd_row_reactions"),
      value: (
        <span>
          {tr("admin_community_post_detail_likes_n", { n: formatAdminNumber((post.like_count ?? 0) + (post.like_count_added ?? 0)) })} ·{" "}
          <Link
            href={communityDetailHref(`/admin/community/comments?postId=${encodeURIComponent(id)}`, selfHref)}
            className="text-sam-info hover:underline"
          >
            {tr("admin_community_post_detail_comments_n", { n: formatAdminNumber(post.comment_count ?? 0) })}
          </Link>{" "}
          · {tr("admin_community_post_detail_views_n", { n: formatAdminNumber((post.view_count ?? 0) + (post.view_count_added ?? 0)) })}
          <CommunityPostCountsBreakdown
            viewActual={post.view_count ?? 0}
            viewAdded={post.view_count_added ?? 0}
            likeActual={post.like_count ?? 0}
            likeAdded={post.like_count_added ?? 0}
          />
          <CommunityPostCountsHistory postId={id} />
        </span>
      ),
    },
    {
      label: tr("admin_community_postd_row_last_action"),
      value: post.moderated_at ? (
        <span>
          {post.moderated_by_label || tr("admin_community_dash_admin_fallback")} · {pht(post.moderated_at)}
          {post.moderation_reason ? (
            <span className="block text-sam-muted">
              {tr("admin_community_post_detail_reason", { reason: post.moderation_reason })}
            </span>
          ) : null}
        </span>
      ) : (
        tr("admin_community_import_sources_none")
      ),
    },
    {
      label: tr("admin_community_postd_row_admin_edit"),
      value: post.last_admin_edit_at ? (
        <span>
          {post.last_edited_by_label || tr("admin_community_dash_admin_fallback")} · {pht(post.last_admin_edit_at)}
          {post.last_edit_reason ? (
            <span className="block text-sam-muted">
              {tr("admin_community_post_detail_reason", { reason: post.last_edit_reason })}
            </span>
          ) : null}
        </span>
      ) : (
        tr("admin_community_import_sources_none")
      ),
    },
    {
      label: tr("admin_community_postd_row_pin"),
      value: pinned ? (
        <span>
          <AdminToneBadge tone="progress">{adminCommunityLabel("pin_scope", post.pin_scope, ko).label}</AdminToneBadge>{" "}
          {post.pinned_until ? `~ ${pht(post.pinned_until)}` : tr("admin_community_postd_no_deadline")}
          <span className="block text-sam-muted">
            {post.pinned_by_label || tr("admin_community_dash_admin_fallback")}
            {post.pin_reason ? ` · ${tr("admin_community_postd_reason_inline", { reason: isCommunityNoticePinReasonCode(post.pin_reason) ? tr("admin_info_share_pin_reason_notice") : post.pin_reason })}` : ""}
          </span>
        </span>
      ) : (
        tr("admin_community_postd_not_pinned")
      ),
    },
    {
      label: tr("admin_community_postd_row_notice"),
      value: post.is_notice ? (
        <span>
          {tr("admin_community_post_detail_notice_label")} · {post.notice_starts_at ? pht(post.notice_starts_at) : tr("admin_community_postd_immediately")} ~{" "}
          {post.notice_ends_at ? pht(post.notice_ends_at) : tr("admin_community_postd_no_end_time")}{" "}
          <Link href="/admin/community/notices" className="text-sam-info hover:underline">
            {tr("admin_community_post_detail_link_notices")}
          </Link>
        </span>
      ) : (
        tr("admin_community_postd_not_notice")
      ),
    },
    {
      label: tr("admin_community_postd_row_promotion"),
      value: (
        <span className="flex flex-col gap-0.5">
          {promotions.length > 0 ? (
            promotions.map((p) => (
              <span key={p.id}>
                <AdminToneBadge tone={adminCommunityLabel("promotion_status", p.orderStatus, ko).tone}>
                  {adminCommunityLabel("promotion_status", p.orderStatus, ko).label}
                </AdminToneBadge>{" "}
                {p.endAt ? `~ ${pht(p.endAt)}` : ""}
              </span>
            ))
          ) : (
            <span>{tr("admin_community_post_detail_no_active_promotion")}</span>
          )}
          <Link
            href={communityPromotionHref(promotions.length === 1 && promotions[0]?.id ? promotions[0].id : id)}
            className="text-sam-info hover:underline"
            data-community-post-promotion-link="1"
          >
            {tr("admin_info_share_e_promo_list_link")}
          </Link>
        </span>
      ),
    },
  ];

  const sheetRows = [
    { label: tr("admin_community_comments_col_post"), value: tr("admin_community_comments_row_quote", { text: title.slice(0, 40) }) },
    { label: tr("admin_community_comments_col_author"), value: post.origin_kind === "member" ? post.author_label || "—" : adminCommunityLabel("origin_kind", post.origin_kind, ko).label },
    { label: tr("admin_community_comments_row_status"), value: adminCommunityLabel("content_status", status, ko).label },
  ];

  const faultPicker = showFault ? (
    <CommunityPromotionFaultPicker value={fault} onChange={setFault} />
  ) : null;

  const actionDisabled = !canContent || !!sheet;
  const actionButtons = (
    <div className="flex flex-wrap items-center justify-end gap-2" data-community-post-actions="1">
      {/* CTA SSOT §5-4 게시글 상세 조치 줄: 상단 고정/해제(L1) · 공지로 올리기/공지 종료(L1) · 숨기기(경고 L2) · 삭제(위험 L2) · 영구 삭제(위험 L3) */}
      {status === "active" ? (
        pinned ? (
          <>
            {/* 「고정 수정」(L1) — 이미 고정된 글의 범위·마감 (공지 편집기와 같은 서버 함수 · S3 · 재감사 13) */}
            <AdminActionButton
              variant="secondary"
              disabled={actionDisabled}
              title={noPermTitle}
              data-community-post-action="pin_edit"
              onClick={() => {
                openSheet("pin_edit");
                setPinScope(post.pin_scope === "topic" ? "topic" : "feed");
                setPinUntil(utcIsoToManilaLocalInput(post.pinned_until ?? null));
              }}
            >
              {tr("admin_info_share_pin_edit_btn")}
            </AdminActionButton>
            <AdminActionButton variant="secondary" disabled={actionDisabled} title={noPermTitle} onClick={() => openSheet("unpin")}>
              {tr("admin_community_post_detail_act_unpin")}
            </AdminActionButton>
          </>
        ) : (
          <AdminActionButton variant="secondary" disabled={actionDisabled} title={noPermTitle} onClick={() => openSheet("pin")}>
            {tr("admin_community_post_detail_act_pin")}
          </AdminActionButton>
        )
      ) : null}
      {noticeLive ? (
        <AdminActionButton variant="warning" disabled={actionDisabled} title={noPermTitle} onClick={() => openSheet("notice_end")}>
          {tr("admin_community_notices_row_end")}
        </AdminActionButton>
      ) : status === "active" ? (
        <AdminActionButton variant="secondary" disabled={actionDisabled} title={noPermTitle} onClick={() => openSheet("notice_start")}>
          {tr("admin_info_share_e_notice_start")}
        </AdminActionButton>
      ) : null}
      {status === "active" ? (
        <AdminActionButton variant="warning" disabled={actionDisabled} title={noPermTitle} onClick={() => openSheet("hide")}>
          {tr("admin_community_post_detail_act_hide")}
        </AdminActionButton>
      ) : (
        <AdminActionButton variant="secondary" disabled={actionDisabled} title={noPermTitle} onClick={() => openSheet("restore")}>
          {status === "deleted" ? tr("admin_community_postd_restore_btn") : tr("admin_community_comments_action_restore")}
        </AdminActionButton>
      )}
      {status !== "deleted" ? (
        <AdminActionButton variant="danger" disabled={actionDisabled} title={noPermTitle} onClick={() => openSheet("delete")}>
          {tr("admin_community_post_detail_act_delete")}
        </AdminActionButton>
      ) : (
        <AdminActionButton
          variant="danger"
          disabled={actionDisabled || !isSuperAdmin}
          title={isSuperAdmin ? noPermTitle : tr("admin_community_posts_super_admin_only")}
          onClick={() => openSheet("hard_delete")}
          data-community-post-hard-delete="1"
        >
          {tr("admin_community_posts_hard_delete_btn")}
        </AdminActionButton>
      )}
    </div>
  );

  const saveBody = (): Record<string, unknown> => {
    const body: Record<string, unknown> = {};
    if (titleChanged) body.title = editTitle.trim();
    if (richMode) {
      if (richChanged && richSnap) body.contentBlocks = richSnap.blocks;
    } else if (contentChanged) body.content = editContent;
    if (blocksChanged && editBlocks) body.contentBlocks = normalizeEditedBlocks(editBlocks);
    if (topicChanged && selectedTopic) {
      body.topicId = selectedTopic.id;
      body.topicSlug = selectedTopic.slug;
    }
    if (imagesChanged) body.images = editImages;
    if (editLocation && locationChanged) body.locationLguId = editLocation.lguId;
    if (questionChanged) body.isQuestion = editQuestion;
    return body;
  };

  const editTab = (
    <div className="space-y-3" data-community-post-edit="1">
      {isImported ? (
        <p className="rounded-ui-rect border border-sam-info bg-sam-info-soft px-3 py-2 text-[13px] text-sam-fg">
          {tr("admin_community_post_detail_imported_edit_notice")}
        </p>
      ) : null}
      <label className="block space-y-1">
        <span className="text-[12px] font-medium text-sam-muted">{tr("admin_community_post_detail_field_title")}</span>
        <input className={FIELD} value={editTitle} disabled={!canContent} onChange={(e) => setEditTitle(e.target.value)} />
      </label>
      <label className="block space-y-1">
        <span className="text-[12px] font-medium text-sam-muted">{tr("admin_community_post_detail_field_category")}</span>
        <select
          className={FIELD}
          value={editTopicId}
          disabled={!canContent || topics.length === 0}
          onChange={(e) => {
            const next = e.target.value;
            setEditTopicId(next);
            // 질문 허용이 아닌 주제로 옮기면 「질문으로 표시」를 끈다 (서버도 question_not_allowed 로 막는다)
            if (!topics.find((t) => t.id === next)?.allow_question) setEditQuestion(false);
          }}
        >
          {!editableTopics.some((t) => t.id === editTopicId) ? <option value={editTopicId}>{topicNameOf(slug)}</option> : null}
          {editableTopics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <div className="space-y-1">
        <span className="text-[12px] font-medium text-sam-muted">{tr("admin_community_post_detail_field_body")}</span>
        {blocksMode && editBlocks ? (
          <CommunityPostBlocksEditor blocks={editBlocks} onChange={setEditBlocks} disabled={!canContent} />
        ) : richMode && richBlocks ? (
          canContent ? (
            <CommunityPostRichBodyEditor
              initialBlocks={richBlocks}
              seedKey={richSeed}
              ownerUserId={post.user_id ?? null}
              maxImages={Math.max(0, COMMUNITY_MAX_IMAGES - editImages.filter((u) => !bodyImageUrls.has(u)).length)}
              onChange={onRichChange}
            />
          ) : (
            <p className="whitespace-pre-wrap rounded-ui-rect border border-sam-border px-2.5 py-1.5 text-[13px] text-sam-fg">
              {original.content}
            </p>
          )
        ) : (
          <textarea
            className={`${FIELD} min-h-[260px]`}
            value={editContent}
            disabled={!canContent}
            onChange={(e) => setEditContent(e.target.value)}
          />
        )}
      </div>
      {isImported ? (
        images.length > 0 ? (
          <div className="space-y-1">
            <span className="text-[12px] font-medium text-sam-muted">
              {tr("admin_community_post_images_heading", { count: images.length })}
            </span>
            <div className="flex flex-wrap gap-2" data-community-post-images="1">
              {images.map((img) => (
                <div key={img.id || img.url} className="flex w-24 flex-col gap-1">
                  <div className="h-24 w-24 overflow-hidden rounded-ui-rect border border-sam-border">
                    <SamarketThumbnail roundedClassName="rounded-ui-rect" src={img.url} alt="" className="h-full w-full" size={96} />
                  </div>
                  {img.id ? (
                    <AdminActionButton
                      variant="danger"
                      className="w-full px-1 text-[12px]"
                      disabled={!canContent || !!sheet || dirty}
                      title={noPermTitle ?? (dirty ? tr("admin_community_post_image_delete_dirty") : undefined)}
                      onClick={() => {
                        setImageTarget({ id: img.id, url: img.url });
                        openSheet("image_delete");
                      }}
                    >
                      {tr("admin_community_post_image_delete")}
                    </AdminActionButton>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null
      ) : (
        <>
          <CommunityPostPhotoStrip
            images={editImages}
            onChange={setEditImages}
            disabled={!canContent || !!sheet}
            lockedUrls={bodyImageUrls}
            isNew={(url) => !original.images.includes(url)}
            onRemove={(url) => {
              const savedId = imageIdByUrl.get(url);
              if (!savedId) {
                setEditImages((prev) => prev.filter((u) => u !== url));
                return;
              }
              // 저장된 사진은 저장소 정리까지 하는 사진 삭제(사유 L2)로 — 다른 변경을 저장한 뒤에
              setImageTarget({ id: savedId, url });
              openSheet("image_delete");
            }}
            removeDisabled={(url) => imageIdByUrl.has(url) && dirty}
            removeTitle={(url) => (imageIdByUrl.has(url) && dirty ? tr("admin_community_post_image_delete_dirty") : undefined)}
          />
          <CommunityPostLocationField
            currentLabel={post.region_label ? String(post.region_label) : null}
            picked={editLocation}
            onPick={setEditLocation}
            onClear={() => setEditLocation(null)}
            disabled={!canContent || !!sheet}
          />
          <label className="flex items-center gap-2 text-[13px] text-sam-fg" data-community-post-question="1">
            <input
              type="checkbox"
              checked={editQuestion}
              disabled={!canContent || !!sheet || (!questionAllowed && !editQuestion)}
              onChange={(e) => setEditQuestion(e.target.checked)}
            />
            {tr("admin_info_share_e_question_label")}
            <span className="text-[12px] text-sam-muted">
              {questionAllowed ? tr("admin_info_share_e_question_hint") : tr("admin_info_share_e_question_not_allowed")}
            </span>
          </label>
        </>
      )}
      <div
        className="sticky bottom-0 z-10 -mx-1 flex items-center justify-between gap-2 border-t border-sam-border bg-sam-surface px-1 py-2"
        data-community-post-edit-footer="1"
      >
        <AdminActionButton variant="neutral" disabled={!dirty || !!sheet} onClick={() => resetForm(post)}>
          {tr("admin_community_post_detail_edit_cancel")}
        </AdminActionButton>
        <span className="text-[12px] text-sam-muted">{dirty ? tr("admin_community_postd_unsaved") : tr("admin_community_settings_no_change")}</span>
        <AdminActionButton
          variant="primary"
          disabled={!canContent || !dirty || !editTitle.trim() || !!sheet || richBusy}
          title={noPermTitle}
          onClick={() => openSheet("save")}
        >
          {tr("admin_community_post_detail_edit_save")}
        </AdminActionButton>
      </div>
    </div>
  );

  return (
    <div className="space-y-3 pb-4" data-community-admin-detail="post">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackLink href={backHref} />
        <a
          href={`/philife/${encodeURIComponent(id)}`}
          target="_blank"
          rel="noreferrer"
          className="text-[13px] font-medium text-sam-info hover:underline"
          data-community-post-view-in-app="1"
        >
          {tr("admin_info_share_e_view_in_app")}
        </a>
      </div>
      <AdminPageHeader titleKey="admin_s7m_post_detail_title" />
      <header className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="min-w-0 text-[16px] font-semibold text-sam-fg [overflow-wrap:anywhere]">{title}</h2>
        <span className="flex gap-1">
          <CommunityStatusBadge domain="content_status" value={status} ko={ko} />
          {post.is_notice ? <AdminToneBadge tone="progress">{tr("admin_community_posts_badge_notice")}</AdminToneBadge> : null}
          {pinned ? <AdminToneBadge tone="progress">{tr("admin_community_posts_badge_pinned")}</AdminToneBadge> : null}
        </span>
      </header>
      <CommunitySummaryCard rows={summaryRows} />
      {actionButtons}

      <CommunityTabs
        tabs={[
          { value: "edit", label: tr("admin_community_postd_tab_edit") },
          { value: "comments", label: tr("admin_info_share_e_tab_comments"), count: Number(post.comment_count ?? 0) },
          { value: "revisions", label: tr("admin_community_postd_tab_revisions") },
          { value: "records", label: tr("admin_community_postd_tab_records") },
        ]}
        value={tab}
        onChange={(v) => setTab(v as DetailTab)}
      />
      <div className="rounded-ui-rect border border-sam-border bg-sam-surface p-3">
        {tab === "edit" ? editTab : null}
        {tab === "comments" ? (
          <CommunityPostCommentsTab postId={id} total={Number(post.comment_count ?? 0)} returnTo={selfHref} reloadKey={childReload} />
        ) : null}
        {tab === "revisions" ? (
          <CommunityPostRevisionsTab
            postId={id}
            current={{
              title: original.title,
              content: original.content,
              content_blocks: post.content_blocks,
              topic_slug: slug,
              images: post.image_urls,
              region_label: post.region_label ?? null,
              is_question: post.is_question ?? null,
            }}
            topicNameOf={topicNameOf}
            reloadKey={childReload}
          />
        ) : null}
        {tab === "records" ? <CommunityPostRecordsTab postId={id} reportCount={reportCount} reloadKey={childReload} /> : null}
      </div>

      <AdminTechDetails ko={ko}>
        <div>{tr("admin_community_post_detail_tech_post_id", { id })}</div>
        {post.user_id ? <div>{tr("admin_community_post_detail_tech_author_id", { id: post.user_id })}</div> : null}
        {post.topic_id ? (
          <div>{tr("admin_community_post_detail_tech_topic_id", { id: post.topic_id, slug })}</div>
        ) : null}
        <div>{tr("admin_community_post_detail_tech_origin", { value: String(post.origin_kind ?? "") })}</div>
        <div>{tr("admin_community_post_detail_tech_version", { value: String(post.updated_at ?? "") })}</div>
      </AdminTechDetails>

      {sheet === "hide" || sheet === "delete" ? (
        <CommunityActionSheet
          moderationReasons
          title={sheet === "hide" ? tr("admin_community_postd_hide_title") : tr("admin_community_postd_delete_title")}
          rows={sheetRows}
          notice={
            sheet === "hide"
              ? tr("admin_community_postd_notice_hide")
              : tr("admin_community_postd_notice_delete")
          }
          reason={{ minLength: 2, placeholder: tr("admin_community_postd_reason_placeholder_moderate") }}
          ready={!showFault || fault !== ""}
          destructive={sheet === "delete"}
          confirmLabel={sheet === "hide" ? tr("admin_community_comments_action_hide") : tr("admin_community_comments_action_delete")}
          onSubmit={(reason) =>
            patchPost({
              status: sheet === "hide" ? "hidden" : "deleted",
              reason,
              ...(fault ? { promotionFault: fault } : {}),
            })
          }
          onClose={() => setSheet(null)}
          onSettled={(k) => settle(k, sheet === "hide" ? tr("admin_community_postd_hidden_msg") : tr("admin_community_postd_deleted_msg"), { moderated: true, keepDraft: true })}
        >
          {faultPicker}
        </CommunityActionSheet>
      ) : null}
      {sheet === "restore" ? (
        <CommunityActionSheet
          title={status === "deleted" ? tr("admin_community_postd_restore_title") : tr("admin_community_postd_reopen_title")}
          rows={sheetRows}
          notice={tr("admin_community_postd_notice_restore")}
          reason={null}
          confirmLabel={status === "deleted" ? tr("admin_community_postd_restore_btn") : tr("admin_community_comments_action_restore")}
          onSubmit={() => patchPost({ status: "active" })}
          onClose={() => setSheet(null)}
          onSettled={(k) => settle(k, tr("admin_community_postd_reopened_msg"), { keepDraft: true })}
        />
      ) : null}
      {sheet === "save" ? (
        <CommunityActionSheet
          moderationReasons
          title={tr("admin_community_post_detail_save_title")}
          rows={[
            ...sheetRows.slice(0, 1),
            {
              label: tr("admin_community_postd_row_changes"),
              value: [
                titleChanged ? tr("admin_community_postd_field_title") : "",
                contentChanged || blocksChanged || richChanged ? tr("admin_community_postd_field_body") : "",
                topicChanged ? tr("admin_community_comments_filter_topic") : "",
                imagesChanged ? tr("admin_info_share_e_field_photos") : "",
                locationChanged ? `${tr("admin_info_share_e_field_location")} (${editLocation?.name ?? ""})` : "",
                questionChanged ? tr("admin_info_share_e_field_question") : "",
              ]
                .filter(Boolean)
                .join(", "),
            },
          ]}
          notice={tr("admin_community_postd_notice_save")}
          reason={{ minLength: 2, placeholder: tr("admin_community_postd_reason_placeholder_edit") }}
          confirmLabel={tr("admin_community_postd_save_btn")}
          onSubmit={(reason) => patchPost({ ...saveBody(), reason })}
          onClose={() => setSheet(null)}
          onSettled={(k) => settle(k, tr("admin_community_postd_saved_msg"), { keepDraft: true })}
        />
      ) : null}
      {sheet === "image_delete" && imageTarget ? (
        <CommunityActionSheet
          title={tr("admin_community_post_image_delete_title")}
          rows={[
            ...sheetRows.slice(0, 2),
            {
              label: tr("admin_community_post_image_delete_target"),
              value: (
                <span className="inline-block h-16 w-16 overflow-hidden rounded-ui-rect border border-sam-border align-middle">
                  <SamarketThumbnail roundedClassName="rounded-ui-rect" src={imageTarget.url} alt="" className="h-full w-full" size={64} />
                </span>
              ),
            },
          ]}
          notice={tr("admin_community_post_image_delete_notice")}
          reason={{ minLength: 2, placeholder: tr("admin_community_post_image_delete_reason_placeholder") }}
          destructive
          confirmLabel={tr("admin_community_post_image_delete")}
          onSubmit={async (reason) => {
            const r = await communityJsonFetch(
              `/api/admin/community/engine/posts/${encodeURIComponent(id)}/images/${encodeURIComponent(imageTarget.id)}`,
              { method: "DELETE", body: { expectedUpdatedAt: post?.updated_at ?? "", reason } }
            );
            return toCommunitySheetResult(r, language);
          }}
          onClose={() => {
            setSheet(null);
            setImageTarget(null);
          }}
          onSettled={(k) => {
            setImageTarget(null);
            settle(k, tr("admin_community_post_image_delete_done"), { moderated: true });
          }}
        />
      ) : null}
      {sheet === "pin" ? (
        <CommunityActionSheet
          title={tr("admin_community_posts_badge_pinned")}
          rows={sheetRows.slice(0, 2)}
          notice={tr("admin_community_post_detail_pin_notice")}
          reason={{ minLength: 2, placeholder: tr("admin_community_post_detail_pin_reason_placeholder") }}
          ready={pinScope === "feed" || Boolean(slug)}
          confirmLabel={tr("admin_community_posts_badge_pinned")}
          onSubmit={async (reason) => {
            const until = pinUntil ? manilaLocalInputToUtcIso(pinUntil) : null;
            const r = await communityJsonFetch(`/api/admin/community/engine/posts/${encodeURIComponent(id)}/pin`, {
              method: "POST",
              body: { scope: pinScope, until, reason },
            });
            return toCommunitySheetResult(r, language);
          }}
          onClose={() => setSheet(null)}
          onSettled={(k) => settle(k, tr("admin_community_post_detail_pinned_done"), { keepDraft: true })}
        >
          <fieldset className="space-y-1 text-[13px]">
            <legend className="font-semibold text-sam-fg">{tr("admin_community_post_detail_pin_scope")}</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="pin-scope" checked={pinScope === "feed"} onChange={() => setPinScope("feed")} />
              {tr("admin_community_post_detail_pin_scope_feed")}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="pin-scope"
                checked={pinScope === "topic"}
                disabled={!slug}
                onChange={() => setPinScope("topic")}
              />
              {tr("admin_community_post_detail_pin_scope_topic", { topic: topicNameOf(slug) })}
            </label>
          </fieldset>
          <label className="block space-y-1 text-[13px]">
            <span className="font-semibold text-sam-fg">{tr("admin_community_post_detail_pin_until")}</span>
            <input type="datetime-local" className={FIELD} value={pinUntil} onChange={(e) => setPinUntil(e.target.value)} />
          </label>
        </CommunityActionSheet>
      ) : null}
      {sheet === "pin_edit" ? (
        <CommunityActionSheet
          title={tr("admin_info_share_pin_edit_title")}
          rows={sheetRows.slice(0, 2)}
          notice={tr("admin_info_share_pin_edit_notice")}
          reason={null}
          ready={pinScope === "feed" || Boolean(slug)}
          confirmLabel={tr("admin_info_share_pin_edit_save")}
          onSubmit={async () => {
            const until = pinUntil ? manilaLocalInputToUtcIso(pinUntil) : null;
            const r = await communityJsonFetch(`/api/admin/community/engine/posts/${encodeURIComponent(id)}/pin`, {
              method: "PATCH",
              body: { scope: pinScope, until, expectedUpdatedAt: post?.updated_at ?? "" },
            });
            if (!r.ok && r.status === 409 && r.code === "stale") return { ok: false as const, status: 409, code: r.code };
            return toCommunitySheetResult(r, language);
          }}
          onClose={() => setSheet(null)}
          onSettled={(k) => settle(k, tr("admin_info_share_pin_edit_done"), { keepDraft: true })}
        >
          <fieldset className="space-y-1 text-[13px]">
            <legend className="font-semibold text-sam-fg">{tr("admin_community_post_detail_pin_scope")}</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="pin-edit-scope" checked={pinScope === "feed"} onChange={() => setPinScope("feed")} />
              {tr("admin_community_post_detail_pin_scope_feed")}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="pin-edit-scope"
                checked={pinScope === "topic"}
                disabled={!slug}
                onChange={() => setPinScope("topic")}
              />
              {tr("admin_community_post_detail_pin_scope_topic", { topic: topicNameOf(slug) })}
            </label>
          </fieldset>
          <label className="block space-y-1 text-[13px]">
            <span className="font-semibold text-sam-fg">{tr("admin_community_post_detail_pin_until")}</span>
            <input type="datetime-local" className={FIELD} value={pinUntil} onChange={(e) => setPinUntil(e.target.value)} />
          </label>
        </CommunityActionSheet>
      ) : null}
      {sheet === "unpin" ? (
        <CommunityActionSheet
          title={tr("admin_community_post_detail_unpin")}
          rows={sheetRows.slice(0, 1)}
          notice={tr("admin_community_post_detail_unpin_notice")}
          reason={null}
          confirmLabel={tr("admin_community_post_detail_unpin")}
          onSubmit={async () => {
            const r = await communityJsonFetch(`/api/admin/community/engine/posts/${encodeURIComponent(id)}/pin`, {
              method: "DELETE",
              body: { expectedUpdatedAt: post?.updated_at ?? "" },
            });
            if (!r.ok && r.status === 409 && r.code === "stale") return { ok: false as const, status: 409, code: r.code };
            return toCommunitySheetResult(r, language);
          }}
          onClose={() => setSheet(null)}
          onSettled={(k) => settle(k, tr("admin_community_post_detail_unpinned_done"), { keepDraft: true })}
        />
      ) : null}
      {sheet === "notice_start" ? (
        <CommunityActionSheet
          title={tr("admin_info_share_e_notice_start")}
          rows={sheetRows.slice(0, 2)}
          notice={tr("admin_info_share_e_notice_start_notice")}
          reason={null}
          confirmLabel={tr("admin_info_share_e_notice_start")}
          onSubmit={async () => {
            const r = await communityJsonFetch(`/api/admin/community/notices/${encodeURIComponent(id)}`, {
              method: "PATCH",
              body: {
                action: "start",
                expectedUpdatedAt: post?.updated_at ?? "",
                startsAt: null,
                endsAt: noticeEnds ? manilaLocalInputToUtcIso(noticeEnds) : null,
              },
            });
            return toCommunitySheetResult(r, language);
          }}
          onClose={() => setSheet(null)}
          onSettled={(k) => settle(k, tr("admin_info_share_e_notice_started"), { keepDraft: true })}
        >
          <label className="block space-y-1 text-[13px]">
            <span className="font-semibold text-sam-fg">{tr("admin_community_notices_field_ends")}</span>
            <input type="datetime-local" className={FIELD} value={noticeEnds} onChange={(e) => setNoticeEnds(e.target.value)} />
            <span className="sam-text-xxs text-sam-muted">{tr("admin_community_notices_ends_hint")}</span>
          </label>
        </CommunityActionSheet>
      ) : null}
      {sheet === "notice_end" ? (
        <CommunityActionSheet
          title={tr("admin_community_notices_end_title")}
          rows={sheetRows.slice(0, 1)}
          notice={tr("admin_community_notices_end_notice")}
          reason={null}
          confirmLabel={tr("admin_community_notices_row_end")}
          onSubmit={async () =>
            toCommunitySheetResult(
              await communityJsonFetch(`/api/admin/community/notices/${encodeURIComponent(id)}`, {
                method: "PATCH",
                body: { action: "end", expectedUpdatedAt: post?.updated_at ?? "", alsoHide: false },
              }),
              language
            )
          }
          onClose={() => setSheet(null)}
          onSettled={(k) => settle(k, tr("admin_community_notices_ended"), { keepDraft: true })}
        />
      ) : null}
      {sheet === "hard_delete" ? (
        <CommunityActionSheet
          moderationReasons
          title={tr("admin_info_share_e_hard_title")}
          rows={sheetRows}
          notice={tr("admin_info_share_e_hard_notice")}
          reason={{ minLength: 2, placeholder: tr("admin_community_posts_hard_reason_placeholder") }}
          // L3 재입력 = 대상명 (설계 v2 §5-4 · E2): 글 제목 (목록 영구 삭제와 같은 규칙)
          retypeValue={(String(post.title ?? "").trim() || id).slice(0, 40)}
          destructive
          confirmLabel={tr("admin_community_posts_hard_delete_btn")}
          onSubmit={async (reason) => {
            const r = await communityJsonFetch<{ deleted?: string[]; blocked?: Array<{ id: string; reason: string }> }>(
              "/api/admin/community/engine/posts/bulk-delete",
              { method: "POST", body: { ids: [id], reason } }
            );
            if (!r.ok) return toCommunitySheetResult(r, language);
            if ((r.json.deleted ?? []).includes(id)) return { ok: true as const };
            const why = r.json.blocked?.find((b) => b.id === id)?.reason ?? "";
            const key = COMMUNITY_HARD_DELETE_BLOCK_KEY[why];
            return {
              ok: false as const,
              status: 400,
              code: tr("admin_info_share_e_hard_blocked", { reason: key ? tr(key) : why || "—" }),
            };
          }}
          onClose={() => setSheet(null)}
          onSettled={(k) => {
            setSheet(null);
            if (k === "done") {
              invalidateCommunityFeedCachesAfterPostModeration(id);
              router.replace(backHref);
              return;
            }
            settle(k, tr("admin_info_share_e_hard_done"));
          }}
        />
      ) : null}
    </div>
  );
}

function BackLink({ href }: { href: string }) {
  const { t: tr } = useI18n();
  return (
    <Link href={href} className="inline-block text-[13px] font-medium text-sam-muted hover:text-sam-fg hover:underline">
      {tr("admin_community_post_detail_back_to_list")}
    </Link>
  );
}
