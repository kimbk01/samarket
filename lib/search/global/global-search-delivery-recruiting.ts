"use client";

import { useHubPublicConfig } from "@/lib/hub/hub-public-config.client";
import type { DeliveryLaunchPublicState } from "@/lib/delivery/launch/delivery-launch-contract";
import { isDeliveryRecruiting, useDeliveryLaunchState } from "@/lib/delivery/launch/use-delivery-launch-state";

/**
 * 통합 검색 배달 구역 — 매장 모집 중이면 결과 대신 모집 안내 한 줄 (디픽 재감사 2026-12-06 D18).
 * 계약 `delivery-launch-contract.ts`: 모집 = 목록 흐림·터치 막음 → 검색에서도 매장·메뉴를 눌러 들어가지 않게 한다.
 *
 * 요청을 늘리지 않는다: 이미 받아 둔 공개 설정 묶음(`useHubPublicConfig` 의 `deliveryLaunchMode`)이 모집일 때만
 * 오픈 상태(`/api/stores/launch-state`, 배달 화면과 같은 single-flight·메모리 캐시)를 읽어
 * 어드민이 지정한 확인용 계정(`viewerBypass`)을 가려낸다. 정식 운영이면 추가 조회 0.
 */
export function resolveGlobalSearchDeliveryRecruiting(
  hubLaunchMode: "recruiting" | "open" | null | undefined,
  confirmedLaunch: DeliveryLaunchPublicState | null
): boolean {
  if (hubLaunchMode !== "recruiting") return false;
  /** 서버 판정 전 — 공개 설정이 모집이면 모집으로 본다(결과가 먼저 보였다 사라지지 않게) */
  if (!confirmedLaunch) return true;
  return isDeliveryRecruiting(confirmedLaunch);
}

export function useGlobalSearchDeliveryRecruiting(): boolean {
  const hubMode = useHubPublicConfig()?.deliveryLaunchMode ?? null;
  const confirmed = useDeliveryLaunchState(hubMode === "recruiting", { confirmedOnly: true });
  return resolveGlobalSearchDeliveryRecruiting(hubMode, confirmed);
}
