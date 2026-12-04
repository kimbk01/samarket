/**
 * 재감사 v2 §4-10 — 클라이언트 번들에 Node 내장 모듈이 들어가지 않는다.
 *
 * `"use client"` 파일에서 값 import(타입 전용 제외)를 끝까지 따라가, 닿는 파일 중 하나라도 `node:*` 나
 * Node 내장 모듈(crypto·fs·path 등)을 import 하면 실패한다.
 * 2026-12-04 재현: `/admin/trade`(TradeDashboardPage → domain-reset-entry → data-reset/types → node:crypto)와
 * `/admin/app/legal/create`·`[id]/edit`(AdminAppLegalDocumentForm → app-legal-document-edit-policy → node:crypto)
 * 청크에 crypto-browserify 폴리필(gzip 약 130KB)이 실렸다.
 * 해시가 필요한 코드는 `.server.ts` 로 나누고, 클라이언트가 쓰는 순수 판정만 따로 둔다.
 */
import fs from "node:fs";
import path from "node:path";
import { builtinModules } from "node:module";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SCAN_DIRS = ["app", "components", "lib", "hooks", "contexts", "stores", "services"];
const NODE_BUILTINS = new Set(builtinModules.filter((m) => !m.startsWith("_")));

function listSources(dir: string, out: string[] = []): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const name of fs.readdirSync(abs)) {
    if (name === "node_modules" || name === "__tests__" || name.startsWith(".")) continue;
    const rel = `${dir}/${name}`;
    const st = fs.statSync(path.join(ROOT, rel));
    if (st.isDirectory()) listSources(rel, out);
    else if (/\.(tsx?|mjs|js)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith(".d.ts")) out.push(rel);
  }
  return out;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** 값 import 지정자 (타입 전용 import·export 제외, 동적 import 포함). */
function valueImportSpecs(src: string): string[] {
  const code = stripComments(src);
  const specs: string[] = [];
  for (const m of code.matchAll(/(?:^|[;\n])\s*(import|export)\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/g)) {
    const clause = m[2].trim();
    if (/^type\b/.test(clause)) continue;
    const named = clause.match(/^\{([\s\S]*)\}$/);
    if (named) {
      const parts = named[1].split(",").map((p) => p.trim()).filter(Boolean);
      if (parts.length > 0 && parts.every((p) => /^type\s/.test(p))) continue;
    }
    specs.push(m[3]);
  }
  for (const m of code.matchAll(/(?:^|[;\n])\s*import\s+["']([^"']+)["']/g)) specs.push(m[1]);
  for (const m of code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) specs.push(m[1]);
  return specs;
}

function resolveLocal(spec: string, from: string): string | null {
  let p: string;
  if (spec.startsWith("@/")) p = spec.slice(2);
  else if (spec.startsWith(".")) p = path.join(path.dirname(from), spec);
  else return null;
  for (const ext of ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx", "/index.js"]) {
    const f = p + ext;
    const abs = path.join(ROOT, f);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return f;
  }
  return null;
}

function isNodeBuiltin(spec: string): boolean {
  if (spec.startsWith("node:")) return true;
  return NODE_BUILTINS.has(spec.split("/")[0]);
}

function isClientEntry(src: string): boolean {
  return /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*["']use client["']/.test(src);
}

/** 클라이언트 그래프에서 Node 내장 모듈을 import 하는 파일 → 그 경로 (entry → … → file: spec). */
function findClientNodeBuiltinImports(): string[] {
  const files = SCAN_DIRS.flatMap((d) => listSources(d));
  const cache = new Map<string, { local: string[]; builtin: string[] }>();
  const info = (f: string) => {
    let hit = cache.get(f);
    if (!hit) {
      const specs = valueImportSpecs(fs.readFileSync(path.join(ROOT, f), "utf8"));
      hit = {
        builtin: specs.filter(isNodeBuiltin),
        local: specs.map((s) => resolveLocal(s, f)).filter((x): x is string => Boolean(x)),
      };
      cache.set(f, hit);
    }
    return hit;
  };
  const reported = new Map<string, string>();
  const visited = new Set<string>();
  for (const entry of files) {
    if (!isClientEntry(fs.readFileSync(path.join(ROOT, entry), "utf8"))) continue;
    const stack: Array<{ f: string; trail: string[] }> = [{ f: entry, trail: [entry] }];
    while (stack.length) {
      const { f, trail } = stack.pop()!;
      if (visited.has(f)) continue;
      visited.add(f);
      const i = info(f);
      for (const b of i.builtin) {
        const key = `${f}: ${b}`;
        if (!reported.has(key)) reported.set(key, `${trail.join(" → ")}: ${b}`);
      }
      for (const d of i.local) if (!visited.has(d)) stack.push({ f: d, trail: [...trail, d] });
    }
  }
  return [...reported.values()].sort();
}

describe("§4-10 클라이언트 그래프 — Node 내장 모듈 import 0", () => {
  it("\"use client\" 파일이 닿는 모듈 중 node:* · Node 내장 모듈을 import 하는 곳이 없다", () => {
    expect(findClientNodeBuiltinImports()).toEqual([]);
  });
});
