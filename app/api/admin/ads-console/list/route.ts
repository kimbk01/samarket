import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { loadAdsConsoleRows } from "@/lib/admin/ads-console/server/load-ads-console";
import { loadActiveAdsConsoleRows, loadPopupReviewIds } from "@/lib/admin/ads-console/server/approval-queue";
import {
  applyPopupReviewPending,
  filterAdsConsoleRows,
  isAdsConsoleAdvertiserClass,
  isAdsConsoleCurrency,
  sortAdsConsoleRows,
  summarizeAdsConsole,
} from "@/lib/admin/ads-console/list-model";
import { parseAdsConsoleDomainParam } from "@/lib/admin/ads-console/kinds";
import { attachAdsConsoleThumbnails } from "@/lib/admin/ads-console/server/list-thumbnails";
import { attachAdsConsoleDeliveryVersions } from "@/lib/admin/ads-console/server/list-delivery-versions";
import { attachAdsConsoleIntroLocales } from "@/lib/admin/ads-console/server/list-intro-locales";
import {
  isAdsConsoleKind,
  isAdsConsoleKindGroup,
  isAdsConsoleStatus,
  isAdsConsoleStatusGroup,
  type AdsConsoleListFilter,
} from "@/lib/admin/ads-console/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_SIZES = new Set([20, 50, 100]);

/**
 * GET /api/admin/ads-console/list — 광고 15종 통합 목록 (impl-spec §3).
 * 원장 행(DB `admin_ads_ledger_rows`) + 홈 배너(home_layout). 조회 = 활성 관리자 전원(옛 원장 화면과 같은 가드).
 * 거름: advertiserClass(member·store·operator) · domain(community·trade·delivery·common) · kind · group · status ·
 *   statusGroup(active = 진행 중 · closed = 종료·반려 · deleted = 삭제됨 · 설계 v4 §6-2) · currency(point·cash·free) · q · endingSoon=1
 * view=dashboard → 광고 현황 집계(진행 중 + 이번 달 시작 행).
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const sp = req.nextUrl.searchParams;
  const ac = sp.get("advertiserClass");
  const cur = sp.get("currency");
  const kind = sp.get("kind");
  const group = sp.get("group");
  const status = sp.get("status");
  const statusGroup = sp.get("statusGroup");
  const filter: AdsConsoleListFilter = {
    advertiserClass: isAdsConsoleAdvertiserClass(ac) ? ac : null,
    domain: parseAdsConsoleDomainParam(sp.get("domain")),
    kind: isAdsConsoleKind(kind) ? kind : null,
    group: isAdsConsoleKindGroup(group) ? group : null,
    status: isAdsConsoleStatus(status) ? status : null,
    statusGroup: isAdsConsoleStatusGroup(statusGroup) ? statusGroup : null,
    currency: isAdsConsoleCurrency(cur) ? cur : null,
    q: (sp.get("q") ?? "").trim().slice(0, 80) || null,
    advertiser: (sp.get("advertiser") ?? "").trim().slice(0, 80) || null,
    endingSoon: sp.get("endingSoon") === "1",
    periodFrom: (sp.get("from") ?? "").trim().slice(0, 10) || null,
    periodTo: (sp.get("to") ?? "").trim().slice(0, 10) || null,
  };
  const language = sp.get("lang") === "en" ? "en" : "ko";
  const now = Date.now();

  try {
    if (sp.get("view") === "dashboard") {
      // 이번 달(PHT) 1일 00:00 — 수입 집계 범위
      const pht = new Date(now + 8 * 3_600_000);
      const monthStartIso = new Date(Date.UTC(pht.getUTCFullYear(), pht.getUTCMonth(), 1) - 8 * 3_600_000).toISOString();
      const nowIso = new Date(now).toISOString();
      const [loaded, restricted] = await Promise.all([
        // 승인 대기 화면과 같은 읽기(검토 요청된 운영 팝업·당겨서 새로고침 포함) — 숫자 출처 하나
        loadActiveAdsConsoleRows(sb, { sinceIso: monthStartIso, language, domain: filter.domain }),
        // 제재 중 = 지금 효력 있는 광고 제한 수 (머리 행만 · 표가 아직 없으면 null → 화면 「—」)
        sb
          .from("ad_advertiser_restrictions")
          .select("id", { count: "exact", head: true })
          .is("lifted_at", null)
          .lte("starts_at", nowIso)
          .or(`ends_at.is.null,ends_at.gt.${nowIso}`),
      ]);
      return NextResponse.json({
        ok: true,
        summary: summarizeAdsConsole(loaded.rows, now, filter.advertiserClass),
        restrictedCount: restricted.error ? null : (restricted.count ?? 0),
        truncated: loaded.truncated,
        homeBannersFailed: loaded.homeBannersFailed,
        at: new Date(now).toISOString(),
      });
    }

    // 승인 대기 거름 = 승인 대기 화면과 같은 읽기(진행 중 행 + 검토 요청 표시) · 그 밖 = 거름 그대로 읽고 검토 요청만 표시
    const [loaded, reviewIds] =
      filter.status === "pending"
        ? [await loadActiveAdsConsoleRows(sb, { sinceIso: new Date(now).toISOString(), language, domain: filter.domain }), null]
        : await Promise.all([loadAdsConsoleRows(sb, filter, { language }), loadPopupReviewIds(sb)]);
    const marked = reviewIds ? applyPopupReviewPending(loaded.rows, reviewIds) : loaded.rows;
    const rows = sortAdsConsoleRows(filterAdsConsoleRows(marked, filter, now));
    const size = PAGE_SIZES.has(Number(sp.get("size"))) ? Number(sp.get("size")) : 20;
    const page = Math.max(1, Math.floor(Number(sp.get("page")) || 1));
    const start = (page - 1) * size;
    return NextResponse.json({
      ok: true,
      total: rows.length,
      page,
      size,
      // 그림 칸 — 원장에 그림이 없는 피드 배너·인트로 소재는 이 쪽 행만 소재 표에서 채운다(쿼리 최대 2개)
      rows: await attachAdsConsoleIntroLocales(
        sb,
        await attachAdsConsoleDeliveryVersions(sb, await attachAdsConsoleThumbnails(sb, rows.slice(start, start + size)))
      ),
      truncated: loaded.truncated,
      homeBannersFailed: loaded.homeBannersFailed,
    });
  } catch (e) {
    console.error("[ads-console list]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "read_failed" }, { status: 500 });
  }
}
