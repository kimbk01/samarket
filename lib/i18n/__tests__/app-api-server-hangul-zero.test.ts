/**
 * 재감사 v2 §6-12 — `app/api/**` 서버 문구는 요청 언어 키(`translateBy`)로만 만든다.
 * 기준선(줄이기만)이 아니라 0 고정: 한국어 문자열 리터럴이 하나라도 생기면 실패한다.
 * 세는 방식은 `check:i18n-quality` 의 `countAdminHangulLiterals` 와 같다(주석·console·throw 줄 제외).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { countAdminHangulLiterals } from "@/lib/i18n/quality/i18n-quality-rules";

const ROOT = process.cwd();

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name);
    if (statSync(abs).isDirectory()) {
      if (name === "__tests__") continue;
      walk(abs, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(abs);
    }
  }
}

describe("app/api 서버 한국어 문자열 0 (§6-12)", () => {
  it("app/api/** 에 한국어 문자열 리터럴이 없다", () => {
    const files: string[] = [];
    walk(path.join(ROOT, "app/api"), files);
    const hits = files
      .map((abs) => ({ rel: path.relative(ROOT, abs), n: countAdminHangulLiterals(readFileSync(abs, "utf8")) }))
      .filter((x) => x.n > 0)
      .map((x) => `${x.rel}: ${x.n}`);
    expect(hits, `서버 한국어 문자열 — translateBy(요청 언어, 키) 로 바꾼다\n${hits.join("\n")}`).toEqual([]);
  });
});
