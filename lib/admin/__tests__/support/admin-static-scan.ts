/**
 * 어드민 구조 정적 검사 공용 수집기 (Node 전용, 시험에서만 사용 — 어드민 재감사 v2 §7 · §1-8 · 2026-12-04).
 * - 런타임 코드(시험·스크립트·문서 제외)의 문자열·템플릿·`+` 연결식을 TypeScript 구문 트리로 읽는다.
 *   `${...}` 는 같은 파일 const 문자열이면 풀고, 못 풀면 «X» 로 둔다.
 * - 어드민 page 주소 표, next.config 이동 표(`config/admin-legacy-redirects.json`), 이동 전용 page 를 한 곳에서 판정한다.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

export const ROOT = path.resolve(__dirname, "../../../..");

/** 런타임 코드 폴더 (시험·스크립트·문서·네이티브 제외) */
export const RUNTIME_DIRS = ["app", "components", "lib", "hooks", "contexts", "services", "repositories", "config", "data", "types"] as const;
export const RUNTIME_ROOT_FILES = ["proxy.ts", "instrumentation.ts", "instrumentation-client.ts", "next.config.js"] as const;

const CODE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
/** 시험·격리(아무도 import 하지 않는 보관본) 파일은 런타임이 아니다 */
export function isNonRuntimeFile(rel: string): boolean {
  return /(^|\/)__tests__\//.test(rel) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(rel) || /(^|\/)_quarantine\//.test(rel) || /\.deprecated\.[jt]sx?$/.test(rel);
}

function walk(dirRel: string, out: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(path.join(ROOT, dirRel));
  } catch {
    return;
  }
  for (const name of entries) {
    if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
    const rel = `${dirRel}/${name}`;
    const st = statSync(path.join(ROOT, rel));
    if (st.isDirectory()) walk(rel, out);
    else if (CODE_EXT.test(name)) out.push(rel);
  }
}

let runtimeFilesCache: string[] | null = null;
export function runtimeFiles(): string[] {
  if (runtimeFilesCache) return runtimeFilesCache;
  const out: string[] = [];
  for (const d of RUNTIME_DIRS) walk(d, out);
  for (const f of RUNTIME_ROOT_FILES) out.push(f);
  runtimeFilesCache = out.filter((f) => !isNonRuntimeFile(f)).sort();
  return runtimeFilesCache;
}

const textCache = new Map<string, string>();
export function readRel(rel: string): string {
  let t = textCache.get(rel);
  if (t === undefined) {
    try {
      t = readFileSync(path.join(ROOT, rel), "utf8");
    } catch {
      t = "";
    }
    textCache.set(rel, t);
  }
  return t;
}

export const UNKNOWN = "«X»";

export type ScannedString = {
  file: string;
  line: number;
  value: string;
  /** 문자열이 바로 들어간 자리 — 비교·접두 판정(`startsWith`·`===`·`includes`)이면 링크가 아니다 */
  usage: "compare" | "value";
};

function unwrap(e: ts.Expression): ts.Expression {
  let cur = e;
  while (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur)) {
    cur = cur.expression;
  }
  return cur;
}

function isStringish(n: ts.Node): n is ts.Expression {
  return (
    ts.isStringLiteral(n) ||
    ts.isNoSubstitutionTemplateLiteral(n) ||
    ts.isTemplateExpression(n) ||
    (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken)
  );
}

const COMPARE_METHODS = new Set(["startsWith", "endsWith", "includes", "indexOf", "match", "test", "replace", "has"]);
const COMPARE_OPS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

/** 주소 「판정」 자리 이름 — 메뉴 활성 접두(`matchPaths`)·화면 권한 키(`useAdminWriteGuard(path)`)는 링크가 아니다 */
const MATCH_PROPERTY = /^(matchPaths|matchPathPrefixes|activePrefixes|pathPrefixes|prefixes|fallbackPaths)$/;
const KEY_CALLEE = /^(useAdminWriteGuard|useAdminRouteAction|adminRouteRequirementFor|requireAdminRoute\w*)$/;

function usageOf(n: ts.Node): ScannedString["usage"] {
  const p = n.parent;
  if (!p) return "value";
  if (ts.isBinaryExpression(p) && COMPARE_OPS.has(p.operatorToken.kind)) return "compare";
  if (ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && COMPARE_METHODS.has(p.expression.name.text)) {
    return "compare";
  }
  if (ts.isCallExpression(p) && ts.isIdentifier(p.expression) && KEY_CALLEE.test(p.expression.text)) return "compare";
  if (ts.isCaseClause(p)) return "compare";
  // 객체 속성 「이름」 자리의 문자열은 주소 값이 아니다 (`{ "/admin/x": state }` 조회표)
  if (ts.isPropertyAssignment(p) && p.name === n) return "compare";
  // 화면 권한 키 자리: JSX `guardPath="…"` · 권한 키를 돌려주는 함수(`…GuardPath()`)의 return
  if (ts.isJsxAttribute(p.parent ?? p) && /^guardPath$/.test((p.parent as ts.JsxAttribute).name.getText())) return "compare";
  if (ts.isJsxAttribute(p) && /^guardPath$/.test(p.name.getText())) return "compare";
  if (ts.isReturnStatement(p)) {
    let fn: ts.Node | undefined = p.parent;
    while (fn && !ts.isFunctionDeclaration(fn) && !ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) fn = fn.parent;
    const name =
      fn && ts.isFunctionDeclaration(fn) && fn.name
        ? fn.name.text
        : fn && fn.parent && ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)
          ? fn.parent.name.text
          : "";
    if (/GuardPath$/.test(name)) return "compare";
  }
  // 배열·조건식을 거슬러 올라가 「판정」 속성에 담기면 링크가 아니다
  let cur: ts.Node = n;
  while (
    cur.parent &&
    (ts.isArrayLiteralExpression(cur.parent) ||
      ts.isSpreadElement(cur.parent) ||
      ts.isConditionalExpression(cur.parent) ||
      ts.isParenthesizedExpression(cur.parent) ||
      ts.isAsExpression(cur.parent) ||
      ts.isSatisfiesExpression(cur.parent))
  ) {
    cur = cur.parent;
  }
  if (cur.parent && ts.isPropertyAssignment(cur.parent) && MATCH_PROPERTY.test(cur.parent.name.getText())) return "compare";
  // 접근표 권한 키 상수(`const X_ACCESS_ROUTE = "/admin/…"` · `X_ACTION_ROUTE`)는 링크가 아니다 — 화면 권한 판정 자리
  if (cur.parent && ts.isVariableDeclaration(cur.parent) && ts.isIdentifier(cur.parent.name) && /_(ACCESS|ACTION)_ROUTE$/.test(cur.parent.name.text)) {
    return "compare";
  }
  // 경로 접두 판정 표(`const ADMIN_CRITICAL_PREFIXES = [...]`)도 링크가 아니다
  if (cur !== n && cur.parent && ts.isVariableDeclaration(cur.parent) && ts.isIdentifier(cur.parent.name) && /PREFIX/i.test(cur.parent.name.text)) {
    return "compare";
  }
  return "value";
}

/**
 * `${scope?.base ?? "/admin/x"}/${id}` 처럼 템플릿 앞머리(`??`·`||`·조건식 한쪽)로 들어간 문자열은 주소 「접두」다 —
 * 실제 링크는 뒤에 `/…` 가 붙은 주소라서 그 조각만으로 판정하지 않는다.
 */
function isTemplatePrefixPart(n: ts.Node): boolean {
  let cur: ts.Node = n;
  while (
    cur.parent &&
    ((ts.isBinaryExpression(cur.parent) &&
      (cur.parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || cur.parent.operatorToken.kind === ts.SyntaxKind.BarBarToken)) ||
      ts.isConditionalExpression(cur.parent) ||
      ts.isParenthesizedExpression(cur.parent))
  ) {
    cur = cur.parent;
  }
  if (cur === n) return false;
  const span = cur.parent;
  return !!span && ts.isTemplateSpan(span) && span.expression === cur && span.literal.text.startsWith("/");
}

/** `@/a/b` → 런타임 파일 경로 (ts·tsx·index) */
function resolveAlias(spec: string): string | null {
  if (!spec.startsWith("@/")) return null;
  const base = spec.slice(2);
  for (const cand of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (readRel(cand)) return cand;
  }
  return null;
}

const exportedConstCache = new Map<string, Map<string, string>>();
/** 파일이 export 하는 문자열 const (`export const A = "/api/..."` · 템플릿 없는 것만) — 다른 파일이 import 해 조립하는 주소를 풀 때 쓴다 */
function exportedStringConsts(rel: string): Map<string, string> {
  const hit = exportedConstCache.get(rel);
  if (hit) return hit;
  const out = new Map<string, string>();
  exportedConstCache.set(rel, out);
  const text = readRel(rel);
  if (!text) return out;
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, /x$/.test(rel) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue;
    if (!st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if ((st.declarationList.flags & ts.NodeFlags.Const) === 0) continue;
    for (const d of st.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || !d.initializer) continue;
      const init = unwrap(d.initializer);
      if (ts.isStringLiteral(init) || ts.isNoSubstitutionTemplateLiteral(init)) out.set(d.name.text, init.text);
    }
  }
  return out;
}

/** 이 파일이 import 하는 모듈 중 `needle` 을 담은 문자열 const 를 export 하는 곳이 있는지 (구문 분석 없이 빠르게) */
function importsConstWith(text: string, needle: string): boolean {
  for (const m of text.matchAll(/from\s+["'](@\/[^"']+)["']/g)) {
    const target = resolveAlias(m[1]);
    if (!target) continue;
    for (const v of exportedStringConsts(target).values()) if (v.includes(needle)) return true;
  }
  return false;
}

/** 파일 하나에서 `accept(value)` 가 참인 가장 바깥 문자열식을 모은다 */
export function scanFileStrings(rel: string, accept: (value: string) => boolean, needle: string): ScannedString[] {
  const text = readRel(rel);
  if (!text.includes(needle) && !importsConstWith(text, needle)) return [];
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, /x$/.test(rel) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const consts = new Map<string, ts.Expression>();
  const collect = (n: ts.Node) => {
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.initializer &&
      ts.isVariableDeclarationList(n.parent) &&
      (n.parent.flags & ts.NodeFlags.Const) !== 0
    ) {
      consts.set(n.name.text, n.initializer);
    }
    ts.forEachChild(n, collect);
  };
  collect(sf);
  // 다른 파일에서 import 한 문자열 const(예: BASE) — 그 파일의 export 값으로 푼다
  const imported = new Map<string, string>();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !ts.isStringLiteral(st.moduleSpecifier)) continue;
    const named = st.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    const target = resolveAlias(st.moduleSpecifier.text);
    if (!target) continue;
    const ex = exportedStringConsts(target);
    for (const el of named.elements) {
      const v = ex.get((el.propertyName ?? el.name).text);
      if (v !== undefined) imported.set(el.name.text, v);
    }
  }
  const ev = (node: ts.Expression, depth: number): string => {
    if (depth > 6) return UNKNOWN;
    const n = unwrap(node);
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
    if (ts.isTemplateExpression(n)) {
      let s = n.head.text;
      for (const sp of n.templateSpans) s += ev(sp.expression, depth + 1) + sp.literal.text;
      return s;
    }
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return ev(n.left, depth + 1) + ev(n.right, depth + 1);
    }
    if (ts.isIdentifier(n)) {
      const init = consts.get(n.text);
      if (init && isStringish(unwrap(init))) return ev(init, depth + 1);
      const imp = imported.get(n.text);
      if (imp !== undefined) return imp;
    }
    return UNKNOWN;
  };
  /**
   * 같은 파일에서 `${NAME}/…` 템플릿 앞머리로만 쓰이는 const 는 주소 「접두」다 — 그 자체로 링크가 아니다
   * (예: `SUPPORT_SETTLEMENT_REFERENCE_PATH` → `${…}/${id}`). 접두를 붙인 쪽 템플릿이 링크로 따로 수집된다.
   */
  const prefixOnly = (name: string): boolean => {
    let refs = 0;
    let prefixRefs = 0;
    const walkRefs = (n: ts.Node) => {
      if (ts.isIdentifier(n) && n.text === name && !(n.parent && ts.isVariableDeclaration(n.parent) && n.parent.name === n)) {
        refs += 1;
        const span = n.parent;
        if (span && ts.isTemplateSpan(span) && span.expression === n && span.literal.text.startsWith("/")) prefixRefs += 1;
      }
      ts.forEachChild(n, walkRefs);
    };
    walkRefs(sf);
    return refs > 0 && refs === prefixRefs;
  };
  const out: ScannedString[] = [];
  const visit = (n: ts.Node) => {
    if (isStringish(n)) {
      const p = n.parent;
      const inner = p && ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.PlusToken;
      if (!inner) {
        const value = ev(n, 0);
        if (accept(value)) {
          let usage = usageOf(n);
          if (usage === "value" && p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && prefixOnly(p.name.text)) usage = "compare";
          if (usage === "value" && isTemplatePrefixPart(n)) usage = "compare";
          out.push({ file: rel, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, value, usage });
          return;
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

// ─── 어드민 page · 이동 표 ─────────────────────────────────────────────

export type AdminPage = { file: string; url: string; redirectOnly: boolean; re: RegExp; score: string };

function urlOfAppFile(file: string, leaf: RegExp): string {
  const segs = file
    .replace(/^app\//, "")
    .replace(leaf, "")
    .split("/")
    .filter((s) => s && !/^\(.*\)$/.test(s) && !s.startsWith("@"));
  return `/${segs.join("/")}`;
}

function patternRe(url: string): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|\\]/g, "\\$&");
  const body = url
    .split("/")
    .map((s) => (/^\[\[\.\.\./.test(s) ? "(?:.*)" : /^\[\.\.\./.test(s) ? ".+" : /^\[/.test(s) ? "[^/]+" : esc(s)))
    .join("/");
  return new RegExp(`^${body}/?$`);
}

let pagesCache: AdminPage[] | null = null;
export function adminPages(): AdminPage[] {
  if (pagesCache) return pagesCache;
  const files: string[] = [];
  walk("app/admin", files);
  pagesCache = files
    .filter((f) => /\/page\.(tsx|ts|jsx)$/.test(f))
    .map((file) => {
      const url = urlOfAppFile(file, /\/page\.(tsx|ts|jsx)$/);
      const t = readRel(file);
      const hasRedirect = /\b(redirect|permanentRedirect)\(/.test(t);
      const jsx = /return\s*\(?\s*</.test(t) || /<[A-Z][A-Za-z.]+[\s/>]/.test(t);
      return {
        file,
        url,
        redirectOnly: hasRedirect && !jsx,
        re: patternRe(url),
        // 정적 조각이 앞에 많을수록 먼저 (Next 와 같은 우선순위)
        score: url
          .split("/")
          .map((s) => (s.startsWith("[[") ? "3" : s.startsWith("[...") ? "2" : s.startsWith("[") ? "1" : "0"))
          .join(""),
      };
    })
    .sort((a, b) => a.score.localeCompare(b.score));
  return pagesCache;
}

export type LegacyRedirectRow = { source: string; destination: string; permanent: boolean; why?: string };

export function adminLegacyRedirectRows(): LegacyRedirectRow[] {
  return JSON.parse(readRel("config/admin-legacy-redirects.json")) as LegacyRedirectRow[];
}

type PathToRegexp = (path: string, keys: Array<{ name: string | number }>) => RegExp;
// next 가 쓰는 path-to-regexp 그대로 (next.config redirects 판정과 같게)
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { pathToRegexp } = require("next/dist/compiled/path-to-regexp") as { pathToRegexp: PathToRegexp };

export type Resolution =
  | { kind: "config"; to: string; row: LegacyRedirectRow }
  | { kind: "pageRedirect"; page: AdminPage }
  | { kind: "page"; page: AdminPage }
  | { kind: "404" };

/** 한 단계 판정: next.config 이동 → page (Next 처리 순서와 같다) */
export function resolveAdminPath(rawPath: string): Resolution {
  const p = rawPath.split(/[?#]/)[0].replace(/(.)\/$/, "$1");
  for (const row of adminLegacyRedirectRows()) {
    const keys: Array<{ name: string | number }> = [];
    const m = pathToRegexp(row.source, keys).exec(p);
    if (m) {
      let to = row.destination;
      keys.forEach((k, i) => {
        to = to.replace(`:${String(k.name)}`, m[i + 1] ?? "");
      });
      return { kind: "config", to, row };
    }
  }
  const page = adminPages().find((pg) => pg.re.test(p));
  if (!page) return { kind: "404" };
  return page.redirectOnly ? { kind: "pageRedirect", page } : { kind: "page", page };
}

/** 링크 문자열 → 판정 가능한 주소 (못 푸는 조각은 실제 id 모양 값으로). 판정 불가면 null */
export const PLACEHOLDER_ID = "0f0e0d0c-0000-4000-8000-000000000001";
export function checkablePath(value: string): string | null {
  let u = value.split(/[?#]/)[0];
  if (!u.startsWith("/admin")) return null;
  // 끝에 붙은 «X»(쿼리 조립 `${qs ? `?${qs}` : ""}` 등)는 주소 조각이 아니다 — 고정 조각 뒤면 뗀다
  u = u.replace(/([^/])(«X»)+$/, "$1");
  // `/«X»` 조각 하나(연달아 붙은 «X»«X» 포함) = 동적 조각 → id 모양 값
  u = u.replace(/\/(«X»)+(?=\/|$)/g, `/${PLACEHOLDER_ID}`);
  // 조각 안에 섞인 «X»(접두 조립 등)는 판정하지 않고 그 앞까지만 본다
  const cut = u.indexOf(UNKNOWN);
  if (cut >= 0) {
    u = u.slice(0, cut);
    u = u.slice(0, u.lastIndexOf("/"));
  }
  if (u.length > 1 && u.endsWith("/")) u = u.slice(0, -1);
  if (!u.startsWith("/admin")) return null;
  return u;
}
