import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedUserId } from "@/lib/auth/api-session";
import { getSupabaseServer } from "@/lib/chat/supabase-server";
import { requireRegistrationForAction } from "@/lib/auth/require-registration-for-action.server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import {
  COMMUNITY_KEYWORD_ALERT_MAX_PER_USER,
  normalizeCommunityKeywordAlertInput,
} from "@/lib/community/keyword-alerts/keyword-alert-contract";
import {
  addCommunityKeywordAlert,
  listCommunityKeywordAlerts,
  removeCommunityKeywordAlert,
} from "@/lib/community/keyword-alerts/keyword-alerts.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 정보 공유 키워드 알림 (docs/audit/info-share-read-audit-2026-12-05.md §7)
 * GET — 내 키워드 목록 · POST { keyword } 또는 { keywords: [] }(예전 기기 저장값 1회 옮기기) — 추가 · DELETE ?keyword= — 삭제
 */
export async function GET() {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  try {
    const items = await listCommunityKeywordAlerts(getSupabaseServer(), auth.userId);
    return NextResponse.json({ ok: true, items, max: COMMUNITY_KEYWORD_ALERT_MAX_PER_USER });
  } catch (e) {
    return internalErrorResponse("load_failed", "[community/keyword-alerts GET]", e);
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  const body = (await req.json().catch(() => null)) as { keyword?: unknown; keywords?: unknown } | null;
  const raw: unknown[] = Array.isArray(body?.keywords) ? (body!.keywords as unknown[]).slice(0, COMMUNITY_KEYWORD_ALERT_MAX_PER_USER) : [body?.keyword];
  const keywords = [...new Set(raw.map(normalizeCommunityKeywordAlertInput).filter((k): k is string => !!k))];
  if (!keywords.length) return NextResponse.json({ ok: false, error: "invalid_keyword" }, { status: 400 });
  const registrationGate = await requireRegistrationForAction(auth.userId);
  if (registrationGate) return registrationGate;
  try {
    const sb = getSupabaseServer();
    for (const k of keywords) {
      const r = await addCommunityKeywordAlert(sb, auth.userId, k);
      if (!r.ok) {
        if (r.error === "keyword_alert_limit") {
          return NextResponse.json(
            { ok: false, error: "keyword_alert_limit", max: COMMUNITY_KEYWORD_ALERT_MAX_PER_USER },
            { status: 409 }
          );
        }
        return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
      }
    }
    const items = await listCommunityKeywordAlerts(sb, auth.userId);
    return NextResponse.json({ ok: true, items });
  } catch (e) {
    return internalErrorResponse("save_failed", "[community/keyword-alerts POST]", e);
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuthenticatedUserId();
  if (!auth.ok) return auth.response;
  const keyword = normalizeCommunityKeywordAlertInput(req.nextUrl.searchParams.get("keyword"));
  if (!keyword) return NextResponse.json({ ok: false, error: "invalid_keyword" }, { status: 400 });
  try {
    const sb = getSupabaseServer();
    const ok = await removeCommunityKeywordAlert(sb, auth.userId, keyword);
    if (!ok) return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
    const items = await listCommunityKeywordAlerts(sb, auth.userId);
    return NextResponse.json({ ok: true, items });
  } catch (e) {
    return internalErrorResponse("save_failed", "[community/keyword-alerts DELETE]", e);
  }
}
