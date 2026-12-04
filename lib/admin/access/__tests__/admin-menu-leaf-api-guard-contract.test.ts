/**
 * 메뉴 leaf 별 API 가드 계약 (재설계 R9 「권한·진입」).
 *
 * 사이드바 메뉴 leaf 화면마다: 화면(페이지 + 관리자 전용 컴포넌트·훅 import 폐포)이 부르는 조회 API(GET) 의 서버 가드가
 * 접근표(`admin-route-access.ts`) 의 화면 요구 권한으로 **통과된다** — 메뉴가 보이는 관리자가 화면을 열었을 때 첫 조회가 403 이 나지 않는다.
 * 판정: 가상 관리자(역할 × 권한 키 조합) 전부에 대해 「화면 요구 권한 충족 ⇒ API 가드 충족」.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { adminMenu, collectAdminMenuPathEntries } from "@/components/admin/admin-menu";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import { ADMIN_READ_API_SCREENS } from "@/lib/admin/access/admin-read-api-registry";
import {
  actorMeetsAdminRouteRequirement,
  resolveAdminRouteAccess,
  type AdminRouteAccessActor,
  type AdminRouteRequirement,
} from "@/lib/admin/access/admin-route-access";

const ROOT = path.resolve(__dirname, "../../../..");

/** 화면 폐포에 넣는 파일 — 관리자 화면 코드만 (회원 앱 공용·서버 lib 는 API 를 부르는 화면 코드가 아니다). */
const CLOSURE_SCOPE = /^(?:app\/admin\/|components\/admin\/|hooks\/useAdmin|lib\/admin(?:[-/]))/;

function resolveImport(spec: string, from: string): string | null {
  let p: string;
  if (spec.startsWith("@/")) p = spec.slice(2);
  else if (spec.startsWith(".")) p = path.join(path.dirname(from), spec);
  else return null;
  for (const ext of ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]) {
    const f = p + ext;
    const abs = path.join(ROOT, f);
    if (existsSync(abs) && statSync(abs).isFile() && /\.(tsx|ts)$/.test(f)) return f;
  }
  return null;
}

function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
}

function pageFileFor(href: string): string | null {
  const p = href.split("?")[0].replace(/\/$/, "");
  const f = `app${p}/page.tsx`;
  return existsSync(path.join(ROOT, f)) ? f : null;
}

function closureOf(entry: string): string[] {
  const seen = new Set<string>();
  const stack = [entry];
  while (stack.length) {
    const f = stack.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    const src = readFileSync(path.join(ROOT, f), "utf8");
    for (const m of src.matchAll(/(?:from|import)\s*\(?\s*"([^"]+)"/g)) {
      const r = resolveImport(m[1], f);
      if (r && CLOSURE_SCOPE.test(r) && !/__tests__|\.test\./.test(r)) stack.push(r);
    }
  }
  return [...seen];
}

/** 화면 코드의 `/api/admin/...` 정적 경로 (템플릿 `${…}` 조각은 동적 세그먼트로). */
function apiPathsIn(files: readonly string[]): string[] {
  const out = new Set<string>();
  for (const f of files) {
    const src = stripComments(readFileSync(path.join(ROOT, f), "utf8"));
    for (const m of src.matchAll(/["'`](\/api\/admin\/[^"'`?#\s]*)/g)) {
      const raw = m[1].replace(/\$\{[^}]*\}/g, ":dyn").replace(/\/+$/, "");
      out.add(raw);
    }
  }
  return [...out].sort();
}

/** `/api/admin/a/:dyn/b` → `app/api/admin/a/[x]/b/route.ts` */
function routeFileFor(apiPath: string): string | null {
  const segs = apiPath.replace(/^\/api\/admin\/?/, "").split("/").filter(Boolean);
  let dir = path.join(ROOT, "app/api/admin");
  for (const seg of segs) {
    if (seg !== ":dyn" && !seg.includes(":dyn") && existsSync(path.join(dir, seg))) {
      dir = path.join(dir, seg);
      continue;
    }
    const dyn = readdirSync(dir).find((n) => /^\[[^\]]+\]$/.test(n));
    if (!dyn) return null;
    dir = path.join(dir, dyn);
  }
  const f = path.join(dir, "route.ts");
  return existsSync(f) ? path.relative(ROOT, f) : null;
}

const GUARD_CALL =
  /\b(?:requireDeployOwner|requireSuperAdmin|requireAdminPermission|requireAdminPermissionInScope|requireCommunityAdmin|requireTradeAdmin|requireTradeChatAdmin|requireAnyAdminPermission|requireChatAdmin|requireAdminApiUser|isRouteAdmin|requireAdminApiActor|requireAdminReadFor)\(/;

function getHandlerBody(routeFile: string): string | null {
  const src = stripComments(readFileSync(path.join(ROOT, routeFile), "utf8"));
  const start = src.search(/export (?:async )?function GET\b|export const GET\b/);
  if (start < 0) return null;
  const rest = src.slice(start + 1);
  const next = rest.search(/\nexport /);
  const body = next < 0 ? rest : rest.slice(0, next);
  if (GUARD_CALL.test(body)) return body;
  // GET 에 가드 호출이 없으면 같은 파일의 보조 함수(가드를 감싼 함수)를 본다
  const locals = [...body.matchAll(/\b([a-zA-Z_]\w*)\(/g)].map((m) => m[1]);
  let extra = "";
  for (const name of new Set(locals)) {
    const def = src.search(new RegExp(`(?:async )?function ${name}\\b`));
    if (def < 0 || def === start) continue;
    const tail = src.slice(def);
    const end = tail.search(/\n}\n/);
    extra += end < 0 ? tail : tail.slice(0, end + 2);
  }
  return body + extra;
}

/** 가드 호출 → 요구 권한. 찾지 못하면 null. */
function guardRequirementOf(body: string): AdminRouteRequirement | "multi" | null {
  const found: AdminRouteRequirement[] = [];
  let m: RegExpMatchArray | null;
  if (/\brequireSuperAdmin\(/.test(body)) found.push({ kind: "super_admin" });
  // 재감사 v2 §4-3: 읽기 가드 requireAdminReadFor(api) = 등록부의 그 API 화면들의 권한표 줄 (화면이 하나의 요구로 모일 때만 판정)
  for (m of body.matchAll(/\brequireAdminReadFor\(\s*["']([^"']+)["']/g)) {
    const reqs = (ADMIN_READ_API_SCREENS[m[1]] ?? []).map(
      (sc) => resolveAdminRouteAccess(sc.replace(/\[[^\]]+\]/g, "x")).requirement
    );
    const uniq = [...new Set(reqs.map((r) => JSON.stringify(r)))];
    if (uniq.length === 1) found.push(JSON.parse(uniq[0]) as AdminRouteRequirement);
    else return "multi";
  }
  // 정보 공유 5단계 D7: 범위 권한 가드(`requireAdminPermissionInScope("키", 범위)`) = 같은 키 (범위가 있을 때만 `community` 키를 더 인정)
  for (m of body.matchAll(/\brequireAdminPermission(?:InScope)?\(\s*["']([\w-]+)["']/g)) found.push({ kind: "permission", key: m[1] as never });
  for (m of body.matchAll(/\brequireCommunityAdmin\(\s*["']([\w-]+)["']/g))
    found.push({ kind: "domain", guard: "community", area: m[1] as never });
  if (/\brequireTradeAdmin\(/.test(body)) found.push({ kind: "domain", guard: "trade" });
  if (/\brequireTradeChatAdmin\(/.test(body)) found.push({ kind: "domain", guard: "chat", scope: "trade" });
  if (/requireAnyAdminPermission\(\s*\[\s*"chats",\s*"business"\s*\]/.test(body))
    found.push({ kind: "domain", guard: "chat", scope: "store_order" });
  if (/\brequireChatAdmin\(/.test(body)) found.push({ kind: "domain", guard: "chat", scope: "chats" });
  if (found.length === 0 && /\b(?:requireAdminApiUser|isRouteAdmin|requireAdminApiActor)\(/.test(body)) found.push({ kind: "any_admin" });
  if (found.length === 0) return null;
  return found.length === 1 ? found[0] : "multi";
}

const PERMISSION_KEYS: readonly AdminPermissionKey[] = [
  "users",
  "users_edit_membership",
  "regions",
  "products",
  "boards",
  "post_write",
  "comment_write",
  "product_edit",
  "business",
  "jobs",
  "real_estate",
  "used_car",
  "chats",
  "reviews",
  "reports",
  "support",
  "moim",
  "ads",
  "point",
  "settings",
  "manage",
  "dev",
];

/** 가상 관리자: 운영자 역할 × (키 없음 · 키 1개씩 · 전부) + 최고관리자. */
const ACTORS: AdminRouteAccessActor[] = [
  { role: "admin", permissions: [] },
  ...PERMISSION_KEYS.map((k) => ({ role: "admin", permissions: [k] })),
  { role: "admin", permissions: [...PERMISSION_KEYS] },
  { role: "super_admin", permissions: [] },
];

type Leaf = { key: string; path: string };
const LEAVES: Leaf[] = collectAdminMenuPathEntries(adminMenu).map((e) => ({ key: e.key, path: e.path }));

type Finding = { leaf: string; api: string; issue: string };

/**
 * 화면 진입을 막지 않는 보조 조회 — 사유 필수. 화면 요구 권한보다 강한 API 를 부르지만
 * (a) 쓰기 흐름 안에서만 부르거나 (b) 여러 출처 중 하나라 실패해도 나머지를 보여 주는 경우만.
 */
const NON_ENTRY_LOOKUPS: Readonly<Record<string, string>> = {
  // 결제·정산 한 화면(/admin/finance, business) — 시안 admin-finance-settlement-mockup-2026-12-01
  // 어드민 감사 4단계 (2026-12-03): 「보관 기록」 탭·표 수 조회 삭제 — 보관 기록은 시스템 › 자료 메뉴(최고관리자)
  "/admin/finance → /api/admin/users/:dyn/points":
    "회원 정산의 「포인트 조정」 확정(쓰기 PATCH)에서만 부름 — 쓰기 권한(point)과 같고, point 키가 없으면 오류 문구만 표시",
  // v4 W1 API-07 — 주문 상세·이력(구매자 PII) = business 키. 아래 화면에서는 선택 동작에서만 부르고 403 을 처리한다.
  "/admin/ops-console → /api/admin/store-orders/:dyn/detail":
    "주문 조치 모달의 이전 메모 확인 — 조치(쓰기 PATCH = business)를 열 때만 부름, 실패 시 이전 메모만 미표시",
  // DIPICK 최종 감사 P-1 (2026-12-02): 배달 상세 GET 도 business — 아래 두 화면은 선택 동작에서만 부르고 실패를 처리한다
  "/admin/ops-console → /api/admin/store-orders/:dyn/delivery":
    "라이더 재배정 모달의 현재 배정 확인 — 조치(쓰기 PATCH = business)를 열 때만 부름, 실패 시 확인 불가 표시",
  "/admin/delivery-riders → /api/admin/store-orders/:dyn/delivery":
    "주문을 눌러 여는 배달 상세 시트(선택 동작) — 실패 시 시트에 배달 정보 없음 안내, 라이더·주문 목록은 그대로",
  // 어드민 감사 4단계 G9 (2026-12-03): 옛 주문 채팅 목록(/admin/order-chats, 주문 상세 모달)은 채팅방 목록 배달 주문 거름으로 이동
  // 정보 공유 4단계 재감사 S1 (2026-12-02): 신고 인정 「계정 정지도 함께」 — 공통 회원 정지(users 키)
  "/admin/community/reports → /api/admin/users/:dyn":
    "신고 인정 시트에서 「계정 정지도 함께」를 고르고 판정이 성공한 뒤에만 부르는 쓰기(POST …/moderation) — users 키가 없으면 선택지가 비활성, 신고 목록·처리는 그대로",
  "/admin/community/points → /api/admin/points/adjust":
    "포인트 조정 패널의 잔액 확인 — 조정(쓰기) 실행 때만 부름. 쓰기 권한(action=point)과 같다",
  // 광고 어드민 통합 (2026-12-01): 충전 승인 = 회원 포인트 충전(point) 탭 · 매장 Cash 충전(business) 탭 — 탭마다 기존 화면 그대로
  "/admin/advertising/charges → /api/admin/point-charges":
    "충전 승인의 회원 포인트 탭(AdminPointChargeListPage) — point 키 없으면 그 탭만 권한 없음 표시, Cash 탭은 그대로",
  // 어드민 재감사 v2 §7 (2026-12-04): 옛 거래 충전 [id] route 삭제로 처리 함수 주소가 하나가 되어(apiBase 제거) 검사가 읽게 됨
  "/admin/advertising/charges → /api/admin/point-charges/:dyn":
    "회원 포인트 탭의 승인·반려·보류(쓰기 PATCH · point 키) — 확인창을 거쳐 조치 때만 부름, point 키 없으면 그 탭만 권한 없음 표시",
  "/admin/advertising/charges → /api/admin/business-cash-charges":
    "충전 승인의 매장 Cash 탭(AdminDeliveryAdCashChargeQueuePage) — business 키 없으면 그 탭만 권한 없음 표시, 포인트 탭은 그대로",
  // 정보 공유 › 충전 신청 범위판 (설계 v2 §5-2 · 2026-12-02): 같은 충전 승인 부품을 회원 포인트(point)로 고정
  "/admin/community/point-charges → /api/admin/business-cash-charges":
    "범위판은 Cash 탭을 숨기고 page.tsx 가 charge=point 로 고정 — Cash 목록 API 는 charge=cash 일 때만 부르므로 이 주소에서는 부르지 않음",
  // 어드민 감사 6단계 (2026-12-03): 마켓 › 충전 신청 범위판 — 정보 공유 범위판과 같은 부품·같은 고정 (scope=trade)
  "/admin/trade/point-charges → /api/admin/business-cash-charges":
    "범위판은 Cash 탭을 숨기고 page.tsx 가 charge=point 로 고정 — Cash 목록 API 는 charge=cash 일 때만 부르므로 이 주소에서는 부르지 않음",
  // 감사 v2 (2026-12-01): /admin/order-notifications 메뉴 삭제(전체 처리 대기함 한 곳) — 그 화면 예외 3건 정리
  // DIPICK 최종 감사 C-2 (2026-12-02): 셸 공용 알림음 시드 요청(커뮤니티·매장 신고 목록) 삭제 → 예외 2건 정리
  // G-15 (Owner 승인 2026-10-30): 거래 회원 조회 = users 키. 아래 거래 화면은 쓰기 흐름 안의 「회원 검색」 선택기에서만 부른다.
  "/admin/trade/reports → /api/admin/trade/members":
    "제재 등록의 회원 검색(TradeRestrictionsPage runSearch, 검색 버튼 동작) — 403 이면 검색 오류 문구만, 신고 목록·처리는 그대로",
  "/admin/trade/restrictions → /api/admin/trade/members":
    "제재 등록의 회원 검색(runSearch, 검색 버튼 동작) — 403 이면 검색 오류 문구만, 제재 목록은 그대로",
  "/admin/trade/points → /api/admin/trade/members":
    "포인트 지급·회수 대상 회원 검색(runSearch) — 지급·회수 자체가 point 키 작업, 403 이면 검색 오류 문구만, 원장 목록은 그대로",
};

/**
 * 가드가 주소 값에 따라 갈리는 API(여러 가드 호출) 중 화면이 한 가지 분기로만 부르는 것 — 그 분기의 가드로 판정한다.
 * 마켓 재감사 v2 R-2 (2026-12-02): 거래 신고 「거래 채팅」 탭은 채팅 신고 큐를 `domain=trade` 로만 부른다
 * → `report-queue/route.ts` 의 `query.domain === "trade"` 분기 = requireTradeChatAdmin.
 */
const QUERY_BRANCH_GUARDS: Record<string, { requirement: AdminRouteRequirement; reason: string }> = {
  "/admin/trade/reports → /api/admin/chat/report-queue": {
    requirement: { kind: "domain", guard: "chat", scope: "trade" },
    reason: "TradeReportsPage·AdminChatReportQueuePage(lockedDomain=trade) 가 domain=trade 로만 조회",
  },
};

function analyze(): { checked: number; findings: Finding[]; multi: string[]; seen: Set<string> } {
  const findings: Finding[] = [];
  const multi: string[] = [];
  const seen = new Set<string>();
  let checked = 0;
  for (const leaf of LEAVES) {
    const page = pageFileFor(leaf.path);
    if (!page) continue;
    const { requirement } = resolveAdminRouteAccess(leaf.path);
    for (const api of apiPathsIn(closureOf(page))) {
      const route = routeFileFor(api);
      if (!route) continue;
      const body = getHandlerBody(route);
      if (!body) continue; // GET 없는 쓰기 전용 API
      const branch = QUERY_BRANCH_GUARDS[`${leaf.path} → ${api}`];
      const guard = branch ? branch.requirement : guardRequirementOf(body);
      checked++;
      if (guard === null) {
        findings.push({ leaf: leaf.path, api, issue: "가드 호출을 찾지 못함" });
        continue;
      }
      if (guard === "multi") {
        multi.push(`${leaf.path} → ${api}`);
        continue;
      }
      seen.add(`${leaf.path} → ${api}`);
      const bad = ACTORS.filter((a) => actorMeetsAdminRouteRequirement(requirement, a) && !actorMeetsAdminRouteRequirement(guard, a));
      if (bad.length && !NON_ENTRY_LOOKUPS[`${leaf.path} → ${api}`]) {
        findings.push({
          leaf: leaf.path,
          api,
          issue: `화면 ${JSON.stringify(requirement)} 인데 API ${JSON.stringify(guard)} — 예: ${bad[0].role}[${bad[0].permissions.join(",")}]`,
        });
      }
    }
  }
  return { checked, findings, multi, seen };
}

describe("메뉴 leaf 별 API 가드 계약 (R9)", () => {
  it("메뉴가 보이는 관리자는 그 화면의 조회 API 가드를 통과한다", () => {
    const { checked, findings, multi } = analyze();
    expect(multi).toEqual([]);
    expect(checked).toBeGreaterThan(100);
    expect(findings.map((f) => `${f.leaf} → ${f.api}: ${f.issue}`)).toEqual([]);
  });

  it("예외 목록은 실제로 남아 있는 조회만 (고친 뒤 남은 항목 없음) · 사유 필수", () => {
    const { seen } = analyze();
    for (const [k, reason] of Object.entries(NON_ENTRY_LOOKUPS)) {
      expect(seen.has(k), k).toBe(true);
      expect(reason.length).toBeGreaterThan(10);
    }
  });
});
