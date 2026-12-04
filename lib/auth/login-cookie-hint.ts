"use client";

import { useSyncExternalStore } from "react";
import { useShellDocumentHints } from "@/components/layout/ShellDocumentHintsProvider";
import { isSupabaseSessionCookieName } from "@/lib/auth/supabase-session-cookie-name";

/**
 * 손님 모양 판정 단일 정의 — HOME·MY·telRING(·하단 탭 뼈대·loading·화면 대기)이 같은 판정을 쓴다
 * (남은 위험 설계 판 2 §2-D·§7-2-5·§7-2-6).
 *
 * 기준 = 로그인 쿠키 이름만(서버 `cookieNamesHaveSupabaseSession` 과 같은 규칙). 예전 localStorage 세션 대체는 판정에 넣지 않는다
 * — 서버가 볼 수 없는 값이라 문서 첫 그림과 어긋났다.
 * 모양 고르기 전용이다. 회원 여부·권한 판정은 회원 확인(`useClientMembershipState`)·서버가 한다.
 */
export function hasLoginCookieInDocument(cookieRaw: string): boolean {
  for (const seg of cookieRaw.split(";")) {
    const eq = seg.indexOf("=");
    if (eq < 0) continue;
    const name = seg.slice(0, eq).trim();
    if (seg.slice(eq + 1).trim().length > 0 && isSupabaseSessionCookieName(name)) return true;
  }
  return false;
}

const noopSubscribe = () => () => {};
const readGuest = () => !hasLoginCookieInDocument(document.cookie);

/** 로그인 쿠키가 없다(손님 모양) — 서버·hydration = 서버가 본 쿠키, 그 뒤 브라우저 쿠키 */
export function useLoginCookieGuestHint(): boolean {
  const { hasLoginCookie } = useShellDocumentHints();
  return useSyncExternalStore(noopSubscribe, readGuest, () => !hasLoginCookie);
}
