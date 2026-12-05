"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { requireAuthAction } from "@/lib/auth/require-auth-action";
import { OwnerRoutes } from "@/lib/business/owner-routes";
import { pickHomeText } from "@/lib/home/home-layout-contract";
import type { HomeHeroCardResponse } from "@/lib/home/home-hero-card";
import { TRADE_CHAT_MESSENGER_LIST_HREF } from "@/lib/chats/surfaces/trade-chat-surface";
import type { HomeV2Look } from "@/lib/home/home-v2-hero-contract";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import { CREW_REP_MAX } from "@/lib/trust/crew-rep";
import { buildMemberTrustSurface } from "@/lib/trust/member-trust-surface";
import { HomeV2Icon } from "@/components/home-hub/v2/home-v2-icons";
import { HomeV2SellImage } from "@/components/home-hub/v2/HomeV2Hero";
import type { Profile } from "@/lib/types/profile";
import type { MessageKey } from "@/lib/i18n/message-key";

const SELL_HREF = "/write";
const POINTS_HREF = "/mypage/points";
const TRUST_HREF = "/mypage/trust";
const MYPAGE_HREF = "/mypage";
/** 2행 목적지 — 숫자를 센 화면과 같은 화면 (설계 home-v2-redo §3-3) */
const FRIENDS_HREF = "/community-messenger?section=friends";
/** 판매중 탭으로 연다 (`parseMyProductListingFilterKey` — 판매중·예약중 = active, 숫자 `salesActiveCount` 와 같은 축) */
const MY_PRODUCTS_HREF = "/mypage/products?filter=active";
/**
 * 구매 = 거래 채팅 목록(`/mypage/purchases` 는 CUT E 로 이 주소로 넘어감).
 * 그 화면에는 「구매 거래중」만 고르는 탭·주소 인자가 없다 — 숫자(구매내역 거래중 판정)와 목록이 1:1 은 아니다(보고된 설계 충돌).
 */
const PURCHASES_HREF = TRADE_CHAT_MESSENGER_LIST_HREF;
/** 진행중 탭으로 연다 (`MemberOrderTab` "active" = `storeOrdersActiveCount` 와 같은 탭) */
const STORE_ORDERS_HREF = "/mypage/store-orders?tab=active";

/** 승인 전 매장 상태 문구 — 매장 관리와 같은 키(`store_approval_status_*`). 모르는 값은 「검토중」 */
const APPROVAL_LABEL: Record<string, MessageKey> = {
  pending: "store_approval_status_pending",
  under_review: "store_approval_status_under_review",
  revision_requested: "store_approval_status_revision_requested",
  rejected: "store_approval_status_rejected",
  suspended: "store_approval_status_suspended",
};

/** 요청 실패·시간 초과 — 모든 칸 「—」 (회색 칸이 남지 않게 · 설계 「계산 실패 = —」) */
const HERO_CARD_FAILED: HomeHeroCardResponse = {
  ok: true,
  points: null,
  trust: null,
  salesActive: null,
  purchasesTrading: null,
  ordersActive: null,
  friendRequests: null,
  store: "unavailable",
};
/** 브라우저 쪽 마감 — 서버는 칸마다 1.5초, 여유를 두고 끊는다 */
const HERO_CARD_CLIENT_TIMEOUT_MS = 8000;

/** 같은 문서 안 홈 다시 열기 — 지난 값으로 먼저 그린다(대기 칸 깜빡임 방지) */
let lastCard: { userId: string; data: HomeHeroCardResponse } | null = null;

function useHeroCard(userId: string | null, refreshSeq: number): HomeHeroCardResponse | null {
  const [data, setData] = useState<HomeHeroCardResponse | null>(() => (userId && lastCard?.userId === userId ? lastCard.data : null));
  const gate = useHubDataRevisitGate();
  useEffect(() => {
    if (!userId) {
      setData(null);
      return;
    }
    const key = `${userId}:${refreshSeq}`;
    if (gate.isFresh(key)) return;
    let alive = true;
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), HERO_CARD_CLIENT_TIMEOUT_MS);
    void fetch("/api/home/hero-card", { credentials: "include", cache: "no-store", signal: ac.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as HomeHeroCardResponse) : null))
      .catch(() => null)
      .then((j) => {
        window.clearTimeout(timer);
        if (!alive) return;
        if (!j?.ok) {
          // 실패는 기억하지 않는다 — 다음 열기·당겨서 새로고침 때 다시 받음
          setData((prev) => prev ?? HERO_CARD_FAILED);
          return;
        }
        lastCard = { userId, data: j };
        gate.markLoaded(key);
        setData(j);
      });
    return () => {
      alive = false;
      window.clearTimeout(timer);
      ac.abort();
    };
  }, [userId, refreshSeq, gate]);
  return data;
}

function Num({ value }: { value: number | null | undefined }) {
  const { t } = useI18n();
  if (value === undefined) return <span className="hv2-skel" aria-hidden />;
  if (value === null) return <>{t("home_v2_value_unknown")}</>;
  return <>{value > 999 ? "999+" : value.toLocaleString()}</>;
}

/** 2행 칸 숫자 — 0 보다 크면 빨강(지금 볼 것) */
function TodoNum({ value, alert = false }: { value: number | null | undefined; alert?: boolean }) {
  return (
    <b className={alert && typeof value === "number" && value > 0 ? "r" : ""}>
      <Num value={value} />
    </b>
  );
}

/**
 * 홈 v2 흰 카드 — 매장 있는 회원 · 매장 없는 회원 · 비회원 (시안 v14 · 설계 home-v2-redo §3-3).
 * 1행 포인트 · CREW REP / 2행 3칸: 통화(승인 전: 친구 요청) · 마켓 판매|구매 · 배달 진행 중 주문.
 * 회원 값 = `GET /api/home/hero-card` 1번(숫자마다 목적지 화면과 같은 서버 함수).
 */
export function HomeV2Card({
  look,
  language,
  memberProfile,
  pending,
  refreshSeq,
}: {
  look: HomeV2Look;
  language: string;
  memberProfile: Profile | null;
  /** 회원 확인 중(로그인 쿠키 있음) — 회원 모양 자리만 */
  pending: boolean;
  refreshSeq: number;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const card = useHeroCard(memberProfile?.id ?? null, refreshSeq);
  const member = !!memberProfile || pending;
  const sellText = pickHomeText(look.sellTab.text, language);

  /** 회원 정보가 없고 확인 중도 아니면 비회원 카드 (로그인 쿠키만 남은 복구 실패 포함 — 팔기 탭·회원 칸 없음) */
  if (!member) {
    return (
      <div className="hv2-me" data-home-v2-card="guest">
        <div className="hv2-guest">
          <b className="t">{t("home_v2_guest_title")}</b>
          <p>{t("home_v2_guest_body")}</p>
          <div className="hv2-gl">
            <span>
              <i>
                <HomeV2Icon name="stores" />
              </i>
              {t("home_v2_guest_delivery")}
            </span>
            <span>
              <i>
                <HomeV2Icon name="trade" />
              </i>
              {t("home_v2_guest_trade")}
            </span>
            <span>
              <i>
                <HomeV2Icon name="chat" />
              </i>
              {t("home_v2_guest_calls")}
            </span>
            <span>
              <i>
                <HomeV2Icon name="philife" />
              </i>
              {t("home_v2_guest_lounge")}
            </span>
          </div>
          <div className="hv2-btns">
            <button
              type="button"
              className="hv2-btn p"
              data-home-v2-signup
              onClick={() => void requireAuthAction("sign_in", () => undefined, { next: "/home" })}
            >
              {t("home_v2_sign_up")}
            </button>
            <button type="button" className="hv2-btn s" data-home-v2-browse onClick={() => router.push("/philife")}>
              {t("home_v2_look_around")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const name = memberProfile ? memberProfile.nickname || memberProfile.display_name || "" : "";
  const store = card ? card.store : undefined;
  /** CREW REP = 내정보와 같은 계산(`buildMemberTrustSurface`) */
  const repView = card?.trust ? buildMemberTrustSurface(card.trust).view : null;

  return (
    <div className="hv2-me" data-home-v2-card={store && store !== "unavailable" ? "owner" : "member"}>
      <button type="button" className={`hv2-sell ${look.sellTab.color === "red" ? "c-red" : look.sellTab.color === "green" ? "c-green" : ""}`} data-home-v2-sell onClick={() => router.push(SELL_HREF)}>
        <HomeV2SellImage look={look} />
        <span>{sellText}</span>
        <ChevronRight className="h-[15px] w-[15px]" strokeWidth={2.6} aria-hidden />
      </button>
      <button type="button" className="hv2-who" onClick={() => router.push(MYPAGE_HREF)}>
        <span className="av" aria-hidden>
          {memberProfile?.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element -- 작은 프로필 사진
            <img src={memberProfile.avatar_url} alt="" />
          ) : (
            (name.trim()[0] ?? "·").toUpperCase()
          )}
        </span>
        <span className="min-w-0">
          <b>{name || <span className="hv2-skel" aria-hidden />}</b>
          <small>{t("home_v2_my_profile")}</small>
        </span>
        <ChevronRight className="go h-5 w-5" strokeWidth={2.2} aria-hidden />
      </button>
      <div className="hv2-lc">
        <div className="hv2-stats">
          <button type="button" className="hv2-st" onClick={() => router.push(POINTS_HREF)}>
            <small>
              {t("home_v2_points")}
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden />
            </small>
            <div className="v" data-home-v2-points>
              <Num value={card ? card.points : undefined} />
              <u>P</u>
            </div>
          </button>
          <button type="button" className="hv2-st hv2-rep" onClick={() => router.push(TRUST_HREF)}>
            <small>
              {t("home_v2_crew_rep")}
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden />
            </small>
            <div className="row">
              <span className="v" data-home-v2-crew-rep>
                {repView ? repView.score : <Num value={card ? null : undefined} />}
                <u>/ {CREW_REP_MAX}</u>
              </span>
              {repView ? (
                <span className="hv2-chip" style={{ background: repView.color }}>
                  {t(repView.labelKey)}
                </span>
              ) : null}
            </div>
            <div className="hv2-bar">
              <i style={repView ? { width: `${repView.score}%`, background: repView.color } : { width: 0 }} />
            </div>
          </button>
        </div>
        <div className="hv2-todo" data-home-v2-todo>
          {/* 통화 칸 — 「부재중」은 통화 변경 규정(영향 문서·Owner 승인·단독 PR) 뒤. 그 전엔 telRING 받은 친구 요청 */}
          <button type="button" onClick={() => router.push(FRIENDS_HREF)} data-home-v2-todo-call>
            <em className="sv">{t("home_v2_todo_call")}</em>
            <TodoNum value={card ? card.friendRequests : undefined} alert />
            <small>{t("home_v2_todo_friend_requests")}</small>
          </button>
          <div className="hv2-todo-cell" data-home-v2-todo-market>
            <em className="sv">{t("home_v2_todo_market")}</em>
            <span className="pr">
              <button type="button" onClick={() => router.push(MY_PRODUCTS_HREF)} data-home-v2-todo-selling>
                <TodoNum value={card ? card.salesActive : undefined} />
                <small>{t("home_v2_todo_selling")}</small>
              </button>
              <button type="button" onClick={() => router.push(PURCHASES_HREF)} data-home-v2-todo-buying>
                <TodoNum value={card ? card.purchasesTrading : undefined} />
                <small>{t("home_v2_todo_buying")}</small>
              </button>
            </span>
          </div>
          <button type="button" onClick={() => router.push(STORE_ORDERS_HREF)} data-home-v2-todo-orders>
            <em className="sv">{t("home_v2_todo_delivery")}</em>
            <TodoNum value={card ? card.ordersActive : undefined} />
            <small>{t("home_v2_todo_active_orders")}</small>
          </button>
        </div>
      </div>
      <div className="hv2-rc">
        {store === undefined ? null : store === "unavailable" ? null : store ? (
          <div className="hv2-mys" data-home-v2-store>
            <div className="h">
              <b>{t("home_v2_my_store")}</b>
              <button type="button" onClick={() => router.push(OwnerRoutes.hub(store.id))}>
                {t("home_v2_manage")}
                <ChevronRight className="h-[15px] w-[15px]" strokeWidth={2.4} aria-hidden />
              </button>
            </div>
            <button type="button" className="hv2-sr" onClick={() => router.push(OwnerRoutes.hub(store.id))}>
              <span className="ph" style={store.imageUrl ? { backgroundImage: `url("${store.imageUrl}")` } : undefined} aria-hidden />
              <span className="tx">
                <b>{store.name}</b>
                {store.category ? <span className="cat">{store.category}</span> : null}
                <span className="stt">
                  {store.approved ? (
                    <>
                      <i className={store.isOpen ? "" : "off"} />
                      <span>{store.isOpen ? t("home_v2_store_open") : t("home_v2_store_closed")}</span>
                    </>
                  ) : (
                    <span>{t(APPROVAL_LABEL[store.approvalStatus] ?? "store_approval_status_under_review")}</span>
                  )}
                  {!store.isVisible ? (
                    <>
                      <span className="dot" />
                      <em>{t("home_v2_store_hidden")}</em>
                    </>
                  ) : null}
                </span>
              </span>
              <ChevronRight className="h-5 w-5" strokeWidth={2.2} aria-hidden />
            </button>
          </div>
        ) : (
          <div className="hv2-mys" data-home-v2-store-apply>
            <button type="button" className="hv2-reco" onClick={() => router.push(OwnerRoutes.apply())}>
              <i>
                <HomeV2Icon name="stores" />
              </i>
              <span className="tx">
                <b>{t("home_v2_run_shop_title")}</b>
                {t("home_v2_run_shop_body")}
              </span>
              <em>{t("home_v2_run_shop_cta")}</em>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
