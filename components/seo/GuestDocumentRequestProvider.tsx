"use client";

import { createContext, useContext, type ReactNode } from "react";

/**
 * 이 문서가 로그인 쿠키 없는 문서 요청이었는지 — `(main)` 레이아웃(서버)이 판정해 내려 준다
 * (`lib/seo/guest-list-seed-request.ts` `isGuestDocumentRequest`, 설계 §2 G2).
 * 레이아웃은 앱 안 이동 때 다시 그려지지 않으므로 첫 문서에서만 의미가 있다(hydration 뒤에는 셸이 `shellHydrated` 로 판단).
 */
const GuestDocumentRequestContext = createContext(false);

export function GuestDocumentRequestProvider({ value, children }: { value: boolean; children: ReactNode }) {
  return <GuestDocumentRequestContext.Provider value={value}>{children}</GuestDocumentRequestContext.Provider>;
}

export function useGuestDocumentRequest(): boolean {
  return useContext(GuestDocumentRequestContext);
}
