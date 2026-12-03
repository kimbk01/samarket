/**
 * 구조 확인 — 관리자·매장 사장님 화면 모든 기기 가동 (설계 docs/audit/admin-owner-viewport-gate-audit-2026-11-28.md §4-8 G1~G6).
 * 코드 문자열·파일 구조만 확인한다(동작 시험 아님). 동작 시험: admin-table-card-labels.test.ts · in-app-link-decision.test.ts.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

function walk(rel: string, out: string[] = []): string[] {
  const abs = path.join(ROOT, rel);
  if (!existsSync(abs)) return out;
  for (const name of readdirSync(abs)) {
    const childRel = path.join(rel, name);
    const childAbs = path.join(ROOT, childRel);
    if (statSync(childAbs).isDirectory()) {
      if (name === "__tests__" || name === "tests" || name === "node_modules") continue;
      walk(childRel, out);
    } else if (/\.(tsx?|css)$/.test(name) && !/\.test\./.test(name)) {
      out.push(childRel);
    }
  }
  return out;
}

const ADMIN_FILES = [...walk("app/admin"), ...walk("components/admin"), ...walk("lib/admin")];
const OWNER_FILES = [
  ...walk("app/(main)/stores/owner"),
  ...walk("components/business"),
  ...walk("components/stores/owner"),
];

describe("구조 확인 G1 — 관리자 화면은 방향(가로·세로)으로 막거나 나누지 않는다", () => {
  it("차단 화면·가로 고정 요청 파일이 없다", () => {
    expect(existsSync(path.join(ROOT, "components/admin/shell/AdminLandscapeGuard.tsx"))).toBe(false);
    expect(existsSync(path.join(ROOT, "lib/device/use-dibay-admin-landscape-route-mode.ts"))).toBe(false);
  });

  it("관리자 코드에 방향 판정이 없다", () => {
    const hits = ADMIN_FILES.filter((f) => {
      const s = read(f);
      return /orientation\s*:\s*(portrait|landscape)|screen\.orientation|\(orientation:|setDibayAppRouteOrientationMode/.test(s);
    });
    expect(hits).toEqual([]);
  });

  it("공용 CSS 의 관리자 규칙에 방향 미디어가 없다", () => {
    const css = read("app/samarket-components.css");
    const blocks = css.split(/\n(?=@media)/).filter((b) => /\[data-admin\]|\.admin-/.test(b.slice(0, 400)));
    for (const b of blocks) expect(b.slice(0, b.indexOf("{"))).not.toMatch(/orientation/);
  });
});

describe("구조 확인 G2·G3 — 모든 관리자 표는 폭 < 600 에서 카드 줄 (열을 숨기지 않음)", () => {
  it("셸이 표 카드 줄 처리기를 1개 단다", () => {
    const shell = read("components/admin/shell/AdminPlatformShell.tsx");
    expect(shell.match(/<AdminTableCardModeHost \/>/g)?.length).toBe(1);
  });

  it("카드 줄 CSS: 폭 < 600 · 이름표 · 표 최소 폭 해제 · 격자표 제외", () => {
    const css = read("app/samarket-components.css");
    const start = css.indexOf("@media (max-width: 599.98px) {\n  [data-admin] table:not([data-admin-table=\"grid\"])");
    expect(start).toBeGreaterThan(0);
    const block = css.slice(start, css.indexOf("/* C·M (< 1024)", start));
    expect(block).toContain("content: attr(data-admin-label)");
    expect(block).toContain("min-width: 0 !important");
    expect(block).not.toMatch(/display:\s*none;\s*\}\s*\n\s*\[data-admin\] table:not\(\[data-admin-table="grid"\]\) > :is\(tbody/);
  });

  it("격자표 예외는 허용 목록에만 · 지정된 격자표는 1개(광고 기간 가격표 — 메신저 시간대 표 2개는 telRING SSOT 2026-12-02 강제 종료 분석 화면과 함께 삭제)", () => {
    expect(read("components/admin/stores/AdminDeliveryAdCommercialSettingsView.tsx").match(/data-admin-table="grid"/g)?.length).toBe(1);
    /** 정의 파일(처리기·이름표 함수)은 설명에 값이 나온다 — 화면 파일만 센다 */
    const ALLOWED: string[] = [
      "components/admin/shell/AdminTableCardModeHost.tsx",
      "lib/admin/layout/admin-table-card-labels.ts",
      // 격자표(행·열이 함께 의미) — 2026-11-28 화면 전수(머리글이 데이터로 만들어지는 표 16곳 중 기간·시간 열 3개)
      "components/admin/stores/AdminDeliveryAdCommercialSettingsView.tsx",
    ];
    const hits = ADMIN_FILES.filter((f) => /data-admin-table=["{]?["']?grid/.test(read(f)));
    expect(hits.filter((f) => !ALLOWED.includes(f))).toEqual([]);
  });
});

describe("구조 확인 G4 — 표 밖 고정 폭이 휴대폰 폭(360)을 넘지 않는다", () => {
  /** 가로 스크롤 틀 안의 칸반 보드 — 휴대폰에서 옆으로 밀어 보는 것이 의도 */
  const ALLOWED = new Set(["components/admin/ops-benchmarks/OpsQuarterlyPlanBoard.tsx"]);
  it("w-[≥360px]·min-w-[≥360px]·min-w-[≥23rem] 는 <table> 에만", () => {
    const bad: string[] = [];
    for (const f of [...ADMIN_FILES, ...OWNER_FILES].filter((x) => x.endsWith(".tsx"))) {
      if (ALLOWED.has(f)) continue;
      const s = read(f);
      const rx = /(?<![\w:-])(?:min-)?w-\[(\d+(?:\.\d+)?)(px|rem)\]/g;
      let m: RegExpExecArray | null;
      while ((m = rx.exec(s))) {
        const px = m[2] === "rem" ? Number(m[1]) * 16 : Number(m[1]);
        if (px < 360) continue;
        const tagStart = s.lastIndexOf("<", m.index);
        if (s.slice(tagStart, tagStart + 6) === "<table") continue;
        bad.push(`${f}: ${m[0]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

describe("구조 확인 G5·G6 — 앱 안 새 창·내려받기 링크와 잘린 글자", () => {
  it("관리자 셸·매장 사장님 셸이 앱 링크 처리기·잘린 글자 보기를 단다", () => {
    const admin = read("components/admin/shell/AdminPlatformShell.tsx");
    expect(admin).toContain('<InAppLinkHost scope="[data-admin]" />');
    expect(admin).toContain('<TruncatedTitleRevealHost scope="[data-admin]" />');
    const owner = read("components/business/admin/BusinessAdminShell.tsx");
    expect(owner).toContain("<InAppLinkHost scope='[data-owner-store-preview=\"1\"]' />");
    expect(owner).toContain("<TruncatedTitleRevealHost scope='[data-biz=\"1\"]' />");
  });

  it("관리자 API 를 window.open 으로 열지 않는다 (앱에서 처리기를 거치지 않음)", () => {
    const hits = [...ADMIN_FILES, ...OWNER_FILES].filter((f) => /window\.open\([^)]*\/api\/admin/.test(read(f)));
    expect(hits).toEqual([]);
  });

  it("내려받기 페이지가 있고, 대상은 서버에서 검사한다", () => {
    const page = read("app/admin/exports/open/page.tsx");
    expect(page).toContain("parseAdminExportTarget(");
  });
});

describe("구조 확인 — 앱 안 상단·하단 안전 영역 (2026-11-28 Xiaomi 실기 결함)", () => {
  it("머리글은 상태 표시줄 높이만큼 내려오고, 본문·상세 드로어는 아래 막대만큼 띄운다", () => {
    const shell = read("components/admin/shell/AdminPlatformShell.tsx");
    expect(shell).toMatch(/admin-platform-shell__header[^"]*pt-\[var\(--safe-top\)\]/);
    expect(shell).toContain("pb-[max(0.75rem,var(--safe-bottom))]");
    const drawer = read("components/admin/ui/AdminDetailDrawer.tsx");
    expect(drawer).toContain("pt-[calc(0.75rem+var(--safe-top))]");
    expect(drawer).toContain("pb-[max(0.75rem,var(--safe-bottom))]");
  });

  it("머리글 높이 측정은 머리글이 생긴 뒤 다시 돈다 (첫 그림은 대기 화면)", () => {
    const shell = read("components/admin/shell/AdminPlatformShell.tsx");
    expect(shell).toMatch(/--admin-shell-header-height[\s\S]*?ro\.observe\(el, \{ box: "border-box" \}\)[\s\S]*?\}, \[hasMenuRole\]\);/);
  });
});

describe("구조 확인 — 셸 폭 3단", () => {
  it("메뉴 버튼은 1024 미만, 사이드 접기 버튼은 1024 이상, 🔍 줄은 600 미만", () => {
    const shell = read("components/admin/shell/AdminPlatformShell.tsx");
    expect(shell).toContain("min-[1024px]:hidden");
    expect(shell).toContain("useAdminWindowClass()");
    expect(read("components/admin/AdminShellToolbar.tsx")).toContain("max-[1024px]:hidden rounded-sm");
  });

  it("CSS 사이드 메뉴 — 1024 미만은 ☰ 덮개 메뉴 하나, 글자 잘린 접힌 막대 없음 (Owner 「권장안 진행」 2026-12-03)", () => {
    const css = read("app/samarket-components.css");
    expect(css).toContain("@media (max-width: 1023.98px) {\n  [data-admin] .admin-platform-shell__sidebar-slot {\n    width: 0;");
    expect(css).not.toContain("@media (min-width: 600px) and (max-width: 1023.98px) {\n  [data-admin] .admin-platform-shell__sidebar-slot");
    expect(css).not.toContain("admin-workspace-sidebar--compact");
    expect(css).toContain("[data-admin] .admin-sidebar.admin-workspace-sidebar--hidden {\n    display: none;");
    expect(css).not.toContain("@media (max-width: 767px) {\n  [data-admin] .admin-sidebar");
  });
});
