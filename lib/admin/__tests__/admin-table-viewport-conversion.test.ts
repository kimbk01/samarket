/**
 * 재감사 v2 §6-11 S2 — 원시 `<table>` 감싸개를 표준 틀 `AdminManagementTableViewport` 로 바꾼 곳의 **전후 class 비교**.
 *
 * 화면이 달라지면 안 된다. 바꾼 곳마다 예전 감싸개 class(`before`)와 새 틀 속성(`after`)을 기록하고,
 * 틀이 실제로 내는 class(`adminManagementTableViewportClassName`)가 예전 class 와 같은지 본다.
 * - 같다고 보는 차이(모양이 바뀌지 않음): `w-full`·`max-w-full`(블록 상자 기본 너비), 터치 관성 스크롤,
 *   `overflow-y-visible`(가로가 auto 면 CSS 가 세로 visible 을 auto 로 계산 — 예전 `overflow-x-auto` 와 같음).
 * - 예전 `overflow-auto` = 새 틀 `scrollY`.
 * - `before: null` = 예전에 감싸개가 없던 표(가로 넘침이 화면 밖으로 나가던 곳) — 테두리 없는 틀(`frame: "none"`)만 허용.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adminManagementTableViewportClassName } from "@/components/admin/management/AdminManagementTableViewport";

type Entry = {
  file: string;
  before: string | null;
  after: { frame?: "card" | "none"; scrollY?: boolean; className?: string };
};

const NEUTRAL = new Set(["w-full", "max-w-full", "[-webkit-overflow-scrolling:touch]"]);

function tokens(s: string): string[] {
  return s.split(/\s+/).filter(Boolean);
}

function normalizeBefore(before: string): string[] {
  const out = new Set<string>();
  for (const t of tokens(before)) {
    if (t === "overflow-auto") {
      out.add("overflow-x-auto");
      out.add("overflow-y-auto");
    } else out.add(t);
  }
  if (out.has("overflow-x-auto") && ![...out].some((t) => t.startsWith("overflow-y-"))) out.add("overflow-y-visible");
  return [...out].filter((t) => !NEUTRAL.has(t)).sort();
}

const ENTRIES = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "lib/admin/__tests__/admin-table-viewport-conversion.fixture.json"), "utf8")
) as Entry[];

describe("표준 표 틀 전환 — 전후 class 가 같다", () => {
  it("기록이 있다", () => {
    expect(ENTRIES.length).toBeGreaterThan(0);
  });

  for (const e of ENTRIES) {
    const label = `${e.file} ← ${e.before === null ? "(감싸개 없음)" : JSON.stringify(e.before)}`;
    it(label, () => {
      const src = fs.readFileSync(path.join(process.cwd(), e.file), "utf8");
      expect(src).toContain("<AdminManagementTableViewport");
      if (e.after.className) expect(src).toContain(e.after.className);
      const now = tokens(adminManagementTableViewportClassName(e.after)).filter((t) => !NEUTRAL.has(t)).sort();
      if (e.before === null) {
        expect(e.after.frame).toBe("none");
        expect(now).toEqual(["overflow-x-auto", "overflow-y-visible", ...tokens(e.after.className ?? "")].sort());
        return;
      }
      expect([...new Set(now)].sort()).toEqual(normalizeBefore(e.before));
    });
  }
});

describe("adminManagementTableViewportClassName — 틀 모양 단일 정의", () => {
  it("기본은 카드(테두리·바탕), none 은 테두리·바탕 없음, scrollY 는 세로 스크롤", () => {
    expect(adminManagementTableViewportClassName()).toContain("border border-sam-border bg-sam-surface");
    expect(adminManagementTableViewportClassName({ frame: "none" })).not.toContain("border");
    expect(adminManagementTableViewportClassName({ frame: "none", scrollY: true, className: "max-h-72" })).toContain(
      "overflow-y-auto"
    );
  });
});
