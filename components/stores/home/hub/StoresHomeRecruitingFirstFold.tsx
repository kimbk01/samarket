"use client";

import type { ReactNode } from "react";
import { DeliveryRecruitingHeroLayout } from "@/components/delivery/launch/DeliveryRecruitingHeroLayout";
import { DeliveryRecruitingPrimary } from "@/components/delivery/launch/DeliveryRecruitingSurface";
import { useRememberedDeliveryStoreOwnerEntry } from "@/lib/delivery/launch/use-delivery-store-owner-entry";
import { StoresHomeBoardPlaceholder, StoresHomeFeedCardsPlaceholder } from "@/components/layout/hub-skeleton-parts";
import { StoresHomeRecruitingDim } from "@/components/stores/home/hub/StoresHomeRecruitingDim";
import type { DeliveryLaunchPublicState } from "@/lib/delivery/launch/delivery-launch-contract";
import { STORES_HOME_CONTENT_COLUMN_CLASS, STORES_HOME_STACK } from "@/lib/stores/stores-home-ui";

/**
 * 매장 모집 중 DIPICK 첫 화면 자리 — 실제 화면(`StoresHomeHub` 모집 분기)과 **같은 부품·같은 순서**:
 * 모집 배너(`DeliveryRecruitingHeroLayout`, 주 버튼은 실제 화면과 같은 `DeliveryRecruitingPrimary` — 이 계정이 마지막으로 받은
 * 매장 상태로 같은 글자·쿠폰 칩, 모르면 보이지 않는 같은 높이 자리) → 안내 띠 + 흐린 판
 * (`StoresHomeRecruitingDim`) 안에 업종판 자리(이 기기가 마지막으로 그린 높이) → 매장 카드 자리.
 * 예전 자리는 초록 상자 하나(`min(58dvh,480px)`)라 안내 띠·흐린 판·카드 자리가 없고 배너 높이도 달랐다
 * (결함 D2 · 전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` §3-1 · Owner 「승인, 구현」 2026-12-05).
 *
 * 배너 높이: 넓은 칸(본문 600px 이상 `DELIVERY_LAUNCH_WIDE_MIN_CONTENT_PX`)·좁은 칸의 맞춤 높이(`useFitViewportImageHeight`)를
 * 같은 레이아웃 부품이 같은 계산으로 정한다 — 실제 화면과 같은 자리(본문 맨 위 + 8px)에서 재므로 같은 px.
 *
 * 글자(Owner 2026-12-05 권장안 승인): 이 기기가 마지막으로 받은 배달 오픈 상태(`peekDeliveryLaunchState`)의 문구를
 * 지금 앱 언어로 고른다 — 실제 화면이 첫 그림에 쓰는 것과 같은 저장값·같은 언어 선택이라 새로 지어낸 문구가 없다.
 */
export function StoresHomeRecruitingFirstFold({
  state,
  boardHeightPx,
  gatePanel = null,
}: {
  state: DeliveryLaunchPublicState;
  boardHeightPx: number | null;
  /** 주소 필요 예측이면 실제 화면처럼 매장 카드 자리 대신 안내 판 */
  gatePanel?: ReactNode;
}) {
  const owner = useRememberedDeliveryStoreOwnerEntry();
  return (
    <>
      <div
        className={`${STORES_HOME_CONTENT_COLUMN_CLASS} px-[var(--delivery-page-x)] pt-2`}
        aria-hidden
        data-stores-home-recruiting-placeholder=""
      >
        <DeliveryRecruitingHeroLayout state={state} primaryAction={<DeliveryRecruitingPrimary state={state} owner={owner} inert />} fitViewport />
      </div>
      <StoresHomeRecruitingDim state={state}>
        <StoresHomeBoardPlaceholder heightPx={boardHeightPx} measure={false} />
        <div className={`${STORES_HOME_CONTENT_COLUMN_CLASS} ${STORES_HOME_STACK} px-[var(--delivery-page-x)] pt-1`}>
          {gatePanel ?? <StoresHomeFeedCardsPlaceholder />}
        </div>
      </StoresHomeRecruitingDim>
    </>
  );
}
