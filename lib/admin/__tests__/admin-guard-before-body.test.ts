/**
 * 어드민 재감사 v2 §4-8 — 관리자 처리기는 권한 확인(가드)을 본문·주소 검사보다 먼저 한다.
 * 가드 전에 400·403 을 돌려주면 관리자가 아닌 요청도 입력 규칙·범위 판정 결과를 알 수 있다.
 * 공통 틀: `lib/admin/access/admin-guard-first.ts` (requireAdminFirst → 본문 검사 → gateAdminActor*).
 */
import { describe, expect, it } from "vitest";
import {
  adminRouteFiles,
  exportedHandlers,
  isPendingDeletionRouteFile,
  readRepo,
} from "@/lib/admin/__tests__/admin-route-static-scan";

/** 가드 호출 — 관리자 확인을 하는 함수 이름(공통 틀 · 키 가드 · 도메인 가드 · 돈 가드 · 가드를 품은 공용 처리기) */
const GUARD_CALL =
  /\b(?:require[A-Za-z]*Admin[A-Za-z]*|requireAdmin[A-Za-z]*|requireSuperAdmin|requireTrade[A-Za-z]*|isRouteAdmin|getAdmin[A-Za-z]*Actor|requireChatRoomAdmin[A-Za-z]*|requireAnyAdminPermission|requireAdsWriteAdmin|handle[A-Z][A-Za-z]*|run[A-Z][A-Za-z]*Handler)\s*\(/;

const RESPONSE_RETURN = /\breturn\s+(?:NextResponse\b|new\s+Response\b|[A-Za-z_$][\w$.]*\.response\b|[A-Za-z_$][\w$]*Response\s*\()/;
const BODY_READ = /\breq(?:uest)?\.(?:clone\(\)\.)?(?:json|formData|text)\s*\(/;

/**
 * 가드 전에 본문을 읽기만 하는 처리기(응답 없음) — 권한 판정에 본문 값이 필요해서. 이유를 적는다.
 * 새 항목은 응답을 돌려주지 않는다는 것을 확인한 뒤에만 넣는다.
 */
const BODY_READ_BEFORE_GUARD_ALLOWED: Record<string, string> = {
  "app/api/admin/business-cash-charges/route.ts:POST": "돈 처리 종류(승인·반려)만 읽어 돈 가드 이름을 정한다 — 권한은 종류와 무관하게 finance",
  "app/api/admin/coin-withdrawals/route.ts:POST": "돈 처리 종류(지급·반려)만 읽어 돈 가드 이름을 정한다 — 권한은 종류와 무관하게 finance",
  "app/api/admin/point-charges/[id]/route.ts:PATCH": "범위(scope) 값만 읽어 범위 권한 가드에 넘긴다 (응답 없음)",
  "app/api/admin/support/cases/[caseId]/route.ts:PATCH": "범위(scope) 값만 읽어 범위 권한 가드에 넘긴다 (응답 없음)",
  "app/api/admin/users/[id]/moderation/route.ts:POST": "범위(scope) 값만 읽어 범위 권한 가드에 넘긴다 (응답 없음)",
};

type Hit = { key: string; line: number; kind: "response" | "body" };

function scan(): Hit[] {
  const hits: Hit[] = [];
  for (const f of adminRouteFiles()) {
    if (isPendingDeletionRouteFile(f)) continue;
    for (const h of exportedHandlers(readRepo(f))) {
      // 퇴역 처리기(본문·DB 접근 없이 항상 410) — 입력을 보지 않으므로 대상 아님
      if (/status:\s*410/.test(h.body) && !BODY_READ.test(h.body) && !/\bawait\b/.test(h.body)) continue;
      const lines = h.body.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (GUARD_CALL.test(l)) break;
        const key = `${f}:${h.method}`;
        if (RESPONSE_RETURN.test(l)) hits.push({ key, line: h.startLine + i, kind: "response" });
        else if (BODY_READ.test(l)) hits.push({ key, line: h.startLine + i, kind: "body" });
      }
    }
  }
  return hits;
}

describe("가드 먼저, 본문은 그 뒤 (§4-8)", () => {
  const hits = scan();

  it("가드보다 먼저 응답을 돌려주는 관리자 처리기 0개", () => {
    expect(hits.filter((h) => h.kind === "response").map((h) => `${h.key} (줄 ${h.line})`)).toEqual([]);
  });

  it("가드 전 본문 읽기는 이유가 적힌 처리기만", () => {
    const bad = hits.filter((h) => h.kind === "body" && !BODY_READ_BEFORE_GUARD_ALLOWED[h.key]);
    expect(bad.map((h) => `${h.key} (줄 ${h.line})`)).toEqual([]);
  });

  it("허용 목록은 실제로 남아 있는 것만 (줄어들기만)", () => {
    const now = new Set(hits.filter((h) => h.kind === "body").map((h) => h.key));
    expect(Object.keys(BODY_READ_BEFORE_GUARD_ALLOWED).filter((k) => !now.has(k))).toEqual([]);
  });

  it("공통 틀은 관리자 확인 → 키 판정을 재조회 없이 잇는다", () => {
    const src = readRepo("lib/admin/access/admin-guard-first.ts");
    expect(src).toContain("requireAdminApiActor as requireAdminFirst");
    expect(src).toContain("gateAdminActorPermission");
    expect(src).toContain("gateAdminActorPermissionInScope");
  });
});
