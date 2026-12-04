"use client";

import { resolveTradePostCurrency } from "@/lib/trade/trade-price-currency";
import { localizeTradeAppendNoteMarker } from "@/lib/trade/trade-lifecycle-policy";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MapPin } from "lucide-react";
import { useRouter } from "next/navigation";
import type { ChatRoomSource } from "@/lib/types/chat";
import type { PostWithMeta } from "@/lib/posts/schema";
import type { CategoryWithSettings } from "@/lib/categories/types";
import { getCategoryBySlugOrId } from "@/lib/categories/getCategoryById";
import { getCategoryHref } from "@/lib/categories/getCategoryHref";
import {
  peekTradeListReturnHref,
  resolveTradeDetailListReturnHref,
} from "@/lib/trade/location/trade-list-return-href";
import { readPreviousInAppHistoryHref } from "@/lib/navigation/fixed-destination-back";
import {
  armTradeMarketProductCompositionBack,
  peekTradeMarketProductComposition,
  publishTradeMarketProductCompositionStanding,
  retainTradeDetailSurfaceNode,
  setTradeDetailSurfacePhase,
  subscribeTradeMarketProductComposition,
} from "@/lib/trade/marketplace/trade-market-product-composition";
import { resolveTradePostListingLocationLine } from "@/lib/posts/post-listing-location-label";
import { formatPrice, parseMetaAmount } from "@/lib/utils/format";
import { tradeListingAgeLabel } from "@/lib/trade/marketplace/trade-listing-age";
import { useTradeListingNowMs } from "@/lib/trade/marketplace/use-trade-listing-now";
import { getUserProfile } from "@/lib/users/getUserProfile";
import { getFavoriteStatus } from "@/lib/favorites/getFavoriteStatus";
import { toggleFavorite } from "@/lib/favorites/toggleFavorite";
import {
  POST_FAVORITE_CHANGED_EVENT,
  type PostFavoriteChangedDetail,
} from "@/lib/favorites/post-favorite-events";
import { postOwnedByUserId, postTradeListingOwnerUserId } from "@/lib/chats/post-author-user-id";
import { PostCommunityCommentsSection } from "@/components/post/PostCommunityCommentsSection";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { incrementPostViewCount } from "@/lib/posts/incrementViewCount";
import { getCurrentUserIdForDb } from "@/lib/auth/get-current-user";
import { TEST_AUTH_CHANGED_EVENT } from "@/lib/auth/test-auth-store";
import { getSupabaseClient } from "@/lib/supabase/client";
import { getAppSettings } from "@/lib/app-settings";
import { useShellHydrated } from "@/lib/ui/use-shell-hydrated";
import { DEFAULT_APP_SETTINGS } from "@/lib/admin-settings/admin-settings-utils";
import { resolveJobDetailDirection } from "@/lib/jobs/resolve-job-detail-direction";
import { JobDetailHeader, JobDetailTypeStatusChips } from "@/components/jobs/JobDetailHeader";
import { JobDetailContextNote } from "@/components/jobs/JobDetailContextNote";
import { JobsExtendedDetailExtras } from "@/components/jobs/JobsExtendedDetailExtras";
import { useWriteCategory } from "@/contexts/WriteCategoryContext";
import { useSetMainTier1ExtrasOptional } from "@/contexts/MainTier1ExtrasContext";
import { ProductImageGallery } from "@/components/product/detail/ProductImageGallery";
import {
  imageResolveTradePostDetailImageUrls,
} from "@/lib/image";
import { TRADE_POST_DETAIL_BOTTOM_PRIMARY_CTA } from "@/components/product/detail/product-detail-bottom-constants";
import { TradeListingStatusBadge } from "@/components/post/TradeListingStatusBadge";
import { resolveMarketplacePublicListingStatus } from "@/lib/trade/marketplace/public-listing-status";
import { getCarTradeLabel } from "@/lib/posts/car-trade-label";
import {
  isReDealTypeRent,
  isReDealTypeSale,
  tradeDetailReRentSummary,
  tradeDetailReSaleSummary,
  tradeDetailChatBlockTitle,
  tradeDetailViewsLine,
  tradeDetailFavoritesLine,
} from "@/lib/trade/post-detail-i18n";
import { resolveTradeCompositionProfileId } from "@/lib/trade/category-form/composition-seeds";
import { resolveTradeCompositionRootRow } from "@/lib/trade/category-form/resolve-for-category";
import {
  detailSpecSectionTitleKey,
  resolveDetailSpecProfileId,
  resolveTradeDetailSpecSkipFieldIds,
} from "@/lib/trade/category-form/detail-spec-route";
import { resolveTradeDetailCtaPolicy } from "@/lib/trade/category-form/cta-policy";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { resolveOwnerPostApiErrorText } from "@/lib/posts/owner-post-api-error-text";
import { dibayAlert, dibayConfirm } from "@/components/ui/dibay-overlay";
import { withTradeBoostListingNote } from "@/lib/promotion/trade-boost-listing-notice";
import { shouldBlockNewItemChatForBuyer } from "@/lib/trade/reserved-item-chat";
import { POST_DETAIL_SELLER_ANCHOR_ID } from "@/lib/posts/post-detail-anchors";
import {
  isAdminModeratedTradePost,
  ownerLockKeyFromResponse,
  ownerDeleteLockHintKey,
  ownerDeleteLockedFromPost,
  ownerEditLockHintKey,
  ownerEditLockedFromPost,
} from "@/lib/posts/post-list-owner-menu";
import type { PublicSellerProfileDTO } from "@/lib/users/map-profile-to-public-seller";
import { incomingCallPeerNicknameLabel } from "@/lib/users/user-label";
import { PostDetailMoreBottomSheet } from "@/components/post/PostDetailMoreBottomSheet";
import { openTradeSupport } from "@/lib/support/trade-support-entry";
import { ReportReasonModal } from "@/components/post/ReportReasonModal";
import { PostDetailSellerMoreSheet } from "@/components/post/PostDetailSellerMoreSheet";
import { PostDetailRelatedSections } from "@/components/post/PostDetailRelatedSections";
import { TradeCompositionDetailSection } from "@/components/post/TradeCompositionDetailSection";
import { TradeAdQuickSheet } from "@/components/trade/seller-ad/TradeAdQuickSheet";
import { SectorHeaderActionButton } from "@/components/layout/sector-header/SectorHeaderActionButton";
import { AppBackButton } from "@/components/navigation/AppBackButton";
import { TradeDetailInlineChatCard } from "@/components/post/TradeDetailInlineChatCard";
import { setTradeChatFirstMessage } from "@/lib/chats/trade-chat-first-message-client";
import { APP_MAIN_COLUMN_MAX_WIDTH_CLASS } from "@/lib/ui/app-content-layout";
import { clearTradeChatPrepareTimer } from "@/lib/chats/clear-trade-chat-prepare-timer";
import {
  openCreateTradeChat,
  openExistingTradeChat,
  isTradeChatTargetSameAsSlideHostRoom,
  prefetchTradeChatEntry,
} from "@/lib/chats/trade-chat-entry-navigation";
import {
  KASAMA_TRADE_CHAT_ROOM_RESOLVED,
  type TradeChatRoomResolvedDetail,
} from "@/lib/chats/trade-chat-room-resolved-event";
import { normalizeSellerListingState } from "@/lib/products/seller-listing-state";
import { jobApplyErrorText } from "@/lib/trade/trade-api-error-text";
import {
  recordRouteEntryFetchNetworkFromResources,
  recordRouteEntryFirstContentRender,
  recordRouteEntryFirstInteractive,
  recordRouteEntryFullRender,
  recordRouteEntryJsonParseComplete,
  recordRouteEntryRouteTotalMs,
  scheduleRouteEntryToPaint,
} from "@/lib/runtime/samarket-runtime-debug";
import { recordTradeDetailTotalMs } from "@/lib/trade/trade-c2c-perf-metrics";
import { useDibayShareSheet } from "@/components/share/use-dibay-share-sheet";
import { DibayHeaderShareButton } from "@/components/share/DibayHeaderShareButton";
import { SECTOR_HEADER_ACTION_CLASS } from "@/lib/ui/sector-header-classes";
import { buildShareUrl } from "@/lib/share/share-url";
import { runSingleFlight } from "@/lib/http/run-single-flight";
import { PHILIFE_FEED_INSET_X_CLASS } from "@/lib/philife/philife-flat-ui-classes";
import {
  TRADE_FB_DETAIL_HERO_TITLE,
  TRADE_FB_DETAIL_PRICE,
  TRADE_FB_DETAIL_BODY,
  TRADE_FB_DETAIL_FOOTNOTE,
  TRADE_FB_DETAIL_META_HELP,
  TRADE_FB_DETAIL_IMAGE_SECTION,
  TRADE_FB_DETAIL_SECTION,
  TRADE_FB_DETAIL_SECTION_HEAD,
  TRADE_FB_DETAIL_SELLER_NAME,
  TRADE_FB_DETAIL_CHIP,
} from "@/lib/ui/trade-write-fb-ui";
import { CrewRepBadge } from "@/components/trust/CrewRep";
import { CrewRepPeerButton } from "@/components/trust/CrewRepPeerButton";
import { useRequireAuthAction } from "@/hooks/use-require-auth-action";
import { useTradePostDetailSlideHost } from "@/components/community-messenger/room/phase2/TradePostDetailSlideHostContext";
import { isPostEligibleForPromotionBoost, postHasTradePromotionOverlay } from "@/lib/promotion/trade-promotion-overlay";
import { usePostTranslation } from "@/lib/post-translation/use-post-translation.client";
import { stripUsedCarTradeDirectionPrefix } from "@/lib/trade/used-car-title-direction";
import { PostTranslationToggle } from "@/components/post-translation/PostTranslationToggle";

/** 거래 상세 — FB형 연속 섹션 스택(글쓰기와 동일 밀도) */
const TRADE_POST_DETAIL_FB_STACK_CLASS = `${PHILIFE_FEED_INSET_X_CLASS} space-y-0 pt-0`;
/** 상세 제목 줄 `TradeListingStatusBadge` — 목록·상세 규격 단일화 */
const TRADE_DETAIL_STATUS_BADGE_CLASS =
  `!inline-flex !h-6 !items-center !rounded-[4px] !border-0 !px-2 !py-0 !text-[12px] !leading-none`;
/** 읽기 감사 2026-12-05 시안: 금액 위 상태 칩 — 거래 가능(판매중 등) = 초록, 끝난 글 = 회색 */
const TRADE_DETAIL_STATUS_BADGE_LIVE_CLASS = `${TRADE_DETAIL_STATUS_BADGE_CLASS} !bg-sam-primary-soft !font-bold !text-sam-primary`;
const TRADE_DETAIL_STATUS_BADGE_DONE_CLASS = `${TRADE_DETAIL_STATUS_BADGE_CLASS} !bg-sam-surface-muted !font-medium !text-sam-muted`;
/** 댓글·오버플로 잠금 해제 — `sam-card` 단일 규격 */
const POST_DETAIL_COMMUNITY_CARD_CLASS = "sam-card !overflow-visible";


type PostDetailSellerAuthor = {
  id: string;
  nickname: string | null;
  username?: string | null;
  display_name?: string | null;
  avatar_url: string | null;
  trustScore: number;
};

function PostDetailSellerProfileRow({
  author,
  regionLine,
}: {
  author: PostDetailSellerAuthor | null;
  regionLine: React.ReactNode;
}) {
  const { t } = useI18n();
  /** Member Identity: nickname only (no @dibay_id on trade detail) */
  const displayName =
    incomingCallPeerNicknameLabel(author?.nickname) || t("trade_detail_seller_fallback");
  const label = displayName;
  const initial = label.charAt(0).toUpperCase() || "?";
  return (
    <div className="flex min-w-0 items-center justify-between gap-3">
      <div className="flex min-w-0 flex-1 items-center">
        <SamarketThumbnail
          src={author?.avatar_url}
          size={38}
          roundedClassName="rounded-full"
          className="mr-2.5 bg-sam-surface-muted text-[13px] font-bold text-sam-muted"
          fallbackSrc=""
          fallbackNode={<span aria-hidden>{initial}</span>}
        />
        <div className="min-w-0 flex-1">
          <p className={TRADE_FB_DETAIL_SELLER_NAME}>{displayName}</p>
          {regionLine}
        </div>
      </div>
      {author?.id ? (
        <CrewRepPeerButton userId={author.id} score={author.trustScore ?? 50} name={displayName} />
      ) : (
        <CrewRepBadge score={author?.trustScore ?? 50} />
      )}
    </div>
  );
}

/** 거래 상세 본문 — 본인 글 포인트 홍보 CTA (sticky 하단 바 금지 · 홍보 시트와 겹침 방지) */
function TradePostDetailInlinePromoteCta({ onTradeAdOpen }: { onTradeAdOpen: () => void }) {
  const { safeT } = useI18n();
  /** 시안 v3: 내 글 상세 = 「광고하기」 → 광고하기 창 */
  const promoteLabel = safeT("trade_ad_cta");
  return (
    <button type="button" className={`w-full ${TRADE_POST_DETAIL_BOTTOM_PRIMARY_CTA}`} onClick={onTradeAdOpen}>
      {promoteLabel}
    </button>
  );
}

interface PostDetailViewProps {
  post: PostWithMeta;
  sellerProfile?: PublicSellerProfileDTO | null;
  related?: {
    sellerItems: PostWithMeta[];
    similarItems: PostWithMeta[];
    ads: PostWithMeta[];
  };
  /** RSC `Suspense` 슬롯 — related 를 본문 이후 스트리밍할 때(거래 상세 핫패스). */
  relatedSectionsSlot?: ReactNode;
  /** RSC에서 시드 — 동일 세션이면 `room-id` GET 생략 */
  viewerTradeRoomBootstrap?: {
    viewerUserId: string;
    roomId: string | null;
    source: ChatRoomSource | null;
    messengerRoomId?: string | null;
  };
  initialRouteTotalMs?: number;
  /** RSC 세션 UUID — 클라 세션보다 먼저 소유자 UI 표시 */
  serverViewerUserId?: string;
}

export function PostDetailView({
  post,
  sellerProfile = null,
  related,
  relatedSectionsSlot,
  viewerTradeRoomBootstrap,
  initialRouteTotalMs,
  serverViewerUserId,
}: PostDetailViewProps) {
  const { t, safeT } = useI18n();
  /** v5: 거래 작성 시각 = 목록 카드와 같은 규칙(`trade-listing-age`) · 마운트 후 표시 */
  const listingNowMs = useTradeListingNowMs();
  const router = useRouter();
  const tradePostDetailSlideHost = useTradePostDetailSlideHost();
  const requireAction = useRequireAuthAction();
  /** 「번역 보기」(2026-12-04) — 번역됨이면 화면의 제목·상품 설명만 번역 값. 가격·항목·건물 이름은 원문 그대로 */
  const postTranslation = usePostTranslation({ domain: "trade", postId: post.id, title: post.title, content: post.content });
  const translatedPost = postTranslation.translation;
  const shownTitle = translatedPost ? translatedPost.title : (post.title ?? "");
  const shownContent = translatedPost ? translatedPost.content : (post.content ?? "");
  const rootRef = useRef<HTMLDivElement | null>(null);
  /** `undefined`: 세션 확인 전 — 동기 프로필 캐시만 쓰면 유휴 후 캐시가 비어 로그아웃으로 오인될 수 있음 */
  const [resolvedViewerId, setResolvedViewerId] = useState<string | null | undefined>(() => {
    const s = typeof serverViewerUserId === "string" ? serverViewerUserId.trim() : "";
    return s ? s : undefined;
  });

  useEffect(() => {
    let cancelled = false;
    const resolveViewer = async () => {
      const id = (await getCurrentUserIdForDb())?.trim() || null;
      if (!cancelled) {
        setResolvedViewerId((prev) => (prev === id ? prev : id));
      }
    };
    void resolveViewer();
    const onTestAuthChange = () => {
      void resolveViewer();
    };
    window.addEventListener(TEST_AUTH_CHANGED_EVENT, onTestAuthChange);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void resolveViewer();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const sb = getSupabaseClient();
    const authSub = sb?.auth.onAuthStateChange(() => {
      void resolveViewer();
    });
    return () => {
      cancelled = true;
      window.removeEventListener(TEST_AUTH_CHANGED_EVENT, onTestAuthChange);
      document.removeEventListener("visibilitychange", onVisibility);
      authSub?.data.subscription.unsubscribe();
    };
  }, []);

  /** 카테고리 로드 전 폴백 — 거래 상세는 `/market` 이 안전 */
  const [backHref, setBackHref] = useState("/market");
  const [category, setCategory] = useState<CategoryWithSettings | null>(null);
  /** Option SSOT — ROOT topic. Child category is list narrowing only. */
  const [compositionRoot, setCompositionRoot] = useState<CategoryWithSettings | null>(null);
  const [author, setAuthor] = useState<PostDetailSellerAuthor | null>(() =>
    sellerProfile?.id
      ? {
          id: sellerProfile.id,
          nickname: sellerProfile.nickname,
          username: sellerProfile.username ?? null,
          display_name: sellerProfile.display_name ?? null,
          avatar_url: sellerProfile.avatar_url,
          trustScore: sellerProfile.trustScore,
        }
      : null
  );
  /** `/api/users/.../public-profile` — 기본 거래 주소 동네(글 지역이 비었을 때) */
  const [sellerTradeLocationLine, setSellerTradeLocationLine] = useState<string | null>(
    () => sellerProfile?.tradeLocationLine?.trim() || null
  );
  const [isFavorite, setIsFavorite] = useState(false);
  /** P-3 (F3): 「관심 N」 — 트리거가 유지하는 `posts.favorite_count`, 찜 토글 응답(live COUNT)으로 갱신 */
  const [favoriteTotal, setFavoriteTotal] = useState(() =>
    typeof post.favorite_count === "number" ? Math.max(0, post.favorite_count) : 0
  );
  const [jobApplyBusy, setJobApplyBusy] = useState(false);
  const [jobApplyDone, setJobApplyDone] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  /**
   * 채팅 CTA navigation once-guard.
   * 연타 시 `openCreateTradeChat`/`openExistingTradeChat` 이 replace·push 를 반복하지 않게 한다.
   * API create-or-get inflight 와 별개 — 네비만 1회.
   */
  const [chatCtaBusy, setChatCtaBusy] = useState(false);
  const chatNavStartedRef = useRef(false);
  const tradeChatPrepareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [chatError, setChatError] = useState("");
  /** 거래 글: 이 글·본인·판매자 기준으로 이미 열린 채팅방 (상품↔채팅 연동) */
  const [existingTradeRoomId, setExistingTradeRoomId] = useState<string | null>(() =>
    viewerTradeRoomBootstrap ? viewerTradeRoomBootstrap.roomId : null
  );
  const [existingTradeRoomSource, setExistingTradeRoomSource] = useState<ChatRoomSource | null>(() =>
    viewerTradeRoomBootstrap ? viewerTradeRoomBootstrap.source : null
  );
  const [existingTradeMessengerId, setExistingTradeMessengerId] = useState<string | null>(() =>
    viewerTradeRoomBootstrap?.messengerRoomId && typeof viewerTradeRoomBootstrap.messengerRoomId === "string"
      ? viewerTradeRoomBootstrap.messengerRoomId.trim() || null
      : null
  );
  const [detailMoreOpen, setDetailMoreOpen] = useState(false);
  const [sellerMoreOpen, setSellerMoreOpen] = useState(false);
  const [promoteSheetOpen, setPromoteSheetOpen] = useState(false);
  const [sellerSheetBusy, setSellerSheetBusy] = useState(false);

  /**
   * 앱 설정은 기기 저장값(localStorage) — 서버는 기본값만 안다. hydration 첫 렌더는 기본값으로 서버와 같게(검색 감사 S3).
   * 앱 안 이동(hydration 아님)은 처음부터 저장값.
   */
  const shellHydratedForSettings = useShellHydrated();
  const appSettings = shellHydratedForSettings ? getAppSettings() : DEFAULT_APP_SETTINGS;
  const chatEnabled = appSettings.chatEnabled !== false;
  const allowChatAfterSold = appSettings.allowChatAfterSold === true;
  const reportEnabled = appSettings.reportEnabled !== false;
  /** 이 글 가격 통화 = 저장값(meta.currency) → 없으면 앱 기본 (한국 주소 지원 3단계) */
  const defaultCurrency = resolveTradePostCurrency(post.meta, appSettings.defaultCurrency || DEFAULT_APP_SETTINGS.defaultCurrency);

  const tradeListingOwnerUserId = useMemo(
    () => postTradeListingOwnerUserId(post as unknown as Record<string, unknown>),
    [post.author_id, post.user_id]
  );

  const isOwnPost =
    resolvedViewerId !== undefined &&
    resolvedViewerId !== null &&
    postOwnedByUserId(post as unknown as Record<string, unknown>, resolvedViewerId);
  const postStatusLower = String(post.status ?? "").toLowerCase();
  const listingState = normalizeSellerListingState(post.seller_listing_state, post.status);
  const canApplyTradeAd = isOwnPost && post.type !== "community" && postStatusLower === "active";
  const showSellerMoreMenu =
    isOwnPost && post.type !== "community" && !["deleted", "blinded"].includes(postStatusLower);
  const isTradeDetail = post.type !== "community";
  const promoteBuyerPrimaryActions = !isOwnPost && isTradeDetail;
  /** 지워졌거나 가려진 글은 공유하지 않는다(머리글 공유 아이콘을 그리지 않음) */
  const canShareListing = !["deleted", "blinded"].includes(postStatusLower);
  /**
   * 공유 = 머리글 1곳(Owner 2026-11-14 §N-3) → 기기 공유 창 바로(`useDibayShareSheet`).
   * 머리글은 이 아래 화면 정보(가격·지역)보다 먼저 등록되므로, 누를 때 최신 함수를 부르도록 ref 로 잇는다.
   */
  const { openShare, shareSheet } = useDibayShareSheet();
  const shareActionRef = useRef<() => void>(() => {});
  const onHeaderShare = useCallback(() => shareActionRef.current(), []);

  const ownerMenuPost = useMemo(
    () => ({
      author_id: post.author_id,
      status: post.status,
      seller_listing_state: post.seller_listing_state,
      meta: (post.meta as Record<string, unknown> | null) ?? null,
      moderation_state: (post as { moderation_state?: string | null }).moderation_state ?? null,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- moderation_state 는 post 행 필드
    [post.author_id, post.status, post.seller_listing_state, post.meta, (post as { moderation_state?: string | null }).moderation_state]
  );
  const sellerSheetEditLocked = ownerEditLockedFromPost(ownerMenuPost);
  const sellerSheetDeleteLocked = ownerDeleteLockedFromPost(ownerMenuPost);

  /**
   * 조회수·관심 수는 조회 기록 응답의 실제 값으로 바꾼다 — 첫 화면 글 행은 서버 공유 캐시(최대 60초)라
   * 숫자는 캐시 밖에서 맞춘다 (설계 2026-12-01 §6).
   */
  const [liveViewCount, setLiveViewCount] = useState<number | null>(null);
  /** 하트를 누른 뒤에는 조회 기록 응답(더 옛 값)으로 관심 수를 덮지 않는다 (재감사 2026-12-01) */
  const favoriteTouchedRef = useRef(false);
  useEffect(() => {
    let alive = true;
    setLiveViewCount(null);
    favoriteTouchedRef.current = false;
    void incrementPostViewCount(post.id).then((counts) => {
      if (!alive || !counts) return;
      if (typeof counts.view_count === "number") setLiveViewCount(counts.view_count);
      if (typeof counts.favorite_count === "number" && !favoriteTouchedRef.current) {
        setFavoriteTotal(Math.max(0, counts.favorite_count));
      }
    });
    return () => {
      alive = false;
    };
  }, [post.id]);

  useEffect(() => {
    if (resolvedViewerId === undefined) return;
    if (resolvedViewerId === null || post.type === "community") {
      setExistingTradeRoomId(null);
      setExistingTradeRoomSource(null);
      setExistingTradeMessengerId(null);
      return;
    }
    if (postOwnedByUserId(post as unknown as Record<string, unknown>, resolvedViewerId)) {
      setExistingTradeRoomId(null);
      setExistingTradeRoomSource(null);
      setExistingTradeMessengerId(null);
      return;
    }
    if (
      viewerTradeRoomBootstrap &&
      resolvedViewerId === viewerTradeRoomBootstrap.viewerUserId
    ) {
      setExistingTradeRoomId(viewerTradeRoomBootstrap.roomId);
      setExistingTradeRoomSource(viewerTradeRoomBootstrap.source);
      const mid =
        typeof viewerTradeRoomBootstrap.messengerRoomId === "string"
          ? viewerTradeRoomBootstrap.messengerRoomId.trim()
          : "";
      setExistingTradeMessengerId(mid || null);
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const res = await runSingleFlight(`trade:item-room-id:get:${post.id}`, () =>
          fetch(`/api/chat/item/room-id?itemId=${encodeURIComponent(post.id)}`, {
            credentials: "include",
            cache: "no-store",
          })
        );
        if (cancelled) return;
        if (!res.ok) {
          setExistingTradeRoomId(null);
          setExistingTradeRoomSource(null);
          setExistingTradeMessengerId(null);
          return;
        }
        const data = (await res.clone().json().catch(() => ({}))) as {
          roomId?: unknown;
          source?: unknown;
          messengerRoomId?: unknown;
        };
        if (cancelled) return;
        setExistingTradeRoomId(typeof data?.roomId === "string" ? data.roomId : null);
        setExistingTradeRoomSource(
          data?.source === "chat_room" || data?.source === "product_chat" ? data.source : null
        );
        const mid = typeof data?.messengerRoomId === "string" ? data.messengerRoomId.trim() : "";
        setExistingTradeMessengerId(mid || null);
      } catch {
        if (!cancelled) {
          setExistingTradeRoomId(null);
          setExistingTradeRoomSource(null);
          setExistingTradeMessengerId(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [post, post.id, post.type, resolvedViewerId, viewerTradeRoomBootstrap]);

  useEffect(() => {
    const onRoomResolved = (ev: Event) => {
      const d = (ev as CustomEvent<TradeChatRoomResolvedDetail>).detail;
      if (!d?.productId || d.productId !== post.id) return;
      setExistingTradeRoomId(d.roomId.trim());
      setExistingTradeRoomSource(d.roomSource === "product_chat" ? "product_chat" : "chat_room");
      const mid = typeof d.messengerRoomId === "string" ? d.messengerRoomId.trim() : "";
      setExistingTradeMessengerId(mid || null);
    };
    window.addEventListener(KASAMA_TRADE_CHAT_ROOM_RESOLVED, onRoomResolved);
    return () => window.removeEventListener(KASAMA_TRADE_CHAT_ROOM_RESOLVED, onRoomResolved);
  }, [post.id]);

  const writeCtx = useWriteCategory();

  useEffect(() => {
    let cancelled = false;
    setCompositionRoot(null);
    void (async () => {
      const c = await getCategoryBySlugOrId(post.category_id);
      if (cancelled || !c) return;
      setCategory(c);
      setBackHref(
        resolveTradeDetailListReturnHref({
          previousHref: readPreviousInAppHistoryHref(),
          remembered: peekTradeListReturnHref(),
          categoryHref: getCategoryHref(c),
        })
      );
      const parentId = typeof c.parent_id === "string" ? c.parent_id.trim() : "";
      if (!parentId) {
        setCompositionRoot(c);
        return;
      }
      const parent = await getCategoryBySlugOrId(parentId);
      if (cancelled) return;
      const byId = new Map<string, CategoryWithSettings>();
      byId.set(c.id, c);
      if (parent?.id) byId.set(parent.id, parent);
      setCompositionRoot(resolveTradeCompositionRootRow(c.id, byId) ?? c);
    })();
    return () => {
      cancelled = true;
    };
  }, [post.category_id]);

  const setMainTier1Extras = useSetMainTier1ExtrasOptional();
  const tradeDetailHeaderTitle = category?.name?.trim() || t("trade_detail_header_fallback");
  const armCompositionBackRef = useRef<() => boolean>(() => false);
  const [detailSurfacePhase, setDetailSurfacePhase] = useState<"entering" | "settled">("settled");

  useLayoutEffect(() => {
    const session = peekTradeMarketProductComposition();
    if (session?.direction === "forward" && session.listingId === post.id) {
      setDetailSurfacePhase("entering");
      setTradeDetailSurfacePhase(post.id, "entering");
      return;
    }
    setDetailSurfacePhase("settled");
    setTradeDetailSurfacePhase(post.id, "settled");
  }, [post.id]);

  useEffect(() => {
    return subscribeTradeMarketProductComposition(() => {
      const session = peekTradeMarketProductComposition();
      if (session?.direction === "forward" && session.listingId === post.id) return;
      if (session?.direction === "back" && session.listingId === post.id) return;
      setDetailSurfacePhase("settled");
    });
  }, [post.id]);

  useLayoutEffect(() => {
    if (!setMainTier1Extras) return;
    if (tradePostDetailSlideHost) {
      setMainTier1Extras({
        tier1: {
          titleText: tradeDetailHeaderTitle,
          preferHistoryBack: false,
          ariaLabel: t("tier1_back"),
          showHubQuickActions: false,
          leftSlot: (
            <AppBackButton
              onBack={() => {
                armCompositionBackRef.current();
                tradePostDetailSlideHost.closeSlide();
              }}
              ariaLabelKey="tier1_back"
            />
          ),
          rightSlot: canShareListing ? (
            <div className="flex shrink-0 items-center justify-end">
              <DibayHeaderShareButton onClick={onHeaderShare} buttonClassName={SECTOR_HEADER_ACTION_CLASS} />
            </div>
          ) : undefined,
        },
      });
      return () => setMainTier1Extras(null);
    }
    const showBuyerMore = !isOwnPost;
    const showSellerMore = showSellerMoreMenu;
    setMainTier1Extras({
      tier1: {
        titleText: tradeDetailHeaderTitle,
        /**
         * 항상 해당 카테고리 목록(`/market/{id}`)으로 (FIXED 목적지 유지).
         * 이동은 settle — 직전 기록이 그 목록이면 back, 아니면 replace (Q7: 루프·중복 없음).
         */
        preferHistoryBack: false,
        ariaLabel: t("trade_detail_back_to_list"),
        showHubQuickActions: false,
        leftSlot: (
          <AppBackButton
            preferHistoryBack={false}
            backHref={backHref}
            fixedBackHistory="settle"
            interceptBack={() => {
              armCompositionBackRef.current();
              retainTradeDetailSurfaceNode({ listingId: post.id, rootEl: rootRef.current });
              return false;
            }}
            ariaLabel={t("trade_detail_back_to_list")}
          />
        ),
        rightSlot: (
          <div className="flex shrink-0 items-center justify-end">
            {canShareListing ? (
              <DibayHeaderShareButton onClick={onHeaderShare} buttonClassName={SECTOR_HEADER_ACTION_CLASS} />
            ) : null}
            {showBuyerMore ? (
              <SectorHeaderActionButton
                onClick={() => setDetailMoreOpen(true)}
                aria-label={t("ui_product_more_aria")}
              >
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <circle cx="12" cy="5" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="12" cy="19" r="2" />
                </svg>
              </SectorHeaderActionButton>
            ) : showSellerMore ? (
              <SectorHeaderActionButton
                onClick={() => setSellerMoreOpen(true)}
                aria-label={t("ui_product_more_aria")}
              >
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                  <circle cx="12" cy="5" r="2" />
                  <circle cx="12" cy="12" r="2" />
                  <circle cx="12" cy="19" r="2" />
                </svg>
              </SectorHeaderActionButton>
            ) : null}
          </div>
        ),
      },
    });
    return () => setMainTier1Extras(null);
  }, [
    setMainTier1Extras,
    tradeDetailHeaderTitle,
    backHref,
    isOwnPost,
    showSellerMoreMenu,
    tradePostDetailSlideHost,
    canShareListing,
    onHeaderShare,
    t,
  ]);

  useLayoutEffect(() => {
    recordRouteEntryRouteTotalMs("product_detail", initialRouteTotalMs);
    if (typeof initialRouteTotalMs === "number" && Number.isFinite(initialRouteTotalMs)) {
      recordTradeDetailTotalMs(initialRouteTotalMs);
    }
    if (typeof window !== "undefined") {
      recordRouteEntryFetchNetworkFromResources("product_detail", [
        window.location.pathname,
        encodeURIComponent(window.location.pathname),
        "_rsc=",
      ]);
    }
    recordRouteEntryJsonParseComplete("product_detail");
  }, [initialRouteTotalMs]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const title = root.querySelector("h2");
    const sellerBlock = root.querySelector('[data-post-detail-seller="true"]');
    if (title && sellerBlock) {
      recordRouteEntryFirstContentRender("product_detail");
      scheduleRouteEntryToPaint("product_detail");
    }
    const enabledChatButton = root.querySelector(
      '[data-post-detail-action-bar="true"] button:not([disabled]), [data-post-detail-action-bar="true"] a[href]'
    );
    if (enabledChatButton instanceof HTMLElement) {
      recordRouteEntryFirstInteractive("product_detail");
    }
    const descriptionBlock = root.querySelector("h3 + p, ul, [data-post-detail-seller=\"true\"]");
    const chatButton = root.querySelector('[data-post-detail-action-bar="true"] button, [data-post-detail-action-bar="true"] a[href]');
    const firstImage = root.querySelector("img");
    const imageReady =
      !firstImage || (firstImage instanceof HTMLImageElement && firstImage.complete && firstImage.naturalWidth > 0);
    if (title && descriptionBlock && chatButton && imageReady) {
      recordRouteEntryFullRender("product_detail");
    }
    if (firstImage instanceof HTMLImageElement && !imageReady) {
      const onLoad = () => recordRouteEntryFullRender("product_detail");
      firstImage.addEventListener("load", onLoad, { once: true });
      return () => firstImage.removeEventListener("load", onLoad);
    }
    return;
  }, [author, category?.id, post.content, post.id, resolvedViewerId]);

  useEffect(() => {
    if (!category || !writeCtx) return;
    const segment = category.slug?.trim() || String(category.id);
    writeCtx.setWriteCategorySlug(segment);
    return () => writeCtx.setWriteCategorySlug(null);
  }, [category, writeCtx]);

  useEffect(() => {
    const sellerUserId = tradeListingOwnerUserId?.trim();
    if (!sellerUserId) {
      setAuthor(null);
      setSellerTradeLocationLine(null);
      return;
    }
    if (sellerProfile?.id && sellerProfile.id === sellerUserId) {
      setAuthor({
        id: sellerProfile.id,
        nickname: sellerProfile.nickname,
        username: sellerProfile.username ?? null,
        display_name: sellerProfile.display_name ?? null,
        avatar_url: sellerProfile.avatar_url,
        trustScore: sellerProfile.trustScore,
      });
      setSellerTradeLocationLine(sellerProfile.tradeLocationLine?.trim() || null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const encodedSellerId = encodeURIComponent(sellerUserId);
        const res = await runSingleFlight(`users:${encodedSellerId}:public-profile`, () =>
          fetch(`/api/users/${encodedSellerId}/public-profile`, {
            cache: "no-store",
          })
        );
        const data = (await res.clone().json().catch(() => ({}))) as {
          ok?: boolean;
          profile?: PublicSellerProfileDTO;
        };
        if (cancelled) return;
        if (res.ok && data?.ok && data.profile?.id) {
          setAuthor({
            id: data.profile.id,
            nickname: data.profile.nickname,
            username: data.profile.username ?? null,
            display_name: data.profile.display_name ?? null,
            avatar_url: data.profile.avatar_url,
            trustScore: data.profile.trustScore,
          });
          const tradeLine = data.profile.tradeLocationLine?.trim();
          setSellerTradeLocationLine(tradeLine || null);
          return;
        }
      } catch {
        /* fallback below */
      }
      if (cancelled) return;
      const p = await getUserProfile(sellerUserId);
      if (cancelled) return;
      if (p) {
        setAuthor({
          id: p.id,
          nickname: p.nickname,
          avatar_url: p.avatar_url,
          trustScore: p.trustScore ?? p.speed ?? p.temperature ?? 50,
        });
        setSellerTradeLocationLine(null);
      } else {
        setAuthor(null);
        setSellerTradeLocationLine(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    tradeListingOwnerUserId,
    sellerProfile?.avatar_url,
    sellerProfile?.id,
    sellerProfile?.nickname,
    sellerProfile?.tradeLocationLine,
    sellerProfile?.trustScore,
  ]);

  useEffect(() => {
    getFavoriteStatus(post.id).then(setIsFavorite);
  }, [post.id]);

  useEffect(() => {
    const onFav = (event: Event) => {
      const detail = (event as CustomEvent<PostFavoriteChangedDetail>).detail;
      if (detail?.postId !== post.id || typeof detail.isFavorite !== "boolean") return;
      setIsFavorite(detail.isFavorite);
      favoriteTouchedRef.current = true;
      if (typeof detail.favoriteCount === "number") setFavoriteTotal(detail.favoriteCount);
    };
    window.addEventListener(POST_FAVORITE_CHANGED_EVENT, onFav);
    return () => window.removeEventListener(POST_FAVORITE_CHANGED_EVENT, onFav);
  }, [post.id]);

  /** 거래 H F-2: 상세 하트 처리 중 잠금 — 연타로 찜/해제가 뒤집히지 않게 한다 */
  const favoriteBusyRef = useRef(false);
  const handleFavorite = useCallback(async () => {
    if (favoriteBusyRef.current) return;
    favoriteBusyRef.current = true;
    favoriteTouchedRef.current = true;
    try {
      await requireAction("trade_favorite", async () => {
        const uid = (await getCurrentUserIdForDb())?.trim() || null;
        if (!uid) return;
        if (postOwnedByUserId(post as unknown as Record<string, unknown>, uid)) return;
        const prevFavorite = isFavorite;
        setIsFavorite(!prevFavorite);
        const res = await toggleFavorite(post.id, !prevFavorite);
        if (!res.ok) {
          setIsFavorite(prevFavorite);
        } else {
          setIsFavorite(res.isFavorite);
          favoriteTouchedRef.current = true;
          if (typeof res.favoriteCount === "number") setFavoriteTotal(res.favoriteCount);
        }
      });
    } finally {
      favoriteBusyRef.current = false;
    }
  }, [post, post.id, requireAction, isFavorite]);


  const chatBlockedByOtherReservation = useMemo(() => {
    if (post.type === "community") return false;
    if (resolvedViewerId === undefined || resolvedViewerId === null) return false;
    if (postOwnedByUserId(post as unknown as Record<string, unknown>, resolvedViewerId)) return false;
    if (existingTradeRoomId) return false;
    return shouldBlockNewItemChatForBuyer(post as unknown as Record<string, unknown>, resolvedViewerId);
  }, [post, resolvedViewerId, existingTradeRoomId]);
  /**
   * 거래 B C-1·C-2: 판매완료 글도 기존 채팅방은 이어서 들어간다. 새 방은 어드민 「판매 완료 후 채팅 허용」일 때만
   * (서버 `item-trade-chat-start-core` 와 같은 기준).
   */
  const chatBlockedByCompleted =
    listingState === "completed" && !existingTradeRoomId && !allowChatAfterSold;
  const chatBlockedByReservedState = listingState === "reserved" && !existingTradeRoomId;
  const chatBlockedByListingState = chatBlockedByCompleted || chatBlockedByReservedState;

  const prefetchTradeChatShell = useCallback(() => {
    prefetchTradeChatEntry(router, {
      productId: post.id,
      existingRoomId: existingTradeRoomId,
      existingRoomSource: existingTradeRoomSource,
      existingMessengerRoomId: existingTradeMessengerId,
    });
  }, [router, existingTradeRoomId, existingTradeRoomSource, existingTradeMessengerId, post.id]);

  const handleChat = useCallback(async () => {
    if (chatNavStartedRef.current) return;
    chatNavStartedRef.current = true;
    setChatCtaBusy(true);
    setChatError("");
    let navigated = false;
    try {
      await requireAction("trade_chat", async () => {
        if (navigated) return;
        const uid = (await getCurrentUserIdForDb())?.trim() || null;
        if (!uid) return;
        if (chatBlockedByCompleted) {
          setChatError(t("trade_detail_chat_blocked_completed"));
          return;
        }
        if (chatBlockedByReservedState) {
          setChatError(t("trade_detail_chat_blocked_reserved"));
          return;
        }
        if (existingTradeRoomId) {
          /**
           * 거래방 상세 슬라이드에서 대상이 지금 방이면 이동하지 않고 슬라이드만 닫는다 —
           * 같은 경로 이동은 방 화면이 새로 마운트되지 않아 「이동 중…」이 남는다(2026-11-16).
           * navigated 를 올리지 않아 finally 가 이중 이동 방지를 푼다.
           */
          if (
            tradePostDetailSlideHost &&
            isTradeChatTargetSameAsSlideHostRoom({
              hostMessengerRoomId: tradePostDetailSlideHost.hostMessengerRoomId,
              targetMessengerRoomId: existingTradeMessengerId,
            })
          ) {
            tradePostDetailSlideHost.closeSlide();
            return;
          }
          openExistingTradeChat(router, {
            productId: post.id,
            roomId: existingTradeRoomId,
            messengerRoomId: existingTradeMessengerId,
            sourceHint: existingTradeRoomSource,
          });
          navigated = true;
          return;
        }
        if (postOwnedByUserId(post as unknown as Record<string, unknown>, uid)) {
          setChatError(t("trade_detail_chat_error_own_product"));
          return;
        }
        if (chatBlockedByOtherReservation) {
          setChatError(t("trade_detail_chat_error_reserved_buyer"));
          return;
        }
        const thumbs = imageResolveTradePostDetailImageUrls(post);
        const productThumbnail = thumbs[0] ?? "";
        const productTitle = (post.title ?? t("trade_detail_product_fallback")).trim();
        const priceText = post.is_free_share
          ? t("trade_detail_free_share")
          : post.price != null
            ? formatPrice(post.price, defaultCurrency)
            : t("trade_detail_price_inquiry");
        const sellerName = author?.nickname?.trim() || t("trade_detail_seller_fallback");
        const sellerNameDisplay = sellerName;
        openCreateTradeChat(router, {
          productId: post.id,
          composePreview: {
            productTitle,
            productThumbnail,
            priceText,
            sellerName: sellerNameDisplay,
          },
        });
        navigated = true;
      });
    } finally {
      if (!navigated) {
        chatNavStartedRef.current = false;
        setChatCtaBusy(false);
      }
    }
  }, [
    post,
    post.id,
    router,
    author,
    defaultCurrency,
    existingTradeRoomId,
    existingTradeRoomSource,
    existingTradeMessengerId,
    chatBlockedByOtherReservation,
    chatBlockedByCompleted,
    chatBlockedByReservedState,
    requireAction,
    tradePostDetailSlideHost,
    t,
  ]);

  /** 거래 B (Owner 2026-10-28): 판매중 → 판매완료 한 방향만 — 되돌리기·구매자 지정 없음 */
  const runMarkOwnSold = useCallback(async () => {
    /** 판매완료는 되돌릴 수 없다 — 확인 없이 한 번에 바뀌던 결함(2026-10-28 실기) · 채팅방·내 매물과 같은 문구 */
    const ok = await dibayConfirm({
      title: t("popup_q_mark_sold"),
      description: await withTradeBoostListingNote(t, post.id, "sold", t("popup_note_sold_final")),
      cancelLabel: t("common_cancel"),
      confirmLabel: t("popup_btn_mark_sold"),
    });
    if (!ok) return;
    setSellerSheetBusy(true);
    try {
      const listing = "sold";
      const res = await fetch(`/api/posts/${encodeURIComponent(post.id)}/owner-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ listing }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
      if (!res.ok || !data.ok) {
        await dibayAlert({ title: t("trade_detail_owner_action_failed") });
        return;
      }
      router.refresh();
    } catch {
      await dibayAlert({ title: t("mypage_comp_product_network_error_short") });
    } finally {
      setSellerSheetBusy(false);
    }
  }, [post.id, router, t]);

  const handleOwnerEdit = useCallback(() => {
    setSellerMoreOpen(false);
    router.push(`/products/${encodeURIComponent(post.id)}/edit`);
  }, [post.id, router]);

  const runOwnerDelete = useCallback(async () => {
    setSellerSheetBusy(true);
    try {
      const res = await runSingleFlight(`trade:post:owner-delete:${post.id}`, () =>
        fetch(`/api/posts/${encodeURIComponent(post.id)}/owner-delete`, {
          method: "POST",
          credentials: "include",
        })
      );
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; lockKey?: string };
      if (!res.ok || !data.ok) {
        /** 재감사 B-12: 서버 거절은 번역 키로 */
        const lockKey = ownerLockKeyFromResponse(data.lockKey);
        await dibayAlert(
          lockKey || data.error
            ? {
                title: t("popup_error_title"),
                description: lockKey
                  ? t(lockKey)
                  : resolveOwnerPostApiErrorText({
                      json: data,
                      status: res.status,
                      fallbackKey: "trade_detail_delete_failed",
                      t,
                    }),
              }
            : { title: t("trade_detail_delete_failed") }
        );
        return;
      }
      setSellerMoreOpen(false);
      router.push(backHref || "/my/products");
      router.refresh();
    } catch {
      await dibayAlert({ title: t("ui_post_delete_network_error") });
    } finally {
      setSellerSheetBusy(false);
    }
  }, [post.id, router, backHref, t]);

  const isSold = post.status === "sold";
  /** 금액 위 상태 칩 색 — 배지 글자와 같은 판정(공개 상태 sold·숨김류 = 끝난 글) */
  const statusChipDone =
    ["hidden", "blinded", "deleted"].includes(String(post.status ?? "").toLowerCase()) ||
    resolveMarketplacePublicListingStatus(post) === "sold" ||
    isAdminModeratedTradePost(ownerMenuPost);
  const showPrice =
    (post.type === "trade" || post.price != null || post.is_free_share === true) &&
    (category == null || category.settings?.has_price !== false);
  const showChat =
    post.type !== "community" && chatEnabled && (category == null || category.settings?.has_chat !== false);

  const detailMetaJob =
    post.meta && typeof post.meta === "object" && !Array.isArray(post.meta)
      ? (post.meta as Record<string, unknown>)
      : {};
  const listingKindJob = String(detailMetaJob.listing_kind ?? "").trim();
  const isJobTradePost =
    post.trade_type === "job" ||
    String(detailMetaJob.trade_chat_kind ?? "").toLowerCase() === "job";
  const jobDetailDirection = resolveJobDetailDirection(detailMetaJob);
  const jobDetailListingKind = jobDetailDirection === "hiring" ? "hire" : "work";
  const compositionOwner = compositionRoot;
  const detailCompositionProfileId = resolveTradeCompositionProfileId({
    icon_key: compositionOwner?.icon_key ?? category?.icon_key,
    slug: compositionOwner?.slug ?? category?.slug,
  });
  const detailSpecProfileId = resolveDetailSpecProfileId({
    icon_key: compositionOwner?.icon_key ?? category?.icon_key,
    slug: compositionOwner?.slug ?? category?.slug,
    meta: detailMetaJob,
  });
  /** CTA/process only — spec presentation uses detailSpecProfileId → projector */
  const isJobsDetailUi = detailSpecProfileId === "jobs" || post.trade_type === "job";

  const ctaPolicy = resolveTradeDetailCtaPolicy({
    isOwnPost,
    postStatusLower,
    categoryHasChat: showChat,
    isJobsDetailUi,
    jobDirection: jobDetailDirection,
    listingKind: listingKindJob,
    existingTradeRoomId,
    compositionProfileId: detailCompositionProfileId,
  });
  const uiTradeChatEnabled = ctaPolicy.uiTradeChatEnabled;
  const showJobApplyBtn = ctaPolicy.showJobApplyBtn;
  const showJobHireMergedApplyChatBtn = ctaPolicy.jobHireMergedApplyChatBtn;

  /**
   * 채팅 버튼에 잠시 머물면 채팅 화면만 미리받기 — 방 생성 POST 는 하지 않는다(T1: 마우스만 올려도 빈 방 생성).
   * 방 생성 선행은 누르기 시작(pointerdown)·탭 경로에서만.
   */
  const scheduleTradeChatPrepare = useCallback(() => {
    if (!uiTradeChatEnabled) return;
    if (existingTradeRoomId) return;
    if (chatBlockedByListingState) return;
    if (chatBlockedByOtherReservation) return;
    if (isSold && !allowChatAfterSold) return;
    clearTradeChatPrepareTimer(tradeChatPrepareTimerRef);
    tradeChatPrepareTimerRef.current = setTimeout(() => {
      tradeChatPrepareTimerRef.current = null;
      prefetchTradeChatEntry(router, {
        productId: post.id,
        existingRoomId: existingTradeRoomId,
        existingRoomSource: existingTradeRoomSource,
        existingMessengerRoomId: existingTradeMessengerId,
        prepareIfCreate: false,
      });
    }, 72);
  }, [
    uiTradeChatEnabled,
    existingTradeRoomId,
    existingTradeRoomSource,
    existingTradeMessengerId,
    chatBlockedByListingState,
    chatBlockedByOtherReservation,
    isSold,
    allowChatAfterSold,
    post.id,
    router,
  ]);

  const cancelTradeChatPrepare = useCallback(() => {
    clearTradeChatPrepareTimer(tradeChatPrepareTimerRef);
  }, []);

  /** unmount·상품 변경 시 hover prepare timer 잔여 callback 차단 */
  useEffect(() => {
    return () => {
      clearTradeChatPrepareTimer(tradeChatPrepareTimerRef);
    };
  }, [post.id]);

  /** 상품 변경 시 CTA once-guard 해제 — 페이지 key remount 외 soft 전환 대비 */
  useEffect(() => {
    chatNavStartedRef.current = false;
    setChatCtaBusy(false);
  }, [post.id]);

  /** 탭 직전에 resolve 선행 — 호버 180ms 없이도 첫 탭 체감 지연 완화 */
  const onTradeChatCtaPointerDown = useCallback(() => {
    cancelTradeChatPrepare();
    if (
      uiTradeChatEnabled &&
      !existingTradeRoomId &&
      !chatBlockedByListingState &&
      !chatBlockedByOtherReservation &&
      (!isSold || allowChatAfterSold)
    ) {
      void prefetchTradeChatEntry(router, {
        productId: post.id,
        existingRoomId: null,
        existingRoomSource: null,
        existingMessengerRoomId: null,
        prepareIfCreate: true,
      });
    } else {
      prefetchTradeChatShell();
    }
  }, [
    cancelTradeChatPrepare,
    uiTradeChatEnabled,
    existingTradeRoomId,
    chatBlockedByListingState,
    chatBlockedByOtherReservation,
    isSold,
    allowChatAfterSold,
    router,
    post.id,
    prefetchTradeChatShell,
  ]);

  /**
   * 상세 진입 직후 채팅 화면 미리받기만 — 방 생성·재오픈(resolve POST)은 하지 않는다.
   * T1 (Owner 「T1 구현 승인」 2026-11-09): 보기만 해도 메시지 없는 채팅방이 생기고(운영 444개 중 270개),
   * 기존 방은 재오픈·숨김 참여자 되살림이 일어나던 결함. 방은 「채팅하기」를 누를 때(pointerdown·탭)만 만든다.
   * @see docs/audit/seven-defects-design-2026-11-09.md (브랜치) §T1
   */
  useEffect(() => {
    if (resolvedViewerId === undefined || resolvedViewerId === null) return;
    if (postOwnedByUserId(post as unknown as Record<string, unknown>, resolvedViewerId)) return;
    if (!uiTradeChatEnabled) return;
    prefetchTradeChatEntry(router, {
      productId: post.id,
      existingRoomId: existingTradeRoomId,
      existingRoomSource: existingTradeRoomSource,
      existingMessengerRoomId: existingTradeMessengerId,
      prepareIfCreate: false,
    });
  }, [
    post,
    post.id,
    resolvedViewerId,
    uiTradeChatEnabled,
    router,
    existingTradeRoomId,
    existingTradeRoomSource,
    existingTradeMessengerId,
  ]);

  const handleJobApply = useCallback(async () => {
    if (!resolvedViewerId || jobApplyBusy || jobApplyDone) return;
    setJobApplyBusy(true);
    try {
      const res = await fetch(`/api/posts/${encodeURIComponent(post.id)}/job-apply`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        error?: string;
      };
      if (res.ok && data.ok) {
        setJobApplyDone(true);
        void handleChat();
        return;
      }
      if (res.status === 409 || data.code === "duplicate_application") {
        setJobApplyDone(true);
        void handleChat();
        return;
      }
      setChatError(jobApplyErrorText({ json: data, status: res.status }, t));
    } finally {
      setJobApplyBusy(false);
    }
  }, [resolvedViewerId, jobApplyBusy, jobApplyDone, post.id, handleChat, t]);

  const handleInlineChatSend = useCallback(
    async (text: string) => {
      /** CTA-02: 새 방이면 compose 가 방 확정 직후 이 문구를 첫 메시지로 1회 보낸다 */
      setTradeChatFirstMessage(post.id, existingTradeRoomId ? "" : text);
      if (showJobApplyBtn && showJobHireMergedApplyChatBtn && !jobApplyDone) {
        await handleJobApply();
        return;
      }
      await handleChat();
    },
    [
      post.id,
      existingTradeRoomId,
      showJobApplyBtn,
      showJobHireMergedApplyChatBtn,
      jobApplyDone,
      handleJobApply,
      handleChat,
    ]
  );

  const inlineChatDisabled =
    !uiTradeChatEnabled ||
    chatBlockedByListingState ||
    chatBlockedByOtherReservation ||
    chatCtaBusy;
  const inlineChatBlockTitle = tradeDetailChatBlockTitle(t, {
    completed: chatBlockedByCompleted,
    reserved: chatBlockedByReservedState,
    otherReservation: chatBlockedByOtherReservation,
    chatDisabled: !uiTradeChatEnabled,
  });
  const showInlineChatCard = isTradeDetail && !isOwnPost && showChat;
  const inlineChatSellerName =
    author?.nickname?.trim() || t("trade_detail_seller_fallback");

  const listingLocationLine = useMemo(() => {
    const re =
      post.meta && typeof post.meta === "object" && !Array.isArray(post.meta)
        ? (post.meta as Record<string, unknown>)
        : undefined;
    const fromPost = resolveTradePostListingLocationLine(
      re,
      post.region,
      post.city,
      post.trade_lgu_id
    );
    if (fromPost) return fromPost;
    const t = sellerTradeLocationLine?.trim();
    return t || null;
  }, [post.region, post.city, post.trade_lgu_id, post.meta, sellerTradeLocationLine]);

  const reMeta = (post.meta ?? {}) as Record<string, unknown>;
  const reDealType = (reMeta.deal_type as string)?.trim();
  const rePriceSummary =
    isReDealTypeSale(reDealType) && post.price != null
      ? tradeDetailReSaleSummary(t, formatPrice(post.price, defaultCurrency))
      : isReDealTypeRent(reDealType)
        ? tradeDetailReRentSummary(
            t,
            formatPrice(parseMetaAmount(reMeta.deposit), defaultCurrency),
            formatPrice(parseMetaAmount(reMeta.monthly), defaultCurrency)
          )
        : "";
  const handleShare = useCallback(() => {
    openShare({
      url: buildShareUrl({ kind: "market", postId: post.id }),
      previewTitle: (post.title ?? "").trim() || t("trade_detail_product_fallback"),
      previewSubtitle:
        [
          post.is_free_share
            ? t("trade_detail_free_share")
            : post.price != null
              ? formatPrice(post.price, defaultCurrency)
              : "",
          listingLocationLine ?? "",
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      previewImageUrl: imageResolveTradePostDetailImageUrls(post)[0] ?? null,
    });
  }, [openShare, post, t, defaultCurrency, listingLocationLine]);
  useEffect(() => {
    shareActionRef.current = handleShare;
  }, [handleShare]);

  const postDetailSharedOverlays = (
    <>
      {chatError ? (
        <p
          className={`fixed bottom-[max(10px,var(--safe-bottom))] left-1/2 z-20 w-full -translate-x-1/2 bg-sam-danger-soft px-4 py-2 text-center sam-text-body-secondary text-sam-danger ${APP_MAIN_COLUMN_MAX_WIDTH_CLASS}`}
        >
          {chatError}
        </p>
      ) : null}
      {promoteSheetOpen ? (
        <TradeAdQuickSheet
          open
          postId={post.id}
          postTitle={post.title ?? ""}
          thumbnailUrl={post.thumbnail_url ?? (Array.isArray(post.images) ? post.images[0] : null) ?? null}
          onClose={() => setPromoteSheetOpen(false)}
        />
      ) : null}
      {shareSheet}
      <PostDetailMoreBottomSheet
        open={detailMoreOpen}
        onClose={() => setDetailMoreOpen(false)}
        onSelectReport={() => {
          setReportOpen(true);
        }}
        onSelectSupport={
          isTradeDetail
            ? () => openTradeSupport({ sourceSurface: "trade_post_detail", referenceType: "TRADE_POST", referenceId: post.id })
            : undefined
        }
        authorUserId={post.author_id}
        authorNickname={author?.nickname ?? null}
        reportEnabled={reportEnabled && !promoteBuyerPrimaryActions}
      />
      <PostDetailSellerMoreSheet
        open={sellerMoreOpen}
        tradeBoostPostId={isTradeDetail ? post.id : undefined}
        onClose={() => setSellerMoreOpen(false)}
        onEdit={handleOwnerEdit}
        onDelete={() => void runOwnerDelete()}
        supportOnly={isAdminModeratedTradePost(ownerMenuPost)}
        onMarkSold={
          isTradeDetail && post.status !== "hidden" && listingState !== "completed" && !isAdminModeratedTradePost(ownerMenuPost)
            ? () => void runMarkOwnSold()
            : undefined
        }
        onSelectSupport={
          isTradeDetail
            ? () => openTradeSupport({ sourceSurface: "trade_post_detail", referenceType: "TRADE_POST", referenceId: post.id })
            : undefined
        }
        busy={sellerSheetBusy}
        editLocked={sellerSheetEditLocked}
        deleteLocked={sellerSheetDeleteLocked}
        editLockHint={(() => {
          const key = ownerEditLockHintKey(ownerMenuPost);
          return key ? t(key) : "";
        })()}
        deleteLockHint={(() => {
          const key = ownerDeleteLockHintKey(ownerMenuPost);
          return key ? t(key) : "";
        })()}
      />
      <ReportReasonModal
        postId={post.id}
        authorUserId={post.author_id ?? null}
        open={reportOpen}
        onClose={() => setReportOpen(false)}
      />
    </>
  );

  const detailFooterMetaParts = [
    (liveViewCount ?? post.view_count) != null && tradeDetailViewsLine(t, (liveViewCount ?? post.view_count) as number),
    favoriteTotal > 0 && tradeDetailFavoritesLine(t, favoriteTotal),
  ].filter(Boolean) as string[];

  const detailImageUrls = imageResolveTradePostDetailImageUrls(post);
  const isUsedCarDetailUi = detailSpecProfileId === "used-car";
  const isRealEstateSpec = detailSpecProfileId === "real-estate";
  const isJobsSpec = detailSpecProfileId === "jobs";
  const reHeroBuilding = String(reMeta.building_name ?? "").trim();
  const detailHeroTitle = isUsedCarDetailUi
    ? stripUsedCarTradeDirectionPrefix(shownTitle)
    : isRealEstateSpec
      ? reHeroBuilding || shownTitle
      : shownTitle;

  const compositionPriceText = post.is_free_share
    ? t("trade_detail_free_share")
    : post.price != null
      ? formatPrice(post.price, defaultCurrency)
      : "";
  const compositionLocationText =
    resolveTradePostListingLocationLine(
      (post.meta as Record<string, unknown>) ?? null,
      post.region,
      post.city,
      post.trade_lgu_id
    ) || "";

  useEffect(() => {
    armCompositionBackRef.current = () => {
      armTradeMarketProductCompositionBack({
        listingId: post.id,
        rootEl: rootRef.current,
        imageUrl: detailImageUrls[0] ?? null,
        priceText: compositionPriceText,
        titleText: detailHeroTitle || post.title || "",
        locationText: compositionLocationText,
        listRouteKey: backHref || "/market",
      });
      return false;
    };
  }, [
    post.id,
    post.title,
    detailImageUrls,
    compositionPriceText,
    compositionLocationText,
    detailHeroTitle,
    backHref,
  ]);

  useEffect(() => {
    const publish = () => {
      publishTradeMarketProductCompositionStanding({
        listingId: post.id,
        rootEl: rootRef.current,
        imageUrl: detailImageUrls[0] ?? null,
        priceText: compositionPriceText,
        titleText: detailHeroTitle || post.title || "",
        locationText: compositionLocationText,
        listRouteKey: backHref || "/market",
      });
    };
    publish();
    const onScroll = () => publish();
    window.addEventListener("scroll", onScroll, { passive: true });
    const iv = window.setInterval(publish, 900);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.clearInterval(iv);
    };
  }, [
    post.id,
    post.title,
    detailImageUrls,
    compositionPriceText,
    compositionLocationText,
    detailHeroTitle,
    backHref,
  ]);

  const specTitle =
    isJobsSpec
      ? jobDetailDirection === "hiring"
        ? t("ui_jobs_detail_recruit_section")
        : t("ui_jobs_detail_seek_section")
      : t(detailSpecSectionTitleKey(detailSpecProfileId));

  const specMeta =
    isRealEstateSpec && post.price != null ? { ...reMeta, price: String(post.price) } : (post.meta as Record<string, unknown>) ?? {};
  const specPost = {
    ...(post as unknown as Record<string, unknown>),
    ...(isRealEstateSpec && post.price != null ? { price: post.price } : {}),
    ...(isRealEstateSpec && post.region ? { region: post.region } : {}),
    ...(isRealEstateSpec && post.city ? { city: post.city } : {}),
  };

  const detailSpecSkipFieldIds = resolveTradeDetailSpecSkipFieldIds({
    profileId: detailSpecProfileId,
    heroShowsPrice: showPrice,
    meta: post.meta as Record<string, unknown> | undefined,
  });
  const detailSpecSection =
    compositionOwner &&
    (detailSpecProfileId !== "general" ||
      Boolean(compositionOwner.icon_key && post.meta && Object.keys(post.meta).length > 0)) ? (
      <TradeCompositionDetailSection
        iconKey={detailSpecProfileId}
        categorySlug={compositionOwner.slug}
        fieldComposition={compositionOwner.settings?.field_composition}
        title={specTitle}
        meta={specMeta}
        post={specPost}
        currency={defaultCurrency}
        skipFieldIds={detailSpecSkipFieldIds}
        adapterCtx={
          isJobsSpec
            ? {
                listingKind: jobDetailListingKind,
                workCategory: String(detailMetaJob.work_category ?? "").trim() || null,
              }
            : undefined
        }
      />
    ) : null;

  const jobsDescriptionHeading =
    jobDetailDirection === "hiring" ? t("ui_jobs_detail_description_heading") : t("ui_jobs_detail_intro_heading");
  const descriptionHeading = isJobsSpec ? jobsDescriptionHeading : t("ui_post_product_description_heading");
  /** 언어 재감사 2026-11-27: 덧붙이기 저장 머리글 「[추가 안내]」 → 화면 언어 */
  const descriptionBody = localizeTradeAppendNoteMarker(shownContent.trim(), t);
  const ui5ActionBtnClass =
    "flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 border-r border-sam-border-soft text-[13px] font-semibold text-sam-fg last:border-r-0";

  return (
    <div
      ref={rootRef}
      data-trade-product-composition-detail-root="1"
      data-trade-detail-listing={post.id}
      data-trade-detail-surface-owner="post-detail-root"
      data-trade-detail-surface-phase={detailSurfacePhase}
      className="w-full min-w-0 bg-sam-app pb-[max(10px,var(--safe-bottom))]"
    >
      <div className={TRADE_POST_DETAIL_FB_STACK_CLASS}>
        {/* D-2: 관리자 숨김·삭제 글을 판매자 본인이 볼 때 — 다른 사람에게 안 보인다는 안내(작성자·관리자만 서버가 연다) */}
        {isOwnPost && isAdminModeratedTradePost(ownerMenuPost) ? (
          <div
            role="status"
            data-trade-detail-admin-moderated=""
            className="mx-4 mt-3 rounded-ui-rect border border-sam-border bg-sam-surface-muted px-3 py-2.5 text-[13px] leading-snug text-sam-fg"
          >
            <p className="font-semibold">
              {t(
                ownerMenuPost.moderation_state === "admin_deleted"
                  ? "trade_detail_admin_deleted_notice_title"
                  : "trade_detail_admin_hidden_notice_title"
              )}
            </p>
            <p className="mt-0.5 text-sam-muted">{t("trade_detail_admin_moderated_notice_body")}</p>
          </div>
        ) : null}
        {detailImageUrls.length > 0 ? (
          <section data-ui5-slot="photos" className={TRADE_FB_DETAIL_IMAGE_SECTION}>
            <ProductImageGallery images={detailImageUrls} title={detailHeroTitle || post.title || ""} />
          </section>
        ) : null}

        <section className={TRADE_FB_DETAIL_SECTION}>
          {/* Owner 결정 O-3: 지금 광고 중(유료 상위노출)인 글은 상세에도 「광고」 — 서버가 `meta.promotion_projection` 으로 표시 */}
          {/* 판매완료·숨김 글은 상위노출 대상이 아니다 — 판매 상태를 새로 받으면 배지도 그 자리에서 사라진다 (실기 2026-11-04 F-F) */}
          {postHasTradePromotionOverlay(post) && isPostEligibleForPromotionBoost(post.status, post.seller_listing_state) ? (
            <p className="mb-1.5" data-trade-detail-ad-chip="">
              <span className="inline-flex rounded-ui-rect bg-sam-surface-muted px-1.5 py-0.5 text-[12px] font-bold text-sam-muted">
                {safeT("ui_home_feed_ad_label")}
              </span>
            </p>
          ) : null}
          {isJobsSpec ? (
            <>
            {/* 「번역 보기」 시안 v3 (2026-12-04): 구인 글은 가격 줄이 없어 같은 자리(맨 위 오른쪽)에 버튼만 */}
            {postTranslation.offered ? (
              <div className="mb-1 flex justify-end">
                <PostTranslationToggle translation={postTranslation} />
              </div>
            ) : null}
            <JobDetailHeader
              post={post}
              meta={(post.meta as Record<string, unknown>) ?? {}}
              currency={defaultCurrency}
              direction={jobDetailDirection}
              isSoldOpacity={isSold}
            />
            </>
          ) : (
            <>
              {/* 읽기 감사 2026-12-05 결함 9: 판매 상태·구분 칩 = 금액 바로 위 (Owner 시안 승인 「구현 진행」) */}
              <div data-trade-detail-status-chips="" className="mb-2 flex flex-wrap items-center gap-1.5 empty:hidden">
                <TradeListingStatusBadge
                  post={post}
                  size="detail"
                  surface="marketplace"
                  className={statusChipDone ? TRADE_DETAIL_STATUS_BADGE_DONE_CLASS : TRADE_DETAIL_STATUS_BADGE_LIVE_CLASS}
                />
                {isUsedCarDetailUi
                  ? (() => {
                      const lab = getCarTradeLabel(t, post.meta as Record<string, unknown> | undefined);
                      if (!lab) return null;
                      return <span className={TRADE_FB_DETAIL_CHIP}>{lab}</span>;
                    })()
                  : null}
                {post.is_free_share ? <span className={TRADE_FB_DETAIL_CHIP}>{t("trade_050")}</span> : null}
                {(post.meta as Record<string, unknown> | undefined)?.direct_deal === true ? (
                  <span className={TRADE_FB_DETAIL_CHIP}>{t("trade_108")}</span>
                ) : null}
              </div>
              {/* 「번역 보기」 시안 v3 (2026-12-04): 가격 줄 오른쪽 끝 — 가격이 없는 글도 같은 줄 오른쪽 */}
              <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {isRealEstateSpec && rePriceSummary ? (
                <p data-ui5-slot="price" className={TRADE_FB_DETAIL_PRICE}>
                  {rePriceSummary}
                </p>
              ) : showPrice && !(isRealEstateSpec && isReDealTypeRent(reDealType)) ? (
                <p data-ui5-slot="price" className={TRADE_FB_DETAIL_PRICE}>
                  {post.is_free_share
                    ? t("trade_detail_free_share")
                    : post.price != null
                      ? /** 감사 K2 (2026-11-22): 렌터카 가격은 하루 요금 — 목록과 같이 「/일」 */
                        detailSpecProfileId === "rent-car"
                        ? t("post_preview_rent_car_daily", { price: formatPrice(post.price, defaultCurrency) })
                        : formatPrice(post.price, defaultCurrency)
                      : /** 거래 J D-2: 가격 없는 글은 빈 줄 대신 「가격 문의」 */ t("trade_detail_price_inquiry")}
                </p>
              ) : null}
              </div>
              <PostTranslationToggle translation={postTranslation} />
              </div>
              {/* Page title = h1 for search (SEO audit S3); look unchanged — class-based styles, Tailwind preflight resets h1/h2 alike */}
              <h1 data-ui5-slot="title" data-user-content="" className={`${TRADE_FB_DETAIL_HERO_TITLE} ${isSold ? "opacity-80" : ""}`}>
                {detailHeroTitle}
              </h1>
            </>
          )}
          {listingLocationLine ? (
            <p
              data-ui5-slot="location"
              className={`mt-2 flex min-w-0 items-center gap-1 ${TRADE_FB_DETAIL_META_HELP}`}
            >
              <MapPin className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
              <span className="truncate">{listingLocationLine}</span>
              {post.created_at ? (
                <>
                  <span className="shrink-0" aria-hidden>
                    ·
                  </span>
                  <span className="shrink-0">{listingNowMs != null ? tradeListingAgeLabel(post.created_at, listingNowMs, t) : ""}</span>
                </>
              ) : null}
            </p>
          ) : post.created_at ? (
            <p data-ui5-slot="location" className={`mt-2 ${TRADE_FB_DETAIL_FOOTNOTE}`}>
              {listingNowMs != null ? tradeListingAgeLabel(post.created_at, listingNowMs, t) : ""}
            </p>
          ) : null}
        </section>

        {/**
         * CTA-08 (2026-10-27, Owner 승인): 구매자 주 CTA 는 첫 화면 안 — 가격·제목·위치 바로 아래(FB Marketplace 순서).
         * 설명·스펙 아래에 두면 중고차처럼 스펙이 긴 카테고리에서 첫 화면 밖(iPhone 940px > 932px)으로 밀렸다.
         */}
        {showInlineChatCard ? (
          <section data-ui5-slot="inline-chat" className={`${TRADE_FB_DETAIL_SECTION} min-w-0`}>
            <TradeDetailInlineChatCard
              sellerName={inlineChatSellerName}
              continueChat={Boolean(existingTradeRoomId)}
              disabled={inlineChatDisabled}
              busy={chatCtaBusy || jobApplyBusy}
              blockTitle={inlineChatBlockTitle}
              onSend={handleInlineChatSend}
              onContinueChat={handleChat}
              onPointerEnter={scheduleTradeChatPrepare}
              onPointerLeave={cancelTradeChatPrepare}
              onPointerDown={onTradeChatCtaPointerDown}
            />
          </section>
        ) : null}

        {/* 읽기 감사 2026-12-05 결함 5·6·9: 일반 거래 글은 상태 칩을 금액 위로 옮겼고, 정보 줄이 하나도 안 남으면 칸 자체를 숨긴다(empty:hidden) */}
        <section data-ui5-slot="item" className={isJobsSpec ? TRADE_FB_DETAIL_SECTION : `${TRADE_FB_DETAIL_SECTION} empty:hidden`}>
          {isJobsSpec ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <JobDetailTypeStatusChips
                post={post}
                meta={(post.meta as Record<string, unknown>) ?? {}}
                direction={jobDetailDirection}
              />
            </div>

            <JobDetailContextNote direction={jobDetailDirection} />

            {detailSpecSection}

            <JobsExtendedDetailExtras
              variant={jobDetailListingKind}
              post={post}
              meta={(post.meta as Record<string, unknown>) ?? {}}
            />
          </div>
          ) : (
            detailSpecSection
          )}
        </section>

        <section data-ui5-slot="description" className={TRADE_FB_DETAIL_SECTION}>
          <h3 className={TRADE_FB_DETAIL_SECTION_HEAD}>{descriptionHeading}</h3>
          <p data-user-content="" className={TRADE_FB_DETAIL_BODY}>{descriptionBody || (isJobsSpec ? "—" : "")}</p>
          {detailFooterMetaParts.length > 0 ? (
            <p className={`mt-3 ${TRADE_FB_DETAIL_FOOTNOTE}`}>{detailFooterMetaParts.join(" · ")}</p>
          ) : null}
        </section>

        {canApplyTradeAd ? (
          <section
            data-ui5-slot="promote"
            data-post-detail-action-bar="true"
            className={`${TRADE_FB_DETAIL_SECTION} min-w-0`}
          >
            <TradePostDetailInlinePromoteCta onTradeAdOpen={() => setPromoteSheetOpen(true)} />
          </section>
        ) : null}

        <section
          id={POST_DETAIL_SELLER_ANCHOR_ID}
          data-post-detail-seller="true"
          data-ui5-slot="seller"
          className={`scroll-mt-14 ${TRADE_FB_DETAIL_SECTION}`}
        >
          <PostDetailSellerProfileRow author={author} regionLine={null} />
        </section>

        {promoteBuyerPrimaryActions ? (
          <section data-ui5-slot="actions" className={TRADE_FB_DETAIL_SECTION}>
            <div className="-mx-4 -my-3 flex">
                <button type="button" onClick={() => void handleFavorite()} className={ui5ActionBtnClass}>
                  <span className={isFavorite ? "text-red-500" : "text-sam-muted"}>{isFavorite ? "♥" : "♡"}</span>
                  <span>{t("ui_fav_interest")}</span>
                </button>
                {reportEnabled ? (
                  <button type="button" onClick={() => setReportOpen(true)} className={ui5ActionBtnClass}>
                    {t("trade_detail_report_submit")}
                  </button>
                ) : null}
            </div>
          </section>
        ) : null}

        <div data-ui5-slot="discovery">
          {relatedSectionsSlot ? (
            relatedSectionsSlot
          ) : related ? (
            <PostDetailRelatedSections
              sellerItems={related.sellerItems}
              similarItems={related.similarItems}
              ads={related.ads}
            />
          ) : null}
        </div>

        {post.type === "community" ? (
          <div className={POST_DETAIL_COMMUNITY_CARD_CLASS}>
            <PostCommunityCommentsSection postId={post.id} currentUserId={resolvedViewerId ?? null} />
          </div>
        ) : null}
      </div>

      {postDetailSharedOverlays}
    </div>
  );
}
