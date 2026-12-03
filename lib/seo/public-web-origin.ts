/**
 * 검색 대표 주소 (Owner 2026-12-03 「1단계 진행」 · 설계 `docs/marketing/dibay-app-domain-connect-design-2026-12-03.md` §2 1단계).
 *
 * - 구글에 알리는 대표 주소(robots 사이트맵 위치·사이트맵 URL·canonical·hreflang·키워드 화면 JSON-LD)만 이 주소를 쓴다.
 * - 앱 원격 주소·로그인 콜백·앱 링크·공유 링크는 옛 운영 주소(`DIBAY_PRODUCTION_SITE_ORIGIN`) 그대로 — 2단계(네이티브)에서 옮긴다.
 * - 두 주소가 같은 배포를 보여 주므로, canonical 이 이 주소를 가리켜 구글은 이 주소 하나로 색인한다.
 * - `next` 를 불러오지 않는다(시험이 불러와도 Next 전역 타입이 섞이지 않게).
 */
export const DIBAY_PUBLIC_WEB_ORIGIN = "https://dibay.app" as const;
