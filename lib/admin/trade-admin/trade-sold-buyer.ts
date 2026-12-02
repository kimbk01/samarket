/**
 * 거래글 구매자 찾기 단일 정의 — 최종 감사 U4 (docs/audit/admin-trade-market-final-audit-2026-12-02.md §2).
 * 판매 단계 정정(`/status`) · 강제 완료(`/trade-override`) · 구매자 후보(`/buyers`)가 이 파일만 쓴다
 * (예전에는 세 곳에 복사본이 있어 규칙이 어긋났다).
 *
 * 구매자 후보 = 이 글의 거래 채팅(`product_chats`) 구매자. 판매자 본인·탈퇴 회원 거부는 DB 함수
 * `admin_trade_post_set_stage` 가 한다(`invalid_buyer`, D17) — 여기서는 형식·후보만 정한다.
 */
import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { communityAdminUuidOrNull } from "@/lib/admin/community-admin/community-admin-period";
import { adminServerText } from "@/lib/i18n/admin-server-language";
import { callTradeAdminRpc, type TradeRpcResult } from "@/lib/admin/trade-admin/trade-admin-rpc";

/** 후보를 읽는 최대 거래 채팅 수 (화면 선택 칸과 같은 값) */
export const TRADE_BUYER_CANDIDATE_LIMIT = 50;

export type TradeBuyerCandidate = { productChatId: string; buyerId: string; tradeFlowStatus: string | null };

export async function loadTradePostBuyerCandidates(
  sb: SupabaseClient,
  postId: string
): Promise<{ ok: true; buyers: TradeBuyerCandidate[]; uniqueBuyerIds: string[] } | { ok: false; error: string }> {
  const { data, error } = await sb
    .from("product_chats")
    .select("id, buyer_id, trade_flow_status, created_at")
    .eq("post_id", postId)
    .order("created_at", { ascending: false })
    .limit(TRADE_BUYER_CANDIDATE_LIMIT);
  if (error) return { ok: false, error: String(error.message ?? error) };
  const buyers: TradeBuyerCandidate[] = [];
  for (const r of (Array.isArray(data) ? data : []) as { id?: string; buyer_id?: string | null; trade_flow_status?: string | null }[]) {
    const buyerId = typeof r.buyer_id === "string" ? r.buyer_id.trim() : "";
    if (!buyerId) continue;
    buyers.push({ productChatId: String(r.id ?? ""), buyerId, tradeFlowStatus: r.trade_flow_status ?? null });
  }
  return { ok: true, buyers, uniqueBuyerIds: [...new Set(buyers.map((b) => b.buyerId))] };
}

/** 요청 값 → 구매자 id. 비었으면 null, 형식이 틀리면 "invalid" */
export function readTradeBuyerIdInput(v: unknown): string | null | "invalid" {
  if (typeof v !== "string" || !v.trim()) return null;
  return communityAdminUuidOrNull(v) ?? "invalid";
}

export type TradeSoldBuyerResolution =
  | { ok: true; buyerId: string }
  | { ok: false; code: "need_sold_buyer"; reason: "none" | "multiple"; candidates: string[] }
  | { ok: false; code: "server_error" };

/**
 * 거래완료로 바꿀 때의 구매자 — 지정값 → 지금 구매자 → 예약 구매자 → 거래 채팅 구매자가 1명이면 그 사람.
 * 0명·여러 명이면 화면이 고르게 한다(need_sold_buyer).
 */
export async function resolveTradeSoldBuyer(
  sb: SupabaseClient,
  postId: string,
  before: { sold_buyer_id?: unknown; reserved_buyer_id?: unknown } | null,
  requested: string | null
): Promise<TradeSoldBuyerResolution> {
  if (requested) return { ok: true, buyerId: requested };
  const pick = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : "");
  const existing = pick(before?.sold_buyer_id) || pick(before?.reserved_buyer_id);
  if (existing) return { ok: true, buyerId: existing };
  const cands = await loadTradePostBuyerCandidates(sb, postId);
  if (!cands.ok) return { ok: false, code: "server_error" };
  if (cands.uniqueBuyerIds.length === 1) return { ok: true, buyerId: cands.uniqueBuyerIds[0]! };
  return {
    ok: false,
    code: "need_sold_buyer",
    reason: cands.uniqueBuyerIds.length === 0 ? "none" : "multiple",
    candidates: cands.uniqueBuyerIds,
  };
}

/** 구매자를 못 정했을 때 응답 (400 · code=need_sold_buyer → 화면이 구매자 선택 칸을 필수로) */
export async function tradeSoldBuyerErrorResponse(r: Exclude<TradeSoldBuyerResolution, { ok: true }>): Promise<NextResponse> {
  if (r.code === "server_error") return NextResponse.json({ ok: false, error: "server_error" }, { status: 500 });
  const message =
    r.reason === "none"
      ? await adminServerText("admin_trade_f_err_no_buyer")
      : await adminServerText("admin_trade_f_err_multi_buyer", { n: r.candidates.length });
  return NextResponse.json(
    { ok: false, error: "need_sold_buyer", code: "need_sold_buyer", message, candidates: r.candidates },
    { status: 400 }
  );
}

/** 구매자 형식 오류 응답 */
export async function tradeBuyerIdInvalidResponse(): Promise<NextResponse> {
  return NextResponse.json(
    { ok: false, error: "invalid_buyer_id", code: "invalid_buyer_id", message: await adminServerText("admin_trade_f_err_buyer_id") },
    { status: 400 }
  );
}

/**
 * 판매 단계 DB 함수 호출 — `invalid_buyer`(판매자 본인·탈퇴 회원, D17)는 400 + 운영자 문구로 바꾼다.
 */
export async function callTradePostSetStage(sb: SupabaseClient, args: Record<string, unknown>): Promise<TradeRpcResult> {
  const res = await callTradeAdminRpc(sb, "admin_trade_post_set_stage", args);
  if (res.ok) return res;
  const body = (await res.response
    .clone()
    .json()
    .catch(() => ({}))) as Record<string, unknown>;
  if (body.error === "invalid_buyer") {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "invalid_buyer", code: "invalid_buyer", message: await adminServerText("admin_trade_f_err_invalid_buyer") },
        { status: 400 }
      ),
    };
  }
  return res;
}
