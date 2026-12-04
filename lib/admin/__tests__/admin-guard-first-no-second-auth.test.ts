/**
 * 재감사 v2 §4-8 잔여 — 공통 틀 가드(`requireAdminFirst`)를 부른 처리기는 같은 처리기 안에서 관리자 확인을 다시 하는
 * 가드(`requireAdminApiActor` 를 안에서 다시 부르는 require* 가드)를 부르지 않는다. 키·범위·방 권한은
 * `gateAdminActorPermission(base, …)` · `gateAdminActorPermissionInScope` · `*FromBase(base, …)` 로 같은 actor 를 넘겨 판정한다.
 * (예전: chat/report-queue/action 이 공통 틀 뒤에 출처별 가드로 관리자 확인을 한 번 더 — 요청마다 인증·운영자 조회 2벌)
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const SECOND_AUTH =
  /\b(requireAdminApiActor|requireAdminApiUser|requireAdminPermission|requireAdminPermissionInScope|requireSuperAdmin|requireAnyAdminPermission|requireChatAdmin|requireChatRoomAdmin|requireChatRoomAdminForRow|requireTradeAdmin|requireTradeChatAdmin|requireTradeChatRoomAdmin|requireAdminReadFor|isRouteAdmin)\(/;

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const abs = path.join(dir, name);
    if (statSync(abs).isDirectory()) walk(abs, out);
    else if (name === "route.ts") out.push(abs);
  }
}

describe("requireAdminFirst 뒤 관리자 확인 재실행 금지 (§4-8 잔여)", () => {
  it("공통 틀 가드를 쓰는 처리기 안에 두 번째 관리자 확인 가드가 없다", () => {
    const files: string[] = [];
    walk(path.join(ROOT, "app/api"), files);
    const bad: string[] = [];
    let checked = 0;
    for (const abs of files) {
      const src = readFileSync(abs, "utf8");
      if (!src.includes("requireAdminFirst(")) continue;
      // 처리기(export async function …) 단위로 나눠 본다 — 같은 파일의 다른 처리기(GET 등)는 따로 판정
      const chunks = src.split(/(?=^export async function )/m).filter((c) => c.startsWith("export async function "));
      for (const c of chunks) {
        if (!c.includes("requireAdminFirst(")) continue;
        checked += 1;
        const m = c.match(SECOND_AUTH);
        if (m) bad.push(`${path.relative(ROOT, abs)} ${c.slice(22, c.indexOf("("))}: ${m[1]}(`);
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(bad, bad.join("\n")).toEqual([]);
  });
});
