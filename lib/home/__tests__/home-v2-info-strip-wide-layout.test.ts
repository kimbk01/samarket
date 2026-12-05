import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * 홈 v2 날씨·환율 — 넓은 폭(가로·태블릿)에서도 휴대폰과 같은 흰 카드 2칸 (시안 v14 `.wx`·설계 home-v2-redo §3-6).
 * 2026-12-05 22:30 PHT Xiaomi 가로 실기: v1 태블릿 한 카드(104px)가 켜지고 62px 높이만 남아 숫자·온도가 잘림.
 * 구조 확인 — CSS 글자로 규칙 위치를 본다(휴대폰 값은 건드리지 않고 v1 태블릿 폭에서만 되돌림).
 */
const css = readFileSync(`${process.cwd()}/app/home-v2.css`, "utf8");

function blockAfter(head: string): string {
  const at = css.indexOf(head);
  expect(at).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf("\n}\n", at));
}

describe("홈 v2 날씨·환율 넓은 폭 · 구조 확인", () => {
  it("v1 태블릿 한 카드 값을 되돌리는 규칙은 v1 태블릿 폭(homer3 600 이상) 안에만 있다 — 휴대폰 값 무변경", () => {
    const wide = blockAfter("@container homer3 (min-width: 600px)");
    expect(wide).toContain(".hv2 .home-info { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);");
    expect(wide).toMatch(/\.hv2 \.home-info \.home-info-delta--badge,\s*\.hv2 \.home-info \.home-info-trend \{ display: none; \}/);
    expect(wide).toContain(".hv2 .home-info .home-info-delta--inline { display: inline; }");
    expect(wide).toContain(".hv2 .home-info .home-info-title--weather { display: none; }");
    expect(wide).toContain(".hv2 .home-info .home-info-weather { border-left: 0; }");
    expect(wide).toContain(".hv2 .home-info .home-info-main { font-size: 14.5px; }");
    // 실패 칸은 휴대폰처럼 글은 왼쪽 · 「다시 시도」는 오른쪽 (가운데 정렬 규칙보다 뒤)
    const center = wide.indexOf(".hv2 .home-info .home-info-cell { justify-content: center;");
    const fail = wide.indexOf(".hv2 .home-info .home-info-cell--fail { justify-content: space-between; }");
    expect(center).toBeGreaterThan(-1);
    expect(fail).toBeGreaterThan(center);
    // 폭 조건 밖에는 되돌림 규칙이 없다
    const outside = css.replace(wide, "").replace(blockAfter("@container homer3 (max-width: 389px)"), "");
    expect(outside).not.toContain(".hv2 .home-info .home-info-main {");
    expect(outside).not.toContain(".hv2 .home-info .home-info-cell {");
  });

  it("980 이상은 2칸 + 빈 칸(1fr 1fr 2fr) — 한 칸만 보여도 첫 칸 자리만", () => {
    const block = blockAfter("@container hv2 (min-width: 980px)");
    expect(block).toContain(".hv2 .home-info { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 2fr); }");
    expect(block).toContain(
      ".hv2 .home-info.home-info--solo { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 2fr); }"
    );
  });
});

describe("홈 v2 휴대폰 환율 줄 잘림 · 구조 확인 (2026-12-06 Samsung 세로 실기)", () => {
  it("홈 칸 폭 389 이하는 작은 글자 값(12.5px·간격 3·등락 10.5px) — v1 359 경계 위 360~389 도 포함", () => {
    const block = blockAfter("@container homer3 (max-width: 389px)");
    expect(block).toContain(".hv2 .home-info .home-info-main { gap: 3px; font-size: 12.5px; }");
    expect(block).toContain(".hv2 .home-info .home-info-delta { font-size: 10.5px; }");
  });
});
