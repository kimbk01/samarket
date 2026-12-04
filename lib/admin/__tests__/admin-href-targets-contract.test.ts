/**
 * 어드민 링크 도착 계약 (어드민 재감사 v2 §1-8 · §7 · 2026-12-04).
 * 1) 런타임 코드의 모든 `/admin/...` 정적 링크는 실제 page 나 이동 규칙에 닿는다 (404 0).
 * 2) 이동 규칙의 도착 주소가 다시 이동이면 실패 (2단 이동 0).
 * 3) 런타임 링크가 이동 주소(next.config 이동 표 원본 · 이동 전용 page)를 가리키면 실패 — 허용 목록 없음.
 *    옛 주소는 북마크만 살리고, 화면·알림·딥링크는 정식 주소를 쓴다.
 * 비교·접두 판정(`startsWith`·`===`·`includes`)에 쓰는 문자열은 링크가 아니라 거른다.
 */
import { describe, expect, it } from "vitest";
import {
  ADS_CONSOLE_LEGACY_EDIT_ROUTES,
  ADS_CONSOLE_LEGACY_ROUTES,
  adsConsoleLegacyRedirectHref,
  adsConsoleOverviewLegacyRedirect,
} from "@/lib/admin/ads-console/legacy-redirects";
import { ADMIN_MENU_LEGACY_REDIRECTS } from "@/lib/admin/admin-menu-legacy-redirects";
import {
  adminLegacyRedirectRows,
  adminPages,
  checkablePath,
  resolveAdminPath,
  runtimeFiles,
  scanFileStrings,
  type ScannedString,
} from "./support/admin-static-scan";

/**
 * 링크가 아니라 주소 규칙 자체를 적는 정의 파일 — 옛 주소를 「원본」으로 적는 것이 정의다.
 * (이동 표 · 화면 권한 표 · 이동 page 자신). 이 파일들의 옛 주소는 이동 규칙 쪽 시험이 따로 본다.
 */
const RULE_DEFINITION_FILES = new Set<string>([
  "lib/admin/admin-menu-legacy-redirects.ts",
  "lib/admin/ads-console/legacy-redirects.ts",
  "lib/admin/access/admin-route-access.ts",
]);

/** 「없어야 하는 주소」를 적는 hard-lock 목록 — 링크가 아니라 금지 목록이다 */
const REMOVED_PATH_REGISTRY = /^lib\/admin\/admin-real-operation-cut-[a-z]-[a-z0-9-]+-hard-lock\.ts$/;

/**
 * 종류 판정 page — 주소의 id 만으로는 광고 종류를 알 수 없어(배달 배너/매장 홍보 · 피드 캠페인 = 회원 신청/운영/이벤트)
 * 서버가 원장을 읽어 상세로 보낸다. 후보가 2개 이상인 옛 편집 주소만 해당(`ADS_CONSOLE_LEGACY_EDIT_ROUTES` 한 곳).
 * 종류를 아는 링크는 상세(`/admin/advertising/ads/<kind>/<id>`)로 바로 가야 하고, 후보가 1개인 옛 주소는 판정 page 가 아니다.
 */
const KIND_LOOKUP_PAGE_URLS = new Set<string>(
  Object.entries(ADS_CONSOLE_LEGACY_EDIT_ROUTES)
    .filter(([, c]) => c === "feed_campaign" || c.length > 1)
    .map(([route]) => route)
);
// (판정 표에 있어도 실제 화면 page 면 판정 page 가 아니다 — resolveAdminPath 가 page 로 판정한다)

/**
 * 이 시험이 보지 않는 파일 (사유 필수 · 줄이 늘면 안 된다).
 * - 화면 표준 시험용 화면 목록: 런타임 import 0 (시험만 읽음) — 링크가 아니라 「표준을 적용한 화면 주소」 목록이다.
 * - 처리 대기 등록부: 어드민 재감사 v2 의 처리 대기 작업(다른 PR 범위)이 고친다. 그 작업이 정식 주소로 바꾼 뒤 이 줄을 지운다.
 */
const NOT_LINK_FILES: Readonly<Record<string, string>> = {
  "lib/admin/ui-standard/admin-ui-standard-screens.ts": "시험 전용 화면 목록 (런타임 import 0)",
  "lib/admin/admin-action-queue-registry.ts": "처리 대기 등록부 — 처리 대기 작업 범위 (재감사 v2)",
};

function isAdminLink(v: string): boolean {
  return /^\/admin(\/|$|\?|#)/.test(v);
}

let linksCache: ScannedString[] | null = null;
function runtimeAdminLinks(): ScannedString[] {
  if (linksCache) return linksCache;
  const out: ScannedString[] = [];
  for (const f of runtimeFiles()) {
    if (RULE_DEFINITION_FILES.has(f) || REMOVED_PATH_REGISTRY.test(f) || f in NOT_LINK_FILES) continue;
    for (const s of scanFileStrings(f, isAdminLink, "/admin")) {
      if (s.usage !== "value") continue;
      // 이동 전용 page 의 redirect 인자는 링크가 아니라 이동 규칙 (아래 2번 시험이 본다)
      if (/^app\/admin\/.*\/page\.tsx$/.test(f) && adminPages().some((p) => p.file === f && p.redirectOnly)) continue;
      out.push(s);
    }
  }
  linksCache = out;
  return out;
}

/**
 * 화면 page 안의 조건부 이동 — 광고 현황(`/admin/advertising`)은 옛 원장 거름 쿼리가 붙으면 전체 광고로 넘긴다.
 * 판정은 그 page 가 쓰는 함수(`adsConsoleOverviewLegacyRedirect`) 하나로 한다 (쿼리 이름만 보고 값은 시험값).
 */
function queryRedirectTarget(value: string): string | null {
  const q = value.indexOf("?");
  if (q < 0) return null;
  const pathPart = value.slice(0, q).replace(/\/$/, "");
  if (pathPart !== "/admin/advertising") return null;
  const sp: Record<string, string> = {};
  for (const pair of value.slice(q + 1).split("#")[0].split("&")) {
    const name = pair.split("=")[0];
    if (name && !name.includes("«X»")) sp[name] = "x";
  }
  return adsConsoleOverviewLegacyRedirect(sp);
}

function fmt(s: ScannedString, extra = ""): string {
  return `${s.file}:${s.line} ${s.value}${extra ? ` → ${extra}` : ""}`;
}

/** 저장소 전체를 읽는 정적 검사 — 전체 시험과 함께 돌면 느려지므로 넉넉히 */
const SCAN_TIMEOUT_MS = 180_000;

describe("어드민 링크 도착 계약", () => {
  it("수집기가 실제 링크를 읽는다 (빈 결과로 통과하지 않게)", () => {
    const links = runtimeAdminLinks();
    expect(links.length).toBeGreaterThan(500);
    expect(adminPages().length).toBeGreaterThan(150);
  }, SCAN_TIMEOUT_MS);

  it("런타임 링크는 모두 page 나 이동 규칙에 닿는다 (404 0)", () => {
    const broken: string[] = [];
    for (const s of runtimeAdminLinks()) {
      const p = checkablePath(s.value);
      if (!p || p === "/admin") continue;
      if (resolveAdminPath(p).kind === "404") broken.push(fmt(s));
    }
    expect(broken).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it("런타임 링크는 이동 주소를 가리키지 않는다 (옛 주소 링크 0 · 허용 목록 없음)", () => {
    const legacy: string[] = [];
    for (const s of runtimeAdminLinks()) {
      const p = checkablePath(s.value);
      if (!p || p === "/admin") continue;
      const r = resolveAdminPath(p);
      if (r.kind === "config") legacy.push(fmt(s, `이동 표 ${r.row.source}`));
      if (r.kind === "pageRedirect" && !KIND_LOOKUP_PAGE_URLS.has(r.page.url)) legacy.push(fmt(s, `이동 page ${r.page.file}`));
      const viaQuery = queryRedirectTarget(s.value);
      if (viaQuery) legacy.push(fmt(s, `쿼리 이동 ${viaQuery}`));
    }
    expect(legacy).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it("next.config 이동 표의 도착은 바로 화면이다 (2단 이동 0)", () => {
    const twoStep: string[] = [];
    for (const row of adminLegacyRedirectRows()) {
      const dest = checkablePath(row.destination.replace(/:[A-Za-z]+\*?/g, "0f0e0d0c-0000-4000-8000-000000000001"));
      if (!dest) continue;
      const r = resolveAdminPath(dest);
      if (r.kind !== "page") twoStep.push(`${row.source} → ${row.destination} (${r.kind})`);
    }
    expect(twoStep).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it("광고 옛 주소 page 의 도착은 바로 화면이다 (2단 이동 0)", () => {
    const twoStep: string[] = [];
    for (const route of ADS_CONSOLE_LEGACY_ROUTES) {
      const to = adsConsoleLegacyRedirectHref(route, {});
      const p = checkablePath(to);
      const r = p ? resolveAdminPath(p) : { kind: "404" as const };
      if (r.kind !== "page") twoStep.push(`${route} → ${to} (${r.kind})`);
    }
    expect(twoStep).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it("보지 않는 파일 목록은 2개를 넘지 않는다 (늘리지 말고 링크를 고친다)", () => {
    expect(Object.keys(NOT_LINK_FILES).length).toBeLessThanOrEqual(2);
  }, SCAN_TIMEOUT_MS);

  it("메뉴 옛 주소 이동 표의 도착은 바로 화면이다", () => {
    const bad: string[] = [];
    for (const row of ADMIN_MENU_LEGACY_REDIRECTS) {
      const p = checkablePath(row.to);
      const r = p ? resolveAdminPath(p) : { kind: "404" as const };
      if (r.kind !== "page") bad.push(`${row.from} → ${row.to} (${r.kind})`);
    }
    expect(bad).toEqual([]);
  }, SCAN_TIMEOUT_MS);
});
