/**
 * 어드민 재감사 v2 §1-9 — public 스키마는 기본 권한으로 새 표에 service_role 전부(arwdDxtm)를 준다.
 * 그래서 「grant select, insert … to service_role」 만으로는 권한이 좁아지지 않는다(운영 support_appeal_decisions = arwdDxtm 실측).
 * 감사 마이그레이션(20271203*·20271204*)에서 public 표에 service_role 을 all 보다 좁게 grant 하면,
 * 같은 범위 마이그레이션 안에 그 표의 service_role revoke 가 반드시 있어야 한다.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "supabase", "migrations");
const RANGE = /^2027120[34]\d+_.*\.sql$/;

function stripComments(sql: string): string {
  return sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
}

function narrowServiceRoleGrants(sql: string): string[] {
  const out: string[] = [];
  const re = /grant\s+([a-z,\s]+?)\s+on\s+(?:table\s+)?(public\.[a-z0-9_]+|(?!function|schema|sequence|all)[a-z0-9_]+)\s+to\s+([a-z_,\s]+?)\s*;/gi;
  for (const m of stripComments(sql).matchAll(re)) {
    const privs = m[1]!.toLowerCase().replace(/\s+/g, "");
    const roles = m[3]!.toLowerCase();
    if (!/\bservice_role\b/.test(roles)) continue;
    if (privs === "all" || privs === "allprivileges") continue;
    const t = m[2]!.toLowerCase().replace(/^public\./, "");
    out.push(t);
  }
  return out;
}

function serviceRoleRevokedTables(sql: string): Set<string> {
  const out = new Set<string>();
  const re = /revoke\s+[a-z,\s]+?\s+on\s+(?:table\s+)?(?:public\.)?([a-z0-9_]+)\s+from\s+([a-z_,\s]+?)\s*;/gi;
  for (const m of stripComments(sql).matchAll(re)) if (/\bservice_role\b/i.test(m[2]!)) out.add(m[1]!.toLowerCase());
  return out;
}

describe("감사 마이그레이션 service_role 표 권한 (§1-9)", () => {
  const files = readdirSync(DIR).filter((f) => RANGE.test(f)).sort();
  const all = files.map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");

  it("검사 규칙이 실제 사례를 잡는다(support_appeal_decisions 좁은 grant)", () => {
    expect(narrowServiceRoleGrants(all)).toContain("support_appeal_decisions");
    expect(narrowServiceRoleGrants("grant select on schema x to service_role; grant all on public.t to service_role;")).toEqual([]);
  });

  it("public 표에 service_role 을 좁게 grant 하면 같은 범위에 service_role revoke 가 있다", () => {
    const revoked = serviceRoleRevokedTables(all);
    const missing = [...new Set(narrowServiceRoleGrants(all))].filter((t) => !revoked.has(t));
    expect(missing).toEqual([]);
  });
});
