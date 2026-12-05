/**
 * 요청 예산 PR 단계 검사 (docs/request-budget-ssot.md §4 · 2026-12-06 호출 급증 감사 F8).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  appFileToRoute,
  checkRequestBudgetGate,
  parseBudgetTables,
  usesServerSupabase,
} from "./check-request-budget-gate.mjs";

const table = (entries) => `export const ROUTE_SUPABASE_CALL_BUDGET: Readonly<Record<string, number>> = {
  /** 주석 "/api/in-comment": 99 는 무시 */
${Object.entries(entries)
  .map(([k, v]) => `  "${k}": ${v},`)
  .join("\n")}
};
export const ROUTE_SUPABASE_CALL_UNIT_BUDGET: Readonly<Record<string, { perRequest: number; perUnit: number }>> = {};
`;

const base = table({ "/api/a": 5.0, "/api/b@post": 10.0 });
const doc = "## 7. 등록 이력\n\n- 예전 줄\n";
const run = (over = {}) =>
  checkRequestBudgetGate({
    baseBudgetSrc: base,
    headBudgetSrc: base,
    baseDoc: doc,
    headDoc: doc,
    addedFiles: [],
    usesSupabase: () => true,
    ...over,
  });

describe("요청 예산 PR 단계 검사", () => {
  it("표 읽기 — 주석 속 키는 무시, 메서드 키 포함", () => {
    const m = parseBudgetTables(base);
    expect([...m.entries()]).toEqual([
      ["/api/a", 5],
      ["/api/b@post", 10],
    ]);
  });

  it("지금 저장소의 예산 표를 읽는다(키 200개 이상)", () => {
    const m = parseBudgetTables(readFileSync("lib/perf/request-budget.ts", "utf8"));
    expect(m.size).toBeGreaterThan(200);
    expect(m.get("/api/home/hero-card")).toBeGreaterThan(0);
  });

  it("값을 내리거나 그대로면 통과", () => {
    expect(run({ headBudgetSrc: table({ "/api/a": 4.0, "/api/b@post": 10.0 }) }).ok).toBe(true);
  });

  it("Owner 원문 줄 없이 올리면 실패 (5→13 같은 올림이 그냥 병합되던 결함)", () => {
    const r = run({ headBudgetSrc: table({ "/api/a": 13.0, "/api/b@post": 10.0 }) });
    expect(r.ok).toBe(false);
    expect(r.errors[0]).toContain("/api/a 5 → 13");
  });

  it("같은 PR 이 문서에 키·올림·Owner 원문 줄을 넣으면 통과", () => {
    const r = run({
      headBudgetSrc: table({ "/api/a": 13.0, "/api/b@post": 10.0 }),
      headDoc: `${doc}- 2026-12-06 \`/api/a\` 5.0 → 13.0 (올림 · Owner 「승인, 병합해」 2026-12-06)\n`,
    });
    expect(r.ok).toBe(true);
  });

  it("이미 있던 승인 줄로는 새 올림을 통과시키지 않는다(같은 PR 이 넣은 줄만)", () => {
    const old = `${doc}- \`/api/a\` 올림 Owner 「예전 승인」\n`;
    const r = run({ baseDoc: old, headDoc: old, headBudgetSrc: table({ "/api/a": 9.0, "/api/b@post": 10.0 }) });
    expect(r.ok).toBe(false);
  });

  it("새 라우트가 Supabase 를 부르는데 예산 키가 없으면 실패, 있으면 통과", () => {
    const added = ["app/api/new-thing/[id]/route.ts"];
    expect(run({ addedFiles: added }).ok).toBe(false);
    expect(run({ addedFiles: added, headBudgetSrc: table({ "/api/a": 5, "/api/b@post": 10, "/api/new-thing/[id]@get": 3 }) }).ok).toBe(
      true,
    );
  });

  it("Supabase 를 안 부르는 새 라우트·라우트 아닌 파일은 등록 불필요", () => {
    expect(run({ addedFiles: ["app/api/ping/route.ts"], usesSupabase: () => false }).ok).toBe(true);
    expect(run({ addedFiles: ["lib/x.ts", "app/(main)/x/Comp.tsx"] }).ok).toBe(true);
  });

  it("페이지 경로 — 라우트 그룹 괄호는 빠진다", () => {
    expect(appFileToRoute("app/(main)/post/[id]/page.tsx")).toBe("/post/[id]");
    expect(appFileToRoute("app/api/home/hero-card/route.ts")).toBe("/api/home/hero-card");
  });

  it("가져오기 그래프 — 서버 파일이 Supabase 를 부르면 true, \"use client\" 파일 안의 Supabase 는 따라가지 않음", () => {
    const files = {
      "app/api/x/route.ts": `import { load } from "@/lib/load";\nexport async function GET(){ return load(); }`,
      "lib/load.ts": `import { getSupabaseServer } from "@/lib/chat/supabase-server";\nexport const load = () => getSupabaseServer();`,
      "app/(main)/y/page.tsx": `import Client from "./Client";\nexport default function P(){ return <Client/>; }`,
      "app/(main)/y/Client.tsx": `"use client";\nimport { createClient } from "@supabase/supabase-js";`,
    };
    const read = (p) => {
      if (!(p in files)) throw new Error("none");
      return files[p];
    };
    const exists = (p) => p in files;
    expect(usesServerSupabase("app/api/x/route.ts", process.cwd(), read, exists)).toBe(true);
    expect(usesServerSupabase("app/(main)/y/page.tsx", process.cwd(), read, exists)).toBe(false);
  });

  it("실제 저장소 — 거래 상세 페이지는 서버에서 Supabase 를 부른다", () => {
    expect(usesServerSupabase("app/(main)/post/[id]/page.tsx", process.cwd())).toBe(true);
  });

  /* ---------- 독립 재감사(2026-12-06) 지적 5건 ---------- */
  it("① \"use client\" 페이지·타입만 가져오기는 서버 Supabase 아님", () => {
    const files = {
      "app/(main)/p/page.tsx": `"use client";\nimport { load } from "@/lib/load";`,
      "app/api/t/route.ts": `import type { SupabaseClient } from "@supabase/supabase-js";\nexport async function GET(){ return null; }`,
      "lib/load.ts": `import { getSupabaseServer } from "@/lib/x";`,
    };
    const read = (p) => files[p] ?? (() => { throw new Error("none"); })();
    const exists = (p) => p in files;
    expect(usesServerSupabase("app/(main)/p/page.tsx", process.cwd(), read, exists)).toBe(false);
    expect(usesServerSupabase("app/api/t/route.ts", process.cwd(), read, exists)).toBe(false);
  });

  it("② tsconfig 별칭(@domain/*)을 따라간다", () => {
    const files = {
      "app/api/d/route.ts": `import { db } from "@domain/chat-server/db";`,
      "lib/chat/db.ts": `import { getSupabaseServer } from "./supabase-server";`,
    };
    const read = (p) => files[p] ?? (() => { throw new Error("none"); })();
    const exists = (p) => p in files;
    const aliases = [{ key: "@domain/chat-server/*", target: "lib/chat/*" }, { key: "@/*", target: "*" }];
    expect(usesServerSupabase("app/api/d/route.ts", process.cwd(), read, exists, aliases)).toBe(true);
  });

  it("④ 키 이름 바꿔 올리기·예산 지우기도 올림으로 본다(라우트가 남아 있으면)", () => {
    const renamedUp = run({ headBudgetSrc: table({ "/api/a@get": 9, "/api/b@post": 10 }) });
    expect(renamedUp.ok).toBe(false);
    const renamedDown = run({ headBudgetSrc: table({ "/api/a@get": 4, "/api/a@post": 5, "/api/b@post": 10 }) });
    expect(renamedDown.ok).toBe(true);
    const removed = run({ headBudgetSrc: table({ "/api/b@post": 10 }) });
    expect(removed.ok).toBe(false);
    const removedWithRoute = run({ headBudgetSrc: table({ "/api/b@post": 10 }), routeExists: (r) => r !== "/api/a" });
    expect(removedWithRoute.ok).toBe(true);
  });

  it("⑤ 승인 줄의 키는 정확히 같아야 한다(다른 경로 앞부분으로 통과 금지)", () => {
    const r = run({
      headBudgetSrc: table({ "/api/a": 13.0, "/api/b@post": 10.0 }),
      headDoc: `${doc}- \`/api/a/extra\` 5.0 → 13.0 (올림 · Owner 「승인」 2026-12-06)\n`,
    });
    expect(r.ok).toBe(false);
  });
});

