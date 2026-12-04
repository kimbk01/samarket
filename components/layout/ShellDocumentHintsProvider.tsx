"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { ViewportClass } from "@/lib/ui/viewport-class-cookie";

/**
 * 문서 요청 때 서버가 이미 아는 두 가지 — 첫 그림(서버·hydration)을 실제 화면과 같은 모양으로 고르는 데만 쓴다
 * (남은 위험 설계 `docs/audit/hub-entry-remaining-risks-design-2026-12-05.md` 판 2 §7-2-5·§7-2-10).
 *
 * - `hasLoginCookie`: 로그인 쿠키(`sb-…-auth-token`) 이름이 있었나. 검증하지 않는다 — 판정은 회원 확인이 한다.
 * - `viewport`: 지난번 이 기기 화면 구간(`dibay_vp` 쿠키, 768 기준). 없으면 null(그 기기 첫 실행).
 *
 * 레이아웃이 원래 읽던 `cookies()` 에서 함께 읽는다 → 새 서버 대기 없음(Boot P0 계약 유지).
 * 레이아웃은 앱 안 이동 때 다시 그려지지 않으므로 첫 문서 값이다 — 클라이언트 그림은 브라우저 값을 쓴다.
 */
export type ShellDocumentHints = { hasLoginCookie: boolean; viewport: ViewportClass | null };

const ShellDocumentHintsContext = createContext<ShellDocumentHints>({ hasLoginCookie: true, viewport: null });

export function ShellDocumentHintsProvider({ value, children }: { value: ShellDocumentHints; children: ReactNode }) {
  return <ShellDocumentHintsContext.Provider value={value}>{children}</ShellDocumentHintsContext.Provider>;
}

export function useShellDocumentHints(): ShellDocumentHints {
  return useContext(ShellDocumentHintsContext);
}
