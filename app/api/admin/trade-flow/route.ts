import { NextRequest, NextResponse } from "next/server";
import { requireTradeAdmin } from "@/lib/admin/trade-admin/trade-admin-guards";
import { listTradeDeals, parseTradeDealListParams } from "@/lib/admin/trade-flow/trade-deal-list";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 본문(POST) 키 = 쿼리(GET) 키 */
const PARAM_KEYS = [
  "limit",
  "offset",
  "tab",
  "postId",
  "productChatId",
  "from",
  "to",
  "dateField",
  "seller",
  "buyer",
  "categoryId",
  "q",
  "stage",
  "logsLimit",
  "logsOffset",
] as const;

/**
 * 「거래 내역」 목록 — 재감사 v2 F-1·F-2·F-3·F-6 (docs/audit/admin-trade-market-audit-2026-12-02.md §4-4).
 * 한 줄 = product_chats 1행 · 탭(진행 중·완료·분쟁·보관·전체) 서버 건수 · 거름(기간·판매자·구매자·주제·제목) · 서버 페이지.
 * 응답: `{ ok, tab, stage, sessions, sessionsTotal, counts, awaitingBuyerCount, limit, offset, categories, memberMatchCapped,
 *   postMatchCapped, trustEvents, trustEventsTotal }` — 최종 감사 M3(stage=awaiting_buyer)·D14(trust_events)·B4·B5.
 * 거래 후기 목록은 이 화면에서 뺐다(F-6 — 「거래 후기」 한 곳).
 * 서비스 롤만 사용 (D-40: 익명 키 대체 조회 없음) — 게이트가 서비스 클라이언트를 준다.
 */
type TradeAdminGate = Extract<Awaited<ReturnType<typeof requireTradeAdmin>>, { ok: true }>;

async function respond(admin: TradeAdminGate, sp: URLSearchParams) {
  const result = await listTradeDeals(admin.sb, parseTradeDealListParams(sp));
  if (!result.ok) return adminErrorResponse(result.error, 500);
  return NextResponse.json(result);
}

export async function GET(req: NextRequest) {
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  return respond(admin, req.nextUrl.searchParams);
}

export async function POST(req: NextRequest) {
  // 재감사 v2 §4-8: 관리자 확인 먼저, 본문은 그 뒤
  const admin = await requireTradeAdmin();
  if (!admin.ok) return admin.response;
  const body = ((await req.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  const sp = new URLSearchParams();
  for (const k of PARAM_KEYS) {
    const v = body[k];
    if (typeof v === "string" || typeof v === "number") sp.set(k, String(v));
  }
  return respond(admin, sp);
}
