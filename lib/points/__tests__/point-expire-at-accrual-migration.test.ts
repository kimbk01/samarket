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

  it("admin_run_point_expire 의 마지막 정의는 기한 조건을 LIMIT 안쪽에서 걸고, 만료 여부는 적립 때 정한 만료일만 본다 (§2-3 · 병합 전 재감사 결함 3)", () => {
    const { body } = latestDefinition("admin_run_point_expire");
    const window = /v_ids\s*:=\s*array\s*\(([\s\S]*?)\)\s*;/i.exec(body)?.[1] ?? "";
    const beforeLimit = window.slice(0, window.search(/limit\s+5000/i));
    expect(beforeLimit).not.toMatch(/exclude_entry_types/i);
    expect(beforeLimit).toMatch(/expires_at\s+is\s+not\s+null/i);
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

describe("만료 규칙 단일 정의 — 모든 적립 경로 (병합 전 재감사 1·2)", () => {
  it("원장 BEFORE INSERT 트리거가 양수·만료일 빈 행을 공통 규칙으로 채운다 (함수마다 채우다 빠뜨린 관리자 지급·환급 경로 포함)", () => {
    const { body } = latestDefinition("point_ledger_fill_expiry");
    expect(body).toMatch(/new\.amount\s*>\s*0/i);
    expect(body).toMatch(/new\.expires_at\s+is\s+null/i);
    expect(body).toMatch(/new\.expires_at\s*:=\s*public\.point_ledger_policy_expires_at\s*\(\s*new\.entry_type/i);
    const all = files.map((f) => readFileSync(join(DIR, f), "utf8")).join("\n");
    expect(all).toMatch(
      /create\s+trigger\s+trg_point_ledger_fill_expiry\s+before\s+insert\s+on\s+public\.point_ledger\s+for\s+each\s+row\s+execute\s+function\s+public\.point_ledger_fill_expiry\(\)/i
    );
  });

  it("돌려받는 포인트(ad_refund·ad_hold_release·refund)는 만료일 없음 — 충전분이 환급 뒤 1년 만에 사라지지 않게", () => {
    const { body } = latestDefinition("point_ledger_policy_expires_at");
    expect(body).toMatch(/in\s*\(\s*'ad_refund'\s*,\s*'ad_hold_release'\s*,\s*'refund'\s*\)\s*then\s+null/i);
  });

  it("관리자 지급 admin_credit 은 정책의 admin_adjust 제외를 따른다 (운영 정책 이름과 실제 유형 이름 불일치)", () => {
    const { body } = latestDefinition("point_ledger_policy_expires_at");
    expect(body).toMatch(/when\s+p_entry_type\s*=\s*'admin_credit'\s+then\s+'admin_adjust'/i);
  });

  it("예약 작업 검사 함수는 같은 규칙으로 「만료일이 있어야 하는데 빈 행」만 센다 — 지금 정책으로 적립된 행만(정책을 바꿔도 과거 행을 다시 판정하지 않음)", () => {
    const { body } = latestDefinition("point_ledger_missing_expiry_count");
    expect(body).toMatch(/expires_at\s+is\s+null/i);
    expect(body).toMatch(/coalesce\s*\(\s*l\.earned_at\s*,\s*l\.created_at\s*\)\s*>=\s*pol\.updated_at/i);
    expect(body).toMatch(/point_ledger_policy_expires_at\s*\(\s*l\.entry_type[\s\S]*is\s+not\s+null/i);
  });
});
