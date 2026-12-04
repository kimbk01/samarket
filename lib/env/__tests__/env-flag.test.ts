/**
 * 어드민 재감사 v2 §2-8 — 환경변수 켜기 판정 단일 정의 `isEnvFlagOn` + 직접 비교 금지 정적 검사.
 * 2026-12-04: `ADMIN_NOTIFICATION_ARCHIVE_ENABLED === "1"` 만 trim 이 없어 값 끝 줄바꿈이면 조용히 꺼질 수 있었다.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { isEnvFlagOn } from "@/lib/env/env-flag";

const ROOT = join(__dirname, "..", "..", "..");

describe("isEnvFlagOn", () => {
  it("앞뒤 공백·줄바꿈을 지우고 \"1\" 또는 \"true\" 만 켜짐", () => {
    const env = (v: string | undefined) => ({ X: v }) as unknown as NodeJS.ProcessEnv;
    expect(isEnvFlagOn("X", env("1"))).toBe(true);
    expect(isEnvFlagOn("X", env(" 1\n"))).toBe(true);
    expect(isEnvFlagOn("X", env("true"))).toBe(true);
    expect(isEnvFlagOn("X", env(" TRUE "))).toBe(true);
    for (const v of [undefined, "", "0", "false", "yes", "on", "11", "1 1"]) {
      expect(isEnvFlagOn("X", env(v))).toBe(false);
    }
  });
});

/** 어드민·cron 경로 — 켜기 판정 직접 비교(`process.env.X === "1"` · `env.X?.trim() === "1"` 등)가 없어야 한다 */
const SCOPES = [
  "app/api/admin",
  "app/api/cron",
  "app/admin",
  "lib/admin",
  "components/admin",
  "lib/data-retention",
  "lib/points",
  "lib/app-releases",
  "lib/stores/store-product-images-orphan-gc.ts",
];
/**
 * `NEXT_PUBLIC_*` 는 브라우저 묶음에 글자 그대로 박히려면 `process.env.NEXT_PUBLIC_X` 직접 접근이어야 해서 대상이 아니다.
 * 푸시 경로는 §9 통화·푸시 단독 PR 에서 다룬다 (lib/push 와 같은 판정을 보여야 하는 어드민 푸시 시험 화면 포함) */
const EXEMPT = [/^app\/api\/admin\/push\//];
const DIRECT = /\benv\.(?!NODE_ENV\b|NEXT_PUBLIC_)[A-Z][A-Z0-9_]*(?:\?\.trim\(\))?(?:\?\.toLowerCase\(\))?\s*[!=]==?\s*["'`](?:1|0|true|false)["'`]/;

function walk(dir: string, out: string[] = []): string[] {
  let names: string[];
  try {
    if (statSync(dir).isFile()) return [dir];
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) {
      if (n === "__tests__" || n === "node_modules") continue;
      walk(p, out);
    } else if (/\.(ts|tsx)$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}

describe("켜기 판정 직접 비교 금지 (어드민·cron)", () => {
  it("범위 안 파일에 직접 비교가 0곳 (lib/env/env-flag.ts 의 isEnvFlagOn 을 쓴다)", () => {
    const hits: string[] = [];
    for (const scope of SCOPES) {
      for (const file of walk(join(ROOT, scope))) {
        const rel = relative(ROOT, file).replace(/\\/g, "/");
        if (EXEMPT.some((re) => re.test(rel))) continue;
        readFileSync(file, "utf8")
          .split("\n")
          .forEach((line, i) => {
            if (DIRECT.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
          });
      }
    }
    expect(hits).toEqual([]);
  });

  it("eslint 가 새 직접 비교를 막는다 (cron 경로 · push 경로는 예외)", async () => {
    const { ESLint } = await import("eslint");
    const eslint = new ESLint({ cwd: ROOT });
    const code = 'export function f() {\n  return process.env.SOME_FLAG_ENABLED === "1";\n}\n';
    const [cron] = await eslint.lintText(code, { filePath: join(ROOT, "app/api/cron/x-flag-probe/route.ts") });
    expect(cron!.messages.some((m) => m.ruleId === "no-restricted-syntax")).toBe(true);
    const trimmed = 'export function f(env: NodeJS.ProcessEnv) {\n  return env.SOME_FLAG_ENABLED?.trim() === "1";\n}\n';
    const [lib] = await eslint.lintText(trimmed, { filePath: join(ROOT, "lib/admin/x-flag-probe.ts") });
    expect(lib!.messages.some((m) => m.ruleId === "no-restricted-syntax")).toBe(true);
    const [push] = await eslint.lintText(code, { filePath: join(ROOT, "lib/push/x-flag-probe.ts") });
    expect(push!.messages.some((m) => m.ruleId === "no-restricted-syntax")).toBe(false);
    const nodeEnv = 'export const dev = process.env.NODE_ENV === "development";\n';
    const [ne] = await eslint.lintText(nodeEnv, { filePath: join(ROOT, "app/api/cron/x-flag-probe/route.ts") });
    expect(ne!.messages.some((m) => m.ruleId === "no-restricted-syntax")).toBe(false);
  }, 120_000);
});
