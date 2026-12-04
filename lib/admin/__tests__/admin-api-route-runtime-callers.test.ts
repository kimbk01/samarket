/**
 * 어드민 API route 는 런타임 호출처가 있어야 한다 (어드민 재감사 v2 §7 「죽은 API 64개」 재발 방지 · 2026-12-04).
 * - 호출처 = 런타임 코드(시험·스크립트·격리본 제외)의 `/api/admin/...` 주소 문자열(템플릿은 «X» 조각으로 판정)
 *   또는 그 route 파일을 직접 import 하는 런타임 파일.
 * - 주소를 글자로만 적는 표(요청 예산·hard-lock 금지 목록)는 호출처로 세지 않는다.
 * - 화면 밖에서 부르는 route 는 허용 목록 파일 하나(`config/admin-api-route-caller-allowlist.json`)에 사유와 함께 적는다.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ROOT, UNKNOWN, readRel, runtimeFiles, scanFileStrings } from "./support/admin-static-scan";

type AllowRow = { route: string; why: string };

/** 주소를 글자로만 적는 표 — 호출처가 아니다 */
const NON_CALLER_FILES = new Set<string>(["lib/perf/request-budget.ts"]);
const NON_CALLER_PATTERN = /^lib\/admin\/admin-real-operation-cut-[a-z]-[a-z0-9-]+-hard-lock\.ts$/;

type Route = { file: string; url: string; re: RegExp };

function adminRoutes(): Route[] {
  return runtimeFiles()
    .filter((f) => /^app\/api\/admin\/.*\/route\.(ts|js)$/.test(f))
    .map((file) => {
      const url = `/${file
        .replace(/^app\//, "")
        .replace(/\/route\.(ts|js)$/, "")
        .split("/")
        .filter((s) => !/^\(.*\)$/.test(s))
        .join("/")}`;
      const body = url
        .split("/")
        .map((s) => (/^\[\[?\.\.\./.test(s) ? ".+" : /^\[/.test(s) ? "[^/]+" : s.replace(/[.*+?^${}()|\\]/g, "\\$&")))
        .join("/");
      return { file, url, re: new RegExp(`^${body}/?$`) };
    });
}

/** 정적 조각이 앞에 많을수록 먼저 — Next 와 같은 우선순위로 한 route 만 고른다 */
function specificity(url: string): string {
  return url
    .split("/")
    .map((s) => (s.startsWith("[") ? "1" : "0"))
    .join("");
}

const CALLER_VALUE = /^(«X»)?(https?:\/\/[^/]+)?\/api\/admin\//;

function normalize(value: string): string {
  let s = value.slice(value.indexOf("/api/admin/"));
  s = s.split(/[?#]/)[0];
  return s;
}

function matchRoutes(routes: Route[], value: string): Route[] {
  const n = normalize(value);
  if (!n.includes(UNKNOWN)) {
    const hits = routes.filter((r) => r.re.test(n));
    hits.sort((a, b) => specificity(a.url).localeCompare(specificity(b.url)));
    return hits.slice(0, 1);
  }
  // «X» 가 든 주소: 고정 조각이 하나도 없으면(`/api/admin/${x}`) 판정하지 않는다
  if (/^\/api\/admin\/«X»/.test(n)) return [];
  // «X» 가 모두 조각 하나 전체(`/${id}/`)면 = 동적 조각 → 먼저 동적 조각 route 와 맞춘다 (실제 id 값은 고정 조각 route 에 닿지 않는다)
  const wholeSegments = n.replace(/\/(«X»)+(?=\/|$)/g, "/SEG");
  if (!wholeSegments.includes(UNKNOWN)) {
    const dynamicHits = routes.filter((r) => r.re.test(wholeSegments));
    if (dynamicHits.length) return dynamicHits;
  }
  // 그다음 «X» 를 한 조각 안의 아무 글자로 보고 고정 조각 route 와 맞춘다 (`/x/${kind}` 처럼 종류를 끼우는 주소).
  // 끝에 붙은 «X»(`${API}${path}` 같은 감싼 호출 · 쿼리)는 그 아래 아무 주소나 될 수 있다.
  const esc = n
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/(«X»)+$/, "(?:[^/?#]*|/[^?#]*)")
    .replace(/«X»/g, "[^/?#]*");
  const litRe = new RegExp(`^${esc}/?$`);
  return routes.filter((r) => litRe.test(r.url));
}

function allowlist(): AllowRow[] {
  return JSON.parse(readFileSync(path.join(ROOT, "config/admin-api-route-caller-allowlist.json"), "utf8")) as AllowRow[];
}

let callersCache: Map<string, string[]> | null = null;
export function callersByRoute(): Map<string, string[]> {
  if (callersCache) return callersCache;
  const routes = adminRoutes();
  const out = new Map<string, string[]>(routes.map((r) => [r.url, []]));
  for (const f of runtimeFiles()) {
    if (NON_CALLER_FILES.has(f) || NON_CALLER_PATTERN.test(f)) continue;
    for (const s of scanFileStrings(f, (v) => CALLER_VALUE.test(v), "/api/admin")) {
      for (const r of matchRoutes(routes, s.value)) {
        if (r.file === f) continue;
        out.get(r.url)?.push(`${f}:${s.line}`);
      }
    }
    // route 파일 직접 import (같은 처리 함수를 부르는 서버 코드)
    const text = readRel(f);
    for (const m of text.matchAll(/from\s+["']@\/app(\/api\/admin\/[^"']+)\/route["']/g)) {
      const url = m[1];
      if (out.has(url) && !f.endsWith(`${url}/route.ts`)) out.get(url)?.push(`${f} (import)`);
    }
  }
  callersCache = out;
  return out;
}

/** 저장소 전체를 읽는 정적 검사 — 전체 시험과 함께 돌면 느려지므로 넉넉히 */
const SCAN_TIMEOUT_MS = 180_000;

describe("어드민 API route 런타임 호출처 계약", () => {
  it("허용 목록 행은 실제 route 이고 사유가 있다", () => {
    const urls = new Set(adminRoutes().map((r) => r.url));
    for (const row of allowlist()) {
      expect(urls.has(row.route), row.route).toBe(true);
      expect(row.why.trim().length, row.route).toBeGreaterThan(10);
    }
  });

  it("모든 어드민 API route 는 런타임 호출처가 있거나 허용 목록에 있다", () => {
    const allowed = new Set(allowlist().map((r) => r.route));
    const callers = callersByRoute();
    expect(callers.size).toBeGreaterThan(300);
    const dead = [...callers.entries()].filter(([url, refs]) => refs.length === 0 && !allowed.has(url)).map(([url]) => url);
    expect(dead).toEqual([]);
  }, SCAN_TIMEOUT_MS);

  it("허용 목록에 둔 route 에 런타임 호출처가 생기면 목록에서 뺀다 (목록이 낡지 않게)", () => {
    const callers = callersByRoute();
    const stale = allowlist()
      .filter((row) => (callers.get(row.route) ?? []).length > 0)
      .map((row) => row.route);
    expect(stale).toEqual([]);
  }, SCAN_TIMEOUT_MS);
});
