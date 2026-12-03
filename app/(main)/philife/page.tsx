import { CommunityHomeSurface } from "@/components/community/CommunityHomeSurface";
import type { Metadata } from "next";
import { SERVER_CONTENT_ATTR } from "@/lib/startup/server-content-guard";
import { cookies, headers } from "next/headers";
import {
  resolvePhilifeGuestDefaultFeedSeedCached,
  type PhilifeGlobalFeedInitialRsc,
} from "@/lib/philife/resolve-philife-global-feed-initial-rsc";
import {
  GUEST_DOCUMENT_REQUEST_HEADER,
  isGuestListSeedPath,
  readGuestDocumentFlag,
  searchParamsRecordToUrlSearchParams,
} from "@/lib/seo/guest-list-seed-request";
import { COMMUNITY_HOME_SURFACE_PATHS } from "@/lib/layout/resolve-main-surface";
import { buildSeoListPageMetadata } from "@/lib/seo/seo-page-metadata";

/** 검색 제목 (Owner 2026-12-03 구글 상위 노출 1단계 · `lib/seo/seo-page-metadata.ts`) */
export function generateMetadata(): Promise<Metadata> {
  return buildSeoListPageMetadata("seo_page_lounge_title", COMMUNITY_HOME_SURFACE_PATHS[0]);
}

type PhilifePageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * 손님 문서 시드 (Owner 「L 라운지부터 구현」 2026-12-03 · `docs/marketing/seo-list-ssr-contract-change-design-2026-12-03.md` §3).
 * 로그인 쿠키 없는 요청으로 연 기본 `/philife` 만 서버 첫 목록(전체·최신)을 기다린다 — 검색 로봇·손님(문서·앱 안 이동 모두).
 * 회원·화면 쿼리 주소는 시드 없음 → 회원 탭 전환 첫 paint 는 막지 않는다. 손님 비용 +0.05~0.15초(구글 렌더 증거 설계 F1).
 * 읽기 실패 → null → 지금처럼 클라이언트가 받는다.
 */
async function resolveGuestDocumentSeed(
  searchParams: Record<string, string | string[] | undefined>
): Promise<PhilifeGlobalFeedInitialRsc | null> {
  const [h, jar] = await Promise.all([headers(), cookies()]);
  const guestDocument = readGuestDocumentFlag({
    flagHeader: h.get(GUEST_DOCUMENT_REQUEST_HEADER),
    cookieNames: jar.getAll().map((c) => c.name),
  });
  if (!guestDocument) return null;
  if (!isGuestListSeedPath(COMMUNITY_HOME_SURFACE_PATHS[0], searchParamsRecordToUrlSearchParams(searchParams))) return null;
  try {
    return await resolvePhilifeGuestDefaultFeedSeedCached();
  } catch {
    return null;
  }
}

/**
 * `/philife` — 하단 탭·딥링크 홈.
 * AUTHORITY: `CommunityHomeSurface` only (same as `/` · `/community`).
 * Cold Boot: 손님(로그인 쿠키 없음)만 서버 시드를 기다린다(위). 회원은 Suspense/RSC 시드로 첫 paint 를 막지 않는다.
 */
export default async function PhilifePage({ searchParams }: PhilifePageProps) {
  const initialGlobalFeed = await resolveGuestDocumentSeed(await searchParams);
  return (
    <>
      {/** 서버 목록을 실제로 그렸을 때만 본문 표시(구글 렌더 증거 설계 F2) */}
      {initialGlobalFeed ? <span hidden {...{ [SERVER_CONTENT_ATTR]: "" }} /> : null}
      <CommunityHomeSurface initialGlobalFeed={initialGlobalFeed} />
    </>
  );
}
