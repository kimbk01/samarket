/**
 * 어드민 재감사 v2 §2-2·§2-3 (결정 4) — 적립 함수가 활성 정책 `expire_after_days` 로 `expires_at` 을 적립 시점에 고정한다.
 * 예전: `apply_community_point_reward`·`credit_user_points` 가 만료일을 비워 두어, 정책은 「365일 뒤 자동 만료」인데
 * 적립 전부가 만료 대상에서 빠졌다(운영 12-04: 양수 적립 29행 모두 expires_at null).
 *
 * 재발 방지: 저장소 마이그레이션 중 **가장 마지막** 정의가 계속 공통 함수 `point_ledger_policy_expires_at` 를 쓰는지 본다
 * (나중 마이그레이션이 함수를 다시 쓰면서 만료일을 빼면 실패).
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const DIR = join(process.cwd(), "supabase", "migrations");
const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();

/** 함수의 마지막 정의 본문($function$ … $function$ 또는 $$ … $$) */
function latestDefinition(fn: string): { file: string; body: string } {
  const head = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${fn}\\s*\\(`, "i");
  for (let i = files.length - 1; i >= 0; i--) {
    const sql = readFileSync(join(DIR, files[i]!), "utf8");
    const m = head.exec(sql);
    if (!m) continue;
    let last = m.index;
    for (let at = sql.slice(last + 1).search(head); at >= 0; at = sql.slice(last + 1).search(head)) last = last + 1 + at;
    const rest = sql.slice(last);
    const tag = /as\s+(\$[a-z_]*\$)/i.exec(rest);
    if (!tag) throw new Error(`no body tag for ${fn} in ${files[i]}`);
    const start = rest.indexOf(tag[1]!, tag.index) + tag[1]!.length;
    const end = rest.indexOf(tag[1]!, start);
    return { file: files[i]!, body: rest.slice(start, end) };
  }
  throw new Error(`function ${fn} not found`);
}

describe("적립 시점 만료일 고정 (결정 4)", () => {
  it("공통 함수 point_ledger_policy_expires_at — 활성 정책(최근 수정 1개)·제외 유형이면 null·적립 시각 + 정책 일수", () => {
    const { body } = latestDefinition("point_ledger_policy_expires_at");
    expect(body).toMatch(/from\s+public\.point_expire_policies/i);
    expect(body).toMatch(/is_active/i);
    expect(body).toMatch(/order\s+by\s+\w*\.?updated_at\s+desc/i);
    expect(body).toMatch(/exclude_entry_types/i);
    expect(body).toMatch(/make_interval\s*\(\s*days\s*=>\s*\w*\.?expire_after_days\s*\)/i);
  });

  it("apply_community_point_reward 의 마지막 정의가 적립 행에 earned_at·expires_at 을 넣는다", () => {
    const { body } = latestDefinition("apply_community_point_reward");
    const insert = /insert\s+into\s+public\.point_ledger\s*\(([^)]*)\)/i.exec(body);
    expect(insert?.[1]).toMatch(/\bearned_at\b/);
    expect(insert?.[1]).toMatch(/\bexpires_at\b/);
    expect(body).toMatch(/public\.point_ledger_policy_expires_at\s*\(\s*'reward'/i);
  });

  it("credit_user_points 의 마지막 정의는 호출자가 비운 만료일을 정책으로 채운다", () => {
    const { body } = latestDefinition("credit_user_points");
    expect(body).toMatch(/coalesce\s*\(\s*p_expires_at\s*,\s*public\.point_ledger_policy_expires_at\s*\(\s*p_entry_type/i);
    expect(body).toMatch(/coalesce\s*\(\s*p_earned_at\s*,/i);
  });

  it("admin_run_point_expire 의 마지막 정의는 제외 유형·기한 조건을 LIMIT 안쪽에서 건다 (§2-3)", () => {
    const { body } = latestDefinition("admin_run_point_expire");
    const window = /v_ids\s*:=\s*array\s*\(([\s\S]*?)\)\s*;/i.exec(body)?.[1] ?? "";
    const beforeLimit = window.slice(0, window.search(/limit\s+5000/i));
    expect(beforeLimit).toMatch(/exclude_entry_types/i);
    expect(beforeLimit).toMatch(/expires_at\s*<=\s*v_run_time/i);
    expect(window).toMatch(/limit\s+5000/i);
  });

  it("기존 적립분 만료일 채우기 — 만료일 없는 양수·미만료·제외 유형 아닌 행을 created_at + 정책 일수로", () => {
    const file = files.find((f) => /^2027120420\d{4}_point_ledger_expires_at_at_accrual\.sql$/.test(f));
    expect(file).toBeTruthy();
    const sql = readFileSync(join(DIR, file!), "utf8");
    expect(sql).toMatch(/update\s+public\.point_ledger[\s\S]*expires_at\s*=\s*\w*\.?created_at\s*\+\s*make_interval\s*\(\s*days\s*=>/i);
    expect(sql).toMatch(/expires_at\s+is\s+null/i);
    expect(sql).toMatch(/expired_amount\s+is\s+null/i);
    expect(sql).toMatch(/amount\s*>\s*0/i);
  });
});
