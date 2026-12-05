#!/usr/bin/env node
/**
 * 요청 예산 PR 단계 검사 — 정본 docs/request-budget-ssot.md §4 (2026-12-06 Owner 「1·2·3번 구현 승인」).
 *
 * 왜: 예산은 배포 다음 날 하루 집계로만 보았고(감시 cron), PR 에서는 값을 아무 숫자로나 등록·올릴 수 있었다.
 * 그 결과 요청 1번에 10~30번 Supabase 를 부르는 라우트가 검사 없이 병합됐다(2026-12-06 호출 급증 감사).
 *
 * 검사 두 가지 (기준 = PR 의 base(main) 커밋):
 *  1) 올림 금지 — `lib/perf/request-budget.ts` 의 예산 값이 base 보다 크면 실패.
 *     예외: 같은 PR 이 `docs/request-budget-ssot.md` 에 그 예산 키와 「올림」·Owner 원문(「…」)을 담은 줄을 새로 넣었을 때만.
 *  2) 새 라우트 등록 — PR 이 새로 만든 `app/**\/route.ts`·`page.tsx` 가 서버에서 Supabase 를 부르면(가져오기 그래프로 판정)
 *     예산 키(경로 또는 경로@메서드)가 있어야 한다.
 *
 * CI 는 base(main) 판 이 스크립트를 쓴다(PR 안에서 검사를 약하게 고쳐도 그 PR 에는 적용 안 됨 — 배포 계약과 같은 방식).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const BUDGET_FILE = "lib/perf/request-budget.ts";
export const BUDGET_DOC = "docs/request-budget-ssot.md";

/** 예산 표 두 개에서 `"키": 값` 을 읽는다(단위 예산은 perRequest·perUnit 을 `키#perRequest` 처럼 따로). */
export function parseBudgetTables(src) {
  const out = new Map();
  const block = (name) => {
    const start = src.indexOf(`export const ${name}`);
    if (start < 0) return "";
    const open = src.indexOf("{", src.indexOf("=", start));
    let depth = 0;
    for (let i = open; i < src.length; i += 1) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") {
        depth -= 1;
        if (depth === 0) return src.slice(open + 1, i);
      }
    }
    return "";
  };
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  for (const m of strip(block("ROUTE_SUPABASE_CALL_BUDGET")).matchAll(/"([^"]+)"\s*:\s*([0-9]+(?:\.[0-9]+)?)/g)) {
    out.set(m[1], Number(m[2]));
  }
  for (const m of strip(block("ROUTE_SUPABASE_CALL_UNIT_BUDGET")).matchAll(
    /"([^"]+)"\s*:\s*\{\s*perRequest\s*:\s*([0-9.]+)\s*,\s*perUnit\s*:\s*([0-9.]+)\s*\}/g,
  )) {
    out.set(`${m[1]}#perRequest`, Number(m[2]));
    out.set(`${m[1]}#perUnit`, Number(m[3]));
  }
  return out;
}

/** base 보다 커진 예산 (새 키는 올림이 아니다 — 새 라우트 등록은 검사 2가 본다) */
export function findRaises(base, head) {
  const out = [];
  for (const [k, v] of head) {
    const b = base.get(k);
    if (b != null && v > b + 1e-9) out.push({ key: k, from: b, to: v });
  }
  return out;
}

/** PR 이 문서에 새로 넣은 줄 중 「올림」과 Owner 원문(「…」)이 있는 줄 */
export function approvedRaiseLines(baseDoc, headDoc) {
  const before = new Set(baseDoc.split("\n").map((l) => l.trim()));
  return headDoc
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !before.has(l) && /올림|상향/.test(l) && /Owner/.test(l) && /「[^」]+」/.test(l));
}

export function isRaiseApproved(raiseKey, lines) {
  const key = raiseKey.replace(/#per(Request|Unit)$/, "");
  return lines.some((l) => l.includes(`\`${key}\``) || l.includes(key));
}

/** `app/(main)/post/[id]/page.tsx` → `/post/[id]` (라우트 그룹 괄호는 주소에서 빠짐) */
export function appFileToRoute(file) {
  const rel = file.replace(/^app\//, "").split("/");
  rel.pop();
  const segs = rel.filter((s) => !(s.startsWith("(") && s.endsWith(")")));
  return `/${segs.join("/")}`;
}

export const isRouteFile = (p) => /^app\/.*\/(route\.ts|page\.tsx)$/.test(p) || /^app\/(route\.ts|page\.tsx)$/.test(p);

/** 서버에서 Supabase 를 부르는 흔적 — 저장소의 서버 클라이언트 만드는 함수·직접 import */
const SUPABASE_SERVER_RE =
  /@supabase\/(supabase-js|ssr)|getSupabaseServer\b|tryCreateSupabaseServiceClient\b|resolveServiceSupabaseForApi\b|createSupabaseRouteHandlerClient\b|createServerClient\b|resolvePostsReadClients\w*\b|createClient\s*\(/;
const IMPORT_RE = /(?:import|export)\s[^;]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function defaultExists(root) {
  return (rel) => {
    const abs = path.join(root, rel);
    if (!existsSync(abs)) return false;
    try {
      readFileSync(abs, "utf8");
      return true;
    } catch {
      return false; // 폴더
    }
  };
}

function resolveImport(fromFile, spec, exists) {
  let base;
  if (spec.startsWith("@/")) base = spec.slice(2);
  else if (spec.startsWith(".")) base = path.join(path.dirname(fromFile), spec);
  else return null;
  base = path.normalize(base);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.mjs`, path.join(base, "index.ts"), path.join(base, "index.tsx")]) {
    if (exists(c)) return c;
  }
  return null;
}

/**
 * 서버 쪽 가져오기 그래프에서 Supabase 를 부르는지. `"use client"` 파일은 서버에서 Supabase 를 부르지 않으므로 따라가지 않는다.
 * @param {string} file 저장소 기준 경로
 */
export function usesServerSupabase(
  file,
  root,
  read = (p) => readFileSync(path.join(root, p), "utf8"),
  exists = defaultExists(root),
) {
  const seen = new Set();
  const stack = [file];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    let src;
    try {
      src = read(f);
    } catch {
      continue;
    }
    if (f !== file && /^\s*["']use client["']/.test(src)) continue;
    if (SUPABASE_SERVER_RE.test(src)) return true;
    for (const m of src.matchAll(IMPORT_RE)) {
      const spec = m[1] ?? m[2];
      if (!spec) continue;
      const r = resolveImport(f, spec, exists);
      if (r) stack.push(r);
    }
  }
  return false;
}

export function hasBudgetKey(route, budget) {
  for (const k of budget.keys()) {
    const at = k.lastIndexOf("@");
    const bare = (at > 0 ? k.slice(0, at) : k).replace(/#per(Request|Unit)$/, "");
    if (bare === route) return true;
  }
  return false;
}

/**
 * @param {{ baseBudgetSrc: string, headBudgetSrc: string, baseDoc: string, headDoc: string, addedFiles: string[], usesSupabase: (f:string)=>boolean }} i
 */
export function checkRequestBudgetGate(i) {
  const errors = [];
  const base = parseBudgetTables(i.baseBudgetSrc);
  const head = parseBudgetTables(i.headBudgetSrc);
  const lines = approvedRaiseLines(i.baseDoc, i.headDoc);
  for (const r of findRaises(base, head)) {
    if (!isRaiseApproved(r.key, lines)) {
      errors.push(
        `예산 올림 ${r.key} ${r.from} → ${r.to}: ${BUDGET_DOC} 에 이 키·「올림」·Owner 원문(「…」)을 담은 줄을 같은 PR 에 넣어야 한다(값은 내리기만 — §4-1)`,
      );
    }
  }
  for (const f of i.addedFiles.filter(isRouteFile)) {
    const route = appFileToRoute(f);
    if (i.usesSupabase(f) && !hasBudgetKey(route, head)) {
      errors.push(`새 라우트 ${route} (${f}) 가 서버에서 Supabase 를 부르는데 ${BUDGET_FILE} 예산 키가 없다(§4-2)`);
    }
  }
  return { ok: errors.length === 0, errors };
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function showAt(sha, file) {
  try {
    return git(["show", `${sha}:${file}`]);
  } catch {
    return "";
  }
}

function main() {
  const baseSha = process.env.BASE_SHA || process.argv[process.argv.indexOf("--base") + 1];
  if (!baseSha || baseSha.startsWith("--")) {
    console.error("[request-budget-gate] BASE_SHA 필요");
    process.exit(2);
  }
  const root = process.cwd();
  const added = git(["diff", "--name-only", "--diff-filter=A", `${baseSha}...HEAD`]).split("\n").filter(Boolean);
  const res = checkRequestBudgetGate({
    baseBudgetSrc: showAt(baseSha, BUDGET_FILE),
    headBudgetSrc: readFileSync(path.join(root, BUDGET_FILE), "utf8"),
    baseDoc: showAt(baseSha, BUDGET_DOC),
    headDoc: existsSync(path.join(root, BUDGET_DOC)) ? readFileSync(path.join(root, BUDGET_DOC), "utf8") : "",
    addedFiles: added,
    usesSupabase: (f) => usesServerSupabase(f, root),
  });
  if (res.ok) {
    console.log(`[request-budget-gate] 통과 (새 파일 ${added.length}개 확인)`);
    return;
  }
  for (const e of res.errors) console.error(`[request-budget-gate] ${e}`);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === new URL(`file://${path.resolve(process.argv[1])}`).href) main();
