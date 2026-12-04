/**
 * 어드민 API 오류 원문 응답 래칫 — 어드민 재감사 v2 §4-9 (Owner 「전체 승인」 2026-12-04 · 증거 감사 D11 130곳).
 *
 * 어드민 route 응답 본문에 오류 원문(`error.message`·`String(e)`·DB 오류 객체·`.details`·`.hint`)이 들어가면 실패한다.
 * 원문은 서버 로그로만 남기고 응답은 `adminErrorResponse(code, status, cause)`(코드 + 문구 키)로 보낸다.
 *
 * 검사 두 가지 (타입 검사기로 추적):
 *  1. 직접 — `app/api/admin/**\/route.ts` 와 `lib/admin/**` 의 `NextResponse.json`·`Response.json`·`jsonError` 객체 값이
 *     원문을 만든다 (지역 변수 대입·배열 push 까지 따라감).
 *  2. lib 결과 경유 — 응답 값 `x.error`·`x.message`·`x.detail`·`x.hint` 의 `x` 가 프로젝트 함수 결과면, 그 함수가 돌려주는
 *     객체의 같은 칸이 원문인지 본다 (함수 안 `return other()` 3단계까지).
 *
 * 목표 = 0. 예외는 아래 `EXEMPT` 에 근거와 함께만 둔다.
 */
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

/**
 * 예외 — 파일 단위. 통화·푸시 경로(AGENTS.md 통화 변경 규정: 단독 PR·Owner 승인 필요)와 구조 정리 단계에서 삭제되는 route.
 * 삭제 대상 route 는 파일이 없어지면 자동으로 검사에서 빠진다(이 표의 줄은 병합 뒤 지운다).
 */
const EXEMPT: Readonly<Record<string, string>> = {
  "app/api/admin/notification-sound-ssot/route.ts": "통화 수신음 매핑을 함께 저장 — 통화 변경 규정(단독 PR·Owner 승인) 대상",
  "app/api/admin/push/test/route.ts": "푸시 발송 시험 — 오류 원문이 lib/notifications/core 푸시 파이프라인 결과, 통화·푸시 규정 대상",
  "app/api/admin/messenger-call-sounds/route.ts": "통화 파일 + 구조 정리 단계 삭제 대상",
  "app/api/admin/delivery-ads/[campaignId]/performance/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/platform-popup-campaigns/[campaignId]/copy/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/platform-popup-requests/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/platform-popup-requests/[requestId]/actions/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/promoted-items/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/service-categories/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/support/guidance/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/ad-products/[id]/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/delivery-ads/[campaignId]/actions/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/delivery-ads/[campaignId]/extend/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
  "app/api/admin/store-orders/[orderId]/mark-paid/route.ts": "구조 정리 단계 삭제 대상 (호출처 0)",
};

function walk(dir: string, pick: (rel: string) => boolean, out: string[] = []): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const name of fs.readdirSync(abs)) {
    const rel = `${dir}/${name}`;
    const st = fs.statSync(path.join(ROOT, rel));
    if (st.isDirectory()) {
      if (name !== "__tests__") walk(rel, pick, out);
    } else if (pick(rel)) out.push(rel);
  }
  return out;
}

const RESPONSE_CALL = /^(?:NextResponse\.json|Response\.json|jsonError|jsonErrorWithRequest)$/;
const PASS_PROPS = new Set(["error", "message", "detail", "hint", "details", "body"]);
/** 오류 값 이름 (`error`·`err`·`e`·`loadErr`·`res.error` …) — 타입이 넓어도 `.message` 를 원문으로 본다. */
const ERRORISH_NAME = /(?:^|\.)(?:e|ex|err|error|caught|cause|\w*Err|\w*Error)\??$/;
const STRING_METHODS = new Set(["slice", "trim", "toString", "substring", "substr", "replace", "toLowerCase", "toUpperCase", "concat"]);

export type ErrorLeakHit = { at: string; prop: string; why: string };

export function scanAdminApiErrorLeaks(): ErrorLeakHit[] {
  const routeFiles = walk("app/api/admin", (r) => r.endsWith("/route.ts"));
  const libFiles = walk("lib/admin", (r) => /\.tsx?$/.test(r) && !/\.test\.tsx?$/.test(r)).filter((r) =>
    /\bNextResponse\b|\bResponse\.json\b|\bjsonError\b/.test(fs.readFileSync(path.join(ROOT, r), "utf8"))
  );
  const targets = [...routeFiles, ...libFiles].filter((r) => !EXEMPT[r]);
  const cfg = ts.readConfigFile(path.join(ROOT, "tsconfig.base.json"), ts.sys.readFile).config;
  const parsed = ts.parseJsonConfigFileContent(cfg, ts.sys, ROOT);
  const program = ts.createProgram(
    targets.map((r) => path.join(ROOT, r)),
    { ...parsed.options, noEmit: true, incremental: false }
  );
  const checker = program.getTypeChecker();
  const rel = (n: ts.Node) => path.relative(ROOT, n.getSourceFile().fileName);
  const line = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const inProject = (d: ts.Node) => {
    const f = d.getSourceFile().fileName;
    return f.startsWith(ROOT) && !f.includes("node_modules") && !f.endsWith(".d.ts");
  };

  function symbolOf(e: ts.Node): ts.Symbol | undefined {
    let s = checker.getSymbolAtLocation(e);
    if (s && s.flags & ts.SymbolFlags.Alias) {
      try {
        s = checker.getAliasedSymbol(s);
      } catch {
        /* ignore */
      }
    }
    return s;
  }

  /** Error·PostgrestError·AuthError 같은 오류 객체 타입인가 (문자열 아님 + message 와 name/code 를 가짐). */
  function isErrorObjectType(t: ts.Type): boolean {
    if (t.flags & ts.TypeFlags.StringLike) return false;
    if (t.isUnion()) return t.types.some((x) => isErrorObjectType(x));
    // `{ ok:false, code, message }` 같은 결과 객체는 오류 객체가 아니다 (코드·문구 키를 싣는 계약)
    if (t.getProperty("ok")) return false;
    return Boolean(t.getProperty("message") && (t.getProperty("name") || t.getProperty("code")));
  }
  const isAnyLike = (t: ts.Type) => Boolean(t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown));

  function enclosingFunction(n: ts.Node): ts.Node | undefined {
    let p = n.parent;
    while (p && !ts.isFunctionLike(p) && !ts.isSourceFile(p)) p = p.parent;
    return p;
  }

  const seen = new Set<ts.Node>();
  /** 값 식이 오류 원문(문자열)을 만들어 내는가. 이유 문자열 또는 null. */
  function yieldsRaw(e: ts.Expression, depth = 0): string | null {
    if (depth > 6) return null;
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isAwaitExpression(e) || ts.isTypeAssertionExpression(e) || ts.isSatisfiesExpression(e)) {
      e = e.expression;
    }
    if (ts.isConditionalExpression(e)) return yieldsRaw(e.whenTrue, depth + 1) ?? yieldsRaw(e.whenFalse, depth + 1);
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === ts.SyntaxKind.QuestionQuestionToken || k === ts.SyntaxKind.BarBarToken || k === ts.SyntaxKind.PlusToken) {
        return yieldsRaw(e.left, depth + 1) ?? yieldsRaw(e.right, depth + 1);
      }
      if (k === ts.SyntaxKind.AmpersandAmpersandToken) return yieldsRaw(e.right, depth + 1);
      return null;
    }
    if (ts.isTemplateExpression(e)) {
      for (const sp of e.templateSpans) {
        const r = yieldsRaw(sp.expression, depth + 1);
        if (r) return r;
      }
      return null;
    }
    if (ts.isArrayLiteralExpression(e)) {
      for (const el of e.elements) {
        const r = ts.isSpreadElement(el) ? null : yieldsRaw(el, depth + 1);
        if (r) return r;
      }
      return null;
    }
    if (ts.isObjectLiteralExpression(e)) {
      for (const p of e.properties) {
        if (ts.isPropertyAssignment(p)) {
          const r = yieldsRaw(p.initializer, depth + 1);
          if (r) return r;
        }
      }
      return null;
    }
    if (ts.isPropertyAccessExpression(e)) {
      const name = e.name.text;
      if (name === "message" || name === "details" || name === "hint") {
        const rt = checker.getTypeAtLocation(e.expression);
        const recv = e.expression.getText();
        if (isErrorObjectType(rt) || isAnyLike(rt) || ERRORISH_NAME.test(recv)) return `${e.getText().slice(0, 60)}`;
      }
      return null;
    }
    if (ts.isCallExpression(e)) {
      const callee = e.expression;
      if (ts.isIdentifier(callee) && (callee.text === "String" || callee.text === "internalErrorLogMessage")) {
        const a = e.arguments[0];
        if (!a) return null;
        if (callee.text === "internalErrorLogMessage") return e.getText().slice(0, 60);
        const at = checker.getTypeAtLocation(a);
        if (isErrorObjectType(at)) return e.getText().slice(0, 60);
        return yieldsRaw(a, depth + 1);
      }
      if (ts.isPropertyAccessExpression(callee) && callee.expression.getText() === "JSON" && callee.name.text === "stringify") {
        const a = e.arguments[0];
        if (a && (isErrorObjectType(checker.getTypeAtLocation(a)) || yieldsRaw(a, depth + 1))) return e.getText().slice(0, 60);
        return null;
      }
      if (ts.isPropertyAccessExpression(callee) && STRING_METHODS.has(callee.name.text)) {
        return yieldsRaw(callee.expression, depth + 1);
      }
      return null;
    }
    if (ts.isIdentifier(e)) {
      const t = checker.getTypeAtLocation(e);
      const s =
        e.parent && ts.isShorthandPropertyAssignment(e.parent) && e.parent.name === e
          ? checker.getShorthandAssignmentValueSymbol(e.parent)
          : symbolOf(e);
      const decl = s?.valueDeclaration ?? s?.declarations?.[0];
      if (!decl || !inProject(decl)) return null;
      if (ts.isParameter(decl) && decl.parent && ts.isCatchClause(decl.parent)) return `catch ${e.text}`;
      if (ts.isVariableDeclaration(decl) && decl.parent && ts.isCatchClause(decl.parent)) return `catch ${e.text}`;
      if (isErrorObjectType(t)) return `오류 객체 ${e.text}`;
      if (seen.has(decl)) return null;
      seen.add(decl);
      try {
        if (ts.isVariableDeclaration(decl) && decl.initializer && ts.isIdentifier(decl.name)) {
          const r = yieldsRaw(decl.initializer, depth + 1);
          if (r) return `${e.text} = ${r}`;
        }
        // 뒤 대입 · 배열 push
        const scope = enclosingFunction(decl);
        if (scope) {
          let hit: string | null = null;
          const visit = (n: ts.Node) => {
            if (hit) return;
            if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && symbolOf(n.left) === s) {
              const r = yieldsRaw(n.right, depth + 1);
              if (r) hit = `${e.text} = ${r}`;
            }
            if (
              ts.isCallExpression(n) &&
              ts.isPropertyAccessExpression(n.expression) &&
              n.expression.name.text === "push" &&
              ts.isIdentifier(n.expression.expression) &&
              symbolOf(n.expression.expression) === s
            ) {
              for (const a of n.arguments) {
                const r = yieldsRaw(a, depth + 1);
                if (r) hit = `${e.text}.push(${r})`;
              }
            }
            ts.forEachChild(n, visit);
          };
          visit(scope);
          if (hit) return hit;
        }
      } finally {
        seen.delete(decl);
      }
      return null;
    }
    return null;
  }

  function bodyOf(d: ts.Declaration | undefined): ts.SignatureDeclaration | null {
    if (!d) return null;
    if (ts.isFunctionDeclaration(d) || ts.isArrowFunction(d) || ts.isFunctionExpression(d) || ts.isMethodDeclaration(d)) return d;
    if (ts.isVariableDeclaration(d) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer))) {
      return d.initializer;
    }
    return null;
  }

  function calleeBody(call: ts.CallExpression): ts.SignatureDeclaration | null {
    const target = ts.isPropertyAccessExpression(call.expression) ? call.expression.name : call.expression;
    const s = symbolOf(target);
    const d = s?.declarations?.[0];
    return d && inProject(d) ? bodyOf(d) : null;
  }

  /** 함수가 돌려주는 객체의 prop 칸이 원문인가 (return other() 3단계까지). */
  const fnMemo = new Map<string, string | null>();
  function fnLeaks(fn: ts.SignatureDeclaration, prop: string, depth: number): string | null {
    const key = `${fn.getSourceFile().fileName}:${fn.pos}:${prop}`;
    if (fnMemo.has(key)) return fnMemo.get(key) ?? null;
    fnMemo.set(key, null);
    let hit: string | null = null;
    const checkReturned = (expr: ts.Expression) => {
      let x = expr;
      while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isAwaitExpression(x) || ts.isSatisfiesExpression(x)) x = x.expression;
      if (ts.isObjectLiteralExpression(x)) {
        for (const p of x.properties) {
          const name = p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null;
          if (name !== prop) continue;
          const v = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : null;
          if (!v) continue;
          const r = yieldsRaw(v);
          if (r) {
            hit = `${rel(p)}:${line(p)} ${r}`;
            return;
          }
        }
      } else if (ts.isConditionalExpression(x)) {
        checkReturned(x.whenTrue);
        if (!hit) checkReturned(x.whenFalse);
      } else if (ts.isCallExpression(x) && depth < 3) {
        const b = calleeBody(x);
        if (b) hit = fnLeaks(b, prop, depth + 1);
      }
    };
    const visit = (n: ts.Node) => {
      if (hit) return;
      if (n !== fn && ts.isFunctionLike(n)) return; // 안쪽 함수의 return 은 제외
      if (ts.isReturnStatement(n) && n.expression) checkReturned(n.expression);
      ts.forEachChild(n, visit);
    };
    const body = (fn as ts.FunctionLikeDeclaration).body;
    if (body && !ts.isBlock(body)) checkReturned(body as ts.Expression);
    else if (body) ts.forEachChild(body, visit);
    fnMemo.set(key, hit);
    return hit;
  }

  /** 응답 값 안의 `x.prop`(x = 프로젝트 함수 결과) 경유 원문. */
  function viaLib(v: ts.Expression): string | null {
    let found: string | null = null;
    const visit = (n: ts.Node) => {
      if (found) return;
      // 함수 호출 인자는 거른 값으로 본다 (`feeReliefPublicError(res.error)` · `adsClientSafeErrorCode(...)`) — `String(x)` 만 예외
      if (ts.isCallExpression(n) && !(ts.isIdentifier(n.expression) && n.expression.text === "String")) return;
      if (ts.isPropertyAccessExpression(n) && PASS_PROPS.has(n.name.text)) {
        const base: ts.Expression = n.expression;
        if (ts.isIdentifier(base)) {
          const s = symbolOf(base);
          const d = s?.declarations?.[0];
          let init: ts.Expression | undefined;
          if (d && ts.isVariableDeclaration(d)) init = d.initializer;
          while (init && (ts.isAwaitExpression(init) || ts.isParenthesizedExpression(init) || ts.isAsExpression(init))) init = init.expression;
          if (init && ts.isCallExpression(init)) {
            const b = calleeBody(init);
            if (b) {
              const r = fnLeaks(b, n.name.text, 0);
              if (r) found = `${n.getText()} ← ${r}`;
            }
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(v);
    return found;
  }

  const hits: ErrorLeakHit[] = [];
  for (const r of targets) {
    const sf = program.getSourceFile(path.join(ROOT, r));
    if (!sf) continue;
    const visitObject = (obj: ts.ObjectLiteralExpression, at: ts.Node) => {
      for (const p of obj.properties) {
        if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) continue;
        const prop = p.name.getText();
        if (prop === "ok" || prop === "status") continue;
        const v = ts.isPropertyAssignment(p) ? p.initializer : p.name;
        const why = yieldsRaw(v) ?? viaLib(v);
        if (why) hits.push({ at: `${r}:${line(at)}`, prop, why: why.replace(/\s+/g, " ") });
      }
    };
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n) && RESPONSE_CALL.test(n.expression.getText())) {
        const a = n.arguments[0];
        if (a && ts.isObjectLiteralExpression(a)) visitObject(a, n);
        else if (a) {
          // `NextResponse.json(res.body, …)` — lib 가 만든 응답 본문 통째
          const why = yieldsRaw(a) ?? viaLib(a);
          if (why) hits.push({ at: `${r}:${line(n)}`, prop: "(body)", why: why.replace(/\s+/g, " ") });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return hits;
}

describe("어드민 API 오류 원문 응답 래칫 (재감사 v2 §4-9)", () => {
  it("어드민 route 응답 본문에 오류 원문이 0곳", () => {
    const hits = scanAdminApiErrorLeaks();
    if (hits.length > 0) {
      console.error(hits.map((h) => `${h.at} [${h.prop}] ${h.why}`).join("\n"));
    }
    expect(hits.map((h) => `${h.at} [${h.prop}] ${h.why}`)).toEqual([]);
  }, 120_000);

  it("예외 표는 근거가 있는 파일만", () => {
    for (const [file, why] of Object.entries(EXEMPT)) {
      expect(why.length, file).toBeGreaterThan(5);
    }
  });
});
