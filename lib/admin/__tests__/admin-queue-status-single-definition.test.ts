/**
 * 처리 대기 상태 목록은 한 곳에만 (재감사 v2 §3 자동 검사 ③).
 * `admin-ops-actionable-status.ts` 의 처리 대기 상태 묶음과 같은 값의 배열·Set 상수, `.in(칸, [..])` 글자 목록을
 * 다른 파일이 새로 만들면 실패한다 — 숫자와 목록이 따로 바뀌어 어긋나는 것을 막는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADMIN_ACTIONABLE_STORE_APPROVAL,
  COMMUNITY_REPORT_ADMIN_ACTIONABLE,
  DELIVERY_ALERT_ADMIN_ACTIONABLE,
  LEGACY_CHAT_REPORT_ADMIN_ACTIONABLE,
  MESSENGER_REPORT_ADMIN_ACTIONABLE,
  MOIM_REPORT_ADMIN_ACTIONABLE,
  POINT_CHARGE_ADMIN_ACTIONABLE,
  TRADE_REPORT_ADMIN_ACTIONABLE,
} from "@/lib/admin/admin-ops-actionable-status";

const ROOT = process.cwd();
const OWNER = "lib/admin/admin-ops-actionable-status.ts";
const GUARDED: Record<string, readonly string[]> = {
  ADMIN_ACTIONABLE_STORE_APPROVAL,
  COMMUNITY_REPORT_ADMIN_ACTIONABLE,
  DELIVERY_ALERT_ADMIN_ACTIONABLE,
  LEGACY_CHAT_REPORT_ADMIN_ACTIONABLE,
  MESSENGER_REPORT_ADMIN_ACTIONABLE,
  MOIM_REPORT_ADMIN_ACTIONABLE,
  POINT_CHARGE_ADMIN_ACTIONABLE,
  TRADE_REPORT_ADMIN_ACTIONABLE,
};
/** 이 검사 전부터 있던 범위 밖 중복 — 고치면 지운다 (표가 낡으면 실패) */
const KNOWN_OUT_OF_SCOPE: readonly string[] = [
  "lib/admin-community-messenger/service.ts:", // 방 상세 신고 표시 (통화 함수를 import 하는 파일 — 이번 범위 밖)
  "lib/community/community-post-image-gc.server.ts:", // 사진 정리 보류 조건
  "lib/moim/server/moim-staff-reports.server.ts:", // 모임 운영진 신고 화면 (관리자 처리 대기 아님)
  "app/api/admin/community/engine/comments/[commentId]/hard-delete/route.ts:", // 삭제 보호 조건
  "app/api/admin/community/engine/posts/bulk-delete/route.ts:", // 삭제 보호 조건
];

const keyOf = (a: readonly string[]) => [...a].sort().join(",");
const wanted = new Map<string, string>();
for (const [name, arr] of Object.entries(GUARDED)) wanted.set(keyOf(arr), wanted.has(keyOf(arr)) ? `${wanted.get(keyOf(arr))}|${name}` : name);

function walk(dir: string, out: string[]) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (["node_modules", "__tests__", ".next"].includes(e.name)) continue;
      walk(path.join(dir, e.name), out);
    } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(path.join(dir, e.name));
  }
}

function scan(): string[] {
  const files: string[] = [];
  for (const d of ["lib", "components", "app"]) walk(path.join(ROOT, d), files);
  const hits: string[] = [];
  const patterns = [
    /const\s+[A-Za-z0-9_]+(?::[^=]+)?\s*=\s*(?:new Set(?:<[^>]*>)?\(\s*)?\[((?:\s*"[^"]*"\s*,?)+)\]/g,
    /\.in\(\s*"[^"]+"\s*,\s*\[((?:\s*"[^"]*"\s*,?)+)\]/g,
  ];
  for (const file of files) {
    const rel = path.relative(ROOT, file).replace(/\\/g, "/");
    if (rel === OWNER) continue;
    const src = fs.readFileSync(file, "utf8");
    for (const re of patterns) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const items = [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
        if (items.length < 2) continue;
        const name = wanted.get(keyOf(items));
        if (name) hits.push(`${rel}:${src.slice(0, m.index).split("\n").length} ${name}`);
      }
    }
  }
  return hits;
}

describe("admin queue actionable statuses — single definition", () => {
  it(`처리 대기 상태 묶음은 ${OWNER} 에만 있다`, () => {
    const hits = scan();
    const unknown = hits.filter((h) => !KNOWN_OUT_OF_SCOPE.some((k) => h.startsWith(k)));
    expect(unknown).toEqual([]);
    for (const k of KNOWN_OUT_OF_SCOPE) expect(hits.some((h) => h.startsWith(k)), `${k} 가 고쳐졌으면 표에서 지운다`).toBe(true);
  });
});
