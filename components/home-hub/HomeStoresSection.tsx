"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { untilLaunchDestinationSettled } from "@/lib/startup/launch-push-destination-pending";
import { buildMypageAddressesHref } from "@/lib/addresses/mypage-addresses-return-to";
import { useRouter } from "next/navigation";
import { useHubDataRevisitGate } from "@/lib/http/hub-data-freshness";
import { Plus } from "lucide-react";
import { useI18n } from "@/components/i18n/AppLanguageProvider";
import { requireAuthAction } from "@/lib/auth/require-auth-action";
import type { DeliveryViewerGate } from "@/lib/stores/delivery-viewer-gate";
import { HOME_MENU_CATALOG, HOME_STORE_SHOW_MAX, type HomeStoresConfig } from "@/lib/home/home-layout-contract";
import { homeCatalogName, type HomeStoreCategory, type HomeStoreMenuItem } from "@/lib/home/home-catalog-types";
import { keepSessionPick, rotateUnseenFirst } from "@/lib/home/home-rotation";
import { buildHomeStoresShelfUrl, type HomeStoresShelfStore } from "@/lib/home/home-stores-shelf-contract";
import {
  canStartHomeStoresShelfBeforeMembership,
  forgetHomeStoresShelfFetchSingleFlight,
  loadHomeStoresShelfForPhase,
  type HomeStoresShelfEarlyRef,
} from "@/lib/home/home-stores-shelf-client";
import type { HomeRotationCtl } from "@/components/home-hub/use-home-rotation";
import { HOME_SHELF_BRAND_MARK, HomeShelfHead } from "@/components/home-hub/HomeSectionHead";
import { useHomeReloadWaiters } from "@/components/home-hub/use-home-reload-waiters";
import { homeStoreMenuImageSrc } from "@/lib/home/home-feed-image";
import { storeDisplayStatusLabelKey } from "@/lib/stores/store-display-status-label";
import { useRetryOnReconnect } from "@/lib/app-resume/use-retry-on-reconnect";
import { LoadFailureState } from "@/components/net/LoadFailureState";
import { useFailureCollapsed } from "@/lib/net/use-network-notice-problem";

/** 후보 거르기는 서버(`/api/home/stores-shelf`)로 옮겼다 — 기존 가져오는 곳을 위해 다시 내보낸다 */
export { filterHomeStorePool } from "@/lib/home/home-store-pool";

type Shown = { store: HomeStoresShelfStore; menus: HomeStoreMenuItem[]; adLabel: boolean };
type LoadState =
  | { kind: "loading" }
  | { kind: "gate"; gate: Exclude<DeliveryViewerGate, "ok"> }
  | { kind: "empty" }
  | { kind: "error" }
  | { kind: "ready"; shown: Shown[] };

function peso(n: number): string {
  return `₱${n.toLocaleString("en-US")}`;
}

/**
 * 「우리 동네 배달 매장」 — 매장별 메뉴 사진 가로 넘김. 배달 지역 안 매장은 영업시간 밖이어도 보인다(상태 표시).
 * 새로고침·재접속 때 지난번에 안 나온 매장·메뉴 먼저.
 * 비로그인 = 로그인 안내(S-07) · 저장 주소 없음 = 주소 등록 안내 · 배달 지역 안 매장 0 = 「배달되는 매장 없음」.
 * 메뉴·＋ 누르면 그 메뉴 화면(`/stores/매장/p/메뉴`)에서 담기 — 담기 시트는 배달 화면 안에서만 열리는 기존 계약 그대로.
 *
 * 데이터 = `GET /api/home/stores-shelf` 1번 (홈 선반 직렬 사슬 설계 2026-12-04 §5-1): 매장 후보·배달 판정은 배달 탭
 * 홈 피드와 같은 서버 함수, 매장 고르기도 서버(이 화면이 보낸 교체 기록으로), 메뉴 돌리기·기록 저장은 화면.
 * 회원 확인 중(`membershipChecking` — 기기에 로그인 쿠키가 있을 때만 그려진다)에는 뼈대를 보이며, 로그인 토큰이
 * 충분히 남았으면 요청을 미리 시작한다(§5-3). 비회원 안내는 회원 확인 전에 그리지 않는다.
 */
/** 비회원 안내 옆 업종 칸 수 */
const HOME_GATE_CATEGORY_MAX = 4;

export function HomeStoresSection({
  config,
  storeCategories,
  isMember,
  membershipChecking = false,
  rot,
  refreshSeq,
  onFailureChange,
  onGateChange,
  collapseFailure = false,
}: {
  config: HomeStoresConfig;
  /** 어드민 업종(순서·그림) — 비로그인·주소 없음·지역 밖 안내 옆 칸 (수정안 #8) */
  storeCategories: HomeStoreCategory[];
  isMember: boolean;
  /** 회원 확인 중 — 뼈대 유지 · 조건이 맞으면 요청을 미리 시작 (비회원 안내 금지) */
  membershipChecking?: boolean;
  rot: HomeRotationCtl | null;
  refreshSeq: number;
  /**
   * 내용 없이 실패한 동안 다시 시도 함수, 아니면 null (설계 network-error-ui-ssot §7 18번).
   * 실패한 칸은 제목째 접고(아무것도 그리지 않음), 홈 피드가 모든 칸 실패일 때만 실패 화면 1개를 그린다.
   */
  onFailureChange?: (retry: (() => Promise<void>) | null) => void;
  /**
   * 안내 카드(로그인·주소·배달 지역 밖)를 그리는 중인지 — 안내 카드는 데이터 칸이 아니므로 홈 「모든 칸 실패」 판정에서 뺀다
   * (네트워크 오류 안내 재감사 결함 6).
   */
  onGateChange?: (gate: boolean) => void;
  /**
   * 모든 칸 실패로 홈 피드가 실패 화면 1개를 이미 그릴 때 true — 칸째 접는다. 연결 문제 때 접는 것은 이 칸이 스스로 정한다
   * (`useFailureCollapsed`). 둘 다 아니면 칸 자리에 작은 실패 화면(재감사 낮음 5).
   */
  collapseFailure?: boolean;
}) {
  const { t, language } = useI18n();
  const router = useRouter();
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [retryKey, setRetryKey] = useState(0);
  /** 회원 확인 중에 시작한 요청 — 회원 확정 뒤 같은 요청에 합류했는지 가린다(다시 1번만) */
  const earlyRef = useRef<HomeStoresShelfEarlyRef["current"]>(null);
  const waiters = useHomeReloadWaiters();
  /**
   * 다시 시도 = 곧바로 대기 상태로 — 다시 받는 동안은 오류가 아니다. 등록이 풀려 겹친 신호가 또 부르지 않고(재감사 F8),
   * 「다시 시도」 연타도 같은 요청을 여러 번 보내지 않는다(§7 19번). 끝나면(성공·실패) 풀리는 Promise (§7 20번).
   */
  const retryLoading = useCallback(() => {
    setState({ kind: "loading" });
    setRetryKey((n) => n + 1);
    return waiters.wait();
  }, [waiters]);
  const failed = state.kind === "error";
  /** 연결 문제로 접힌 실패는 다시 읽기가 시작될 때까지 접힌 채 (`useFailureCollapsed`) */
  const failureCollapsed = useFailureCollapsed(failed);
  /** 복귀 조정자는 기다리지 않는다(예전과 같음) — 다시 읽기가 오래 걸려도 조정자 줄을 막지 않는다 */
  const retryOnReconnect = useCallback(() => {
    void retryLoading();
  }, [retryLoading]);
  /** 오류일 때만 — 연결이 돌아오거나 앱이 다시 보이면 같은 「다시 시도」 1회 (설계 resume-network-recovery-2026-12-03 §5-2 D3) */
  useRetryOnReconnect("home-stores", failed, retryOnReconnect);
  const onFailureChangeRef = useRef(onFailureChange);
  useEffect(() => {
    onFailureChangeRef.current = onFailureChange;
  }, [onFailureChange]);
  useEffect(() => {
    if (!failed) return;
    onFailureChangeRef.current?.(retryLoading);
    return () => onFailureChangeRef.current?.(null);
  }, [failed, retryLoading]);
  const isGate = state.kind === "gate";
  const onGateChangeRef = useRef(onGateChange);
  useEffect(() => {
    onGateChangeRef.current = onGateChange;
  }, [onGateChange]);
  useEffect(() => {
    onGateChangeRef.current?.(isGate);
  }, [isGate]);
  useEffect(() => () => onGateChangeRef.current?.(false), []);
  const mode = rot?.mode;
  const seq = rot?.seq;
  const cfgKey = JSON.stringify(config);
  const phase: "guest" | "checking" | "member" = isMember ? "member" : membershipChecking ? "checking" : "guest";

  /** D1 §4 — 허브 화면 보관대에서 다시 보일 때 같은 조건·60초 안이면 다시 받지 않음(보이던 매장·메뉴 유지) */
  const revisitGate = useHubDataRevisitGate();
  /**
   * 지금 보이는 결과(안내 카드·매장·없음)를 받은 조건 — 회원 여부·구성·언어 (최종 감사 2026-12-06 결함 3).
   * 다시 받기가 실패해도 같은 조건의 결과만 그대로 둔다(당겨서 새로고침·교체). 조건이 바뀐 뒤 실패면 예전 결과
   * (비회원 「로그인 필요」 카드·다른 언어·다른 구성 매장)를 두지 않고 오류로 — 거래 칸 `loadedCfgRef`·글 칸 `loadedUrlRef` 와 같은 장치.
   */
  const loadedCondRef = useRef<string | null>(null);

  useEffect(() => {
    const condKey = `${phase === "guest" ? "guest" : "member"}|${cfgKey}|${language}`;
    if (phase === "guest") {
      setState({ kind: "gate", gate: "login_required" });
      loadedCondRef.current = condKey;
      revisitGate.reset();
      waiters.settle();
      return;
    }
    if (!rot) {
      waiters.settle();
      return;
    }
    const gateKey = `${mode}|${seq}|${cfgKey}|${language}|${retryKey}`;
    if (revisitGate.isFresh(gateKey)) {
      waiters.settle();
      return;
    }
    let alive = true;
    void (async () => {
      // 회원 확인 중: 로그인 토큰이 충분히 남았을 때만 미리 시작 — 아니면 뼈대로 회원 확정을 기다린다 (§5-3 막을 것 2)
      if (phase === "checking" && !(await canStartHomeStoresShelfBeforeMembership(document.cookie))) return;
      if (!alive) return;
      // 설계 §24 D1-웹: 알림으로 켠 실행이면 덮개가 걷힐 때까지(목적지 그림) 홈 전용 요청을 미룬다 · 그 밖에는 바로
      await untilLaunchDestinationSettled();
      if (!alive) return;
      if (refreshSeq > 0) forgetHomeStoresShelfFetchSingleFlight();
      const url = buildHomeStoresShelfUrl(
        rot.mode === "session"
          ? { mode: "session", keep: rot.session.stores, seen: [] }
          : { mode: "rotate", keep: [], seen: rot.history.log.stores }
      );
      const res = await loadHomeStoresShelfForPhase({ url, language, phase, earlyRef });
      if (!alive) return;
      // 회원 확인 중 로그인 필요·오류 — 뼈대 유지, 회원 확정 뒤 이 효과가 1번 다시 부른다 (§5-3 막을 것 1)
      if (res.action === "wait_for_member") return;
      const outcome = res.outcome;
      // 실패는 「매장 없음」이 아니라 오류로 보이고, 교체 기록에 넣지 않는다 (감사 E8) ·
      // 이미 받은 결과(매장·안내·없음)가 보이면 다시 받기(당겨서 새로고침 포함)가 실패해도 그대로 둔다 (§7 16번 · 안내는 하단 띠)
      if (outcome.kind === "error") {
        const sameCond = loadedCondRef.current === condKey;
        if (!sameCond) loadedCondRef.current = null;
        setState((cur) => (!sameCond || cur.kind === "loading" || cur.kind === "error" ? { kind: "error" } : cur));
        return;
      }
      const gate = outcome.kind === "login_required" ? "login_required" : outcome.body.viewer_gate;
      if (gate === "login_required" || gate === "address_required" || gate === "not_service_area") {
        setState({ kind: "gate", gate });
        loadedCondRef.current = condKey;
        revisitGate.markLoaded(gateKey);
        return;
      }
      if (outcome.kind !== "ok") return;
      // 서버가 고른 순서(보일 수 + 3) — 메뉴 없는 매장을 빼고 보일 수만큼
      const ordered = outcome.body.stores;
      const take = Math.min(config.showCount, HOME_STORE_SHOW_MAX);
      if (ordered.length === 0) {
        setState({ kind: "empty" });
        loadedCondRef.current = condKey;
        rot.commit({ stores: [] });
        revisitGate.markLoaded(gateKey);
        return;
      }
      const shown: Shown[] = [];
      const menuPick: Record<string, string[]> = {};
      for (const store of ordered) {
        const menuPool = store.menus;
        if (menuPool.length === 0) continue;
        const mIdOf = (m: HomeStoreMenuItem) => m.id;
        const menus =
          rot.mode === "session"
            ? keepSessionPick(menuPool, mIdOf, rot.session.menus[store.id] ?? [], config.menusPerStore)
            : rotateUnseenFirst(menuPool, mIdOf, rot.history.log.menus[store.id] ?? [], config.menusPerStore);
        menuPick[store.id] = menus.map(mIdOf);
        shown.push({ store, menus, adLabel: store.adLabel });
        if (shown.length >= take) break;
      }
      rot.commit({ stores: shown.map((s) => s.store.id), menus: menuPick });
      setState(shown.length > 0 ? { kind: "ready", shown } : { kind: "empty" });
      loadedCondRef.current = condKey;
      revisitGate.markLoaded(gateKey);
    })().finally(() => {
      // 끝난 실행만 다시 시도 Promise 를 푼다 — 끊긴 실행은 뒤 실행이 푼다
      if (alive) waiters.settle();
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 교체는 mode·seq(새로고침)·구성 기준 · 회원 확인 단계
  }, [phase, mode, seq, cfgKey, language, retryKey]);

  const gateCats = storeCategories.slice(0, HOME_GATE_CATEGORY_MAX);
  const head = (
    <HomeShelfHead
      title={t("home_shelf_stores_title", { brand: HOME_SHELF_BRAND_MARK })}
      brand={t(HOME_MENU_CATALOG.stores.labelKey)}
      sub={t("home_shelf_stores_sub")}
      allLabel={t("home_see_all")}
      onAll={() => router.push("/stores")}
    />
  );

  if (state.kind === "gate") {
    const login = state.gate === "login_required";
    return (
      <section className="home-shelf" data-home-stores data-home-stores-gate={state.gate}>
        {head}
        <div className="home-store-gate-row">
        <div className="home-store-gate">
          {/* eslint-disable-next-line @next/next/no-img-element -- 홈 배달 배너 그림(정적) */}
          <img src="/images/home-banners/hero-delivery.jpg" alt="" className="home-store-gate-img" />
          <span className="home-store-gate-shade" aria-hidden />
          <span className="home-store-gate-copy">
            {/* 비회원 = 회원·주소 없음과 같은 「배달 주소 설정이 필요합니다」 + 버튼만 다름 (배달 화면 패널과 같은 문구, Owner 2026-12-01) */}
            <b>
              {state.gate === "not_service_area"
                ? t("store_delivery_not_service_area_title")
                : t("store_delivery_address_required_title")}
            </b>
            <span>
              {state.gate === "not_service_area"
                ? t("store_delivery_not_service_area_body")
                : t("store_delivery_address_required_body")}
            </span>
            <button
              type="button"
              onClick={() => {
                if (login) void requireAuthAction("delivery_address", () => undefined, { next: "/home" });
                else router.push(buildMypageAddressesHref(null, { purpose: "delivery" }));
              }}
              className="home-store-gate-cta"
              data-home-store-gate-cta={state.gate}
            >
              {login
                ? t("store_delivery_guest_login_address_cta")
                : state.gate === "not_service_area"
                  ? t("store_delivery_not_service_area_cta")
                  : t("store_delivery_address_required_cta")}
            </button>
          </span>
        </div>
        {gateCats.length > 0 ? (
          <div className="home-store-cats">
            {gateCats.map((c) => (
              <button
                key={c.slug}
                type="button"
                className="home-store-cat"
                onClick={() => router.push(`/stores/browse/${encodeURIComponent(c.slug)}`)}
                data-home-store-category={c.slug}
              >
                {c.imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- 어드민 업종 그림
                  <img src={c.imageUrl} alt="" className="home-store-cat-img" />
                ) : null}
                <span className="truncate">{homeCatalogName(c, language)}</span>
              </button>
            ))}
          </div>
        ) : null}
        </div>
      </section>
    );
  }
  // 내용 없이 실패 = 연결 문제(띠가 보임)·모든 칸 실패(홈 피드가 실패 화면 1개)면 칸째 접음 (§7 18번),
  // 그 밖(연결 정상 · 서버 실패)은 칸 자리에 작은 실패 화면 — 자동 다시 읽기는 위 `useRetryOnReconnect` 가 하므로 끈다
  if (state.kind === "error") {
    if (collapseFailure || failureCollapsed) return null;
    return (
      <section className="home-shelf" data-home-stores data-home-stores-failure>
        {head}
        <LoadFailureState compact onRetry={retryLoading} testId="home-stores-load-failure" autoRetryOnReconnect={false} />
      </section>
    );
  }
  if (state.kind === "empty") {
    return (
      <section className="home-shelf" data-home-stores data-home-stores-empty>
        {head}
        <p className="home-shelf-empty">{t("home_stores_empty")}</p>
      </section>
    );
  }
  if (state.kind === "loading") {
    return (
      <section className="home-shelf" data-home-stores aria-busy="true">
        {head}
        <div className="home-store-grid">
          {[0, 1, 2].map((i) => (
            <span key={i} className="home-store-card home-skel" style={{ height: 196 }} />
          ))}
        </div>
      </section>
    );
  }
  return (
    <section className="home-shelf" data-home-stores>
      {head}
      {/* 매장 카드 — 휴대폰 1열 · 태블릿 2열 · PC 3열 (계획서 D · Owner 「매장 언발란스」 2026-11-18) */}
      <div className="home-store-grid">
        {state.shown.map(({ store, menus, adLabel }) => {
          const storeHref = `/stores/${encodeURIComponent(store.slug)}`;
          return (
            <div key={store.id} className="home-store-card" data-home-store={store.id}>
              <button type="button" onClick={() => router.push(storeHref)} className="home-store-head">
                {store.profileImageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element -- 매장 프로필 사진
                  <img src={store.profileImageUrl} alt="" className="home-store-logo" />
                ) : (
                  <span className="home-store-logo" />
                )}
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[15px] font-semibold text-[#141a16]">{store.nameKo}</span>
                    {store.isSampleStore ? (
                      <span className="shrink-0 rounded-[4px] bg-[#F2F4F2] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#5D6A60]">
                        {t("home_store_sample")}
                      </span>
                    ) : null}
                    {adLabel ? <span className="shrink-0 text-[11px] text-[#999]">{t("home_ad")}</span> : null}
                  </span>
                  <span className="block truncate text-[12.5px] text-[#767676]">
                    {[store.primaryNameKo, store.regionLabel].filter(Boolean).join(" · ")}
                    {" · "}
                    <span className={store.status === "open" ? "text-sam-primary" : "text-[#999]"}>
                      {t(storeDisplayStatusLabelKey(store.status))}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 text-[13px] font-semibold text-sam-primary">{t("home_order_now")} ›</span>
              </button>
              <div className="home-store-menus">
                {menus.map((m) => {
                  const href = `${storeHref}/p/${encodeURIComponent(m.id)}`;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => router.push(href)}
                      className="home-store-menu"
                      aria-label={t("home_store_menu_open_aria", { name: m.title })}
                    >
                      <span className="home-sq">
                        {m.imageUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element -- 매장 메뉴 사진
                          <img src={homeStoreMenuImageSrc(m.imageUrl) || m.imageUrl} alt="" className="home-sq-img" />
                        ) : null}
                        <span className="home-store-plus">
                          <Plus className="h-4 w-4" strokeWidth={2.6} aria-hidden />
                        </span>
                      </span>
                      <span className="mt-1.5 block truncate text-[13px] text-[#222]">{m.title}</span>
                      <span className="block truncate text-[14px] font-bold text-[#141a16]">
                        {peso(m.discountPrice ?? m.price)}
                        {m.discountPrice != null ? (
                          <span className="ml-1 text-[11.5px] font-normal text-[#999] line-through">{peso(m.price)}</span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
