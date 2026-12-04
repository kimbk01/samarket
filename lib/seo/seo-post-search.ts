import { safeTranslate } from "@/lib/i18n/safe-translate";

/**
 * 라운지 글 검색 제목·검색 정규 주소 (Owner 2026-12-03 구글 상위 노출 1단계).
 * `next` 타입을 불러오지 않는 파일 — 시험이 불러와도 Next 전역 타입이 섞이지 않는다.
 */

/** 한글이 든 글 = 한국어 꼬리말, 아니면 영어 — 글 언어를 따른다(화면 언어 아님: 검색 로봇은 영어로 들어온다) */
export function buildCommunityPostSearchTitle(postTitle: string): string {
  const lang = /[\uAC00-\uD7A3]/.test(postTitle) ? "ko" : "en";
  return `${postTitle} | ${safeTranslate(lang, "seo_post_title_suffix")}`;
}

/** 마켓 글 검색 제목 — 「필리핀 중고거래 · 디바이」 꼬리말(필리핀 1천~1만 buy and sell · 한국 디바이 100~1천, 2026-12-04 키워드 플래너) */
export function buildMarketPostSearchTitle(postTitle: string): string {
  const lang = /[\uAC00-\uD7A3]/.test(postTitle) ? "ko" : "en";
  return `${postTitle} | ${safeTranslate(lang, "seo_market_post_title_suffix")}`;
}

/** 본문 요약 — 줄바꿈·공백을 하나로, 글자 수 상한(검색 설명·구조화 정보용) */
export function buildPlainTextExcerpt(text: string | null | undefined, maxChars: number): string {
  const flat = (text ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= maxChars) return flat;
  return `${flat.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

/** 검색 정규 주소 = UTM 없는 글 주소 — 사이트맵 주소(`/community/posts/{id}`)와 같아야 색인된다. 공유 링크는 UTM 유지 */
export function buildCommunityPostSearchCanonicalUrl(origin: string, postId: string): string {
  return `${origin}/community/posts/${encodeURIComponent(postId.trim())}`;
}
