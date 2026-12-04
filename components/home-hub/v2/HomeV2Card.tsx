"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { requireAuthAction } from "@/lib/auth/require-auth-action";
import { OwnerRoutes } from "@/lib/business/owner-routes";
import { pickHomeText } from "@/lib/home/home-layout-contract";
import type { HomeHeroCardResponse } from "@/lib/home/home-hero-card";
import type { HomeV2Look } from "@/lib/home/home-v2-hero-contract";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import { buildCrewRepView, CREW_REP_MAX } from "@/lib/trust/crew-rep";
import { HomeV2Icon } from "@/components/home-hub/v2/home-v2-icons";
import { HomeV2SellImage } from "@/components/home-hub/v2/HomeV2Hero";
import type { Profile } from "@/lib/types/profile";
import type { MessageKey } from "@/lib/i18n/message-key";

const SELL_HREF = "/write";
const POINTS_HREF = "/mypage/points";
const TRUST_HREF = "/mypage/trust";
const MYPAGE_HREF = "/mypage";
const CHATS_HREF = "/community-messenger?section=chats";
const MY_PRODUCTS_HREF = "/mypage/products";

/** 승인 전 매장 상태 문구 — 매장 관리와 같은 키(`store_approval_status_*`). 모르는 값은 「검토중」 */
const APPROVAL_LABEL: Record<string, MessageKey> = {
  pending: "store_approval_status_pending",
  under_review: "store_approval_status_under_review",
  revision_requested: "store_approval_status_revision_requested",
  rejected: "store_approval_status_rejected",
  suspended: "store_approval_status_suspended",
};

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
    void fetch("/api/home/hero-card", { credentials: "include", cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()) as HomeHeroCardResponse) : null))
      .catch(() => null)
      .then((j) => {
        if (!alive || !j) return;
        lastCard = { userId, data: j };
        gate.markLoaded(key);
        setData(j);
      });
    return () => {
      alive = false;
    };
  }, [userId, refreshSeq, gate]);
  return data;
}

function Num({ value }: { value: number | null | undefined }) {
  const { t } = useI18n();
  if (value === undefined) return <span className="hv2-skel" aria-hidden />;
  if (value === null) return <>{t("home_v2_value_unknown")}</>;
  return <>{value.toLocaleString()}</>;
}

/**
 * 홈 v2 흰 카드 — 매장 있는 회원 · 매장 없는 회원 · 비회원 (시안 v12 · 설계 §2-3).
 * 회원 값 = `GET /api/home/hero-card` 1번, 안 읽은 대화 = 하단 telRING 탭과 같은 값(부모가 넘김).
 */
export function HomeV2Card({
  look,
  language,
  memberProfile,
  pending,
  unreadChats,
  refreshSeq,
}: {
  look: HomeV2Look;
  language: string;
  memberProfile: Profile | null;
  /** 회원 확인 중(로그인 쿠키 있음) — 회원 모양 자리만 */
  pending: boolean;
  unreadChats: number;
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
  const rep = card?.crewRep;
  const repView = rep != null ? buildCrewRepView(rep) : null;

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
        <div className="hv2-todo" style={{ gridTemplateColumns: "repeat(2, 1fr)" }}>
          <button type="button" onClick={() => router.push(CHATS_HREF)}>
            <b className={unreadChats > 0 ? "r" : ""}>{unreadChats > 99 ? "99+" : unreadChats}</b>
            <small>{t("home_v2_unread_chats")}</small>
          </button>
          <button type="button" onClick={() => router.push(MY_PRODUCTS_HREF)}>
            <b>
              <Num value={card ? card.itemLikes : undefined} />
            </b>
            <small>{t("home_v2_item_likes")}</small>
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
