"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import { openCommunityPost } from "@/lib/community/open-community-post";
import { isUuidString } from "@/lib/shared/uuid-string";
import { philifeAppPaths } from "@/lib/philife/paths";
import { useClientMemberId } from "@/hooks/use-client-membership-state";
import { isPostEligibleForPromotionBoost } from "@/lib/promotion/trade-promotion-overlay";
import type { ChatProductSummary as ChatProductSummaryType } from "@/lib/types/chat";
import type { SellerListingState } from "@/lib/products/seller-listing-state";
import { formatPrice, formatTimeAgo } from "@/lib/utils/format";
import { getAppSettings } from "@/lib/app-settings";
import { CURRENCY_SYMBOLS, EXCHANGE_CURRENCIES } from "@/lib/exchange/form-options";
import { PostFavoriteButton } from "@/components/favorites/PostFavoriteButton";
import { PostListPreviewColumn } from "@/components/post/PostListPreviewColumn";
import { TradeListingStatusBadge } from "@/components/post/TradeListingStatusBadge";
import { SamarketThumbnail } from "@/components/common/SamarketThumbnail";
import { trimPreviewForChatHeader } from "@/lib/chats/chat-list-preview-trim";
import { APP_FEED_LIST_CARD_SHELL } from "@/lib/ui/app-feed-card";
import {
  formatMessengerTradeDockPriceLine,
  messengerTradeDockLine1,
  MessengerTradeProductDockRow,
} from "@/components/community-messenger/room/phase2/MessengerTradeProductDockRow";
import { normalizeSellerListingState, sellerListingStateMessageKey } from "@/lib/products/seller-listing-state";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { isTradePostPubliclyVisible } from "@/lib/trade/listing-visibility/listing-visibility-shared";
import { useTradeListingRemoved } from "@/lib/trade/listing-visibility/listing-visibility-client";
import { TradeNoPhotoPlaceholder } from "@/components/trade/media/TradeNoPhotoPlaceholder";
import { DEFAULT_APP_SETTINGS } from "@/lib/admin-settings/admin-settings-utils";

interface ChatProductSummaryProps {
  product: ChatProductSummaryType;
  /** 판매자 본인 채팅방이면 찜 컬럼 숨김 */
  hideFavorite?: boolean;
  /** 글 작성자(판매자) — 본인 글 찜 방지용 */
  sellerUserId?: string;
  /** 채팅방에서 즉시 반영되는 거래 단계(실시간·낙관적) — DB `product` 보다 우선 */
  sellerListingStateOverride?: SellerListingState | string | null;
  /** posts.status Realtime 도 같이 반영해 sold/reserved 뱃지를 즉시 맞춘다 */
  productStatusOverride?: string | null;
  /** 메신저 거래 독: ⋮ 메뉴와 동일한 콤팩트 48px 썸네일·2줄 */
  variant?: "card" | "messengerDock";
}

/** 시안 v3 광고하기 창 — 누를 때만 불러온다 */
const TradeAdQuickSheet = dynamic(
  () => import("@/components/trade/seller-ad/TradeAdQuickSheet").then((m) => m.TradeAdQuickSheet),
  { ssr: false }
);

/**
 * 옛 라운지 글 주소(`/community/<id>`·`/community/post(s)/<id>` — 서버가 `/philife/<id>` 로 되돌림)를 지금 주소로 —
 * 되돌림을 거치면 들어온 주소 기록이 지워져 ‹ 가 라운지로 갔다(재감사). 글 id(UUID)일 때만 바꾼다.
 */
function normalizeLegacyCommunityPostHref(href: string): string {
  const m = /^\/community\/(?:posts?\/)?([^/?#]+)\/?$/.exec(href);
  if (!m?.[1]) return href;
  let id: string;
  try {
    id = decodeURIComponent(m[1]);
  } catch {
    return href;
  }
  return isUuidString(id) ? philifeAppPaths.post(id) : href;
}

export function ChatProductSummary({
  product,
  hideFavorite = false,
  sellerUserId,
  sellerListingStateOverride,
  productStatusOverride,
  variant = "card",
}: ChatProductSummaryProps) {
  const { t } = useI18n();
  const currency = product.currency || getAppSettings().defaultCurrency || DEFAULT_APP_SETTINGS.defaultCurrency;
  const detailHref = normalizeLegacyCommunityPostHref(product.detailHref?.trim() || `/post/${product.id}`);
  const isPhilifeCard = detailHref.startsWith("/philife/") || detailHref.startsWith("/community/");
  const router = useRouter();
  /** 라운지 글 카드 — 글 열기 단일 함수(‹ 가 이 채팅으로 · 라운지 목록 카드 SSOT §6 8번). 거래 글은 기존 링크 그대로 */
  const onDetailClick = isPhilifeCard
    ? (e: MouseEvent<HTMLAnchorElement>) => void openCommunityPost({ href: detailHref, router, event: e })
    : undefined;

  const rel =
    product.updatedAt && !Number.isNaN(Date.parse(product.updatedAt))
      ? formatTimeAgo(product.updatedAt)
      : null;

  const listingPost = {
    seller_listing_state: sellerListingStateOverride ?? product.sellerListingState,
    status: productStatusOverride ?? product.status,
    type: "trade" as const,
  };

  const headerPreview = product.listPreview
    ? trimPreviewForChatHeader(product.listPreview)
    : null;

  const isExchange = product.isExchangePost === true;
  const exchangePhp = isExchange ? product.exchangePhpAmount : null;

  /** 시안 v3: 판매자(내 글)·판매중이면 찜 대신 「광고하기」 — 기기 로그인 정보라 마운트 뒤에만 */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [adSheetOpen, setAdSheetOpen] = useState(false);
  /** 회원 id = 회원 상태 SSOT(설계 v2 §6) — 하이드레이션 차이가 없게 마운트 뒤에만 쓴다 */
  const memberId = useClientMemberId("chat-product-summary");
  const viewerId = mounted ? memberId : null;
  /** 설계 §1-3: 이번 실행 중 숨김·삭제 방송을 받은 글 */
  const removedByBroadcast = useTradeListingRemoved(isPhilifeCard ? null : product.id);
  const showOwnerAdEntry =
    !isPhilifeCard &&
    Boolean(viewerId) &&
    Boolean(sellerUserId) &&
    viewerId === sellerUserId &&
    isPostEligibleForPromotionBoost(listingPost.status, listingPost.seller_listing_state);
  const ownerAdEntry = showOwnerAdEntry ? (
    <>
      <button
        type="button"
        data-trade-card-ad-entry="1"
        onClick={() => setAdSheetOpen(true)}
        className="inline-flex h-[26px] items-center whitespace-nowrap rounded-ui-rect bg-sam-primary px-2 text-[12px] font-bold leading-none text-sam-on-primary"
      >
        {t("trade_ad_cta")}
      </button>
      {adSheetOpen ? (
        <TradeAdQuickSheet
          open
          onClose={() => setAdSheetOpen(false)}
          postId={product.id}
          postTitle={(product.title || t("nav_trade_product_fallback")).trim()}
          thumbnailUrl={product.thumbnail?.trim() || null}
        />
      ) : null}
    </>
  ) : null;

  /** 언어 재감사 2026-11-27: 저장 토큰(한국어) 대신 상태 코드 → 화면 언어 키 */
  const listingPhaseLabel = t(
    sellerListingStateMessageKey(
      normalizeSellerListingState(sellerListingStateOverride, productStatusOverride ?? product.status)
    )
  );

  /**
   * D-4: 숨김·삭제된 거래 글(관리자·판매자) — 제목·가격·사진 대신 「볼 수 없는 글이에요」, 상세로 가지 않는다.
   * 채팅 기록은 그대로 둔다(증거 보존 · 설계 v2 §F-1-4). 판매자 본인은 자기 글을 그대로 본다(목록 카드와 같은 규칙).
   */
  const viewerIsSeller = Boolean(viewerId) && viewerId === sellerUserId;
  if (
    mounted &&
    !isPhilifeCard &&
    !viewerIsSeller &&
    (removedByBroadcast || !isTradePostPubliclyVisible({ status: productStatusOverride ?? product.status }))
  ) {
    return (
      <div
        data-trade-chat-product-unavailable="1"
        className={variant === "messengerDock" ? "flex min-w-0 items-center gap-2.5 py-1" : `flex items-center gap-2.5 p-3 ${APP_FEED_LIST_CARD_SHELL}`}
      >
        <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-ui-rect bg-sam-surface-muted" aria-hidden>
          <TradeNoPhotoPlaceholder compact />
        </div>
        <p className="min-w-0 flex-1 truncate text-[14px] font-semibold text-sam-muted">{t("trade_unavailable_title")}</p>
      </div>
    );
  }

  if (variant === "messengerDock" && !isPhilifeCard) {
    const line1 = messengerTradeDockLine1(product.title, headerPreview);
    const line2 = isExchange
      ? exchangePhp != null && Number.isFinite(exchangePhp)
        ? formatMessengerTradeDockPriceLine(Number(exchangePhp), "PHP", listingPhaseLabel)
        : `${t("chats_amount_inquiry")} · ${listingPhaseLabel}`
      : formatMessengerTradeDockPriceLine(product.price, currency, listingPhaseLabel);

    return (
      <div className="flex min-w-0 items-stretch justify-between gap-2">
        <div className="min-w-0 flex-1">
          <MessengerTradeProductDockRow
            thumbnailUrl={product.thumbnail?.trim() ? product.thumbnail.trim() : null}
            line1={line1}
            line2={line2}
            detailHref={detailHref}
            productLabel={(product.title || t("nav_trade_product_fallback")).trim()}
          />
        </div>
        {ownerAdEntry ? (
          <div className="flex shrink-0 items-center self-center border-l border-[color:var(--cm-room-divider)] px-2">
            {ownerAdEntry}
          </div>
        ) : !hideFavorite ? (
          <div className="flex shrink-0 items-center self-center border-l border-[color:var(--cm-room-divider)] px-2">
            <PostFavoriteButton postId={product.id} authorUserId={sellerUserId} iconClassName="h-5 w-5" />
          </div>
        ) : null}
      </div>
    );
  }

  const exchangeRateLine = isExchange ? product.exchangeRateSubLine : null;
  const useLegacy = !headerPreview;

  const thumbExchange =
    (headerPreview?.thumbnailMode === "exchange" || (useLegacy && isExchange)) && !product.thumbnail;

  return (
    <div
      className={`flex items-stretch overflow-hidden transition-shadow hover:shadow-[0_3px_8px_rgba(0,0,0,0.12)] ${APP_FEED_LIST_CARD_SHELL}`}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5 p-3 sm:items-stretch sm:gap-3.5 md:gap-4">
        {/* 피드 PostCard 와 동일하게 썸네일은 고정 정사각 — self-stretch 금지(텍스트 열이 길어질 때 세로로 늘어나 모바일에서 과도한 높이). 좁은 화면에서는 88px 로 조금 더 작게. */}
        <Link
          href={detailHref}
          onClick={onDetailClick}
          className="relative h-[88px] w-[88px] shrink-0 overflow-hidden rounded-ui-rect bg-sam-primary-soft transition active:opacity-90 sm:h-[100px] sm:w-[100px]"
          aria-label={t("chats_product_thumbnail_aria", {
            title: (product.title || t("nav_trade_product_fallback")).trim(),
          })}
        >
          <SamarketThumbnail
            src={product.thumbnail}
            fill
            roundedClassName="rounded-ui-rect"
            className="bg-sam-primary-soft"
            fallbackSrc=""
            fallbackNode={
              thumbExchange ? (
            <div
              className="flex h-full w-full flex-col items-center justify-center gap-0.5 bg-emerald-50 text-2xl font-semibold text-sam-fg"
              aria-hidden
            >
              {/* 환전 글 표지 = 환전 통화 짝(EXCHANGE_CURRENCIES) 기호 — 원화 고정값 아님 (감사 v3 재감사) */}
              <span>{CURRENCY_SYMBOLS[EXCHANGE_CURRENCIES[0]]}</span>
              <span className="sam-text-xxs text-sam-muted">↔</span>
              <span>{CURRENCY_SYMBOLS[EXCHANGE_CURRENCIES[1]]}</span>
            </div>
              ) : (
                <span className="sam-text-xxs text-sam-meta" aria-hidden>{t("common_image")}</span>
              )
            }
          />
        </Link>
        <div className="flex min-h-[88px] min-w-0 flex-1 flex-col justify-center sm:min-h-[100px] md:min-h-0 md:justify-start">
          {headerPreview && !isPhilifeCard ? (
            <>
              <Link
                href={detailHref}
          onClick={onDetailClick}
                className="flex min-h-0 min-w-0 flex-1 flex-col text-left transition active:bg-sam-app/0"
                aria-label={t("chats_product_detail_aria", {
                  title: (product.title || t("nav_trade_product_fallback")).trim(),
                })}
              >
                <PostListPreviewColumn
                  listingPost={listingPost}
                  preview={headerPreview}
                  matchThumbnailHeight
                />
              </Link>
              {(product.regionLabel || rel) && (
                <div className="mt-1 flex shrink-0 flex-wrap items-center gap-x-1.5 gap-y-1 sam-text-xxs text-muted">
                  {product.regionLabel ? (
                    <>
                      <span className="shrink-0">{product.regionLabel}</span>
                      {rel ? (
                        <span className="text-sam-meta" aria-hidden>
                          ·
                        </span>
                      ) : null}
                    </>
                  ) : null}
                  {rel ? <span className="shrink-0 text-sam-muted">{rel}</span> : null}
                </div>
              )}
            </>
          ) : (
            <Link
              href={detailHref}
          onClick={onDetailClick}
              className="block text-left transition active:bg-sam-app/0"
              aria-label={t("chats_product_detail_aria", { title: product.title || t("chats_compose_fallback_product") })}
            >
              {!isPhilifeCard ? (
                <TradeListingStatusBadge post={listingPost} size="list" className="mb-1 block max-w-full shrink-0" />
              ) : null}
              <p className="line-clamp-2 sam-text-body-secondary font-medium leading-snug text-sam-fg">
                {product.title || t("nav_trade_product_fallback")}
              </p>
              {!isPhilifeCard ? (
                <p className="mt-0.5 sam-text-body font-bold text-sam-fg">
                  {isExchange ? (
                    exchangePhp != null ? (
                      <>
                        {CURRENCY_SYMBOLS.PHP} {exchangePhp.toLocaleString()}
                      </>
                    ) : (
                      <span className="sam-text-body font-semibold text-sam-muted">{t("chats_amount_inquiry")}</span>
                    )
                  ) : (
                    formatPrice(product.price, currency)
                  )}
                </p>
              ) : null}
              {!isPhilifeCard && isExchange ? (
                <p className="mt-0.5 sam-text-helper font-medium text-sam-fg">
                  {exchangeRateLine ? (
                    <>{t("chats_exchange_rate_prefix", { line: exchangeRateLine })}</>
                  ) : (
                    <span className="text-muted">{t("chats_exchange_rate_unset")}</span>
                  )}
                </p>
              ) : null}
              {(product.regionLabel || rel) && (
                <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 sam-text-xxs text-muted">
                  {product.regionLabel ? (
                    <>
                      <span className="shrink-0">{product.regionLabel}</span>
                      {rel ? (
                        <span className="text-sam-meta" aria-hidden>
                          ·
                        </span>
                      ) : null}
                    </>
                  ) : null}
                  {rel ? <span className="shrink-0 text-sam-muted">{rel}</span> : null}
                </div>
              )}
            </Link>
          )}
        </div>
      </div>
      {ownerAdEntry ? (
        <div className="flex shrink-0 items-center border-l border-sam-border-soft px-2">{ownerAdEntry}</div>
      ) : null}
      {!ownerAdEntry && !hideFavorite && !isPhilifeCard && (
        <div className="flex shrink-0 items-center border-l border-sam-border-soft px-2">
          <PostFavoriteButton
            postId={product.id}
            authorUserId={sellerUserId}
            iconClassName="h-5 w-5"
          />
        </div>
      )}
    </div>
  );
}

export { ChatProductSummary as ChatItemCard };
