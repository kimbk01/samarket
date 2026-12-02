import { markPopupReviewRow } from "@/lib/admin/ads-console/server/approval-queue";
import { NextRequest, NextResponse } from "next/server";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  loadAdsConsoleCashMoney,
  loadAdsConsoleHistory,
  loadAdsConsolePointMoney,
  loadAdsConsoleReportCount,
  loadAdsConsoleRow,
} from "@/lib/admin/ads-console/server/load-ads-console";
import {
  ADS_CONSOLE_PERIOD_EDIT_KINDS,
  adsConsoleEndHasRefundChoice,
  adsConsoleMatrixInputOf,
  resolveAdsConsoleButtons,
} from "@/lib/admin/ads-console/action-matrix";
import { isAdsConsoleKind } from "@/lib/admin/ads-console/types";
import { loadAdsConsoleExtendLimit } from "@/lib/admin/ads-console/server/extend-limit-server";
import { STORE_BANNER_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-banner-ad-campaign-authority";
import { STORE_PAID_AD_CAMPAIGN_TABLE } from "@/lib/stores/store-paid-ad-campaign-authority";
import { loadDeliveryAdPaidExtensionEnabled } from "@/lib/stores/advertising/delivery-ad-paid-extension-enabled";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_RE = /^[0-9A-Za-z_-]{1,80}$/;

/**
 * GET /api/admin/ads-console/item?kind=&id= — 광고 상세 한 건 (impl-spec §3).
 * 광고주·나오는 곳·그림·연결·기간·결제/환불·노출/누름·신고·이력 + 가능한 버튼(DB 상태 값 → `action-matrix.ts`)과 흐린 이유.
 * 배달 광고는 동시 처리 보호용 판(lifecycle·updated_at)을 함께 준다 — 조치 때 그대로 돌려보낸다.
 */
export async function GET(req: NextRequest) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });

  const sp = req.nextUrl.searchParams;
  const kind = sp.get("kind");
  const id = (sp.get("id") ?? "").trim();
  if (!isAdsConsoleKind(kind) || !ID_RE.test(id)) {
    return NextResponse.json({ ok: false, error: "invalid_input" }, { status: 400 });
  }
  const language = sp.get("lang") === "en" ? "en" : "ko";

  try {
    const loadedRow = await loadAdsConsoleRow(sb, kind, id, language);
    // 검토 요청된 운영 팝업·당겨서 새로고침 = 승인 대기 (승인 대기 목록·조치 API 와 같은 판정)
    const row = loadedRow ? await markPopupReviewRow(sb, loadedRow) : null;
    if (!row) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });

    let version: { lifecycle: string; updatedAt: string } | null = null;
    if (kind === "delivery_banner" || kind === "delivery_sponsored") {
      const table = kind === "delivery_banner" ? STORE_BANNER_AD_CAMPAIGN_TABLE : STORE_PAID_AD_CAMPAIGN_TABLE;
      const { data } = await sb.from(table).select("lifecycle_status, updated_at").eq("id", id).maybeSingle();
      const v = (data ?? null) as { lifecycle_status?: string; updated_at?: string } | null;
      if (v?.lifecycle_status && v.updated_at) version = { lifecycle: v.lifecycle_status, updatedAt: v.updated_at };
    }

    // 수정 = 같은 상세 화면 `?edit=1` · 복사 = 광고 등록 `?copyFrom=<종류>:<id>` (설계 v4 · 옛 편집 화면 링크 없음)
    const matrixInput = {
      ...adsConsoleMatrixInputOf(row),
      // 광고 감사 2026-12-01: 유료 연장 정책이 꺼져 있으면 버튼을 흐린다(눌러도 늘 실패하던 결함)
      ...(kind === "delivery_banner" || kind === "delivery_sponsored"
        ? { paidExtensionEnabled: await loadDeliveryAdPaidExtensionEnabled(sb) }
        : {}),
    };
    const editHref = matrixInput.editHref ?? null;
    const buttons = resolveAdsConsoleButtons(matrixInput);

    const relatedIds = [id, row.linkedRequestId ?? "", row.linkedCampaignId ?? ""];
    const feedCampaignId =
      kind === "feed_member" || kind === "feed_admin" || kind === "feed_event" ? row.linkedCampaignId || (kind === "feed_member" ? null : id) : null;
    const [history, reports, money, extendLimit] = await Promise.all([
      kind === "home_banner" ? Promise.resolve([]) : loadAdsConsoleHistory(sb, relatedIds),
      loadAdsConsoleReportCount(sb, feedCampaignId),
      row.currency === "point"
        ? loadAdsConsolePointMoney(sb, relatedIds, row.advertiserClass === "member" ? row.advertiserId : null)
        : row.currency === "cash"
          ? loadAdsConsoleCashMoney(sb, relatedIds, row.storeId ?? (row.advertiserClass === "store" ? row.advertiserId : null))
          : Promise.resolve([]),
      // 무료 연장·기간 수정 입력 상한 (처리 함수와 같은 값 — 상위노출 처음 종료일 + 90일 · 피드 배너 상품 값)
      buttons.some(
        (b) => b.enabled && (b.action === "extend_free" || (b.action === "edit" && ADS_CONSOLE_PERIOD_EDIT_KINDS.has(kind)))
      )
        ? loadAdsConsoleExtendLimit(sb, row)
        : Promise.resolve(null),
    ]);

    // 피드 배너 그림 — 원장 행에는 그림이 없다(운영 확인 2026-12-01 「그림 없음」 결함) → 소재 표에서 휴대폰용·넓은 화면용을 따로 읽는다
    let creative: { mobile: string | null; wide: string | null } | null = null;
    if (kind === "feed_member" || kind === "feed_admin" || kind === "feed_event") {
      const campaignId = kind === "feed_member" ? row.linkedCampaignId : id;
      if (campaignId) {
        const { data: cr, error: crErr } = await sb
          .from("feed_ad_creatives")
          .select("image_url, image_url_wide")
          .eq("campaign_id", campaignId)
          .eq("is_active", true)
          .order("sort_order", { ascending: true })
          .limit(1)
          .maybeSingle();
        if (crErr) console.error("[ads-console item] creative read failed", crErr.message);
        const c = (cr ?? null) as { image_url?: string | null; image_url_wide?: string | null } | null;
        if (c && (c.image_url || c.image_url_wide)) {
          creative = { mobile: c.image_url?.trim() || null, wide: c.image_url_wide?.trim() || null };
        }
      }
    }

    return NextResponse.json({
      ok: true,
      row,
      creative,
      editHref,
      buttons,
      endHasRefundChoice: adsConsoleEndHasRefundChoice(kind) && row.advertiserClass !== "operator",
      version,
      history,
      reportCount: reports,
      money,
      extendLimit,
    });
  } catch (e) {
    console.error("[ads-console item]", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "read_failed" }, { status: 500 });
  }
}
