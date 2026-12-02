import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { isAdminListUuid } from "@/lib/admin/pagination/parse-admin-list-page";
import { groupAppNoticeCampaigns, type AppNoticeCampaignRow } from "@/lib/notices/admin-app-notice-campaigns";
import { adminFetchAllRowsByIds } from "@/lib/admin/query/admin-fetch-all-rows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 한 번에 묻는 공지 수 상한 (목록 한 쪽 최대 100) */
const MAX_IDS = 100;
/** 공지 1건 상세 기록에 보이는 줄 수 (건수 `count` 는 전체) */
const HISTORY_LIMIT = 50;
/** id 묶음 크기 — `or(…in.(…))` 주소 길이 한도 회피 */
const ID_BATCH = 25;

/**
 * GET /api/admin/app-notices/campaign-status?ids=a,b,c[&history=1]
 * 플랫폼 감사 v3 §3-10: 공지 id 별 연결 알림 캠페인(모든 상태)을 서버에서 묶어 준다 —
 * 예전 「알림」 열은 최근 20건 캠페인만 보고 「미발송」을 거짓으로 표시했다.
 * `target_payload.appNoticeId` 또는 `target_payload.content_id` 로 연결된 캠페인
 * (`campaign-input.ts` `readBoundContentId` 와 같은 키).
 * - 응답 `byNotice[id] = { latest, count }` · `history=1`(id 1개) 이면 `items` 도 준다(최근 50건).
 * - 재감사 2026-12-02: 행 상한 없이 id 묶음별로 1,000행씩 끝까지 읽는다 (`count` 가 잘리지 않음).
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

  const read = await adminFetchAllRowsByIds<AppNoticeCampaignRow>(
    ids,
    (batch, from, to) => {
      const list = batch.join(",");
      return sb
        .from("admin_notification_campaigns")
        .select("id, title, status, channel, sent_at, scheduled_at, created_at, target_payload")
        .or(`target_payload->>appNoticeId.in.(${list}),target_payload->>content_id.in.(${list})`)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
    },
    ID_BATCH
  );
  if (!read.ok) {
    return NextResponse.json({ ok: false, error: read.error }, { status: 500 });
  }

  // 묶음을 합친 뒤 다시 최신순 (공지별 첫 행 = 최신) · 같은 캠페인이 두 키로 걸려도 한 번만
  const seen = new Set<string>();
  const rows = read.rows
    .filter((r) => (seen.has(String(r.id)) ? false : (seen.add(String(r.id)), true)))
    .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  const byNotice = groupAppNoticeCampaigns(rows, ids, withHistory);
  if (withHistory) {
    for (const g of Object.values(byNotice)) {
      if (g.items && g.items.length > HISTORY_LIMIT) g.items = g.items.slice(0, HISTORY_LIMIT);
    }
  }
  return NextResponse.json({ ok: true, byNotice });
}
