import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

/**
 * 재감사 v2 정리 (2026-12-04) — scripts/qa 가 지워진 어드민 API·지워진 함수를 부르지 않게 막는다.
 * 예전에는 route 를 지워도 QA 스크립트가 그대로 남아 실행하면 404 로 깨졌다.
 */
const ROOT = path.resolve(__dirname, "../../..");
const QA_DIR = path.join(ROOT, "scripts/qa");
const API_ADMIN = path.join(ROOT, "app/api/admin");

function qaFiles(): string[] {
  return readdirSync(QA_DIR)
    .filter((f) => /\.(mjs|js|ts|cjs)$/.test(f))
    .map((f) => path.join(QA_DIR, f))
    .filter((f) => statSync(f).isFile());
}

/** `/api/admin/a/b/...` 가 app/api/admin 아래 실제 route 로 풀리는지 — 동적 폴더([x])는 아무 조각과 맞는다. */
function adminApiExists(segments: string[], requireRoute = true): boolean {
  let dirs = [API_ADMIN];
  for (const seg of segments) {
    const next: string[] = [];
    for (const d of dirs) {
      const exact = path.join(d, seg);
      if (existsSync(exact) && statSync(exact).isDirectory()) next.push(exact);
      for (const child of readdirSync(d)) {
        if (/^\[.+\]$/.test(child) && statSync(path.join(d, child)).isDirectory()) next.push(path.join(d, child));
      }
    }
    if (next.length === 0) return false;
    dirs = next;
  }
  return !requireRoute || dirs.some((d) => existsSync(path.join(d, "route.ts")));
}

describe("scripts/qa — 지워진 어드민 API·함수 호출 없음", () => {
  it("문자열로 부르는 /api/admin/... 주소는 모두 실제 route 가 있다", () => {
    const missing: string[] = [];
    for (const file of qaFiles()) {
      const src = readFileSync(file, "utf8");
      // 주석 줄(설명용 옛 주소)은 제외
      const code = src
        .split("\n")
        .filter((l) => !/^\s*(\/\/|\*)/.test(l))
        .join("\n");
      for (const m of code.matchAll(/["'`](?:\$\{[^}]+\})?\/api\/admin\/([A-Za-z0-9_\-/]+)/g)) {
        const at = m.index ?? 0;
        // 응답 주소 거르기(`u.includes("/api/admin/gift")`)는 호출이 아니다
        if (/(?:includes|startsWith|endsWith|indexOf|match)\(\s*$/.test(code.slice(Math.max(0, at - 20), at))) continue;
        const raw = m[1].replace(/\/+$/, "");
        const segments = raw.split("/").filter(Boolean);
        const rest = code.slice(at + m[0].length);
        // `${id}` 앞에서 끊긴 주소(`/api/admin/x/${id}/y`)는 앞 조각 폴더가 있는지만 본다
        const endsAtTemplate = rest.startsWith("${") || rest.startsWith("/${");
        const ok = endsAtTemplate ? adminApiExists(segments, false) : adminApiExists(segments);
        if (!ok) missing.push(`${path.relative(ROOT, file)} → /api/admin/${raw}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it("지워진 adjustUserPoints 를 import 하지 않는다 (지급·회수는 scripts/lib/qa-admin-adjust-points.mjs 하나)", () => {
    const offenders = qaFiles().filter((f) =>
      /\{\s*adjustUserPoints\s*\}\s*=\s*await import\(|import\s*\{[^}]*\badjustUserPoints\b[^}]*\}\s*from/.test(
        readFileSync(f, "utf8")
      )
    );
    expect(offenders.map((f) => path.relative(ROOT, f))).toEqual([]);
  });
});
