import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { readAuditRequestIp } from "@/lib/admin/notification-campaigns/campaign-audit-log";
import { runCampaignBulkArchive } from "@/lib/admin/notification-campaigns/campaign-bulk-archive";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 일괄 처리는 목록에서 고른 줄만 — 목록 한 쪽 최대 크기(100) */
const NOTIFICATION_CAMPAIGN_BULK_MAX = 100;

/** 실제 발송을 일으키지 않는 동작만 (보낸 알림 목록 「삭제」=보관 · 「복원」). 같은 상태 기계·감사 기록을 쓴다. */
const BULK_ACTIONS = new Set(["archive", "unarchive"] as const);
type BulkAction = "archive" | "unarchive";

/**
 * POST `{ action: "archive" | "unarchive", ids: string[] }` — 보낸 알림 목록 일괄 보관·복원을 요청 1번으로
 * (어드민 감사 9단계 NS8 · 2026-12-04, 예전엔 건마다 `[campaignId]/actions` 요청).
 * 권한·상태 판정은 건별 route 와 같다(보관·복원은 발송 동작이 아님 → 활성 관리자). 결과는 건마다 돌려준다.
 */
export async function POST(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  let body: { action?: unknown; ids?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const action = typeof body.action === "string" ? body.action.trim() : "";
  if (!BULK_ACTIONS.has(action as BulkAction)) {
    return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
  }
  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.filter((v): v is string => typeof v === "string").map((v) => v.trim()).filter(Boolean))]
    : [];
  if (ids.length === 0) return NextResponse.json({ ok: false, error: "invalid_ids" }, { status: 400 });
  if (ids.length > NOTIFICATION_CAMPAIGN_BULK_MAX) {
    return NextResponse.json({ ok: false, error: "too_many_ids" }, { status: 400 });
  }

  const svc = tryCreateSupabaseServiceClient();
  if (!svc) return NextResponse.json({ ok: false, error: "server_misconfigured" }, { status: 503 });

  const ip = readAuditRequestIp(req.headers);
  /**
   * 재감사 v2 §5-6: 건마다 읽기 2 + 처리 + 감사(100건이면 400회 이상 차례로) → DB 함수 1회.
   * 판정(보관 가능 상태·이미 보관/보관 아님)과 감사 기록은 건별 route 와 같은 규칙을 한 트랜잭션에서 한다.
   */
  const results = await runCampaignBulkArchive(svc, {
    action: action as BulkAction,
    ids,
    actorId: admin.userId,
    ip,
  });
  return NextResponse.json({ ok: results.every((r) => r.ok), action, results });
}
