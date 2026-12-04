/**
 * 재감사 v2 §5-3 — 대기열 공유 캐시 15초(종 숫자 캐시와 같은 방식 · `admin-short-shared-cache`).
 * 관리자 창·탭이 여러 개여도 같은 탭·포커스·그룹·페이지면 15초에 집계 1번. 관리자 개인 값은 「내 담당」 포커스뿐이라
 * 그때만 키에 관리자 id 를 넣는다(운영 함수 정의 확인 2026-12-04: p_viewer 는 focus='mine' 분기에서만 씀).
 * `?fresh=1`(처음 열기·직접 새로고침·처리 직후)은 캐시를 건너뛴다. 실패는 공유하지 않는다.
 */
export const OPS_CONSOLE_QUEUE_CACHE_TTL_MS = 15_000;
export const OPS_CONSOLE_QUEUE_SHARED_REVALIDATE_SEC = 15;

export function opsConsoleQueueCacheKey(input: {
  tab: string;
  focus: string;
  group: string;
  limit: number;
  offset: number;
  viewer: string | null;
}): string {
  const viewerPart = input.focus === "mine" ? `v:${input.viewer ?? ""}` : "v:*";
  return `ops-console-queue|${input.tab}|${input.focus}|${input.group}|${input.limit}|${input.offset}|${viewerPart}`;
}
