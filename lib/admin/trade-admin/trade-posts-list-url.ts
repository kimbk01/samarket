/**
 * 게시물 목록 API 주소 — 탭 건수를 다시 셀 때만 센다 (최종 감사 §5 과다 호출: 쪽·정렬 바꿀 때마다 12개 탭 수 재계산).
 * 탭 건수는 검색·거름 조건에만 달려 있다 → 탭·정렬·쪽·쪽 크기만 바뀌면 `counts=0`(API 가 건수 생략).
 * 클라이언트·서버 공용 — DB 접근 없음.
 */

/** 탭 건수와 상관없는 주소 값 */
const COUNTS_INDEPENDENT_PARAMS = new Set(["tab", "sort", "limit", "offset", "page", "size", "counts"]);

/** 탭 건수를 정하는 조건만 모은 열쇠 (값 순서와 무관) */
export function tradePostsCountsKey(params: URLSearchParams): string {
  const entries = [...params.entries()].filter(([k]) => !COUNTS_INDEPENDENT_PARAMS.has(k));
  entries.sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  return new URLSearchParams(entries).toString();
}

/**
 * 목록 API 주소 — 이미 같은 조건의 탭 건수를 받았으면(`countsLoadedKey`) `counts=0` 을 붙인다.
 * 조치 뒤에는 화면이 `countsLoadedKey` 를 비워 건수를 다시 받는다.
 */
export function buildTradePostsListApiUrl(params: URLSearchParams, countsLoadedKey: string | null): string {
  const p = new URLSearchParams(params);
  p.delete("counts");
  if (countsLoadedKey !== null && countsLoadedKey === tradePostsCountsKey(p)) p.set("counts", "0");
  return `/api/admin/trade/posts?${p.toString()}`;
}
