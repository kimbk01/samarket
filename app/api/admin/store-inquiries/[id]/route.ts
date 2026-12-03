import { NextRequest, NextResponse } from "next/server";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { ADMIN_REASON_REQUIRED_CODE, parseAdminReason } from "@/lib/admin/operator-ux/admin-reason";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { invalidateOwnerStoreInquiriesListCache } from "@/lib/stores/owner-store-inquiries-list-cache";
import { invalidateOwnerHubBadgeCache } from "@/lib/chats/owner-hub-badge-cache";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 사장님 답변과 같은 최대 길이 (`/api/me/stores/[storeId]/inquiries/[inquiryId]`). */
const ANSWER_MAX_LENGTH = 8000;
/** 관리자 답변을 받는 상태 — 아직 답이 없는 문의만 (사장님 답변을 덮어쓰지 않는다 · 기록 보존). */
const ANSWERABLE_STATUSES = new Set(["open", "escalated"]);

type PatchBody = { action?: unknown; answer?: unknown; reason?: unknown };

/**
 * 어드민 감사 5단계 G3 — 관리자: 매장 문의 종료(`close`) · 관리자 답변(`answer`).
 * - 권한 = business(매장 쓰기) · 사유 필수 · 감사 기록(대상 매장, `store.inquiry_*`).
 * - 사장님 답변과 구분 = 기존 칸 `answered_by_user_id` 에 관리자 id (사장님 답변 = 사장님 id). DB 변경 없음.
 * - 본 상태 조건으로 저장(그사이 사장님이 답하거나 닫았으면 409).
 * - 「숨김」은 받지 않는다: 결정 9(고객 문의 글 숨김 추가 안 함 · 기록 보존)와 충돌하고 숨김 칸도 없다.
 */
export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;

  const { id } = await context.params;
  const iid = typeof id === "string" ? id.trim() : "";
  if (!iid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  let body: PatchBody;
  try {
    body = (await req.json()) as PatchBody;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const action = typeof body.action === "string" ? body.action.trim() : "";
  if (action !== "close" && action !== "answer") {
    return NextResponse.json({ ok: false, error: "unknown_action" }, { status: 400 });
  }
  const reason = parseAdminReason(body.reason);
  if (!reason) return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  const answer = typeof body.answer === "string" ? body.answer.trim() : "";
  if (action === "answer" && (!answer || answer.length > ANSWER_MAX_LENGTH)) {
    return NextResponse.json({ ok: false, error: "answer_required" }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const { data: row, error: qErr } = await sb
    .from("store_inquiries")
    .select("id, store_id, status, answer, answered_by_user_id")
    .eq("id", iid)
    .maybeSingle();
  if (qErr) return internalErrorResponse("load_failed", "[/api/admin/store-inquiries/[id] PATCH]", qErr, 500);
  if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const cur = row as { id: string; store_id: string; status: string | null; answer: string | null; answered_by_user_id: string | null };
  const prevStatus = String(cur.status ?? "open");

  let patch: Record<string, unknown>;
  if (action === "close") {
    if (prevStatus === "closed") return NextResponse.json({ ok: true, status: "closed" });
    patch = { status: "closed" };
  } else {
    if (!ANSWERABLE_STATUSES.has(prevStatus)) {
      return NextResponse.json({ ok: false, error: "already_answered", current: prevStatus }, { status: 409 });
    }
    patch = {
      answer,
      status: "answered",
      answered_by_user_id: gate.actor.userId,
      answered_at: new Date().toISOString(),
    };
  }

  const { data: updated, error: uErr } = await sb
    .from("store_inquiries")
    .update(patch)
    .eq("id", iid)
    .eq("status", prevStatus)
    .select("id");
  if (uErr) return internalErrorResponse("save_failed", "[/api/admin/store-inquiries/[id] PATCH]", uErr, 500);
  if (!Array.isArray(updated) || updated.length === 0) {
    return NextResponse.json({ ok: false, error: "status_changed" }, { status: 409 });
  }

  const nextStatus = String(patch.status);
  await appendAdminRouteAudit(sb, req, {
    actorId: gate.actor.userId,
    targetType: "store",
    targetId: cur.store_id,
    action: action === "close" ? "store.inquiry_close" : "store.inquiry_admin_answer",
    before: { inquiry_id: iid, status: prevStatus, answer: cur.answer, answered_by_user_id: cur.answered_by_user_id },
    after: {
      inquiry_id: iid,
      status: nextStatus,
      reason,
      ...(action === "answer" ? { answered_by: "admin", answer } : {}),
    },
  });

  // 사장님 문의 목록·허브 배지 캐시 (사장님 PATCH 와 같은 무효화)
  invalidateOwnerStoreInquiriesListCache(cur.store_id);
  const { data: st } = await sb.from("stores").select("owner_user_id").eq("id", cur.store_id).maybeSingle();
  const ownerId = String((st as { owner_user_id?: unknown } | null)?.owner_user_id ?? "").trim();
  if (ownerId) invalidateOwnerHubBadgeCache(ownerId);

  return NextResponse.json({ ok: true, status: nextStatus });
}
