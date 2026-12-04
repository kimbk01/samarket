"use client";

import type { HubRetentionId } from "@/lib/layout/hub-retention-state";
import { dibayDomainChromeElementPropsForId, resolveDibayDomainChromeIdForPath } from "@/lib/ui/dibay-domain-chrome";
import { HomeHubFirstFold } from "@/components/home-hub/HomeHubFirstFold";
import { MypageHubFirstFold } from "@/components/mypage/MypageHubFirstFold";
import { StoresHubFirstFold } from "@/components/stores/home/hub/StoresHubFirstFold";
import { ChatHubFirstFold } from "@/components/community-messenger/MessengerHubPendingParts";
import {
  MarketHubFirstFold,
  MoimHubFirstFold,
  PhilifeHubFirstFold,
  isMarketHubTarget,
} from "@/components/community/LoungeHubFirstFold";

/**
 * 하단 탭 이동 중 뼈대 — 계약 v2(`main-bottom-nav-interaction-contract.ts` · Owner 2026-11-15).
 * 누른 프레임에 그 허브의 첫 화면 모양을 정지 그림으로 먼저 보인다. 보관 중인 허브는 보관 화면을 바로 보인다(`HubRetentionStack`).
 *
 * 허브마다 **첫 화면 자리 부품 하나**만 둔다 — 하단 탭 뼈대·`loading.tsx`·화면 자체 대기가 모두 같은 부품을 부른다
 * (전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md` C6 · Owner 「승인, 구현」 2026-12-05). 부품은 각 도메인 파일에 있다.
 *
 * 글자 규칙(Owner 2026-12-05 권장안 승인): 브랜드 로고·워드마크와 이 기기에 저장된 마지막 화면 문구(같은 언어일 때만)는 그린다.
 * 새로 지어낸 문구는 그리지 않는다.
 *
 * 색: 목표 허브의 도메인 색을 이 상자에 직접 붙인다 — `<html data-dibay-domain>` 은 경로 확정 전까지 직전 허브 색이라
 * 탭 줄 자리가 직전 허브 색(DIPICK 크림 등)으로 보였다(감사 C3 · 실기 12-05 00:33).
 *
 * `targetPath` = 목표 주소(경로 + 검색). 검색값이 있어야 telRING 칸·마켓 카테고리 모양을 맞춘다(감사 C2).
 */
export function BottomNavHubSkeleton({ hub, targetPath = null }: { hub: HubRetentionId; targetPath?: string | null }) {
  const path = ((targetPath ?? "").split("?")[0] ?? "") || null;
  const body = isMarketHubTarget(targetPath) ? (
    <MarketHubFirstFold targetPath={targetPath} />
  ) : hub === "home" ? (
    <HomeHubFirstFold />
  ) : hub === "delivery" ? (
    <StoresHubFirstFold />
  ) : hub === "chat" ? (
    <ChatHubFirstFold targetPath={targetPath} />
  ) : hub === "mypage" ? (
    <MypageHubFirstFold />
  ) : hub === "moim" ? (
    <MoimHubFirstFold />
  ) : (
    <PhilifeHubFirstFold />
  );
  const domain = dibayDomainChromeElementPropsForId(resolveDibayDomainChromeIdForPath(path));
  return (
    <div
      {...domain}
      className="min-h-[70dvh] w-full min-w-0 bg-sam-app"
      aria-busy="true"
      data-bottom-nav-hub-skeleton={hub}
    >
      {body}
    </div>
  );
}
