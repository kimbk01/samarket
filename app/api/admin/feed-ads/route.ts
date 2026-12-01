import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { NextRequest, NextResponse } from "next/server";
import { normalizeFeedAdDestination } from "@/lib/ads/feed-ad-destination";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { listFeedAdCampaignsForAdmin } from "@/lib/ads/feed-ad-campaigns-db";
import type { FeedAdDomain, FeedAdPlacement, FeedAdDestinationType } from "@/lib/ads/feed-ad-placement";
import {
  isFeedAdCommunityTopicTargetAllowed,
  normalizeFeedAdTopicSlug,
} from "@/lib/ads/feed-ad-placement";
import { assertFeedAdPoolCapacityAvailable } from "@/lib/ads/feed-ad-pool-capacity-server";
import { isFeedAdPoolCapacityDbError } from "@/lib/ads/feed-ad-pool-capacity";
import { normalizeFeedAdCampaignNameInput } from "@/lib/ads/feed-ad-advertiser-name";
import { withFeedAdStoreSlug } from "@/lib/ads/feed-ad-store-destination";
import { feedAdCommunitySlidesPairError, isFeedAdWideAnchorColumnMissingError } from "@/lib/ads/feed-ad-community-card";
import { feedAdWideAnchorColumnValue } from "@/lib/ads/update-feed-ad-campaign";
import { feedAdCampaignPeriodError } from "@/lib/ads/feed-ad-period";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";
import { queryTradeHomeRootCategories } from "@/lib/categories/trade-home-root-query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/feed-ads — Admin Feed Ad campaigns (no asset debit). */
export async function GET(): Promise<NextResponse> {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) return NextResponse.json({ ok: true, campaigns: [] });
  try {
    const campaigns = await listFeedAdCampaignsForAdmin(sb);
    return NextResponse.json({ ok: true, campaigns });
  } catch (e) {
    // 2026-11-30: DB 원문을 응답에 싣지 않는다 (기록만) — 화면은 코드 → 표시 언어 문구
    console.warn("[admin/feed-ads GET] list failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "load_failed" }, { status: 500 });
  }
}

/** POST — create draft campaign + up to 3 slides */
export async function POST(req: NextRequest): Promise<NextResponse> {
  // IA-04 (K-2): 광고·홍보 콘텐츠 쓰기 = ads 키 (메뉴·CTA·API 동일 — admin-route-access.ts)
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "service_unavailable" }, { status: 503 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    name?: string;
    domain?: FeedAdDomain;
    placement?: FeedAdPlacement;
    targetCategoryId?: string;
    targetTopicSlug?: string;
    status?: string;
    priority?: number;
    startAt?: string;
    endAt?: string;
    destinationType?: FeedAdDestinationType;
    destinationId?: string;
    destinationUrl?: string;
    slides?: Array<{
      sortOrder?: number;
      imageUrl?: string;
      /** 라운지 배너 와이드형(3.6:1) */
      imageUrlWide?: string;
      /** 넓은 화면 안전 띠 위치 top|center|bottom (v4 §4 · 정보공유만) */
      wideAnchor?: string;
      altText?: string;
      headline?: string;
    }>;
  };

  const domain = body.domain === "community" ? "community" : "trade";
  const placement = (body.placement ??
    (domain === "trade" ? "TRADE_HOME" : "COMMUNITY_HOME")) as FeedAdPlacement;

  if (
    placement === "COMMUNITY_TOPIC" &&
    !isFeedAdCommunityTopicTargetAllowed(String(body.targetTopicSlug ?? ""))
  ) {
    return NextResponse.json({ ok: false, error: "topic_not_targetable" }, { status: 400 });
  }

  /**
   * 광고 감사 2026-12-01: 마켓 카테고리 광고는 카테고리가 있어야 한다 — 화면은 막았지만 서버가 빈 카테고리를 진행 중으로 저장해,
   * 어느 카테고리에도 안 나오면서 자리(상한 3)만 차지했다. 카테고리는 등록 화면 목록과 같은 거래 홈 카테고리만.
   */
  if (placement === "TRADE_CATEGORY") {
    const catId = String(body.targetCategoryId ?? "").trim();
    if (!catId) return NextResponse.json({ ok: false, error: "category_required" }, { status: 400 });
    const cats = await queryTradeHomeRootCategories(sb);
    if (!cats.ok) return NextResponse.json({ ok: false, error: "category_check_failed" }, { status: 500 });
    if (!cats.categories.some((c) => String(c.id) === catId)) {
      return NextResponse.json({ ok: false, error: "category_not_targetable" }, { status: 400 });
    }
  }

  // 2026-11-30 결함: 등록도 수정과 같은 기간 검사 · 바로 진행 등록은 종료 필수 (종료 비우면 끝나지 않는 광고)
  // 정보공유(라운지)만 — 마켓 등록은 PR #742 전 동작 그대로 (광고 어드민 통합 설계 §6 · 2026-12-01)
  if (domain === "community") {
    const periodError = feedAdCampaignPeriodError({
      startAt: body.startAt || null,
      endAt: body.endAt || null,
      requireEnd: body.status === "active",
    });
    if (periodError) return NextResponse.json({ ok: false, error: periodError }, { status: 400 });
  }

  // 라운지 배너 = 글 카드 1칸 · 그림 2종(모바일형 2:1 · 와이드형 3.6:1) 모두 필수 (2026-11-30 설계)
  const pairError = feedAdCommunitySlidesPairError(domain, body.slides ?? []);
  if (pairError) return NextResponse.json({ ok: false, error: pairError }, { status: 400 });

  // EVT-05: destination validated by the shared DestinationRef contract (https only, event ok).
  // DS-3 · C-1 (2026-11-04): 비어 있으면 「없음」으로 보고 `destination_required` 로 거부한다.
  const destEmpty =
    !String(body.destinationId ?? "").trim() &&
    !String(body.destinationUrl ?? "").trim() &&
    (!body.destinationType || body.destinationType === "internal_page");
  // DS-3 예외 (Owner 2026-12-01): 라운지만 「연결 없음 (그림만)」 — 명시한 "none" 만 (빈 칸은 그대로 연결 필수)
  const dest = normalizeFeedAdDestination(
    {
      destinationType: body.destinationType === "none" ? "none" : destEmpty ? "" : (body.destinationType ?? "internal_page"),
      destinationId: body.destinationId,
      destinationUrl: body.destinationUrl,
    },
    { domain }
  );
  if (!dest.ok) {
    // D9 (2026-11-30): 코드만 — 문구는 화면이 표시 언어로 (`feedAdAdminErrorKey`)
    return NextResponse.json({ ok: false, error: dest.error }, { status: 400 });
  }
  // DS-2: 매장 목적지는 slug 로 저장 (uuid → slug · 없는 매장 거부)
  const storeDest = await withFeedAdStoreSlug(sb, {
    destination_type: dest.value.destinationType,
    destination_id: dest.value.destinationId,
  });
  if (!storeDest.ok) {
    return NextResponse.json(
      { ok: false, error: storeDest.error },
      { status: 400 }
    );
  }

  const topicSlugNorm =
    placement === "COMMUNITY_TOPIC"
      ? normalizeFeedAdTopicSlug(String(body.targetTopicSlug ?? ""))
      : null;

  // 재감사 S-1 (F-3): 바로 진행 중으로 등록하면 풀 수용량(위치별 3)을 서버에서도 검사한다 (초안은 점유 안 함)
  const wantsActive = body.status === "active";
  // 그림 0장으로 바로 진행 금지 — 앱에 안 나오면서 자리만 차지한다(광고 감사 2026-12-01)
  if (wantsActive && !(body.slides ?? []).some((s) => (s.imageUrl ?? "").trim())) {
    return NextResponse.json({ ok: false, error: "creative_required" }, { status: 400 });
  }
  if (wantsActive) {
    const cap = await assertFeedAdPoolCapacityAvailable(sb, placement, {
      targetCategoryId: body.targetCategoryId?.trim() || null,
      targetTopicSlug: topicSlugNorm,
    });
    if (!cap.ok) return NextResponse.json({ ok: false, error: cap.error }, { status: cap.httpStatus });
  }

  const { data: camp, error } = await sb
    .from("feed_ad_campaigns")
    .insert({
      name: normalizeFeedAdCampaignNameInput(body.name),
      domain,
      placement,
      target_category_id: body.targetCategoryId?.trim() || null,
      target_topic_slug: topicSlugNorm,
      /**
       * 광고 감사 2026-12-01: 그림을 넣기 전에는 늘 초안 — 예전에는 바로 진행(active)으로 넣은 뒤 그림 저장이 실패하면
       * 그림 없는 「진행 중」 캠페인이 남아 자리 상한(9·6·3)을 차지했다. 그림 저장이 끝난 뒤에 진행으로 바꾼다(아래).
       */
      status: "draft",
      priority: Number(body.priority ?? 100),
      start_at: body.startAt || null,
      end_at: body.endAt || null,
      destination_type: dest.value.destinationType,
      destination_id: String(storeDest.row.destination_id ?? ""),
      destination_url: dest.value.destinationUrl,
      source: "ADMIN_DIRECT",
      created_by: admin.userId,
    })
    .select("*")
    .single();

  if (isFeedAdPoolCapacityDbError(error)) {
    return NextResponse.json(
      { ok: false, error: "capacity_full" },
      { status: 409 }
    );
  }
  if (error) {
    console.warn("[admin/feed-ads POST] insert failed", error.message);
    return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
  }

  const campaignId = String((camp as { id?: string }).id ?? "");
  const slides = (body.slides ?? [])
    .map((s, i) => ({
      campaign_id: campaignId,
      sort_order: Math.min(3, Math.max(1, Number(s.sortOrder ?? i + 1))),
      image_url: (s.imageUrl ?? "").trim(),
      // 라운지만 와이드형 칸을 쓴다 (거래 저장은 새 칸을 건드리지 않음)
      ...(domain === "community"
        ? { image_url_wide: (s.imageUrlWide ?? "").trim() || null, image_wide_anchor: feedAdWideAnchorColumnValue(s.wideAnchor) }
        : {}),
      alt_text: (s.altText ?? "").trim(),
      // 정보공유 배너는 제목을 그리지 않는다(v4 §4) — 저장도 비움
      headline: domain === "community" ? "" : (s.headline ?? "").trim(),
      is_active: Boolean((s.imageUrl ?? "").trim()),
    }))
    .filter((s) => s.image_url)
    // 라운지 배너 = 그림 1장만 (Owner 2026-11-30) · 거래는 1~3장
    .slice(0, domain === "community" ? 1 : 3);

  if (slides.length > 0) {
    let { error: cErr } = await sb.from("feed_ad_creatives").insert(slides);
    // 띠 위치 칸이 아직 없는 DB(마이그레이션 전)면 그 칸만 빼고 한 번 더
    if (isFeedAdWideAnchorColumnMissingError(cErr)) {
      ({ error: cErr } = await sb
        .from("feed_ad_creatives")
        .insert(slides.map(({ image_wide_anchor: _a, ...rest }: Record<string, unknown>) => (void _a, rest))));
    }
    if (cErr) {
      console.warn("[admin/feed-ads POST] creatives failed", cErr.message);
      // 그림 없는 초안을 남기지 않는다(소재는 FK ON DELETE CASCADE)
      await sb.from("feed_ad_campaigns").delete().eq("id", campaignId).eq("status", "draft");
      return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
    }
  }

  if (wantsActive) {
    // 자리 상한 트리거(feed_ad_campaigns_pool_capacity_guard)는 status 변경에도 걸린다 — 그 사이 자리가 찼으면 초안을 지우고 409
    const { error: actErr } = await sb
      .from("feed_ad_campaigns")
      .update({ status: "active", updated_at: new Date().toISOString() })
      .eq("id", campaignId)
      .eq("status", "draft");
    if (actErr) {
      await sb.from("feed_ad_campaigns").delete().eq("id", campaignId).eq("status", "draft");
      if (isFeedAdPoolCapacityDbError(actErr)) {
        return NextResponse.json({ ok: false, error: "capacity_full" }, { status: 409 });
      }
      console.warn("[admin/feed-ads POST] activate failed", actErr.message);
      return NextResponse.json({ ok: false, error: "save_failed" }, { status: 500 });
    }
  }

  await appendAdminRouteAudit(sb, req, {
    actorId: admin.userId,
    targetType: "feed_ad_campaign",
    targetId: campaignId,
    action: "feed_ad_campaign.create",
    after: {
      domain,
      placement,
      status: body.status === "active" ? "active" : "draft",
      priority: Number(body.priority ?? 100),
      slideCount: slides.length,
    },
  });

  // 광고 감사 2026-12-01: 새 배너가 다음 공개 요청부터 나가게 공개 풀 공유 캐시를 만료한다(초안은 공개 풀에 없음)
  invalidateFeedAdPublicPool();
  return NextResponse.json({ ok: true, campaignId });
}

