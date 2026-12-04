/**
 * 기억한 높이(px)를 쓸 수 있는 조건 키 — 폭 구간 + 화면 언어 + 글자 배율 (남은 위험 설계 판 2 §2-E-4·§7-2-7).
 * 다른 폭(태블릿 회전·600~767 기기)·다른 언어(ko↔en)·다른 글자 크기에서 잰 높이를 쓰지 않게 한다.
 * 브라우저 전용 — 서버는 null(기억 안 씀).
 */

/** `<600 · 600–767 · 768–1023 · ≥1024` */
export function widthBandForPx(widthPx: number): "s" | "m" | "t" | "w" {
  if (widthPx < 600) return "s";
  if (widthPx < 768) return "m";
  if (widthPx < 1024) return "t";
  return "w";
}

/** 루트 글자 크기(px, 정수) — Android 웹뷰 글자 배율·브라우저 글꼴 설정이 바뀌면 달라진다 */
function rootFontPx(): number {
  try {
    const v = parseFloat(getComputedStyle(document.documentElement).fontSize);
    return Number.isFinite(v) && v > 0 ? Math.round(v) : 16;
  } catch {
    return 16;
  }
}

function uiLang(): string {
  try {
    const l = (document.documentElement.lang || "").toLowerCase();
    return l.startsWith("ko") ? "ko" : "en";
  } catch {
    return "en";
  }
}

export function readShapeMemoryCondition(): string | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  return `${widthBandForPx(window.innerWidth)}|${uiLang()}|${rootFontPx()}|${Math.round((window.devicePixelRatio || 1) * 4) / 4}`;
}
