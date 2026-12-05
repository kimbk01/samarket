/**
 * DIBAY 서비스 브랜드 SSOT — 공식 명칭 · 대표 아이콘 · 서비스 계층 (Owner 최종 승인 2026-11-13).
 * 설계: `docs/design/service-brand-icon-state-ssot-design-2026-11-13.md` · 시안: `docs/design/service-brand-icon-state-mockup-2026-11-13.html`.
 *
 * - 브랜드 표기는 ko·en 모두 이 상수(번역하지 않음). 예외: LOUNGE 안 3개(FEED·MARKET·CREW)는 한국어 화면에서
 *   `DIBAY_SERVICE_BRAND_KO`(`lib/i18n/brand-display-ko.ts`) — Owner 2026-11-14. 카탈로그 값은 이 상수를 참조한다 — 화면에 직접 쓰지 않는다.
 * - 메시지 서비스 표시명 = `telRING`(소문자 tel + 대문자 RING) — Owner 2026-11-14 「TEL-RING 을 telRING 으로」. 식별자 키 `LETARING` 은 유지.
 * - 기능명(거래 신고·모임 가입·주문 취소 등)은 브랜드가 아니다 → 카탈로그 한국어 문구 그대로.
 * - API·DB·라우트·이벤트 키는 이 이름과 무관하다(`trade`·`community`·`stores`·`chat` 식별자 불변).
 * - 아이콘 = 홈 시안 v14 두 색 아이콘(`docs/design/home-v14-real-mockup-2026-12-05.html` 의 ICONS) · viewBox 0 0 32 32.
 *   Owner 2026-12-05 「모든 곳에 바꿔」 — 11-13 Phosphor 채움 아이콘을 대체한다. 같은 브랜드 = 앱·Admin 어디서나 이 그림 하나.
 *   하단 탭은 선택 = 색(`colored`) · 비선택 = 회색 선(`outline`) — 시안의 svgIcon(on/off) 규칙 그대로.
 */

export const DIBAY_SERVICE_BRAND_IDS = ["HOME", "LOUNGE", "FEED", "MARKET", "CREW", "DIPICK", "LETARING", "MY"] as const;
export type DibayServiceBrandId = (typeof DIBAY_SERVICE_BRAND_IDS)[number];

/** 공식 표시명 (Owner 2026-11-13 · 2026-11-14 telRING) */
export const DIBAY_SERVICE_BRAND = {
  HOME: "HOME",
  LOUNGE: "LOUNGE",
  FEED: "FEED",
  MARKET: "MARKET",
  CREW: "CREW",
  DIPICK: "DIPICK",
  LETARING: "telRING",
  MY: "MY",
} as const satisfies Record<DibayServiceBrandId, string>;

/** 서비스 계층 — 메인 메뉴 = HOME·LOUNGE·DIPICK·telRING(LETARING)·MY, LOUNGE 안 = FEED·MARKET·CREW */
export const DIBAY_SERVICE_BRAND_PARENT: Record<DibayServiceBrandId, DibayServiceBrandId | null> = {
  HOME: null,
  LOUNGE: null,
  FEED: "LOUNGE",
  MARKET: "LOUNGE",
  CREW: "LOUNGE",
  DIPICK: null,
  LETARING: null,
  MY: null,
};

export const DIBAY_SERVICE_BRAND_ICON_VIEWBOX = "0 0 32 32" as const;

/** 시안 v14 색 — G 진초록 · Y 노랑 · W 흰색 · L 연초록 */
export const DIBAY_SERVICE_BRAND_ICON_COLORS = { G: "#0A5A2B", Y: "#FFC933", W: "#FFFFFF", L: "#E3F1E7" } as const;
export type DibayServiceBrandIconColor = keyof typeof DIBAY_SERVICE_BRAND_ICON_COLORS;
/** 비선택(외곽선) 선 색 — 시안 GREY */
export const DIBAY_SERVICE_BRAND_ICON_OUTLINE_STROKE = "#7A847C" as const;
/** 비선택 선 두께 최소값 — 시안 `Math.max(sw, 1.9)` */
export const DIBAY_SERVICE_BRAND_ICON_OUTLINE_MIN_STROKE = 1.9 as const;

export type DibayServiceBrandIconPart =
  | { tag: "path"; d: string; fill: DibayServiceBrandIconColor | null; stroke: DibayServiceBrandIconColor | null; sw: number }
  | { tag: "circle"; cx: number; cy: number; r: number; fill: DibayServiceBrandIconColor | null; stroke: DibayServiceBrandIconColor | null; sw: number }
  | {
      tag: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      rx: number;
      fill: DibayServiceBrandIconColor | null;
      stroke: DibayServiceBrandIconColor | null;
      sw: number;
    };

/** 대표 아이콘 이름(시안 v14 ICONS 키) — 문서·Admin 표시용 */
export const DIBAY_SERVICE_BRAND_ICON_NAME: Record<DibayServiceBrandId, string> = {
  HOME: "v14:home",
  LOUNGE: "v14:lounge",
  FEED: "v14:philife",
  MARKET: "v14:trade",
  CREW: "v14:moim",
  DIPICK: "v14:stores",
  LETARING: "v14:chat",
  MY: "v14:my",
};

/** 대표 아이콘 그림 (시안 v14 ICONS 그대로) — 그리는 곳은 `components/brand/ServiceBrandIcon.tsx` 하나 */
export const DIBAY_SERVICE_BRAND_ICON_PARTS: Record<DibayServiceBrandId, readonly DibayServiceBrandIconPart[]> = {
  HOME: [
    { tag: "path", d: "M4.5 14.2 16 4.5l11.5 9.7V26a2.2 2.2 0 0 1-2.2 2.2H6.7A2.2 2.2 0 0 1 4.5 26z", fill: "W", stroke: "G", sw: 2.3 },
    { tag: "path", d: "M12.3 28.2v-8a1.6 1.6 0 0 1 1.6-1.6h4.2a1.6 1.6 0 0 1 1.6 1.6v8z", fill: "Y", stroke: "G", sw: 2 },
  ],
  LOUNGE: [
    { tag: "rect", x: 3.5, y: 3.5, width: 17, height: 21.5, rx: 2, fill: "W", stroke: "G", sw: 2.2 },
    { tag: "path", d: "M8 9.5h8M8 14h8M8 18.5h4", fill: null, stroke: "G", sw: 2 },
    { tag: "path", d: "M15.2 17h13.3l-1 10.4a1.9 1.9 0 0 1-1.9 1.7h-7.5a1.9 1.9 0 0 1-1.9-1.7z", fill: "Y", stroke: "G", sw: 2 },
    { tag: "path", d: "M18.8 19.6v-2.4a3.05 3.05 0 0 1 6.1 0v2.4", fill: null, stroke: "G", sw: 2 },
  ],
  FEED: [
    { tag: "path", d: "M7 4h11a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4h-7l-4 3.2V17a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z", fill: "Y", stroke: "G", sw: 1.6 },
    { tag: "path", d: "M14 12h11a4 4 0 0 1 4 4v5a4 4 0 0 1-4 4v3.2L21 25h-7a4 4 0 0 1-4-4v-5a4 4 0 0 1 4-4z", fill: "W", stroke: "G", sw: 2.2 },
    { tag: "path", d: "M15 17.5h9M15 21h6", fill: null, stroke: "G", sw: 2 },
  ],
  MARKET: [
    { tag: "path", d: "M6.5 11h19l-1.3 15a2.2 2.2 0 0 1-2.2 2H10a2.2 2.2 0 0 1-2.2-2z", fill: "Y", stroke: "G", sw: 2 },
    { tag: "path", d: "M11.5 14v-4a4.5 4.5 0 0 1 9 0v4", fill: null, stroke: "G", sw: 2.2 },
  ],
  CREW: [
    { tag: "circle", cx: 7.5, cy: 11.5, r: 3.2, fill: "G", stroke: null, sw: 0 },
    { tag: "circle", cx: 24.5, cy: 11.5, r: 3.2, fill: "G", stroke: null, sw: 0 },
    { tag: "path", d: "M2 25a5.5 5.5 0 0 1 11 0zM19 25a5.5 5.5 0 0 1 11 0z", fill: "G", stroke: null, sw: 0 },
    { tag: "circle", cx: 16, cy: 9.5, r: 4.2, fill: "Y", stroke: "G", sw: 1.6 },
    { tag: "path", d: "M8.8 27a7.2 7.2 0 0 1 14.4 0z", fill: "Y", stroke: "G", sw: 1.6 },
  ],
  DIPICK: [
    { tag: "rect", x: 3.5, y: 8.5, width: 11, height: 9, rx: 1.6, fill: "Y", stroke: "G", sw: 1.8 },
    { tag: "path", d: "M8 24h9.5l3.5-9h3.5l3.5 9", fill: null, stroke: "G", sw: 2.2 },
    { tag: "path", d: "M21.5 9h3.5l1.5 6", fill: null, stroke: "G", sw: 2.2 },
    { tag: "circle", cx: 8, cy: 24, r: 3.6, fill: "W", stroke: "G", sw: 2.2 },
    { tag: "circle", cx: 25.5, cy: 24, r: 3.6, fill: "W", stroke: "G", sw: 2.2 },
  ],
  LETARING: [
    {
      tag: "path",
      d: "M24.5 21.6v3.1a2.1 2.1 0 0 1-2.3 2.1A20.8 20.8 0 0 1 4.3 8.8 2.1 2.1 0 0 1 6.4 6.5h3.1a2.1 2.1 0 0 1 2.1 1.8c.1 1 .4 2 .7 2.9a2.1 2.1 0 0 1-.5 2.2l-1.3 1.3a16.8 16.8 0 0 0 6.3 6.3l1.3-1.3a2.1 2.1 0 0 1 2.2-.5c.9.3 1.9.6 2.9.7a2.1 2.1 0 0 1 1.8 2.1z",
      fill: "L",
      stroke: "G",
      sw: 2,
    },
    { tag: "path", d: "M19 4a9 9 0 0 1 9 9", fill: null, stroke: "Y", sw: 2.6 },
    { tag: "path", d: "M19 8.6a4.4 4.4 0 0 1 4.4 4.4", fill: null, stroke: "Y", sw: 2.6 },
  ],
  MY: [
    { tag: "circle", cx: 16, cy: 10.5, r: 5.6, fill: "Y", stroke: "G", sw: 2.1 },
    { tag: "path", d: "M4.8 28.2a11.2 11.2 0 0 1 22.4 0z", fill: "W", stroke: "G", sw: 2.3 },
  ],
};
