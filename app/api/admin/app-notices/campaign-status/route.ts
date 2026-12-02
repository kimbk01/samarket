import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { isAdminListUuid } from "@/lib/admin/pagination/parse-admin-list-page";
import { groupAppNoticeCampaigns, type AppNoticeCampaignRow } from "@/lib/notices/admin-app-notice-campaigns";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 한 번에 묻는 공지 수 상한 (목록 한 쪽 최대 100) */
const MAX_IDS = 100;
/** 공지 1건 상세 기록 상한 */
const HISTORY_LIMIT = 50;

/**
 * GET /api/admin/app-notices/campaign-status?ids=a,b,c[&history=1]
 * 플랫폼 감사 v3 §3-10: 공지 id 별 연결 알림 캠페인(모든 상태)을 서버에서 묶어 준다 —
 * 예전 「알림」 열은 최근 20건 캠페인만 보고 「미발송」을 거짓으로 표시했다.
 * `target_payload.appNoticeId` 또는 `target_payload.content_id` 로 연결된 캠페인
 * (`campaign-input.ts` `readBoundContentId` 와 같은 키).
 * - 응답 `byNotice[id] = { latest, count }` · `history=1`(id 1개) 이면 `items` 도 준다(최근 50건).
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const params = req.nextUrl.searchParams;
  const ids = [
    ...new Set(
      String(params.get("ids") ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => isAdminListUuid(s))
    ),
  ].slice(0, MAX_IDS);
  if (ids.length === 0) return NextResponse.json({ ok: true, byNotice: {} });
  const withHistory = params.get("history") === "1" && ids.length === 1;

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const list = ids.join(",");
  const { data, error } = await sb
    .from("admin_notification_campaigns")
    .select("id, title, status, channel, sent_at, scheduled_at, created_at, target_payload")
    .or(`target_payload->>appNoticeId.in.(${list}),target_payload->>content_id.in.(${list})`)
    .order("created_at", { ascending: false })
    .limit(withHistory ? HISTORY_LIMIT : MAX_IDS * 20);

  if (error) {
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }

  const byNotice = groupAppNoticeCampaigns((data ?? []) as AppNoticeCampaignRow[], ids, withHistory);
  return NextResponse.json({ ok: true, byNotice });
}
