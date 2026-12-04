import { NextRequest, NextResponse } from "next/server";
import { requireCommunityAdmin } from "@/lib/admin/community-admin/community-admin-guards";
import { appendCommunityAdminAudit } from "@/lib/admin/community-admin/community-admin-audit";
import { parseCommunityPinScope } from "@/lib/admin/community-admin/community-post-pin";
import { invalidateCommunityFeedTopCandidatesCache } from "@/lib/community-feed/community-feed-top-candidates-cache.server";
import { invalidateCommunityPostDetailSharedCache } from "@/lib/posts/post-detail-shared-cache.server";
import { isMissingRpcError } from "@/lib/admin/community-admin/community-admin-read-server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PINNED = 100;

/**
 * POST /api/admin/community/notices/pin-order — 상단 고정 순서 변경 (정보 공유 설계 §4-3 C8 · 서버 1회 저장).
 * body: { scope: 'feed'|'topic', topicId?: string (scope=topic 필수), ids: string[] (위에서부터 보일 순서) }
 * 앱 피드 상단은 `pin_rank` 오름차순(`selectCommunityFeedTopRows`) — 받은 순서대로 0,1,2… 를 쓴다.
 * 저장 = DB 함수 `admin_set_community_pin_order` 한 번(한 트랜잭션 · 고정 함수와 같은 잠금). 화면이 본 고정 글 묶음과 지금 묶음이 다르면 409 `stale` + 지금 묶음.
 * → 200 { ok, ids, changed } · 400 invalid_scope|topic_required|ids_required · 409 stale
 */
export async function POST(req: NextRequest) {
  const admin = await requireCommunityAdmin("content");
  if (!admin.ok) return admin.response;
  const { sb } = admin;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });

  const scope = parseCommunityPinScope(body.scope);
  if (!scope) return NextResponse.json({ ok: false, error: "invalid_scope" }, { status: 400 });
  const topicId = typeof body.topicId === "string" ? body.topicId.trim() : "";
  if (scope === "topic" && !topicId) return NextResponse.json({ ok: false, error: "topic_required" }, { status: 400 });
  const rawIds = Array.isArray(body.ids) ? body.ids : null;
  const ids = rawIds ? [...new Set(rawIds.filter((x): x is string => typeof x === "string").map((x) => x.trim()).filter(Boolean))] : [];
  if (ids.length === 0 || ids.length > MAX_PINNED || (rawIds && ids.length !== rawIds.length)) {
    return NextResponse.json({ ok: false, error: "ids_required" }, { status: 400 });
  }

  // 이전 순서(감사 기록·바뀐 글 계산용) — 저장 자체는 DB 함수 한 번(원자적 · 고정 함수와 같은 잠금 · 묶음 다르면 stale)
  const nowIso = new Date().toISOString();
  let q = sb
    .from("community_posts")
    .select("id, pin_rank")
    .not("pinned_at", "is", null)
    .eq("status", "active")
    .eq("pin_scope", scope)
    .or(`pinned_until.is.null,pinned_until.gt."${nowIso}"`)
    .limit(MAX_PINNED);
  if (scope === "topic") q = q.eq("topic_id", topicId);
  const { data, error } = await q;
  if (error) return internalErrorResponse("save_failed", "[/api/admin/community/notices/pin-order POST]", error);
  const current = (data ?? []) as Array<{ id: string; pin_rank?: number | null }>;
  const rankOf = new Map(current.map((r) => [String(r.id), Number(r.pin_rank ?? 0) || 0]));

  const { data: rpcData, error: rpcErr } = await sb.rpc("admin_set_community_pin_order", {
    p_scope: scope,
    p_topic_id: scope === "topic" ? topicId : null,
    p_ids: ids,
  });
  if (rpcErr) {
    if (isMissingRpcError(rpcErr)) {
      return NextResponse.json({ ok: false, error: "rpc_missing", rpc: "admin_set_community_pin_order" }, { status: 503 });
    }
    return NextResponse.json({ ok: false, error: "update_failed" }, { status: 500 });
  }
  const r = (rpcData ?? {}) as { ok?: boolean; error?: string; current_ids?: string[] };
  if (r.ok !== true) {
    if (r.error === "stale") return NextResponse.json({ ok: false, error: "stale", ids: r.current_ids ?? [] }, { status: 409 });
    return NextResponse.json({ ok: false, error: r.error || "update_failed" }, { status: 400 });
  }

  const changed = ids.filter((id, i) => rankOf.get(id) !== i);
  // 감사 기록은 글마다 독립 — 동시에 쓰고, 하나라도 실패하면 응답에 경고 (최종 점검 2026-12-03)
  const audits = await Promise.all(
    changed.map((id) =>
      appendCommunityAdminAudit(sb, req, {
        actorId: admin.userId,
        targetType: "community_post",
        targetId: id,
        action: "community_post.pin_order",
        before: { pin_scope: scope, pin_rank: rankOf.get(id) ?? 0 },
        after: { pin_scope: scope, pin_rank: ids.indexOf(id), ...(scope === "topic" ? { topic_id: topicId } : {}) },
      })
    )
  );
  if (changed.length) {
    invalidateCommunityFeedTopCandidatesCache();
    invalidateCommunityPostDetailSharedCache(changed);
  }
  const auditFailed = audits.some((a) => !a.ok);
  return NextResponse.json({ ok: true, ids, changed, ...(auditFailed ? { audit_warning: "audit_failed" } : {}) });
}
