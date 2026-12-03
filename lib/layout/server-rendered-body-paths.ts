import { isHomeSurfacePath } from "@/lib/layout/resolve-main-surface";
import { isUuidLikeString } from "@/lib/shared/uuid-string";

/**
 * P1 (Owner 「P1 진행」 2026-11-12 · docs/audit/ssr-page-body-first-paint-design-2026-11-12.md §3):
 * 페이지 본문을 서버·hydration 첫 렌더부터 그리는 화면 허용 목록. 목록 밖은 C 단계 C2 그대로
 * (서버·첫 렌더는 회색 줄 `MainShellDocumentLoading`, 본문은 hydration 이후).
 *
 * 홈(`/`·`/home`)만 — 본문 첫 렌더가 서버와 같다(회원 확인 중·배너 미선택·저장값 읽기는 효과 안)는 것을
 * 로컬 운영 빌드에서 hydration 불일치 0으로 확인했다(설계 §6). 다른 화면은 화면별 확인·승인 뒤에만 추가한다.
 */
export function isServerRenderedBodyPath(pathname: string | null | undefined): boolean {
  /** 주소를 모르면(null) 허용하지 않는다 — `isHomeSurfacePath` 는 빈 값을 `/` 로 본다 */
  if (!pathname) return false;
  return isHomeSurfacePath(pathname) || isCommunityPostDetailBodyPath(pathname) || isTradePostDetailBodyPath(pathname);
}

/**
 * 검색 감사 S3 (Owner 「S3 진행」 2026-12-03): 마켓 글 상세 `/post/{uuid}` — 서버 HTML 에 글 제목·가격·본문.
 * 첫 렌더를 서버와 같게: 앱 설정 저장값(통화·채팅·신고)은 hydration 뒤(`PostDetailView`·`PostDetailRelatedSections`),
 * 관련 글 카드 「N분 전」은 hydration 뒤(`buildPostListPreviewModel` `omitTimeAgo`).
 */
export function isTradePostDetailBodyPath(pathname: string): boolean {
  if (!pathname.startsWith("/post/")) return false;
  const seg = pathname.slice("/post/".length);
  return seg.length > 0 && !seg.includes("/") && isUuidLikeString(seg);
}

/**
 * 검색 감사 S2 (Owner 「S2 진행」 2026-12-03 · `docs/marketing/seo-ssr-fix-design-2026-12-03.md` §2 S2):
 * 라운지 글 상세 `/community/posts/{uuid}`·`/philife/{uuid}` — 서버 HTML 에 글 제목·본문(검색 색인).
 * 첫 렌더를 서버와 같게: 회원 상태 hydration 스냅샷 「확인 중」(`use-client-membership-state`)·작성 시각은 hydration 뒤(`CommunityPostDetailAuthorRow`).
 */
export function isCommunityPostDetailBodyPath(pathname: string): boolean {
  for (const prefix of ["/community/posts/", "/philife/"]) {
    if (!pathname.startsWith(prefix)) continue;
    const seg = pathname.slice(prefix.length);
    return seg.length > 0 && !seg.includes("/") && isUuidLikeString(seg);
  }
  return false;
}

/**
 * 앱 시작 화면(네이티브 스플래시)을 서버 본문 첫 프레임에서 걷는 화면 — **홈만** (11-12 P3·G1·방식 A 그대로).
 * 본문 허용 목록(`isServerRenderedBodyPath`)과 분리 — 글 상세를 본문 목록에 넣어도 알림·딥링크로 글에서 시작할 때
 * 시작 화면이 걷히는 시점은 바뀌지 않는다(검색 감사 S2-1).
 */
export function isServerBodySplashReleasePath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return isHomeSurfacePath(pathname);
}
