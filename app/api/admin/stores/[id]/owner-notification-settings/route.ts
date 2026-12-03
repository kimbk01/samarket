import { NextRequest, NextResponse } from "next/server";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { isMissingPreferenceRelationError } from "@/lib/notifications/policy/notification-preference-relation-errors";
import {
  OWNER_NOTIFICATION_SETTINGS_DEFAULTS,
  OWNER_NOTIFICATION_SETTINGS_SELECT,
  normalizeOwnerNotificationSettingsRow,
} from "@/lib/notifications/owner-notification-settings-row";
import { internalErrorResponse } from "@/lib/security/internal-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 어드민 감사 5단계 — 매장 상세 「사장님 알림 설정」 읽기 전용 칸.
 * 매장 사장님 계정의 `owner_notification_settings` 를 사장님 화면과 같은 기본값·정규화로 돌려준다. 쓰기 없음.
 * 조회 = 관리자 전원 (매장 상세 GET 과 같은 판정). 요청당 DB 2회(매장 사장님 id · 설정 행).
 */
export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const { id } = await context.params;
  const sid = typeof id === "string" ? id.trim() : "";
  if (!sid) return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });

  const sb = tryGetSupabaseForStores();
  if (!sb) return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });

  const { data: store, error: storeErr } = await sb.from("stores").select("id, owner_user_id").eq("id", sid).maybeSingle();
  if (storeErr) return internalErrorResponse("load_failed", "[admin/stores/[id]/owner-notification-settings]", storeErr, 500);
  if (!store) return NextResponse.json({ ok: false, error: "store_not_found" }, { status: 404 });
  const ownerUserId = String((store as { owner_user_id?: unknown }).owner_user_id ?? "").trim();
  if (!ownerUserId) {
    return NextResponse.json({ ok: true, settings: OWNER_NOTIFICATION_SETTINGS_DEFAULTS, saved: false });
  }

  const { data, error } = await sb
    .from("owner_notification_settings")
    .select(OWNER_NOTIFICATION_SETTINGS_SELECT)
    .eq("user_id", ownerUserId)
    .maybeSingle();
  if (error) {
    if (isMissingPreferenceRelationError(error)) {
      return NextResponse.json({ ok: true, settings: OWNER_NOTIFICATION_SETTINGS_DEFAULTS, saved: false, table_missing: true });
    }
    return internalErrorResponse("load_failed", "[admin/stores/[id]/owner-notification-settings]", error, 500);
  }
  return NextResponse.json({
    ok: true,
    settings: normalizeOwnerNotificationSettingsRow(data as Record<string, unknown> | null),
    saved: Boolean(data),
  });
}
