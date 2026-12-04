import { NextRequest, NextResponse } from "next/server";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  ADMIN_REASON_REQUIRED_CODE,
  parseAdminInternalReason,
  parseAdminPublicReason,
  parseAdminReason,
} from "@/lib/admin/operator-ux/admin-reason";
import { runFeedAdAdminAction } from "@/lib/admin/advertising-workspace/feed-ad-admin-actions";
import { adsClientSafeErrorCode } from "@/lib/admin/advertising-workspace/ads-admin-action-audit";
import { requireAdminApiUser } from "@/lib/admin/require-admin-api";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { requireAdminMoneyAction } from "@/lib/admin/access/admin-money-actions";
import { adminRejectFeedAdRequest } from "@/lib/ads/admin-reject-feed-ad-request";
import {
  feedAdCreativeUrlRejectReason,
  isProductionReachableFeedAdCreativeUrl,
} from "@/lib/ads/feed-ad-creative-url";
import { listEligibleFeedAdCampaigns } from "@/lib/ads/feed-ad-campaigns-db";
import { normalizeFeedAdDestination } from "@/lib/ads/feed-ad-destination";
import { projectFeedAdOpsTimeline } from "@/lib/ads/feed-ad-ops-presentation";
import {
  isFeedAdCampaignEligibleNow,
  selectCampaignForPlacement,
  type FeedAdDomain,
  type FeedAdPlacement,
} from "@/lib/ads/feed-ad-placement";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { invalidateFeedAdPublicPool } from "@/lib/ads/feed-ad-public-pool-server";
import { adminErrorResponse } from "@/lib/admin/admin-error-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CreativeOut = {
  id: string;
  sortOrder: number;
  imageUrl: string;
  /** 라운지 배너 와이드형(3.6:1) — 없으면 "" */
  imageUrlWide: string;
  altText: string;
  headline: string;
};

function mapCreative(row: Record<string, unknown>): CreativeOut {
  return {
    id: String(row.id ?? ""),
    sortOrder: Number(row.sort_order ?? 1),
    imageUrl: String(row.image_url ?? ""),
    imageUrlWide: String(row.image_url_wide ?? ""),
    altText: String(row.alt_text ?? ""),
    headline: String(row.headline ?? ""),
  };
}

/**
 * GET /api/admin/feed-ad-requests/[id]
 * Detail: request + request creatives (pending) or campaign creatives (active) — single authority.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const admin = await requireAdminApiUser();
  if (!admin.ok) return admin.response;

  const { id } = await params;
  const requestId = id.trim();
  if (!requestId) {
    return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  }

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const { data: reqRow, error } = await sb
    .from("feed_ad_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();
  if (error || !reqRow) {
    return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  }

  const row = reqRow as Record<string, unknown>;
  const status = String(row.status ?? "");
  const campaignId = row.campaign_id != null ? String(row.campaign_id) : null;

  let creativeAuthority: "request" | "campaign" = "request";
  let creatives: CreativeOut[] = [];
  let campaign: Record<string, unknown> | null = null;

  if (
    campaignId &&
    (status === "active" || status === "approved" || status === "ended")
  ) {
    creativeAuthority = "campaign";
    const [{ data: camp }, { data: campCreatives }] = await Promise.all([
      sb.from("feed_ad_campaigns").select("*").eq("id", campaignId).maybeSingle(),
      sb
        .from("feed_ad_creatives")
        .select("*")
        .eq("campaign_id", campaignId)
        .order("sort_order", { ascending: true }),
    ]);
    campaign = (camp as Record<string, unknown>) ?? null;
    creatives = (campCreatives ?? []).map((c) => mapCreative(c as Record<string, unknown>));
  } else {
    if (campaignId) {
      const { data: camp } = await sb
        .from("feed_ad_campaigns")
        .select("*")
        .eq("id", campaignId)
        .maybeSingle();
      campaign = (camp as Record<string, unknown>) ?? null;
    }
    const { data: reqCreatives } = await sb
      .from("feed_ad_request_creatives")
      .select("*")
      .eq("request_id", requestId)
      .order("sort_order", { ascending: true });
    creatives = (reqCreatives ?? []).map((c) => mapCreative(c as Record<string, unknown>));
  }

  const userId = String(row.user_id ?? "");
  const { data: profile } = userId
    ? await sb.from("profiles").select("nickname").eq("id", userId).maybeSingle()
    : { data: null };
  /** FA-5: 고객 화면 광고주 이름 = 회원 닉네임(없으면 빈 값 — 미리보기는 「광고」만) */
  const memberNickname = String((profile as { nickname?: string | null } | null)?.nickname ?? "").trim();
  const memberLabel = memberNickname || (userId ? `${userId.slice(0, 8)}…` : "—");

  const { data: holds } = await sb
    .from("feed_ad_point_holds")
    .select("id, amount, status, created_at")
    .eq("request_id", requestId)
    .order("created_at", { ascending: false });

  const domain = (String(row.domain ?? "") === "community" ? "community" : "trade") as FeedAdDomain;
  const placement = String(row.placement ?? "") as FeedAdPlacement;
  const primaryUrl = creatives[0]?.imageUrl ?? "";
  let placementWinnerId: string | null = null;
  try {
    const eligible = await listEligibleFeedAdCampaigns(sb, domain);
    const winner = selectCampaignForPlacement(eligible, {
      domain,
      placement,
      categoryId: row.target_category_id != null ? String(row.target_category_id) : null,
      topicSlug: row.target_topic_slug != null ? String(row.target_topic_slug) : null,
    });
    placementWinnerId = winner?.id ?? null;
  } catch {
    placementWinnerId = null;
  }

  const campaignEligible = campaign
    ? isFeedAdCampaignEligibleNow({
        status: String(campaign.status ?? "") as "active",
        startAt: campaign.start_at != null ? String(campaign.start_at) : null,
        endAt: campaign.end_at != null ? String(campaign.end_at) : null,
      })
    : false;

  return NextResponse.json({
    ok: true,
    request: {
      id: String(row.id ?? ""),
      userId,
      memberLabel,
      memberNickname,
      status,
      domain: String(row.domain ?? ""),
      placement: String(row.placement ?? ""),
      productId: String(row.product_id ?? ""),
      pointCost: Number(row.point_cost ?? 0),
      durationDays: Number(row.duration_days ?? 0),
      targetCategoryId: row.target_category_id != null ? String(row.target_category_id) : null,
      targetTopicSlug: row.target_topic_slug != null ? String(row.target_topic_slug) : null,
      destinationType: String(row.destination_type ?? ""),
      destinationId: String(row.destination_id ?? ""),
      destinationUrl: String(row.destination_url ?? ""),
      reviewReason: row.review_reason != null ? String(row.review_reason) : null,
      campaignId,
      reviewedBy: row.reviewed_by != null ? String(row.reviewed_by) : null,
      reviewedAt: row.reviewed_at != null ? String(row.reviewed_at) : null,
      createdAt: String(row.created_at ?? ""),
      source: "MEMBER_REQUEST",
    },
    creativeAuthority,
    creatives,
    campaign: campaign
      ? {
          id: String(campaign.id ?? ""),
          status: String(campaign.status ?? ""),
          startAt: campaign.start_at != null ? String(campaign.start_at) : null,
          endAt: campaign.end_at != null ? String(campaign.end_at) : null,
          source: String(campaign.source ?? ""),
          impressionCount: Number(campaign.impression_count ?? 0),
          clickCount: Number(campaign.click_count ?? 0),
        }
      : null,
    holds: (holds ?? []).map((h) => {
      const hr = h as Record<string, unknown>;
      return {
        id: String(hr.id ?? ""),
        amount: Number(hr.amount ?? 0),
        status: String(hr.status ?? ""),
        createdAt: String(hr.created_at ?? ""),
      };
    }),
    /** Delivery diagnose only — not AdminFormSheet redesign. */
    deliveryDiagnose: {
      campaignEligibleNow: campaignEligible,
      creativeUrlReachable: primaryUrl
        ? isProductionReachableFeedAdCreativeUrl(primaryUrl)
        : false,
      creativeUrlRejectReason: primaryUrl
        ? feedAdCreativeUrlRejectReason(primaryUrl)
        : "creative_url_empty",
      placementWinnerCampaignId: placementWinnerId,
      isCurrentPlacementWinner: Boolean(
        campaignId && placementWinnerId && campaignId === placementWinnerId
      ),
    },
    timeline: projectFeedAdOpsTimeline({
      request: {
        createdAt: String(row.created_at ?? ""),
        status,
        reviewReason: row.review_reason != null ? String(row.review_reason) : null,
        reviewedAt: row.reviewed_at != null ? String(row.reviewed_at) : null,
      },
      campaign: campaign
        ? {
            status: String(campaign.status ?? ""),
            startAt: campaign.start_at != null ? String(campaign.start_at) : null,
            endAt: campaign.end_at != null ? String(campaign.end_at) : null,
          }
        : null,
      holds: (holds ?? []).map((h) => {
        const hr = h as Record<string, unknown>;
        return {
          amount: Number(hr.amount ?? 0),
          status: String(hr.status ?? ""),
          createdAt: String(hr.created_at ?? ""),
        };
      }),
    }),
  });
}

/**
 * PATCH /api/admin/feed-ad-requests/[id]
 * actions:
 *   approve | reject | end | pause | resume — PHASE 1 / ops writers
 *   update — pending only: destination / durationDays (same request)
 *   replace_creative — same request creatives OR same campaign creatives
 *   approve | pause | resume | end | extend_compensation — `runFeedAdAdminAction` (공통 광고 화면과 같은 함수 · 2026-11-04)
 *   end — 귀책(fault) 필수 · preview=true 로 환급 미리보기 (D-5 · DB `admin_feed_ad_end`)
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  /** 광고 감사 A-1: 승인·반려(포인트 환급)·종료·중지는 `ads` 권한 (워크스페이스 조치와 같은 기준) */
  const gate = await requireAdminPermission("ads");
  if (!gate.ok) return gate.response;
  const admin = { userId: gate.actor.userId };

  const { id } = await params;
  const requestId = id.trim();
  if (!requestId) {
    return NextResponse.json({ ok: false, error: "missing_id" }, { status: 400 });
  }

  let body: {
    action?: string;
    reason?: string;
    campaignId?: string;
    destinationType?: string;
    destinationId?: string;
    destinationUrl?: string;
    durationDays?: number;
    sortOrder?: number;
    imageUrl?: string;
    /** 라운지 배너 2종 중 바꿀 그림 — mobile(기본) · wide */
    creativeKind?: string;
    altText?: string;
    headline?: string;
    requestedDays?: number;
    /** D-6: 내부 메모(운영자만) — `reason` 은 공개 사유(회원에게 보임 · 120자) */
    internalReason?: string;
    /** 종료 귀책 (D-5): operator = 남은 기간 비례 환급 · member/none = 0 */
    fault?: string;
    /** 종료 환급 미리보기 (기록·변경 없음) */
    preview?: boolean;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const action = String(body.action ?? "").trim();
  // R2 · FB-A05 (2026-11-04) — 승인·반려·정지·재개·보상 연장(L2)·종료(L3)는 처리 사유 필수 (2자 이상). 종료 미리보기만 예외.
  const adminReason = parseAdminReason(body.reason);
  const endPreview = action === "end" && body.preview === true;
  if (
    (action === "approve" ||
      action === "reject" ||
      action === "pause" ||
      action === "resume" ||
      (action === "end" && !endPreview) ||
      action === "extend_compensation") &&
    !adminReason
  ) {
    return NextResponse.json({ ok: false, error: ADMIN_REASON_REQUIRED_CODE }, { status: 400 });
  }
  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  if (action === "reject") {
    const reason = String(body.reason ?? "").trim();
    if (!reason) {
      return NextResponse.json({ ok: false, error: "reason_required" }, { status: 400 });
    }

    // V3-02 (O-9) · H-2: 보류 포인트 환급 + 상태 rejected 를 DB 함수 한 트랜잭션으로 — 광고 허브와 같은 단일 구현.
    const out = await adminRejectFeedAdRequest(sb, req, {
      requestId,
      reason,
      actorId: admin.userId,
    });
    if (!out.ok) {
      return adminErrorResponse(out.error, out.httpStatus);
    }
    return NextResponse.json({ ok: true, status: "rejected" });
  }

  if (
    action === "approve" ||
    action === "pause" ||
    action === "resume" ||
    action === "end" ||
    action === "extend_compensation"
  ) {
    // 설계 §6 · FB-A05/A06/A07 · D-5 · D-6: 공통 광고 화면과 같은 단일 구현 (같은 사유 규칙·감사 이름·before/after).
    const fault =
      body.fault === "operator" || body.fault === "member" || body.fault === "none" ? body.fault : null;
    // 재감사 v2 §4-1 결정 1: 운영 귀책 진행 중 종료 = 남은 기간 환급(돈 처리) → 재무 키 + 사유 (감사 = DB 함수 1행).
    // 회원 귀책 종료·미리보기는 돈이 움직이지 않아 ads 키만.
    const money =
      action === "end" && !endPreview && fault === "operator"
        ? await requireAdminMoneyAction("promotionEndRefund", req, {
            reason: body.reason,
            // D-14: 종료 감사는 DB 함수 1행(사유·귀책·환급 포함) — TS 감사 줄을 더하지 않는다
            auditedBy: "admin_feed_ad_end → audit_logs (D-14)",
          })
        : null;
    if (money && !money.ok) return money.response;
    const out = await runFeedAdAdminAction(sb, req, {
      entityId: requestId,
      campaignIdHint: body.campaignId != null ? String(body.campaignId) : null,
      action,
      adminUserId: admin.userId,
      publicReason: parseAdminPublicReason(body.reason),
      internalReason: parseAdminInternalReason(body.internalReason),
      fault,
      preview: body.preview === true,
      requestedDays: Number(body.requestedDays ?? 0),
      screen: "domain",
    });
    return NextResponse.json(out.body, { status: out.httpStatus });
  }

  if (action === "update") {
    const { data: reqRow, error: fetchErr } = await sb
      .from("feed_ad_requests")
      .select("*")
      .eq("id", requestId)
      .maybeSingle();
    if (fetchErr || !reqRow) {
      return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    }
    if (String((reqRow as { status?: string }).status) !== "pending_review") {
      return NextResponse.json({ ok: false, error: "not_pending" }, { status: 409 });
    }

    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    const hasDest =
      body.destinationType != null || body.destinationId != null || body.destinationUrl != null;
    if (hasDest) {
      const dest = normalizeFeedAdDestination(
        {
          destinationType: String(
            body.destinationType ?? (reqRow as { destination_type?: string }).destination_type ?? "none"
          ),
          destinationId:
            body.destinationId ?? String((reqRow as { destination_id?: string }).destination_id ?? ""),
          destinationUrl:
            body.destinationUrl ?? String((reqRow as { destination_url?: string }).destination_url ?? ""),
        },
        // DS-3 예외 (Owner 2026-12-01): 라운지 신청만 「연결 없음 (그림만)」
        { domain: String((reqRow as { domain?: string }).domain ?? "") }
      );
      if (!dest.ok) {
        return NextResponse.json({ ok: false, error: dest.error }, { status: 400 });
      }
      patch.destination_type = dest.value.destinationType;
      patch.destination_id = dest.value.destinationId;
      patch.destination_url = dest.value.destinationUrl;
    }

    if (body.durationDays != null) {
      const days = Math.floor(Number(body.durationDays));
      if (!Number.isFinite(days) || days < 1 || days > 90) {
        return NextResponse.json({ ok: false, error: "invalid_duration" }, { status: 400 });
      }
      patch.duration_days = days;
    }

    const { error: upd } = await sb
      .from("feed_ad_requests")
      .update(patch)
      .eq("id", requestId)
      .eq("status", "pending_review");
    if (upd) {
      return NextResponse.json({ ok: false, error: adsClientSafeErrorCode(upd.message) }, { status: 500 });
    }
    {
      const prev = reqRow as Record<string, unknown>;
      const before: Record<string, unknown> = {};
      for (const k of Object.keys(patch)) {
        if (k !== "updated_at") before[k] = prev[k] ?? null;
      }
      await appendAdminRouteAudit(sb, req, {
        actorId: admin.userId,
        targetType: "feed_ad_request",
        targetId: requestId,
        action: "feed_ad_request.update",
        before,
        after: patch,
      });
    }
    return NextResponse.json({ ok: true, status: "pending_review" });
  }

  if (action === "replace_creative") {
    const imageUrl = String(body.imageUrl ?? "").trim();
    if (!imageUrl || imageUrl.startsWith("blob:")) {
      return NextResponse.json({ ok: false, error: "persisted_url_required" }, { status: 400 });
    }
    if (!isProductionReachableFeedAdCreativeUrl(imageUrl)) {
      return NextResponse.json(
        {
          ok: false,
          error: feedAdCreativeUrlRejectReason(imageUrl) ?? "creative_url_invalid",
        },
        { status: 400 }
      );
    }
    const sortOrder = Math.max(1, Math.floor(Number(body.sortOrder) || 1));

    const { data: reqRow, error: fetchErr } = await sb
      .from("feed_ad_requests")
      .select("id, status, campaign_id, domain")
      .eq("id", requestId)
      .maybeSingle();
    if (fetchErr || !reqRow) {
      return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
    }

    const status = String((reqRow as { status?: string }).status ?? "");
    const campaignId =
      (reqRow as { campaign_id?: string | null }).campaign_id != null
        ? String((reqRow as { campaign_id?: string }).campaign_id)
        : null;

    // 라운지 배너 2종(2026-11-30): wide = 와이드형 그림만 바꾼다 (문구·모바일형은 그대로)
    const wideOnly = String(body.creativeKind ?? "").trim() === "wide";
    // 와이드형은 라운지 신청에만 (거래는 3:1 한 장)
    if (wideOnly && String((reqRow as { domain?: string }).domain ?? "") !== "community") {
      return NextResponse.json({ ok: false, error: "invalid_creative_kind" }, { status: 400 });
    }
    const creativePatchRequest: Record<string, string> = wideOnly
      ? { image_url_wide: imageUrl }
      : {
          image_url: imageUrl,
          alt_text: String(body.altText ?? "").trim(),
          // 정보공유 배너는 제목을 그리지 않는다(v4 §4 · 광고 감사 2026-12-01) — 저장도 비움
          headline:
            String((reqRow as { domain?: string }).domain ?? "") === "community" ? "" : String(body.headline ?? "").trim(),
        };
    const creativePatchCampaign = {
      ...creativePatchRequest,
      updated_at: new Date().toISOString(),
    };

    if (status === "pending_review" || !campaignId) {
      const { data: existing } = await sb
        .from("feed_ad_request_creatives")
        .select("id")
        .eq("request_id", requestId)
        .eq("sort_order", sortOrder)
        .maybeSingle();
      if (existing?.id) {
        const { error: upd } = await sb
          .from("feed_ad_request_creatives")
          .update(creativePatchRequest)
          .eq("id", String(existing.id));
        if (upd) {
          return NextResponse.json({ ok: false, error: adsClientSafeErrorCode(upd.message) }, { status: 500 });
        }
      } else {
        // 와이드형만으로 새 칸을 만들 수 없다 (모바일형 먼저)
        if (wideOnly) {
          return NextResponse.json({ ok: false, error: "community_creative_pair_required" }, { status: 400 });
        }
        const { error: ins } = await sb.from("feed_ad_request_creatives").insert({
          request_id: requestId,
          sort_order: sortOrder,
          ...creativePatchRequest,
        });
        if (ins) {
          return NextResponse.json({ ok: false, error: adsClientSafeErrorCode(ins.message) }, { status: 500 });
        }
      }
      await appendAdminRouteAudit(sb, req, {
        actorId: admin.userId,
        targetType: "feed_ad_request",
        targetId: requestId,
        action: "feed_ad_request.replace_creative",
        after: { creative_authority: "request", sort_order: sortOrder, ...creativePatchRequest },
      });
      return NextResponse.json({
        ok: true,
        creativeAuthority: "request",
        imageUrl,
        sortOrder,
      });
    }

    // Same campaign — never ADMIN_DIRECT bypass
    const { data: existing } = await sb
      .from("feed_ad_creatives")
      .select("id")
      .eq("campaign_id", campaignId)
      .eq("sort_order", sortOrder)
      .maybeSingle();
    if (existing?.id) {
      const { error: upd } = await sb
        .from("feed_ad_creatives")
        .update(creativePatchCampaign)
        .eq("id", String(existing.id));
      if (upd) {
        return NextResponse.json({ ok: false, error: adsClientSafeErrorCode(upd.message) }, { status: 500 });
      }
    } else {
      if (wideOnly) {
        return NextResponse.json({ ok: false, error: "community_creative_pair_required" }, { status: 400 });
      }
      const { error: ins } = await sb.from("feed_ad_creatives").insert({
        campaign_id: campaignId,
        sort_order: sortOrder,
        image_url: imageUrl,
        alt_text: creativePatchRequest.alt_text,
        headline: creativePatchRequest.headline,
      });
      if (ins) {
        return NextResponse.json({ ok: false, error: adsClientSafeErrorCode(ins.message) }, { status: 500 });
      }
    }
    await appendAdminRouteAudit(sb, req, {
      actorId: admin.userId,
      targetType: "feed_ad_request",
      targetId: requestId,
      action: "feed_ad_request.replace_creative",
      after: {
        creative_authority: "campaign",
        campaign_id: campaignId,
        sort_order: sortOrder,
        ...creativePatchRequest,
      },
    });
    // 광고 감사 2026-12-01: 진행 중 캠페인 그림이 바뀌었으니 공개 풀 공유 캐시를 만료한다
    invalidateFeedAdPublicPool();
    return NextResponse.json({
      ok: true,
      creativeAuthority: "campaign",
      campaignId,
      imageUrl,
      sortOrder,
    });
  }

  return NextResponse.json({ ok: false, error: "invalid_action" }, { status: 400 });
}
