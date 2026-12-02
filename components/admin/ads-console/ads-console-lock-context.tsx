"use client";

/**
 * 범위판 고정 도메인을 깊은 부품(자리 표 칸 등)까지 넘기는 문맥 — 값이 없으면(공통 화면) 링크 주소를 바꾸지 않는다.
 */
import { createContext, useCallback, useContext } from "react";
import { adsConsoleScopedHref, type AdsConsoleLockedDomain } from "@/lib/admin/ads-console/domain-lock";

export const AdsConsoleLockContext = createContext<AdsConsoleLockedDomain | null>(null);

/** 범위판이면 공통 광고·이벤트 주소를 범위판 주소로 바꾸는 함수 */
export function useAdsConsoleScopedHref(): (href: string) => string {
  const domain = useContext(AdsConsoleLockContext);
  return useCallback((href: string) => adsConsoleScopedHref(href, domain), [domain]);
}
