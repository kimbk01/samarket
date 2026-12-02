/**
 * 재감사 v2 묶음 C — 거래 내역·거래 후기 조치 동작 (가짜 DB).
 * F-5 되돌리기 = 후기 원본을 운영 기록에 남긴 뒤 삭제 · B-4 분쟁 완료 확정 · V-3 숨김 저장 실패 = 실패 · 조치 이력 매핑 · 화면 주소 규칙.
 */
import "@/lib/i18n/admin-catalog";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

type Call = {
  table: string;
  op: "select" | "update" | "insert" | "delete";
  selectCols?: string;
  payload?: unknown;
  filters: Array<[string, string, unknown]>;
};
type Result = { data: unknown; error: unknown; count?: number | null };

const calls: Call[] = [];
let handler: (c: Call) => Result = () => ({ data: null, error: null });

function from(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  const b: Record<string, unknown> = {};
  const chain =
    (fn: (...a: unknown[]) => void) =>
    (...a: unknown[]) => {
      fn(...a);
      return b;
    };
  const filter = (kind: string) => chain((c, v) => call.filters.push([kind, String(c), v]));
  const resolve = () => {
    calls.push(call);
    return Promise.resolve(handler(call));
  };
  Object.assign(b, {
    select: chain((cols) => {
      if (call.op === "select") call.selectCols = String(cols ?? "*");
    }),
    update: chain((p) => {
      call.op = "update";
      call.payload = p;
    }),
    insert: chain((p) => {
      call.op = "insert";
      call.payload = p;
    }),
    delete: chain(() => {
      call.op = "delete";
    }),
    eq: filter("eq"),
    neq: filter("neq"),
    in: filter("in"),
    is: filter("is"),
    order: chain(() => undefined),
    limit: chain(() => undefined),
    maybeSingle: resolve,
    single: resolve,
    then: (ok: (v: Result) => unknown, err?: (e: unknown) => unknown) => resolve().then(ok, err),
  });
  return b;
}
const rpcCalls: string[] = [];
const fakeSb = {
  from,
  rpc: async (fn: string) => {
    rpcCalls.push(fn);
    return { data: { ok: true }, error: null };
  },
};

vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({
  requireTradeAdmin: async () => ({ ok: true, userId: "admin-1", actor: { userId: "admin-1" }, sb: fakeSb }),
}));
vi.mock("@/lib/admin/verify-admin-user-server", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getServiceOrAnonClient: () => fakeSb,
}));
vi.mock("@/lib/env/runtime", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  requireSupabaseEnv: () => ({ ok: true, url: "http://db.local", anonKey: "anon", serviceKey: "service" }),
}));
vi.mock("@/lib/i18n/admin-server-language", () => ({ adminServerText: async (k: string) => k }));
vi.mock("@/lib/trust/trust-event-ledger", () => ({
  reverseTrustEvent: async () => undefined,
  recomputeMemberTrustSnapshot: async () => undefined,
}));
vi.mock("@/lib/posts/post-detail-shared-cache.server", () => ({ invalidateTradePostDetailSharedCache: () => undefined }));
vi.mock("@/lib/trade/ops-trade-policy", () => ({
  fetchOpsTradePolicy: async () => ({ buyerReviewDeadlineDays: 14 }),
  reviewDeadlineIsoFromNow: () => "2026-12-16T00:00:00.000Z",
}));
vi.mock("@/lib/notifications/append-user-notification", () => ({ appendUserNotification: async () => undefined }));
vi.mock("@/lib/notifications/notification-user-language", () => ({ loadNotificationUserLanguage: async () => "ko" }));
vi.mock("@/lib/notifications/trade-notification-room-id-server", () => ({
  resolveTradeNotificationMessengerRoomId: async () => "cm1",
}));
vi.mock("@/lib/trade/trade-rating", () => ({ decideTradeRatingDispute: async () => ({ ok: true }) }));

import { POST as revertPOST } from "@/app/api/admin/trade-flow/revert/route";
import { POST as confirmPOST } from "@/app/api/admin/trade-flow/confirm-buyer/route";
import { POST as reviewActionPOST } from "@/app/api/admin/transaction-reviews/[id]/action/route";
import { mapAdminTransactionReviewLogRow } from "@/lib/admin-reviews/admin-transaction-review-logs";
import {
  adminTradeDealChatHref,
  adminTradeDealReportsHref,
  resolveTradeDealTab,
} from "@/lib/admin/trade-flow/trade-deal-links";
import { adminReviewChatHref } from "@/lib/admin-reviews/admin-review-links";

const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  calls.length = 0;
  rpcCalls.length = 0;
  handler = () => ({ data: null, error: null });
});

describe("거래 되돌리기 — F-5 후기 원본을 운영 기록에 남긴 뒤에만 지운다 (고유 인덱스 때문에 숨김 보존 불가)", () => {
  const reviewRows = [
    { id: "rv1", room_id: "pc1", reviewer_id: "b1", reviewee_id: "s1", public_review_type: "good", review_comment: "친절" },
    { id: "rv2", room_id: "pc1", reviewer_id: "s1", reviewee_id: "b1", public_review_type: "bad", review_comment: null },
  ];
  const base = (c: Call): Result => {
    if (c.table === "product_chats" && c.op === "select")
      return { data: { id: "pc1", post_id: "p1", buyer_id: "b1", seller_id: "s1", trade_flow_status: "dispute" }, error: null };
    if (c.table === "posts" && c.op === "select") return { data: { id: "p1", status: "sold", sold_buyer_id: "b1" }, error: null };
    if (c.table === "transaction_reviews" && c.op === "select" && c.selectCols === "*") return { data: reviewRows, error: null };
    // 최종 감사 D4: 대상 거래만 · 현재 상태 조건 갱신 — 갱신된 행을 돌려준다
    if (c.table === "product_chats" && c.op === "update") return { data: [{ id: "pc1" }], error: null };
    return { data: [], error: null };
  };

  it("후기 원본 전체를 audit_logs before_json 에 먼저 쓰고 → 그다음 삭제 → 다시 거래하면 새 후기 가능", async () => {
    handler = base;
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "분쟁 확인 결과 거래 취소" }));
    expect((await res.json()).ok).toBe(true);
    const snapIdx = calls.findIndex((c) => c.table === "audit_logs" && c.op === "insert" && Array.isArray(c.payload));
    const delIdx = calls.findIndex((c) => c.table === "transaction_reviews" && c.op === "delete");
    expect(snapIdx).toBeGreaterThanOrEqual(0);
    expect(delIdx).toBeGreaterThan(snapIdx);
    const snap = calls[snapIdx].payload as Array<Record<string, unknown>>;
    expect(snap.map((r) => `${r.target_type}:${r.target_id}:${r.action}`)).toEqual([
      "transaction_review:rv1:transaction_review.delete_by_trade_revert",
      "transaction_review:rv2:transaction_review.delete_by_trade_revert",
    ]);
    expect(snap[0].before_json).toEqual(reviewRows[0]);
    expect(snap[0].after_json).toEqual({ deleted: true, reason: "분쟁 확인 결과 거래 취소", room_id: "pc1" });
    expect(calls[delIdx].filters).toContainEqual(["in", "id", ["rv1", "rv2"]]);
    expect(calls.some((c) => c.table === "transaction_reviews" && c.op === "update")).toBe(false);
  });

  // 재감사: 거래 상태를 먼저 조건부로 되돌리고, 뒤 단계(후기 기록·삭제)가 실패하면 거래 상태를 원래대로 돌려 놓는다
  const dealUpdates = () => calls.filter((c) => c.table === "product_chats" && c.op === "update");
  it("운영 기록 쓰기가 실패하면 후기를 지우지 않고 거래 상태를 원래대로 · 글·신뢰 기록 안 바꿈", async () => {
    handler = (c) => (c.table === "audit_logs" && c.op === "insert" ? { data: null, error: { message: "denied" } } : base(c));
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "사유 입력" }));
    expect(res.status).toBe(500);
    expect(calls.some((c) => c.table === "transaction_reviews" && c.op === "delete")).toBe(false);
    const ups = dealUpdates();
    expect(ups).toHaveLength(2);
    expect((ups[1].payload as Record<string, unknown>).trade_flow_status).toBe("dispute");
    expect(calls.some((c) => c.table === "trust_events")).toBe(false);
    expect(calls.some((c) => c.table === "posts" && c.op === "update")).toBe(false);
  });

  it("후기 삭제가 실패하면 거래 상태를 원래대로 · 글 안 바꿈", async () => {
    handler = (c) => (c.table === "transaction_reviews" && c.op === "delete" ? { data: null, error: { message: "denied" } } : base(c));
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "사유 입력" }));
    expect(res.status).toBe(500);
    const ups = dealUpdates();
    expect((ups.at(-1)?.payload as Record<string, unknown>).trade_flow_status).toBe("dispute");
    expect(calls.some((c) => c.table === "posts" && c.op === "update")).toBe(false);
  });

  it("그사이 거래 상태가 바뀌었으면(조건부 갱신 0행) 409 · 후기·신뢰 기록·글을 하나도 건드리지 않음", async () => {
    handler = (c) => (c.table === "product_chats" && c.op === "update" ? { data: [], error: null } : base(c));
    const res = await revertPOST(post("/api/admin/trade-flow/revert", { roomId: "pc1", reason: "사유 입력" }));
    expect(res.status).toBe(409);
    expect(calls.some((c) => c.table === "audit_logs" && c.op === "insert")).toBe(false);
    expect(calls.some((c) => c.table === "transaction_reviews" && c.op === "delete")).toBe(false);
    expect(calls.some((c) => c.table === "trust_events")).toBe(false);
    expect(rpcCalls).not.toContain("admin_trade_post_set_stage");
    expect(calls.some((c) => c.table === "posts" && c.op === "update")).toBe(false);
  });
});

describe("완료 확정 — B-4 분쟁 거래도 관리자가 확정", () => {
  it("dispute → buyer_confirmed (같은 상태 조건으로 갱신) · 감사 before=dispute", async () => {
    handler = (c) => {
      if (c.table === "product_chats" && c.op === "select")
        return { data: { id: "pc1", trade_flow_status: "dispute", post_id: "p1", buyer_id: "b1", seller_id: "s1", community_messenger_room_id: "cm1", seller_completed_at: "2026-06-08T09:56:06Z" }, error: null };
      if (c.table === "product_chats" && c.op === "update") return { data: [{ id: "pc1" }], error: null };
      return { data: [], error: null };
    };
    const res = await confirmPOST(post("/api/admin/trade-flow/confirm-buyer", { roomId: "pc1", reason: "구매자 수령 확인" }));
    expect((await res.json()).ok).toBe(true);
    const upd = calls.find((c) => c.table === "product_chats" && c.op === "update");
    expect((upd?.payload as Record<string, unknown>).trade_flow_status).toBe("buyer_confirmed");
    expect(upd?.filters).toContainEqual(["eq", "trade_flow_status", "dispute"]);
    const audit = calls.find((c) => c.table === "audit_logs" && c.op === "insert")?.payload as Record<string, unknown>;
    expect(audit.before_json).toEqual({ trade_flow_status: "dispute" });
  });

  it("판매자 완료 없는 분쟁(대화 중 구매자 문제 신고)은 확정 불가 409 · 갱신 없음", async () => {
    handler = (c) =>
      c.table === "product_chats" && c.op === "select"
        ? { data: { id: "pc1", trade_flow_status: "dispute", post_id: "p1", buyer_id: "b1", seller_id: "s1", community_messenger_room_id: "cm1", seller_completed_at: null }, error: null }
        : { data: [], error: null };
    const res = await confirmPOST(post("/api/admin/trade-flow/confirm-buyer", { roomId: "pc1", reason: "구매자 수령 확인" }));
    expect(res.status).toBe(409);
    expect(calls.some((c) => c.table === "product_chats" && c.op === "update")).toBe(false);
  });

  it("대화 중 거래는 확정 불가(409) · 사유 없으면 400", async () => {
    handler = (c) =>
      c.table === "product_chats" && c.op === "select"
        ? { data: { id: "pc1", trade_flow_status: "chatting", post_id: "p1", buyer_id: "b1", seller_id: "s1" }, error: null }
        : { data: [], error: null };
    expect((await confirmPOST(post("/api/admin/trade-flow/confirm-buyer", { roomId: "pc1", reason: "사유 입력" }))).status).toBe(409);
    expect((await confirmPOST(post("/api/admin/trade-flow/confirm-buyer", { roomId: "pc1", reason: "" }))).status).toBe(400);
  });
});

describe("후기 숨김·해제 — V-3 저장 실패는 실패로", () => {
  const ctx = { params: Promise.resolve({ id: "rv1" }) };
  const found = (c: Call): Result =>
    c.table === "transaction_reviews" && c.op === "select"
      ? { data: { id: "rv1", reviewee_id: "u2", is_hidden_by_admin: false }, error: null }
      : { data: [], error: null };

  it("칸 없음 오류(42703)를 삼키지 않는다 → 500 · 감사 기록 없음", async () => {
    handler = (c) =>
      c.table === "transaction_reviews" && c.op === "update"
        ? { data: null, error: { message: 'column "is_hidden_by_admin" does not exist (42703)' } }
        : found(c);
    const res = await reviewActionPOST(post("/x", { action: "hide_review", note: "욕설 포함" }), ctx);
    expect(res.status).toBe(500);
    expect(calls.some((c) => c.table === "audit_logs")).toBe(false);
  });

  it("숨김 성공 → is_hidden_by_admin=true · admin_note · 감사 before/after", async () => {
    handler = (c) => (c.table === "transaction_reviews" && c.op === "update" ? { data: [{ id: "rv1" }], error: null } : found(c));
    const res = await reviewActionPOST(post("/x", { action: "hide_review", note: "욕설 포함" }), ctx);
    expect((await res.json()).ok).toBe(true);
    const upd = calls.find((c) => c.table === "transaction_reviews" && c.op === "update");
    expect(upd?.payload).toEqual({ is_hidden_by_admin: true, admin_note: "욕설 포함" });
    const audit = calls.find((c) => c.table === "audit_logs")?.payload as Record<string, unknown>;
    expect(audit.action).toBe("transaction_review.hide_review");
    expect(audit.before_json).toEqual({ is_hidden_by_admin: false });
  });

  it("갱신된 행이 없으면 409", async () => {
    handler = (c) => (c.table === "transaction_reviews" && c.op === "update" ? { data: [], error: null } : found(c));
    const res = await reviewActionPOST(post("/x", { action: "restore_review", note: "오해 해소" }), ctx);
    expect(res.status).toBe(409);
  });
});

describe("조치 이력 매핑 · 화면 주소", () => {
  it("audit_logs 행 → 동작·관리자·사유", () => {
    const log = mapAdminTransactionReviewLogRow(
      { id: "a1", actor_id: "admin-1", action: "transaction_review.hide_by_trade_revert", after_json: { reason: "분쟁 취소" }, created_at: "2026-12-02T01:00:00Z" },
      { "admin-1": "운영자" }
    );
    expect(log).toEqual({ id: "a1", action: "hide_by_trade_revert", adminNickname: "운영자", note: "분쟁 취소", createdAt: "2026-12-02T01:00:00Z" });
  });

  it("채팅방 = 관리자 채팅방 상세 (메신저 방 우선) · 신고 보기 = 거래 신고 전체 탭 + 거래방", () => {
    expect(adminTradeDealChatHref({ id: "pc1", messengerRoomId: "cm1" }, "")).toBe("/admin/chats/messenger/cm1");
    expect(adminTradeDealChatHref({ id: "pc1", messengerRoomId: null }, "")).toBe("/admin/chats/pc1");
    // 구매자 문제 신고(chat_room) = 거래 신고 › 거래 채팅 탭 · 전체 상태 · 이 방 (거래글 탭에는 안 나온다)
    expect(adminTradeDealReportsHref({ id: "pc1" })).toBe("/admin/trade/reports?scope=chat&status=all&target=pc1");
    expect(adminTradeDealReportsHref({ id: "pc1", reportTargetId: "cm1" })).toBe("/admin/trade/reports?scope=chat&status=all&target=cm1");
    expect(adminReviewChatHref({ transactionId: "pc1" })).toBe("/admin/chats/pc1");
  });

  it("탭: tab 우선 · 옛 panel=complete → 진행 중(구매자 확정 대기, 최종 감사 M3) · postId → 전체 · 기본 진행 중", () => {
    const sp = (q: string) => new URLSearchParams(q);
    expect(resolveTradeDealTab(sp("tab=dispute"))).toBe("dispute");
    expect(resolveTradeDealTab(sp("panel=complete"))).toBe("in_progress");
    expect(resolveTradeDealTab(sp("postId=p1"))).toBe("all");
    expect(resolveTradeDealTab(sp(""))).toBe("in_progress");
    expect(resolveTradeDealTab(sp("tab=bogus"))).toBe("in_progress");
  });
});
