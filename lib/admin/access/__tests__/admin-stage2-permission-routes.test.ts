/**
 * 어드민 감사 2단계 — 권한 (PM1~PM17 · docs/audit/admin-full-audit-2026-12-03.md §3-2·§5-2 · Owner 「2단계 시작」 2026-12-03).
 *
 * 「관리자이지만 그 권한 키가 없는 운영자」가 실제 처리기를 부르면 403 이어야 한다.
 * 가드 모듈만 가짜로 바꾼다(키 판정은 진짜 `adminPermissionKeyAllowed`). 고치기 전 코드로 돌리면 아래 「막혀야 함」 줄이
 * 403 이 아닌 다른 응답(400·500·503 등 — 가드를 지나 본문·DB 단계까지 감)을 낸다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import type { AdminPermissionKey } from "@/lib/types/admin-staff";
import { adminPermissionKeyAllowed } from "@/lib/admin/access/admin-permission-implication";

const who = vi.hoisted(() => ({ permissions: [] as string[], isSuperAdmin: false, userId: "op-1" }));

function forbidden(permission: string) {
  return { ok: false as const, response: NextResponse.json({ ok: false, error: "forbidden_permission", permission }, { status: 403 }) };
}
/** 가드를 지나 DB 를 건드리면 이 표시로 멈춘다 — 「권한 검사를 통과했다」는 뜻 */
const PASSED_GUARD = "PASSED_GUARD";
const guardPassedSb = new Proxy(
  {},
  {
    get() {
      throw new Error(PASSED_GUARD);
    },
  }
);
function actorOk() {
  return {
    ok: true as const,
    actor: { userId: who.userId, permissions: who.permissions, isSuperAdmin: who.isSuperAdmin, role: "admin", profile: {} },
    sb: guardPassedSb as never,
    userId: who.userId,
  };
}

vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: async () => ({ ok: true, userId: who.userId, profile: {}, membership: {} }),
}));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminApiActor: async () => actorOk(),
  requireAdminPermission: async (key: AdminPermissionKey) =>
    who.isSuperAdmin || adminPermissionKeyAllowed(who.permissions, key) ? actorOk() : forbidden(key),
  requireAdminPermissionForApiUser: async (_admin: unknown, key: AdminPermissionKey) =>
    who.isSuperAdmin || adminPermissionKeyAllowed(who.permissions, key) ? actorOk() : forbidden(key),
  requireSuperAdmin: async () => (who.isSuperAdmin ? actorOk() : forbidden("super_admin")),
}));
vi.mock("@/lib/admin/require-admin-permission-in-scope", () => ({
  requireAdminPermissionInScope: async (key: AdminPermissionKey) =>
    who.isSuperAdmin || adminPermissionKeyAllowed(who.permissions, key) ? { ...actorOk(), via: "key" } : forbidden(key),
}));
vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => actorOk(),
}));
vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: async () => true }));

function req(url: string, method: string, body?: unknown) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

type Handler = (r: NextRequest, ctx?: never) => Promise<Response>;
async function call(mod: Promise<Record<string, unknown>>, method: string, r: NextRequest, ctx?: unknown) {
  const h = (await mod)[method] as Handler;
  return h(r, ctx as never);
}

beforeEach(() => {
  who.permissions = [];
  who.isSuperAdmin = false;
});

/** 운영자 기본(point·settings·manage 없음) — 운영 DB 운영자 C 와 같은 묶음 */
const OPERATOR_C = ["users", "users_edit_membership", "products", "business", "chats", "reviews", "reports", "support", "moim", "ads"];

describe("2단계 — 막혀야 함 (권한 키 없는 운영자 → 403)", () => {
  const cases: Array<{ name: string; perms: string[]; run: () => Promise<Response> }> = [
    { name: "PM5 신뢰 점수 변경 (users 없음)", perms: [], run: () => call(import("@/app/api/admin/trust-score/route"), "POST", req("/api/admin/trust-score", "POST", { targetUserId: "u1", delta: 1 })) },
    { name: "PM6 앱 버전·강제 업데이트 저장", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/app-meta/route"), "PUT", req("/api/admin/app-meta", "PUT", { key: "min_version", value: "1" })) },
    { name: "PM9 앱 설정 저장", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/app-settings/route"), "PUT", req("/api/admin/app-settings", "PUT", { settings: {} })) },
    { name: "PM9 서비스 분류 저장", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/service-categories/route"), "PUT", req("/api/admin/service-categories", "PUT", { bundle: {} })) },
    { name: "PM9 옛 알림 설정 저장", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/notification-settings/route"), "PATCH", req("/api/admin/notification-settings", "PATCH", {})) },
    { name: "PM9 주문 매칭 알림음 저장", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/order-match-chat-alert-sound/route"), "PUT", req("/api/admin/order-match-chat-alert-sound", "PUT", {})) },
    { name: "PM9 주문 매칭 알림음 삭제", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/order-match-chat-alert-sound/route"), "DELETE", req("/api/admin/order-match-chat-alert-sound", "DELETE", {})) },
    { name: "PM8 회원 전체 출시 알림", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/app-releases/notify/route"), "POST", req("/api/admin/app-releases/notify", "POST", { releaseId: "r1", confirm: true })) },
    { name: "PM2 광고 신청 상태 변경 (ads 없음)", perms: [], run: () => call(import("@/app/api/admin/ads/[adId]/route"), "PATCH", req("/api/admin/ads/a1", "PATCH", { action: "reject" }), params({ adId: "a1" })) },
    { name: "PM1 광고 결제 확인 (finance 없음)", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/ads/[adId]/route"), "PATCH", req("/api/admin/ads/a1", "PATCH", { action: "confirm_payment" }), params({ adId: "a1" })) },
    { name: "PM2 광고 상품 가격 수정 (ads 없음)", perms: [], run: () => call(import("@/app/api/admin/ad-products/[id]/route"), "PATCH", req("/api/admin/ad-products/p1", "PATCH", {}), params({ id: "p1" })) },
    { name: "PM17 공지 사진 올리기 (settings·business 둘 다 없음)", perms: ["users", "support"], run: () => call(import("@/app/api/admin/app-notices/upload-image/route"), "POST", req("/api/admin/app-notices/upload-image", "POST", {})) },
    { name: "PM12 회원 혜택 목록 (users 없음)", perms: [], run: () => call(import("@/app/api/admin/member-benefits/route"), "GET", req("/api/admin/member-benefits", "GET")) },
    { name: "PM12 회원 혜택 상세 (users 없음)", perms: [], run: () => call(import("@/app/api/admin/member-benefits/[id]/route"), "GET", req("/api/admin/member-benefits/b1", "GET"), params({ id: "b1" })) },
    { name: "PM4 감사 기록 목록 (최고관리자 아님)", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/audit-logs/route"), "GET", req("/api/admin/audit-logs", "GET")) },
    { name: "PM4 감사 기록 상세 (최고관리자 아님)", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/audit-logs/[id]/route"), "GET", req("/api/admin/audit-logs/x", "GET"), params({ id: "x" })) },
    { name: "PM11 관리자 목록 (최고관리자 아님)", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/staff/route"), "GET", req("/api/admin/staff", "GET")) },
    { name: "PM10 옛 문의 목록 (support 없음)", perms: ["users"], run: () => call(import("@/app/api/admin/member-notes/route"), "GET", req("/api/admin/member-notes", "GET")) },
    { name: "PM10 옛 문의 상세 (support 없음)", perms: ["users"], run: () => call(import("@/app/api/admin/member-notes/[threadId]/route"), "GET", req("/api/admin/member-notes/t1", "GET"), params({ threadId: "t1" })) },
    { name: "PM10 사장님 문의 목록 (support 없음)", perms: ["users"], run: () => call(import("@/app/api/admin/platform-inquiries/route"), "GET", req("/api/admin/platform-inquiries", "GET")) },
    { name: "PM3 회원 영구 삭제 (users 만)", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/users/[id]/delete/route"), "POST", req("/api/admin/users/u1/delete", "POST", { mode: "purge", reason: "시험 사유 입력" }), params({ id: "u1" })) },
    { name: "PM1 상품권 정산 지급 (business 만)", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/gift-certificates/payouts/route"), "POST", req("/api/admin/gift-certificates/payouts", "POST", {})) },
    { name: "PM1 상품권 현금화 처리", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/gift-certificates/cash-outs/[id]/route"), "POST", req("/api/admin/gift-certificates/cash-outs/c1", "POST", {}), params({ id: "c1" })) },
    { name: "PM1 상품권 회수", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/gift-certificates/recovery/route"), "POST", req("/api/admin/gift-certificates/recovery", "POST", {})) },
    { name: "PM1 상품권 정정", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/gift-certificates/instances/[id]/corrective/route"), "POST", req("/api/admin/gift-certificates/instances/i1/corrective", "POST", {}), params({ id: "i1" })) },
    { name: "PM1 상품권 프로모션 정산", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/gift-certificates/promo/settle/route"), "POST", req("/api/admin/gift-certificates/promo/settle", "POST", {})) },
    { name: "PM1 광고 신청 입금 확인 — 화면이 실제로 부르는 길 (finance 없음)", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/ad-applications/[id]/route"), "PATCH", req("/api/admin/ad-applications/a1", "PATCH", { action: "confirm_payment" }), params({ id: "a1" })) },
    { name: "PM9 일반 설정 칸 저장 (settings 없음)", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/app-settings/route"), "PUT", req("/api/admin/app-settings", "PUT", { settings: { defaultCurrency: "PHP" } })) },
    { name: "PM9 통째 교체 bundle (settings 없음)", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/app-settings/route"), "PUT", req("/api/admin/app-settings", "PUT", { bundle: { version: 1, settings: {}, changeLogs: [] } })) },
    { name: "PM1 캐시 충전 승인", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/business-cash-charges/route"), "POST", req("/api/admin/business-cash-charges", "POST", {})) },
    { name: "PM1 Coin→Cash 환율 정책", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/finance/conversion-policy/route"), "PATCH", req("/api/admin/finance/conversion-policy", "PATCH", {})) },
    { name: "PM1 수수료 게이트", perms: OPERATOR_C, run: () => call(import("@/app/api/admin/store-commission-ledger/gate/route"), "PUT", req("/api/admin/store-commission-ledger/gate", "PUT", {})) },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      who.permissions = c.perms;
      const r = await passesGuard(c.run);
      expect(r.passed, "권한 검사를 통과해 버림").toBe(false);
    });
  }
});

/** 처리기가 권한 거부 없이 끝나거나, 가드를 지나 DB 단계에서 멈췄으면(PASSED_GUARD) 통과 */
async function passesGuard(run: () => Promise<Response>): Promise<{ passed: boolean; permission?: string }> {
  try {
    const res = await run();
    const j = (await res.clone().json().catch(() => ({}))) as { error?: string; permission?: string };
    return { passed: !(res.status === 403 && (j.error === "forbidden_permission" || j.error === "forbidden")), permission: j.permission };
  } catch (e) {
    if (e instanceof Error && e.message === PASSED_GUARD) return { passed: true };
    throw e;
  }
}

describe("2단계 — 통과해야 함 (오늘 하던 일은 그대로)", () => {
  async function notForbidden(run: () => Promise<Response>) {
    expect((await passesGuard(run)).passed).toBe(true);
  }

  it("예전 point 키만 있어도 재무 처리(상품권 지급)는 통과 — 운영 DB 운영자 2명", async () => {
    who.permissions = [...OPERATOR_C, "point"];
    await notForbidden(() => call(import("@/app/api/admin/gift-certificates/payouts/route"), "POST", req("/api/admin/gift-certificates/payouts", "POST", {})));
  });

  it("탈퇴(withdraw)는 users 권한으로 계속 된다 — 영구 삭제만 최고관리자", async () => {
    who.permissions = OPERATOR_C;
    await notForbidden(() =>
      call(
        import("@/app/api/admin/users/[id]/delete/route"),
        "POST",
        req("/api/admin/users/u1/delete", "POST", { mode: "withdraw", reason: "시험 사유 입력" }),
        params({ id: "u1" })
      )
    );
  });

  it("최고관리자는 영구 삭제 권한 검사를 지난다", async () => {
    who.isSuperAdmin = true;
    await notForbidden(() =>
      call(
        import("@/app/api/admin/users/[id]/delete/route"),
        "POST",
        req("/api/admin/users/u1/delete", "POST", { mode: "purge", reason: "시험 사유 입력" }),
        params({ id: "u1" })
      )
    );
  });

  it("결정 2 — 마켓 회원 목록은 users 없이도 거래 Admin(O-2)으로 열린다", async () => {
    who.permissions = ["products"];
    await notForbidden(() => call(import("@/app/api/admin/trade/members/route"), "GET", req("/api/admin/trade/members", "GET")));
  });

  it("매장(사장님) 공지 사진은 business 키로 올린다 — settings 없는 운영자 3명도 그대로", async () => {
    who.permissions = OPERATOR_C;
    await notForbidden(() => call(import("@/app/api/admin/app-notices/upload-image/route"), "POST", req("/api/admin/app-notices/upload-image", "POST", {})));
  });

  it("O-2 — 마켓 › 거래 정책 칸만 저장하면 settings 없이도 거래 Admin 가드로 통과", async () => {
    const { TRADE_APP_SETTINGS_KEYS } = await import("@/lib/admin-settings/admin-settings-utils");
    who.permissions = OPERATOR_C;
    const key = TRADE_APP_SETTINGS_KEYS[0]!;
    await notForbidden(() => call(import("@/app/api/admin/app-settings/route"), "PUT", req("/api/admin/app-settings", "PUT", { settings: { [key]: 1 } })));
  });

  it("광고 신청 반려·승인은 ads 키로 그대로 (입금 확인만 finance)", async () => {
    who.permissions = OPERATOR_C;
    await notForbidden(() =>
      call(import("@/app/api/admin/ad-applications/[id]/route"), "PATCH", req("/api/admin/ad-applications/a1", "PATCH", { action: "reject" }), params({ id: "a1" }))
    );
  });

  it("한 회원의 쪽지 목록은 users 권한(회원 상세)으로도 열린다", async () => {
    who.permissions = ["users"];
    await notForbidden(() => call(import("@/app/api/admin/member-notes/route"), "GET", req("/api/admin/member-notes?memberUserId=u1", "GET")));
  });

  it("정보 공유 회원 상세(scope=community)의 쪽지 목록은 community 키로 열린다", async () => {
    who.permissions = ["community"];
    await notForbidden(() =>
      call(import("@/app/api/admin/member-notes/route"), "GET", req("/api/admin/member-notes?memberUserId=u1&scope=community", "GET"))
    );
  });
});
