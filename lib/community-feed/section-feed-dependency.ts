/** 비교용 — `normalizeSectionSlug` 는 빈 값을 기본 섹션으로 바꾸므로 쓰지 않는다(빈 slug 가 기본 섹션으로 오인되지 않게) */
const norm = (raw: string | null | undefined): string => String(raw ?? "").trim().toLowerCase();

/**
 * 섹션 보호 — 앱 정보 공유 피드·글쓰기가 쓰는 섹션(`admin_settings.philife_neighborhood_section`, 없으면 기본 `dongnae`)의
 * slug 를 바꾸거나 끄거나 지우면 피드 섹션 설정이 끊겨 주제 0개 → 앱 글쓰기 막힘(정보 공유 6단계 F4 · 설계 §4-6 F4).
 * 의존 설정을 같이 고치는 경로가 없으므로 서버가 막고(409 `section_used_by_feed`) 화면이 사유를 보인다.
 * 순수 함수 — 라우트·시험 공용.
 */
export const SECTION_USED_BY_FEED_ERROR = "section_used_by_feed" as const;

export function sectionChangeBlockedByFeed(input: {
  /** 바꾸기 전 섹션 slug */
  currentSlug: string | null | undefined;
  /** 앱이 쓰는 섹션 slug 후보(해석된 slug · 설정에 적힌 slug) */
  feedSectionSlugs: readonly (string | null | undefined)[];
  /** 바꿀 slug (없으면 그대로) */
  nextSlug?: string | null;
  /** 바꿀 사용 여부 (없으면 그대로) */
  nextActive?: boolean | null;
  deleting?: boolean;
}): boolean {
  const cur = norm(input.currentSlug ?? "");
  if (!cur) return false;
  const used = input.feedSectionSlugs.some((s) => {
    const n = norm(s ?? "");
    return Boolean(n) && n === cur;
  });
  if (!used) return false;
  if (input.deleting) return true;
  if (input.nextActive === false) return true;
  if (input.nextSlug != null && norm(input.nextSlug) !== cur) return true;
  return false;
}
