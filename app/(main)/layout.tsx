import { cookies, headers } from "next/headers";
import { MainAppProviders } from "@/components/layout/MainAppProviders";
import { GuestDocumentRequestProvider } from "@/components/seo/GuestDocumentRequestProvider";
import { ShellDocumentHintsProvider } from "@/components/layout/ShellDocumentHintsProvider";
import { ViewportClassCookieWriter } from "@/components/layout/ViewportClassCookieWriter";
import { HubPublicConfigWarmer } from "@/components/layout/HubPublicConfigWarmer";
import { cookieNamesHaveSupabaseSession } from "@/lib/auth/supabase-session-cookie-name";
import { VIEWPORT_CLASS_COOKIE, parseViewportClass } from "@/lib/ui/viewport-class-cookie";
import { GUEST_DOCUMENT_REQUEST_HEADER, readGuestDocumentFlag } from "@/lib/seo/guest-list-seed-request";
import { CommunityWriteEditorRolloutProvider } from "@/lib/philife/write-editor/write-editor-rollout-context";
import { resolveCommunityWriteEditorRollout } from "@/lib/philife/write-editor/write-editor-flag";
import { MessengerRoomRouteEntryMountProbe } from "@/components/community-messenger/room/MessengerRoomRouteEntryMountProbe";
import { MessengerContactsHeartbeat } from "@/components/community-messenger/contacts/MessengerContactsHeartbeat";

/**
 * 인증 게이트는 `proxy.ts` 단일 경로에서 처리(getClaims/getUser·세션 갱신·Set-Cookie).
 * Provider·클라이언트 셸은 `MainAppProviders` 에 모아 두고, 여기서는 서버 레이아웃만 유지한다.
 *
 * Boot P0 — bottom nav·trade chip 서버 await 제거: HTML TTFB 를 막지 않고
 * 클라 `BOTTOM_NAV_ITEMS` seed + `useTradeTabs` client fetch 로 보강한다.
 */
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  /** 목록 화면 서버 첫 목록 — 로그인 쿠키 없는 문서 요청인지만 판정(레이아웃은 주소를 모른다, 설계 §2 G2) */
  const [h, jar] = await Promise.all([headers(), cookies()]);
  const cookieNames = jar.getAll().map((c) => c.name);
  const guestDocument = readGuestDocumentFlag({
    flagHeader: h.get(GUEST_DOCUMENT_REQUEST_HEADER),
    cookieNames,
  });
  /** 문서 첫 그림 모양 고르기(손님·태블릿 2단) — 같은 `cookies()` 값에서 읽어 새 대기 없음 (남은 위험 설계 판 2 §7-2-5·§7-2-10) */
  const shellHints = {
    hasLoginCookie: cookieNamesHaveSupabaseSession(cookieNames),
    viewport: parseViewportClass(jar.get(VIEWPORT_CLASS_COOKIE)?.value),
  };
  return (
    <ShellDocumentHintsProvider value={shellHints}>
    <GuestDocumentRequestProvider value={guestDocument}>
    {/** 라운지 글쓰기 편집기 판정(서버 env) — 글쓰기 화면·시트가 판정 요청 없이 바로 새 편집기를 연다 */}
    <CommunityWriteEditorRolloutProvider rollout={resolveCommunityWriteEditorRollout(process.env.COMMUNITY_WYSIWYG_EDITOR)}>
    <MainAppProviders initialMainBottomNavItems={null} initialTradeTabCategories={null}>
      <MessengerRoomRouteEntryMountProbe stage="layout" />
      {/* 연락처 앱 시작 처리 (SSOT v5 S7·#19) — 동의한 회원만 8초 뒤 유휴 시간에 엔진 지연 로드 */}
      <MessengerContactsHeartbeat />
      <ViewportClassCookieWriter />
      <HubPublicConfigWarmer />
      {children}
    </MainAppProviders>
    </CommunityWriteEditorRolloutProvider>
    </GuestDocumentRequestProvider>
    </ShellDocumentHintsProvider>
  );
}
