/**
 * 어드민 재감사 v2 §2-7 — insert 만 하는 `*_events`·`*_logs` 기록 표는 보관 정책(대상)이나 제외 목록 중 한쪽에 반드시 있다.
 * 2026-12-04: launch_intro_events(하루 약 105행)·phone_otp_delivery_events(회원 id 포함)·chat_event_logs(90일 넘은 826행)가
 * 어디에도 없어 계속 쌓이기만 했다.
 *
 * 표 찾기: 앱 코드(app·lib·components)의 `.from("…_events|…_logs")` + 저장소 마이그레이션 재생 결과(지운 표 제외 · prod-schema-drift).
 * 「insert 만」 판정: 앱 코드에서 그 표에 `.update(`·`.delete(`·`.upsert(` 를 부르지 않고, 마이그레이션에 `update <표>`·`delete from <표>` 가 없음.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DATA_RETENTION_EXCLUDED_TABLES, DATA_RETENTION_TARGETS } from "@/lib/data-retention/retention-policy";
import { buildManifest } from "../../../scripts/prod-schema-drift/lib.mjs";

const ROOT = process.cwd();
const RECORD_TABLE = /^[a-z0-9_]+_(?:events|logs)$/;

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules" || n === "__tests__" || n.startsWith(".")) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n) && !/\.test\./.test(n)) out.push(p);
  }
  return out;
}

function recordTables(): { insertOnly: string[]; mutated: string[] } {
  const code = ["app", "lib", "components"].flatMap((d) => walk(join(ROOT, d))).map((f) => readFileSync(f, "utf8"));
  const migDir = join(ROOT, "supabase", "migrations");
  const migrations = readdirSync(migDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(migDir, name), "utf8") }));
  const sql = migrations.map((m) => m.sql).join("\n");
  const tables = new Set<string>();
  const mutated = new Set<string>();
  const fromRe = /\.from\(\s*["'`]([a-z0-9_]+)["'`]\s*\)/g;
  for (const text of code) {
    for (const m of text.matchAll(fromRe)) {
      const t = m[1]!;
      if (!RECORD_TABLE.test(t)) continue;
      tables.add(t);
      // 같은 사슬(다음 문장 끝까지)에 쓰기 동사가 있으면 insert 만 하는 표가 아니다
      const chain = text.slice(m.index!, m.index! + 600).split(/;\s*\n/)[0]!;
      if (/\.(update|delete|upsert)\(/.test(chain)) mutated.add(t);
    }
  }
  for (const t of Object.keys(buildManifest(migrations).tables)) if (RECORD_TABLE.test(t)) tables.add(t);
  for (const t of tables) {
    const re = new RegExp(`\\b(update\\s+(?:only\\s+)?(?:public\\.)?${t}\\b|delete\\s+from\\s+(?:only\\s+)?(?:public\\.)?${t}\\b)`, "i");
    if (re.test(sql)) mutated.add(t);
  }
  return { insertOnly: [...tables].filter((t) => !mutated.has(t)).sort(), mutated: [...mutated].sort() };
}

describe("기록 표 보관 정책 누락 금지 (§2-7)", () => {
  const { insertOnly } = recordTables();
  const covered = new Set([...DATA_RETENTION_TARGETS.map((t) => t.table), ...DATA_RETENTION_EXCLUDED_TABLES.map((x) => x.table)]);

  it("결정 6 의 세 표는 보관 대상", () => {
    const days = Object.fromEntries(DATA_RETENTION_TARGETS.map((t) => [t.table, t.days]));
    expect(days).toMatchObject({ phone_otp_delivery_events: 90, chat_event_logs: 90, launch_intro_events: 180 });
  });

  it("insert 만 하는 *_events·*_logs 표는 전부 대상이나 제외 목록에 있다", () => {
    expect(insertOnly.length).toBeGreaterThan(5);
    expect(insertOnly.filter((t) => !covered.has(t))).toEqual([]);
  });

  it("보관 기간 미정으로 남은 표가 없다 (2026-12-05 권장안으로 6개 정리)", () => {
    expect(DATA_RETENTION_EXCLUDED_TABLES.filter((x) => x.reasonKey === "admin_data_retention_excluded_undecided")).toEqual([]);
    const days = Object.fromEntries(DATA_RETENTION_TARGETS.map((t) => [t.table, t.days]));
    expect(days).toMatchObject({ notification_logs: 180, recommendation_alert_events: 180 });
  });

  it("대상과 제외 목록에 같은 표가 두 번 나오지 않는다", () => {
    const all = [...DATA_RETENTION_TARGETS.map((t) => t.table), ...DATA_RETENTION_EXCLUDED_TABLES.map((x) => x.table)];
    expect(all.length).toBe(new Set(all).size);
  });
});
