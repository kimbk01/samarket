"use client";

import type { ReactNode } from "react";
import type { DeliveryLaunchPublicState } from "@/lib/delivery/launch/delivery-launch-contract";
import { DeliveryRecruitingRibbon } from "@/components/delivery/launch/DeliveryRecruitingSurface";

/**
 * 매장 모집 중 — 지금 화면(업종판·선반·목록)을 그대로 그리되 흐리게 + 터치·키보드 막음(inert).
 * 정식 운영이면 감싸지 않아 DOM·레이아웃이 지금과 같다.
 * 실제 화면(`StoresHomeHub`)과 첫 화면 자리(`StoresHomeRecruitingFirstFold`)가 같은 부품을 쓴다 — 안내 띠·흐린 판 자리가 같다
 * (결함 D2 · 전체 감사 `docs/audit/hub-entry-full-audit-2026-12-05.md`).
 */
export function StoresHomeRecruitingDim({
  state,
  children,
}: {
  state: DeliveryLaunchPublicState | null;
  children: ReactNode;
}) {
  if (!state) return <>{children}</>;
  return (
    <div className="relative" data-delivery-recruiting-dim="1">
      <DeliveryRecruitingRibbon state={state} />
      <div className="pointer-events-none select-none opacity-40 grayscale-[60%] blur-[1px]" inert aria-hidden="true">
        {children}
      </div>
    </div>
  );
}
