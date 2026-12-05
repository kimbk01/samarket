"use client";

import { useState } from "react";
import { LoadFailureState } from "@/components/net/LoadFailureState";
import { useFailureCollapsed } from "@/lib/net/use-network-notice-problem";
import { useRouter } from "next/navigation";
import { ShoppingBag } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { HOME_MENU_CATALOG, type HomeLayoutConfig } from "@/lib/home/home-layout-contract";
import { homeCatalogName, type HomeStoreCategory, type HomeTradeCategory } from "@/lib/home/home-catalog-types";
import type { HomeRotationCtl } from "@/components/home-hub/use-home-rotation";
import { HOME_SHELF_BRAND_MARK, HomeShelfHead } from "@/components/home-hub/HomeSectionHead";
import { HomeTradeShelfCard, useHomeTrades } from "@/components/home-hub/HomeTradeRow";
import { HomePostMagCard, useHomePosts } from "@/components/home-hub/HomePostsSection";
import { HomeStoresSection } from "@/components/home-hub/HomeStoresSection";

/** 마켓 줄 분류 알약 최대 수 (전체 제외) */
const HOME_TRADE_CHIPS_MAX = 8;

/**
 * 홈 아래 — 시안 v2 §3-7 순서(Owner 「v2대로 구현」 2026-11-26): ① 우리 동네 인기글(정보 공유) ② 마켓 ③ DIPICK.
 * 이전: 시안 R3 서비스별 줄 (Owner 「계획대로 진행」 2026-11-18 · 계획서 C·D·E, 이전 v4 「지금 우리 동네」 섞인 피드 대체).
 * ① 방금 올라온 마켓 상품(분류 알약 · 정사각 사진) ② 지금 주문하는 DIPICK(매장 카드 격자) ③ 정보 공유 인기·새 글(매거진 카드).
 * 구성(개수·정렬·카테고리·매장 고르기)은 어드민 「홈 구성」의 마켓·정보 공유·DIPICK 설정 그대로. 홈 「피드」 칸 보이기 = 세 줄 모두.
 */
export function HomeDiscoverFeed({
  layout,
  tradeCategories,
  storeCategories,
  isMember,
  membershipChecking,
  memberPending = false,
  rot,
  refreshSeq,
}: {
  layout: HomeLayoutConfig;
  tradeCategories: HomeTradeCategory[];
  /** 비회원 DIPICK 안내 옆 업종 칸 (수정안 #8) */
  storeCategories: HomeStoreCategory[];
  isMember: boolean;
  membershipChecking: boolean;
  /** 회원 확인 중이고 기기에 로그인 쿠키가 있음(`HomeScreen` 의 memberPending) — DIPICK 뼈대를 미리 그린다 */
  memberPending?: boolean;
  rot: HomeRotationCtl | null;
  refreshSeq: number;
}) {
  const { t, language } = useI18n();
  const router = useRouter();
  /** 마켓 분류 알약 — 빈 값 = 어드민 기본 카테고리(「전체」) */
  const [chip, setChip] = useState<string>("");
  const tradeConfig = chip ? { ...layout.trades, tradeCategoryId: chip } : layout.trades;
  const trades = useHomeTrades({ config: tradeConfig, rot, refreshSeq });
  const posts = useHomePosts({ config: layout.posts, refreshSeq });
  const popular = layout.posts.sort === "popular";
  /** 어드민이 마켓 카테고리를 하나로 고정했으면 알약을 보이지 않는다 */
  const chips = layout.trades.tradeCategoryId ? [] : tradeCategories.slice(0, HOME_TRADE_CHIPS_MAX);
  /** DIPICK 칸이 내용 없이 실패한 동안의 다시 시도 함수 (칸은 스스로 접힌다) */
  const [storesRetry, setStoresRetry] = useState<(() => Promise<void>) | null>(null);
  const storesShown = !(membershipChecking && !memberPending);
  /** DIPICK 칸이 안내 카드(로그인·주소·지역 밖)면 데이터 칸이 아니다 — 「모든 칸 실패」 판정에서 뺀다(재감사 결함 6) */
  const [storesGate, setStoresGate] = useState(false);
  const storesIsDataSection = storesShown && !storesGate;
  /**
   * 홈 실패 규칙 (설계 network-error-ui-ssot §7 18번 · 시안 §6③): 내용 없이 실패한 칸은 제목째 접고,
   * 보이는 데이터 칸(동네 글·마켓·DIPICK 매장)이 모두 내용 없이 실패했을 때만 실패 화면 1개 — 다시 시도 = 모든 칸 같이.
   * DIPICK 안내 카드는 데이터 칸이 아니므로 세지 않는다(재감사 결함 6 — 비회원은 글·마켓이 다 실패해도 실패 화면이 없었음).
   */
  const allFailed = posts.failed && trades.failed && (!storesIsDataSection || storesRetry != null);
  /**
   * 내용 없이 실패한 칸을 접는 것은 하단 띠가 연결 문제를 보일 때만 — 연결이 정상인데 실패(서버 500 등)면 띠가 안 뜨므로
   * 그 칸 자리에 작은 실패 화면(재감사 낮음 5). 다시 읽기 자동 신호는 훅이 이미 등록하므로 실패 화면 쪽은 끈다.
   */
  const postsCollapsed = useFailureCollapsed(posts.failed);
  const tradesCollapsed = useFailureCollapsed(trades.failed);
  const retryAll = () =>
    Promise.all([posts.retry(), trades.retry(), storesIsDataSection && storesRetry ? storesRetry() : undefined]);

  return (
    <div data-home-feed>
      {allFailed ? (
        <section className="home-shelf" data-home-feed-failure>
          <LoadFailureState onRetry={retryAll} testId="home-load-failure" autoRetryOnReconnect={false} />
        </section>
      ) : null}
      {/* ① 우리 동네 인기글 — 시안 v2 §3-7: 피드는 정보 공유 인기 글로 시작 · 내용 없이 실패하면 칸째 접음 */}
      {posts.failed && !allFailed && !postsCollapsed ? (
        <section className="home-shelf" data-home-shelf-failure="posts">
          <LoadFailureState compact onRetry={posts.retry} testId="home-posts-load-failure" autoRetryOnReconnect={false} />
        </section>
      ) : null}
      {posts.failed ? null : (
      <section className="home-shelf" data-home-shelf="posts">
        <HomeShelfHead
          title={t(popular ? "home_feed_popular_title" : "home_feed_latest_title")}
          brand={t(HOME_MENU_CATALOG.philife.labelKey)}
          sub={t(popular ? "home_shelf_posts_sub_popular" : "home_shelf_posts_sub_latest")}
          allLabel={t("home_see_all")}
          onAll={() => router.push("/philife")}
        />
        {posts.posts == null ? (
          <div className="home-mag" aria-busy="true">
            {[0, 1].map((i) => (
              <span key={i} className="home-mag-card home-skel" style={{ height: 112 }} />
            ))}
          </div>
        ) : posts.posts.length === 0 ? (
          <p className="home-shelf-empty">{t("home_feed_empty")}</p>
        ) : (
          <div className="home-mag">
            {posts.posts.map((p) => (
              <HomePostMagCard key={p.id} post={p} />
            ))}
          </div>
        )}
      </section>
      )}
      {/* ② 마켓 — 내용 없이 실패하면 칸째 접음 */}
      {trades.failed && !allFailed && !tradesCollapsed ? (
        <section className="home-shelf" data-home-shelf-failure="trade">
          <LoadFailureState compact onRetry={trades.retry} testId="home-trades-load-failure" autoRetryOnReconnect={false} />
        </section>
      ) : null}
      {trades.failed ? null : (
      <section className="home-shelf" data-home-shelf="trade">
        <HomeShelfHead
          title={t("home_shelf_trade_title", { brand: HOME_SHELF_BRAND_MARK })}
          brand={t(HOME_MENU_CATALOG.trade.labelKey)}
          sub={t("home_shelf_trade_sub")}
          allLabel={t("home_see_all")}
          onAll={() => router.push("/market")}
        />
        {chips.length > 0 ? (
          <div className="home-chips" role="tablist">
            {[{ id: "", label: t("home_all") }, ...chips.map((c) => ({ id: c.id, label: homeCatalogName(c, language) }))].map(
              (c) => (
                <button
                  key={c.id || "all"}
                  type="button"
                  role="tab"
                  aria-selected={chip === c.id}
                  onClick={() => setChip(c.id)}
                  className={`home-chip${chip === c.id ? " is-on" : ""}`}
                >
                  {c.label}
                </button>
              )
            )}
          </div>
        ) : null}
        {trades.items == null ? (
          <div className="home-trade-row" aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <span key={i} className="home-trade-card">
                <span className="home-sq home-skel" />
              </span>
            ))}
          </div>
        ) : trades.items.length === 0 ? (
          <p className="home-shelf-empty">{t("home_shelf_trade_empty")}</p>
        ) : (
          <div className="home-trade-row">
            {trades.items.map((p) => (
              <HomeTradeShelfCard
                key={p.id}
                post={p}
                tradeCategories={tradeCategories}
                favorite={isMember ? { on: Boolean(trades.favorites[p.id]), onChange: (on) => trades.setFavorite(p.id, on) } : undefined}
              />
            ))}
            {/* 줄 끝 「마켓에서 더 보기」 — 상품이 칸 수보다 적어도 줄이 비지 않게 (수정안 #11) */}
            <button type="button" className="home-trade-card home-trade-more" onClick={() => router.push("/market")}>
              <span className="home-sq">
                <span className="home-trade-more-in">
                  <ShoppingBag className="h-[26px] w-[26px]" strokeWidth={1.9} aria-hidden />
                  {t("home_shelf_trade_more")}
                </span>
              </span>
            </button>
          </div>
        )}
      </section>
      )}

      {/* ③ DIPICK — 회원 확인 중 비회원 안내 금지 · 로그인 쿠키가 있으면 뼈대로 미리 그리고 요청을 나란히 시작 (설계 2026-12-04 §5-3) */}
      {membershipChecking && !memberPending ? null : (
        <HomeStoresSection
          config={layout.stores}
          storeCategories={storeCategories}
          isMember={isMember}
          membershipChecking={membershipChecking}
          rot={rot}
          refreshSeq={refreshSeq}
          onFailureChange={(retry) => setStoresRetry(() => retry)}
          onGateChange={setStoresGate}
          collapseFailure={allFailed}
        />
      )}

    </div>
  );
}
