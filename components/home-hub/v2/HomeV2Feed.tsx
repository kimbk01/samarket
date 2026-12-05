"use client";

import type { ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { LoadFailureState } from "@/components/net/LoadFailureState";
import { useFailureCollapsed } from "@/lib/net/use-network-notice-problem";
import { useHomeTrades } from "@/components/home-hub/HomeTradeRow";
import { useHomePosts } from "@/components/home-hub/HomePostsSection";
import type { HomeRotationCtl } from "@/components/home-hub/use-home-rotation";
import { YoutubeMark, YoutubeNewsCards } from "@/components/news/YoutubeNewsCards";
import type { HomeLayoutConfig } from "@/lib/home/home-layout-contract";
import { homePostCardImageSrc, homeTradeCardImageSrc } from "@/lib/home/home-feed-image";
import { resolveCommunityTopicUILabel } from "@/lib/i18n/community-topic-label-i18n";
import { formatRelativeTimeAgo } from "@/lib/i18n/format-relative-time";
import type { AppLanguageCode } from "@/lib/i18n/config";
import type { YoutubeNewsItem } from "@/lib/news/youtube-news-contract";
import { openCommunityPost } from "@/lib/community/open-community-post";
import { communityPostSeedFromFeedPost } from "@/lib/community/community-feed-card-model";
import { resolveTradeCardCityAreaLine } from "@/lib/posts/post-listing-location-label";
import type { PostWithMeta } from "@/lib/posts/schema";
import { resolveTradePostCurrency } from "@/lib/trade/trade-price-currency";
import { formatPrice } from "@/lib/utils/format";

/** 영상 · 마켓 상품 = 6칸 (휴대폰 2×3 · 태블릿 3×2 · PC 영상 3×2 / 상품 6×1 — 줄이 늘 꽉 참, 시안 v14 §3-6) */
export const HOME_V2_GRID_COUNT = 6;
/** 우리 동네 새 글 = 3줄 (PC 3칸 1줄) */
export const HOME_V2_POSTS_COUNT = 3;

function SectionHead({ title, onAll, allLabel }: { title: ReactNode; onAll?: () => void; allLabel?: string }) {
  return (
    <div className="hv2-sh">
      <b>{title}</b>
      {onAll ? (
        <button type="button" onClick={onAll}>
          <small>
            {allLabel}
            <ChevronRight className="h-[15px] w-[15px]" strokeWidth={2.4} aria-hidden />
          </small>
        </button>
      ) : null}
    </div>
  );
}

function MarketCard({ post, language }: { post: PostWithMeta; language: string }) {
  const router = useRouter();
  const img = homeTradeCardImageSrc(post.thumbnail_url || post.images?.[0] || "");
  const place = resolveTradeCardCityAreaLine({ tradeLguId: post.trade_lgu_id, region: post.region, city: post.city });
  const meta = [place, formatRelativeTimeAgo(post.created_at, language as AppLanguageCode)].filter(Boolean).join(" · ");
  const price = post.price == null ? "" : formatPrice(post.price, resolveTradePostCurrency((post as { meta?: unknown }).meta, "PHP"));
  return (
    <button type="button" className="hv2-pc" onClick={() => router.push(`/post/${encodeURIComponent(post.id)}`)} data-home-v2-trade={post.id}>
      <span className="im">
        {/* eslint-disable-next-line @next/next/no-img-element -- 거래글 사진 */}
        <img src={img} alt="" loading="lazy" decoding="async" />
      </span>
      <span className="tx">
        <b>{post.title}</b>
        {price ? <strong>{price}</strong> : null}
        {meta ? <span>{meta}</span> : null}
      </span>
    </button>
  );
}

/**
 * 홈 v2 아래 칸 — ① 오늘 영상 뉴스 ② 방금 올라온 마켓 상품 ③ 우리 동네 새 글 (시안 v14).
 * 옆으로 넘기는 줄 없음: 기기 폭에 딱 맞는 칸(좌우 끝 = 흰 카드·날씨 칸과 같음).
 * 데이터 = 홈 v1 과 같은 훅(`useHomeTrades`·`useHomePosts` — 어드민 「홈 구성」 마켓·정보 공유 설정의 정렬·카테고리), 개수만 시안 칸 수.
 */
export function HomeV2Feed({
  layout,
  news,
  rot,
  refreshSeq,
  showFeed,
}: {
  layout: HomeLayoutConfig;
  news: YoutubeNewsItem[];
  rot: HomeRotationCtl | null;
  refreshSeq: number;
  showFeed: boolean;
}) {
  const { t } = useI18n();

  return (
    <>
      {news.length > 0 ? (
        <section className="hv2-sec" data-home-v2-news>
          <div className="hv2-sh">
            <b>
              <YoutubeMark />
              {t("news_youtube_title")}
            </b>
            <small>{t("news_youtube_tap_to_play")}</small>
          </div>
          <YoutubeNewsCards items={news.slice(0, HOME_V2_GRID_COUNT)} className="hv2-grid" />
        </section>
      ) : null}
      {showFeed ? <HomeV2MarketAndPosts layout={layout} rot={rot} refreshSeq={refreshSeq} /> : null}
    </>
  );
}

/** 마켓 6칸 · 동네 새 글 3줄 — 피드 칸이 켜졌을 때만 마운트(꺼지면 요청도 없음) */
function HomeV2MarketAndPosts({ layout, rot, refreshSeq }: { layout: HomeLayoutConfig; rot: HomeRotationCtl | null; refreshSeq: number }) {
  const { t, language } = useI18n();
  const router = useRouter();
  const trades = useHomeTrades({ config: { ...layout.trades, count: HOME_V2_GRID_COUNT }, rot, refreshSeq });
  const posts = useHomePosts({ config: { ...layout.posts, count: HOME_V2_POSTS_COUNT }, refreshSeq });
  const popular = layout.posts.sort === "popular";
  /**
   * 홈 실패 규칙 (설계 network-error-ui-ssot §7 18번 · 시안 §6③): 내용 없이 실패한 칸은 제목째 접고,
   * 두 칸(마켓·동네 글)이 모두 내용 없이 실패했을 때만 실패 화면 1개 — 다시 시도 = 두 칸 같이.
   * 보이던 내용이 있으면 다시 받기가 실패해도 그대로 둔다(훅이 failed=false · 안내는 하단 상태 띠).
   * 칸을 접는 것은 하단 띠가 연결 문제를 보일 때만 — 연결이 정상인데 실패(서버 500 등)면 띠가 안 뜨므로
   * 그 칸 자리에 작은 실패 화면을 그린다(재감사 낮음 5 · 안내 없이 칸이 사라지지 않게).
   * 연결 복귀·앱 복귀 다시 읽기는 훅(`useRetryOnReconnect`)이 이미 하므로 실패 화면 자동 다시 읽기는 끈다.
   */
  const allFailed = trades.failed && posts.failed;
  /** 연결 문제로 접힌 실패는 다시 읽기가 시작될 때까지 접힌 채(연결 복귀 순간 실패 화면이 끼었다 빠지지 않게) */
  const tradesCollapsed = useFailureCollapsed(trades.failed);
  const postsCollapsed = useFailureCollapsed(posts.failed);

  return (
    <>
      {allFailed ? (
        <section className="hv2-sec" data-home-v2-load-failure>
          <div className="hv2-pad">
            <LoadFailureState
              onRetry={() => Promise.all([trades.retry(), posts.retry()])}
              testId="home-load-failure"
              autoRetryOnReconnect={false}
            />
          </div>
        </section>
      ) : null}
      {trades.failed && !allFailed && !tradesCollapsed ? (
        <section className="hv2-sec" data-home-v2-trades-failure>
          <SectionHead title={t("home_v2_just_listed")} />
          <div className="hv2-pad">
            <LoadFailureState compact onRetry={trades.retry} testId="home-trades-load-failure" autoRetryOnReconnect={false} />
          </div>
        </section>
      ) : null}
      {trades.failed ? null : (
      <section className="hv2-sec" data-home-v2-trades>
        <SectionHead title={t("home_v2_just_listed")} onAll={() => router.push("/market")} allLabel={t("home_v2_see_all")} />
        {trades.items == null ? (
          <div className="hv2-grid feed" aria-busy="true">
            {Array.from({ length: HOME_V2_GRID_COUNT }, (_, i) => (
              <span key={i} className="hv2-pc">
                <span className="im hv2-skel-box" />
              </span>
            ))}
          </div>
        ) : trades.items.length === 0 ? (
          <p className="hv2-empty">{t("home_shelf_trade_empty")}</p>
        ) : (
          <div className="hv2-grid feed">
            {trades.items.map((p) => (
              <MarketCard key={p.id} post={p} language={language} />
            ))}
          </div>
        )}
      </section>
      )}

      {posts.failed && !allFailed && !postsCollapsed ? (
        <section className="hv2-sec" data-home-v2-posts-failure>
          <SectionHead title={t(popular ? "home_feed_popular_title" : "home_feed_latest_title")} />
          <div className="hv2-pad">
            <LoadFailureState compact onRetry={posts.retry} testId="home-posts-load-failure" autoRetryOnReconnect={false} />
          </div>
        </section>
      ) : null}
      {posts.failed ? null : (
      <section className="hv2-sec" data-home-v2-posts>
        <SectionHead
          title={t(popular ? "home_feed_popular_title" : "home_feed_latest_title")}
          onAll={() => router.push("/philife")}
          allLabel={t("home_v2_see_all")}
        />
        {posts.posts == null ? (
          <div className="hv2-nl" aria-busy="true">
            {Array.from({ length: HOME_V2_POSTS_COUNT }, (_, i) => (
              <span key={i} className="hv2-nl-row">
                <span className="ph hv2-skel-box" />
              </span>
            ))}
          </div>
        ) : posts.posts.length === 0 ? (
          <p className="hv2-empty">{t("home_feed_empty")}</p>
        ) : (
          <div className="hv2-nl">
            {posts.posts.map((p) => {
              const img = p.images?.[0] ? homePostCardImageSrc(p.images[0]) : "";
              const topic = resolveCommunityTopicUILabel(language, p.category_label, p.category_name_en, p.category);
              return (
                <button key={p.id} type="button" className="hv2-nl-row" onClick={() =>
                    /** 글 열기 단일 함수 — ‹ 가 홈으로(N7)·누른 프레임에 첫 화면 (라운지 목록 카드 SSOT §6 12번) */
                    openCommunityPost({
                      postId: p.id,
                      router,
                      seed: communityPostSeedFromFeedPost(p, { t, language, untitledLabel: t("community_no_title") }),
                    })
                  } data-home-v2-post={p.id}>
                  {img ? (
                    <span className="ph">
                      {/* eslint-disable-next-line @next/next/no-img-element -- 정보 공유 글 사진 */}
                      <img src={img} alt="" loading="lazy" decoding="async" />
                    </span>
                  ) : null}
                  <span className="tx">
                    {topic ? <em>{topic}</em> : null}
                    <b>{p.title}</b>
                    <small>{t("home_v2_post_meta", { views: p.view_count, comments: p.comment_count })}</small>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
      )}
    </>
  );
}
