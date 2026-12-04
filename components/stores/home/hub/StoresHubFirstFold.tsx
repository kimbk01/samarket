"use client";

import { useMemo, useSyncExternalStore } from "react";
import { StoresHomeBoardPlaceholder, StoresHomeFirstFoldPlaceholder } from "@/components/layout/hub-skeleton-parts";
import { DeliveryViewerGatePanel } from "@/components/delivery/viewer-gate/DeliveryViewerGatePanel";
import { DeliveryViewerGuestLoginScreen } from "@/components/delivery/viewer-gate/DeliveryViewerGuestGate";
import { StoresHomeRecruitingFirstFold } from "@/components/stores/home/hub/StoresHomeRecruitingFirstFold";
import { useClientMembershipState } from "@/hooks/use-client-membership-state";
import { useLoginCookieGuestHint } from "@/lib/auth/login-cookie-hint";
import {
  getAddressDefaultsSnapshotVersion,
  peekAddressDefaultsSnapshotAnyAge,
  peekFreshAddressDefaultsSnapshot,
  subscribeAddressDefaultsSnapshot,
} from "@/lib/addresses/fetch-address-defaults-client";
import { isDeliveryRecruiting, peekDeliveryLaunchState } from "@/lib/delivery/launch/use-delivery-launch-state";
import { useHubPublicConfig } from "@/lib/hub/hub-public-config.client";
import { MAIN_BOTTOM_NAV_BODY_CLEARANCE_CLASS } from "@/lib/layout/main-bottom-nav-hub-clearance";
import { predictDeliveryViewerGateFromClientState } from "@/lib/stores/delivery-viewer-gate-first-paint";
import { useStoredHeroBannerCount, useStoredStoresHomeBoardHeight } from "@/lib/stores/stores-home-first-fold-memory";
import { STORES_HOME_CONTENT_COLUMN_CLASS, STORES_HOME_STACK } from "@/lib/stores/stores-home-ui";

/** DIPICK 첫 화면 주소 — 하단 탭 뼈대는 주소가 바뀌기 전에 그리므로 돌아올 주소를 목적지로 고정한다 */
const STORES_HOME_PATH = "/stores";

const noopSubscribe = () => () => {};

/**
 * DIPICK(`/stores`) 첫 화면 자리 — **하나뿐인 부품**. 하단 탭 뼈대(`BottomNavHubSkeleton`)·`app/(main)/stores/loading.tsx`
 * (같은 뼈대)·주소 문지기 확인 중(`DeliveryRoutableAddressGate`)이 이것을 부르고, 화면 자체 대기(`StoresHomeHub` 의 업종판·배너·
 * 매장 카드 자리)는 같은 조각 부품을 쓴다 (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` C6·D1~D5 · Owner 「승인, 구현」 2026-12-05).
 *
 * 실제 화면이 처음 그릴 모양을 이미 기기에 있는 값으로 고른다:
 * - 비회원 확정(또는 확인 중 + 로그인 쿠키 없음) → 로그인 안내 카드(`DeliveryViewerGuestGate` 와 같은 부품) — D4
 * - 회원 + 주소 스냅샷 예측 「배달 지역 아님」(`not_service_area`) → 업종판 없이 안내 판 — D3 (주소 필요는 업종판 + 안내 판)
 * - 매장 모집 중(이 기기가 마지막으로 받은 배달 오픈 상태 — 같은 계정이면 확인용 계정 판정 포함, 저장값이 없으면
 *   공개 설정 묶음의 모집/정식 · 남은 위험 설계 판 2 §2-C) → 모집 배너 + 안내 띠 + 흐린 판 — D2
 * - 그 밖(정식 운영) → 업종판(기억한 높이) → 히어로 배너(기억한 수) → 매장 카드
 * 서버 그림·하이드레이션 첫 그림은 정식 운영 모양(기기 값 없음) — 그 뒤 바로 기기 값으로 다시 그린다.
 * 측정 표시(`data-stores-perf`)는 달지 않는다 — 첫 그림 측정이 뼈대 시점으로 앞당겨지지 않게.
 */
export function StoresHubFirstFold() {
  const membership = useClientMembershipState("stores-hub-first-fold");
  /** 확인 중이면 로그인 쿠키(서버 첫 그림과 같은 값)로 손님 모양을 고른다 — 문서 열기 첫 그림부터 손님 안내 카드(측정 375·640 DIPICK) */
  const cookieGuest = useLoginCookieGuestHint();
  /** 주소 스냅샷이 채워지거나 비워지면 다시 예측 */
  const addressVersion = useSyncExternalStore(
    subscribeAddressDefaultsSnapshot,
    getAddressDefaultsSnapshotVersion,
    () => 0
  );
  const predictedGate = useMemo(() => {
    void addressVersion;
    if (typeof window === "undefined") return null;
    return predictDeliveryViewerGateFromClientState({
      membershipStatus: membership.status,
      addressSnapshot: peekFreshAddressDefaultsSnapshot() ?? peekAddressDefaultsSnapshotAnyAge(),
    });
  }, [membership.status, addressVersion]);
  /** 저장값이 없을 때 쓰는 공개 설정 — 받아지면 다시 그린다 */
  const hubLaunchMode = useHubPublicConfig()?.deliveryLaunchMode ?? null;
  const recruiting = useSyncExternalStore(
    noopSubscribe,
    () => isDeliveryRecruiting(peekDeliveryLaunchState()),
    () => false
  );
  /** 저장값은 매번 새 객체라 모집일 때만 한 번 읽는다(`useSyncExternalStore` 안정 계약) */
  const launchState = useMemo(() => {
    void hubLaunchMode;
    return recruiting ? peekDeliveryLaunchState() : null;
  }, [recruiting, hubLaunchMode]);
  const boardHeightPx = useStoredStoresHomeBoardHeight();
  const heroCount = useStoredHeroBannerCount();

  if (membership.status === "guest" || (membership.status === "checking" && cookieGuest)) {
    return <DeliveryViewerGuestLoginScreen pathOverride={STORES_HOME_PATH} />;
  }

  const shell = `delivery-ui flex flex-col ${MAIN_BOTTOM_NAV_BODY_CLEARANCE_CLASS}`;

  /** 실제 화면: 배달 지역 아님이면 모집 화면을 걸지 않는다(`recruitingShown`) — 업종판 없이 안내만 */
  if (predictedGate === "not_service_area") {
    return (
      <div className={shell} data-stores-hub-first-fold="not_service_area">
        <div className={`${STORES_HOME_CONTENT_COLUMN_CLASS} ${STORES_HOME_STACK} px-[var(--delivery-page-x)] pt-1`}>
          <DeliveryViewerGatePanel gate="not_service_area" pathOverride={STORES_HOME_PATH} />
        </div>
      </div>
    );
  }

  /** 주소 필요: 실제 화면은 업종판 + 배너 자리에 안내 판(매장 카드 없음) — 모집이면 흐린 판 안에서 같은 모양 */
  const addressPanel =
    predictedGate === "address_required" ?
      <DeliveryViewerGatePanel gate="address_required" pathOverride={STORES_HOME_PATH} />
    : null;

  if (recruiting && launchState) {
    return (
      <div className={shell} data-stores-hub-first-fold="recruiting">
        <StoresHomeRecruitingFirstFold state={launchState} boardHeightPx={boardHeightPx} gatePanel={addressPanel} />
      </div>
    );
  }

  if (addressPanel) {
    return (
      <div className={shell} data-stores-hub-first-fold="address_required">
        <StoresHomeBoardPlaceholder heightPx={boardHeightPx} measure={false} />
        <div className={`${STORES_HOME_CONTENT_COLUMN_CLASS} ${STORES_HOME_STACK} px-[var(--delivery-page-x)] pt-1`}>
          {addressPanel}
        </div>
      </div>
    );
  }

  return (
    <div className={shell} data-stores-hub-first-fold="open">
      <StoresHomeFirstFoldPlaceholder boardHeightPx={boardHeightPx} showHero={heroCount !== 0} measure={false} />
    </div>
  );
}
