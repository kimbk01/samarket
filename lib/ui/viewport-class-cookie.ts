import { APP_MESSENGER_SPLIT_MIN_PX } from "@/lib/ui/app-viewport-layout-breakpoints";

/**
 * 지난 화면 구간 쿠키 — 서버 첫 그림이 태블릿 2단(768 이상)인지 휴대폰 1단인지 고르게 한다
 * (남은 위험 설계 판 2 §7-2-10: 예전 서버값은 늘 1단이라 태블릿 문서 열기 때 1단 → 2단으로 바뀌었다).
 * 값은 `split`·`single` 두 가지뿐(개인 정보 없음). 쿠키가 없으면(그 기기 첫 실행) 서버는 1단으로 그린다.
 */
export type ViewportClass = "split" | "single";

export const VIEWPORT_CLASS_COOKIE = "dibay_vp";

export function parseViewportClass(raw: string | null | undefined): ViewportClass | null {
  return raw === "split" || raw === "single" ? raw : null;
}

export function viewportClassForWidth(widthPx: number): ViewportClass {
  return widthPx >= APP_MESSENGER_SPLIT_MIN_PX ? "split" : "single";
}

/** 브라우저 전용 — 지금 쿠키 값 */
export function readViewportClassCookie(cookieRaw: string): ViewportClass | null {
  for (const seg of cookieRaw.split(";")) {
    const eq = seg.indexOf("=");
    if (eq < 0) continue;
    if (seg.slice(0, eq).trim() === VIEWPORT_CLASS_COOKIE) return parseViewportClass(seg.slice(eq + 1).trim());
  }
  return null;
}

/** 브라우저 전용 — 값이 바뀔 때만 쓴다(1년) */
export function writeViewportClassCookie(next: ViewportClass): void {
  if (typeof document === "undefined") return;
  if (readViewportClassCookie(document.cookie) === next) return;
  document.cookie = `${VIEWPORT_CLASS_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
}
