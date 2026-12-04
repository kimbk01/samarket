/**
 * 제재 화면 읽기 — 신고된 피드 배너(reports target_type feed_ad → feed_ad_campaigns) · 제재 종료 기록(ad_sanction_events).
 * 서버 전용 · service_role. 신고 대상 id = feed_ad_campaigns.id (마이그레이션 20271106100000).
 * 광고 상세 링크 kind·id·광고주 구분은 통합 원장과 같은 함수(`adsConsoleFeedCampaignIdentity` · kinds.ts)로 정한다:
 * 신청 기록 있는 회원 배너 = feed_member + 신청 id · 이벤트 연결 = feed_event · 신청 기록 없는 회원 캠페인 = feed_member + 캠페인 id · 그 밖 = feed_admin.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adsConsoleFeedCampaignIdentity } from "@/lib/admin/ads-console/kinds";
import { REPORT_TABLE_ADMIN_ACTIONABLE, reportTargetTypesFor } from "@/lib/admin/reports/report-target-registry";
import {
  isAdSanctionReasonCode,
  type AdSanctionEventRow,
  type ReportedFeedAdRow,
} from "@/lib/ads/sanctions/sanction-contract";

/** 처리 대기 신고 = 처리 대기 칸 `feed_ad_reports` 와 같은 상태·대상 (신고 대상 등록부 · 재감사 v2 §3) */
const OPEN_REPORT_STATUSES: ReadonlySet<string> = new Set(REPORT_TABLE_ADMIN_ACTIONABLE.reports);
const FEED_AD_REPORT_TARGET_TYPES = reportTargetTypesFor("reports", "feed_ad_reports");
/**
 * 재감사 v2 §6-c — 신고는 쪽(1,000건)씩 끝까지 읽는다. 예전 「최근 1,000건」 상한은 처리 대기 숫자(`feed_ad_reports`:
 * 처리 대기 신고가 있는 광고 수, 상한 없음)와 달라서 오래된 처리 대기 신고의 광고가 목록에서 빠졌다.
 */
const REPORT_PAGE = 1000;

async function readAllFeedAdReports(sb: SupabaseClient): Promise<{ rows: ReportRow[]; error: string | null }> {
  const out: ReportRow[] = [];
  for (let from = 0; ; from += REPORT_PAGE) {
    const { data, error } = await sb
      .from("reports")
      .select("id, target_id, status, created_at")
      .in("target_type", FEED_AD_REPORT_TARGET_TYPES)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + REPORT_PAGE - 1);
    if (error) return { rows: out, error: error.message };
    const batch = (data ?? []) as ReportRow[];
    out.push(...batch);
    if (batch.length < REPORT_PAGE) return { rows: out, error: null };
  }
}

type ReportRow = { id: string; target_id: string; status: string | null; created_at: string };

export function groupFeedAdReports(rows: readonly ReportRow[]): Map<
  string,
  { reportCount: number; openCount: number; lastReportedAt: string; latestOpenReportId: string | null }
> {
  const out = new Map<
    string,
    { reportCount: number; openCount: number; lastReportedAt: string; latestOpenReportId: string | null }
  >();
  for (const r of rows) {
    const key = String(r.target_id ?? "").trim();
    if (!key) continue;
    const open = OPEN_REPORT_STATUSES.has(String(r.status ?? ""));
    const g = out.get(key) ?? { reportCount: 0, openCount: 0, lastReportedAt: r.created_at, latestOpenReportId: null };
    g.reportCount += 1;
    if (open) {
      g.openCount += 1;
      if (!g.latestOpenReportId) g.latestOpenReportId = r.id;
    }
    if (r.created_at > g.lastReportedAt) g.lastReportedAt = r.created_at;
    out.set(key, g);
  }
  return out;
}

export async function listReportedFeedAds(
  sb: SupabaseClient,
  input: { scope: "open" | "all" }
): Promise<{ ok: true; rows: ReportedFeedAdRow[] } | { ok: false; error: string }> {
  const { rows: reports, error } = await readAllFeedAdReports(sb);
  if (error) {
    console.error("[sanction-reads] reports", error);
    return { ok: false, error: "load_failed" };
  }
  const groups = groupFeedAdReports(reports);
  const ids = [...groups.entries()].filter(([, g]) => input.scope === "all" || g.openCount > 0).map(([id]) => id);
  if (!ids.length) return { ok: true, rows: [] };

  const [campRes, distRes] = await Promise.all([
    sb.from("feed_ad_campaigns").select("id, name, request_id, source").in("id", ids),
    sb
      .from("platform_promotion_distributions")
      .select("channel_ref_id")
      .eq("channel_ref_type", "feed_ad_campaign")
      .in("channel_ref_id", ids),
  ]);
  const camps = new Map(
    ((campRes.data ?? []) as { id: string; name?: string | null; request_id?: string | null; source?: string | null }[]).map((c) => [
      c.id,
      c,
    ])
  );
  const eventIds = new Set(((distRes.data ?? []) as { channel_ref_id: string }[]).map((d) => d.channel_ref_id));

  const requestIds = [...camps.values()].map((c) => c.request_id).filter((v): v is string => Boolean(v));
  const owners = new Map<string, string>();
  /** 실제 있는 신청 id (원장도 신청 행이 있을 때만 회원 신청 행으로 본다) */
  const existingRequests = new Set<string>();
  if (requestIds.length) {
    const { data: reqs } = await sb.from("feed_ad_requests").select("id, user_id").in("id", requestIds);
    const userByReq = new Map(((reqs ?? []) as { id: string; user_id: string }[]).map((r) => [r.id, r.user_id]));
    for (const id of userByReq.keys()) existingRequests.add(id);
    const userIds = [...new Set(userByReq.values())];
    if (userIds.length) {
      const { data: profs } = await sb.from("profiles").select("id, nickname").in("id", userIds);
      const nick = new Map(((profs ?? []) as { id: string; nickname?: string | null }[]).map((p) => [p.id, p.nickname ?? ""]));
      for (const [reqId, uid] of userByReq) {
        const n = nick.get(uid);
        if (n) owners.set(reqId, n);
      }
    }
  }

  const rows: ReportedFeedAdRow[] = ids.map((cid) => {
    const g = groups.get(cid)!;
    const c = camps.get(cid);
    const requestId = c?.request_id && existingRequests.has(c.request_id) ? c.request_id : null;
    const identity = adsConsoleFeedCampaignIdentity({
      campaignId: cid,
      existingRequestId: requestId,
      eventLinked: eventIds.has(cid),
      source: c?.source ?? null,
    });
    return {
      campaignId: cid,
      adKind: identity.kind,
      adId: identity.adId,
      name: c?.name ?? null,
      advertiserName: requestId ? owners.get(requestId) ?? null : null,
      advertiserClass: identity.advertiserClass,
      reportCount: g.reportCount,
      openCount: g.openCount,
      lastReportedAt: g.lastReportedAt,
      latestOpenReportId: g.latestOpenReportId,
    };
  });
  rows.sort((a, b) => (a.lastReportedAt < b.lastReportedAt ? 1 : -1));
  return { ok: true, rows };
}

export async function listSanctionEvents(
  sb: SupabaseClient,
  input: { limit?: number; offset?: number }
): Promise<{ ok: true; rows: AdSanctionEventRow[]; total: number } | { ok: false; error: string }> {
  const limit = Math.min(200, Math.max(1, Math.floor(input.limit ?? 50)));
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  const { data, error, count } = await sb
    .from("ad_sanction_events")
    .select("id, ad_kind, ad_id, reason_code, memo, admin_id, report_id, refund_amount, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) {
    console.error("[sanction-reads] events", error.message);
    return { ok: false, error: "load_failed" };
  }
  const rows = (data ?? []) as {
    id: string;
    ad_kind: string;
    ad_id: string;
    reason_code: string;
    memo: string | null;
    admin_id: string;
    report_id: string | null;
    refund_amount: number | string | null;
    created_at: string;
  }[];
  const adminIds = [...new Set(rows.map((r) => r.admin_id))];
  const names = new Map<string, string>();
  if (adminIds.length) {
    const { data: profs } = await sb.from("profiles").select("id, nickname").in("id", adminIds);
    for (const p of (profs ?? []) as { id: string; nickname?: string | null }[]) {
      if (p.nickname) names.set(p.id, p.nickname);
    }
  }
  return {
    ok: true,
    total: count ?? rows.length,
    rows: rows
      .filter((r) => isAdSanctionReasonCode(r.reason_code))
      .map((r) => ({
        id: r.id,
        adKind: r.ad_kind,
        adId: r.ad_id,
        reasonCode: r.reason_code as AdSanctionEventRow["reasonCode"],
        memo: r.memo,
        adminId: r.admin_id,
        adminName: names.get(r.admin_id) ?? null,
        reportId: r.report_id,
        refundAmount: Number(r.refund_amount ?? 0) || 0,
        createdAt: r.created_at,
      })),
  };
}
