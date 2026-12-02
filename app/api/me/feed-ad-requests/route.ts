import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedUserIdStrict } from "@/lib/auth/api-session";
import { blockIfAdRestricted } from "@/lib/ads/sanctions/purchase-gate";
import { normalizeFeedAdDestination } from "@/lib/ads/feed-ad-destination";
import {
  feedAdCreativeUrlRejectReason,
  isProductionReachableFeedAdCreativeUrl,
} from "@/lib/ads/feed-ad-creative-url";
import {
  feedAdRenewalBlockedByAdmin,
  projectFeedAdMemberPresentation,
  projectFeedAdDestinationNotice,
  projectFeedAdOperatorNotice,
} from "@/lib/ads/feed-ad-member-presentation";
import { loadFeedAdPoolRemaining } from "@/lib/ads/feed-ad-pool-capacity-server";
import type { FeedAdDomain, FeedAdPlacement } from "@/lib/ads/feed-ad-placement";
import {
  isFeedAdCommunityTopicTargetAllowed,
  normalizeFeedAdTopicSlug,
} from "@/lib/ads/feed-ad-placement";
import {
  feedAdProductMatchesPlacement,
  getFeedAdProductOrThrow,
  listActiveFeedAdProductsOrThrow,
} from "@/lib/ads/feed-ad-products";
import {
  FEED_AD_POTENTIALLY_OPEN_REQUEST_STATUSES,
  findCurrentFeedAdBanner,
} from "@/lib/ads/feed-ad-member-limit";
import { buildPointLedgerDescription } from "@/lib/points/point-ledger-description";
import { checkMemberFeedAdDestination } from "@/lib/ads/feed-ad-member-destination-check";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import {
  feedAdCommunitySlidesPairError,
  feedAdMemberCreativeCountError,
  isFeedAdWideAnchorColumnMissingError,
  normalizeFeedAdWideAnchor,
} from "@/lib/ads/feed-ad-community-card";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type CreativeIn = { imageUrl: string; imageUrlWide?: string; wideAnchor?: string; altText?: string; headline?: string };

function mapRequestRow(
  row: Record<string, unknown>,
  extras?: {
    creatives?: { sortOrder: number; imageUrl: string; imageUrlWide: string; wideAnchor: string; altText: string; headline: string }[];
    startAt?: string | null;
    endAt?: string | null;
    campaignStatus?: string | null;
    /** FB-M11: 'admin'|'member'|'system' — 관리자 정지 판정은 이 값만 쓴다 */
    campaignPausedBy?: string | null;
    /** D-6: 회원에게 보일 공개 사유 1줄 (내부 메모는 받지 않는다) */
    campaignPublicReason?: string | null;
    holdStatus?: string | null;
    /** B-DB FB-06: 연장 기록 합계 — pointCost·durationDays 는 처음 신청 그대로 */
    renewals?: { count: number; days: number; points: number } | null;
  }
) {
  const startAt =
    extras?.startAt ??
    (row.start_at != null ? String(row.start_at) : null);
  const endAt =
    extras?.endAt ??
    (row.end_at != null ? String(row.end_at) : null);
  const presentation = projectFeedAdMemberPresentation({
    requestStatus: String(row.status ?? ""),
    startAt,
    endAt,
    campaignStatus: extras?.campaignStatus ?? null,
  });
  return {
    id: String(row.id ?? ""),
    status: String(row.status ?? ""),
    displayStatus: presentation.displayStatus,
    /** Owner 결정 1: 관리자 정지·종료면 연장 버튼을 두지 않는다 (서버 `renewFeedAdCampaign` 과 같은 판정 · FB-M11 paused_by) */
    renewBlockedByAdmin: feedAdRenewalBlockedByAdmin(extras?.campaignStatus ?? null, extras?.campaignPausedBy ?? null),
    /** D-6: 「운영자가 멈췄습니다/종료했습니다」 + 공개 사유 1줄 */
    operatorNotice: projectFeedAdOperatorNotice({
      campaignStatus: extras?.campaignStatus ?? null,
      pausedBy: extras?.campaignPausedBy ?? null,
      publicReason: extras?.campaignPublicReason ?? null,
    }),
    /** B-DB FB-03: 연결 글 숨김(멈춤)·삭제·판매완료(종료) 안내 */
    destinationNotice: projectFeedAdDestinationNotice({
      campaignStatus: extras?.campaignStatus ?? null,
      publicReason: extras?.campaignPublicReason ?? null,
    }),
    eligible: presentation.eligible,
    remainingMs: presentation.remainingMs,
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
    /**
     * D-6: 반려 사유만 회원에게 보인다. `review_reason` 은 보상 연장·종료 때 내부 메모(`admin_extend_compensation:…`)도
     * 담기므로 반려가 아니면 내보내지 않는다(내부 메모 회원 응답 0).
     */
    reviewReason: String(row.status ?? "") === "rejected" && row.review_reason != null ? String(row.review_reason) : null,
    campaignId: row.campaign_id != null ? String(row.campaign_id) : null,
    createdAt: String(row.created_at ?? ""),
    creatives: extras?.creatives ?? [],
    startAt,
    endAt,
    holdStatus: extras?.holdStatus ?? null,
    renewalCount: extras?.renewals?.count ?? 0,
    renewalDays: extras?.renewals?.days ?? 0,
    renewalPoints: extras?.renewals?.points ?? 0,
  };
}

/** GET — member feed ad request list + product catalog */
/**
 * D-18 (광고 감사 · 2026-11-27): 가격 목록·견적 응답은 캐시하지 않는다 — 어드민 금액 변경이 다음 열기부터 바로 보이게.
 * 모든 응답(성공·오류)에 `Cache-Control: private, no-store`.
 */
export async function GET(req: NextRequest) {
  const res = await getUncached(req);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

async function getUncached(req: NextRequest): Promise<NextResponse> {
  const auth = await requireAuthenticatedUserIdStrict();
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const domain = (req.nextUrl.searchParams.get("domain") || "").trim() as FeedAdDomain | "";

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: true, requests: [], catalog: [] });
  }

  /**
   * D-7 ①: 신청 화면 「남은 자리 N」 안내 — `?pool=<placement>&categoryId=&topicSlug=`.
   * 세는 함수는 신청 POST 재검사·승인 검사·위치 지도와 같다(안내용 · 최종 판정은 승인 때 DB 트리거).
   */
  const poolPlacement = (req.nextUrl.searchParams.get("pool") || "").trim().toUpperCase();
  if (poolPlacement) {
    if (!["TRADE_HOME", "TRADE_CATEGORY", "COMMUNITY_HOME", "COMMUNITY_TOPIC"].includes(poolPlacement)) {
      return NextResponse.json({ ok: false, error: "invalid_placement" }, { status: 400 });
    }
    const pool = await loadFeedAdPoolRemaining(sb, poolPlacement, {
      targetCategoryId: (req.nextUrl.searchParams.get("categoryId") || "").trim() || null,
      targetTopicSlug: normalizeFeedAdTopicSlug(req.nextUrl.searchParams.get("topicSlug") || "") || null,
    });
    if (!pool.ok) return NextResponse.json({ ok: false, error: "capacity_check_failed" }, { status: 503 });
    /**
     * B-DB FB-12: 같은 위치·대상에 검토 중인 신청 수 — 「남은 자리 n · 검토 중 m」(자리는 승인 때 잡히므로 따로 보인다).
     * 조회 실패면 null(검토 중 표시만 빠짐 · 남은 자리는 그대로).
     */
    let pendingQuery = sb
      .from("feed_ad_requests")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending_review")
      .eq("placement", poolPlacement);
    const poolCategoryId = (req.nextUrl.searchParams.get("categoryId") || "").trim();
    const poolTopicSlug = normalizeFeedAdTopicSlug(req.nextUrl.searchParams.get("topicSlug") || "");
    if (poolPlacement === "TRADE_CATEGORY" && poolCategoryId) pendingQuery = pendingQuery.eq("target_category_id", poolCategoryId);
    if (poolPlacement === "COMMUNITY_TOPIC" && poolTopicSlug) pendingQuery = pendingQuery.eq("target_topic_slug", poolTopicSlug);
    const pendingRes = await pendingQuery;
    const pending = pendingRes.error ? null : (pendingRes.count ?? 0);
    return NextResponse.json(
      {
        ok: true,
        pool: { placement: poolPlacement, used: pool.used, capacity: pool.capacity, remaining: pool.remaining, pending },
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  }

  /** R-54: 상품 목록 조회 실패를 빈 목록(「상품 없음」·「고른 상품 없어짐」)으로 숨기지 않는다 */
  let catalog: Awaited<ReturnType<typeof listActiveFeedAdProductsOrThrow>>;
  try {
    catalog = await listActiveFeedAdProductsOrThrow(sb, domain || undefined);
  } catch (e) {
    console.warn("[me/feed-ad-requests] catalog load failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "catalog_load_failed" }, { status: 503 });
  }

  const { data, error } = await sb
    .from("feed_ad_requests")
    .select("*")
    .eq("user_id", auth.userId)
    .order("created_at", { ascending: false })
    .limit(50);

  if (error) {
    if (error.message?.includes("feed_ad_requests")) {
      return NextResponse.json({ ok: true, requests: [], catalog, tableMissing: true });
    }
    return internalErrorResponse("load_failed", "[me/feed-ad-requests GET]", error);
  }

  const rows = (data ?? []) as Record<string, unknown>[];
  const ids = rows.map((r) => String(r.id ?? "")).filter(Boolean);
  const campaignIds = rows
    .map((r) => (r.campaign_id != null ? String(r.campaign_id) : ""))
    .filter(Boolean);

  const [{ data: creatives }, { data: campaigns }, { data: holds }, { data: renewals }] = await Promise.all([
    ids.length
      ? sb
          .from("feed_ad_request_creatives")
          .select("*")
          .in("request_id", ids)
          .order("sort_order", { ascending: true })
      : Promise.resolve({ data: [] as unknown[] }),
    campaignIds.length
      ? sb
          .from("feed_ad_campaigns")
          .select("id, status, start_at, end_at, paused_by, public_reason")
          .in("id", campaignIds)
      : Promise.resolve({ data: [] as unknown[] }),
    ids.length
      ? sb
          .from("feed_ad_point_holds")
          .select("request_id, status")
          .in("request_id", ids)
          .order("created_at", { ascending: false })
      : Promise.resolve({ data: [] as unknown[] }),
    /** B-DB FB-06: 연장 기록 (표가 없거나 실패하면 빈 목록 — 연장 표시만 빠짐) */
    ids.length
      ? sb.from("feed_ad_request_renewals").select("request_id, days, points").in("request_id", ids)
      : Promise.resolve({ data: [] as unknown[] }),
  ]);

  const renewalsByReq = new Map<string, { count: number; days: number; points: number }>();
  for (const rw of (renewals ?? []) as { request_id?: unknown; days?: unknown; points?: unknown }[]) {
    const rid = String(rw.request_id ?? "");
    if (!rid) continue;
    const cur = renewalsByReq.get(rid) ?? { count: 0, days: 0, points: 0 };
    cur.count += 1;
    cur.days += Math.max(0, Math.floor(Number(rw.days) || 0));
    cur.points += Math.max(0, Math.floor(Number(rw.points) || 0));
    renewalsByReq.set(rid, cur);
  }

  const byReq = new Map<
    string,
    { sortOrder: number; imageUrl: string; imageUrlWide: string; wideAnchor: string; altText: string; headline: string }[]
  >();
  for (const c of creatives ?? []) {
    const cr = c as Record<string, unknown>;
    const rid = String(cr.request_id ?? "");
    const list = byReq.get(rid) ?? [];
    list.push({
      sortOrder: Number(cr.sort_order ?? 1),
      imageUrl: String(cr.image_url ?? ""),
      imageUrlWide: String(cr.image_url_wide ?? ""),
      // 광고 설계 v4 §4 — 칸이 아직 없으면 가운데
      wideAnchor: normalizeFeedAdWideAnchor(cr.image_wide_anchor),
      altText: String(cr.alt_text ?? ""),
      headline: String(cr.headline ?? ""),
    });
    byReq.set(rid, list);
  }

  const campById = new Map<
    string,
    {
      status: string | null;
      startAt: string | null;
      endAt: string | null;
      pausedBy: string | null;
      publicReason: string | null;
    }
  >();
  for (const c of campaigns ?? []) {
    const row = c as Record<string, unknown>;
    campById.set(String(row.id ?? ""), {
      status: row.status != null ? String(row.status) : null,
      startAt: row.start_at != null ? String(row.start_at) : null,
      endAt: row.end_at != null ? String(row.end_at) : null,
      pausedBy: row.paused_by != null ? String(row.paused_by) : null,
      publicReason: row.public_reason != null ? String(row.public_reason) : null,
    });
  }

  const holdByReq = new Map<string, string>();
  for (const h of holds ?? []) {
    const row = h as Record<string, unknown>;
    const rid = String(row.request_id ?? "");
    if (rid && !holdByReq.has(rid)) {
      holdByReq.set(rid, String(row.status ?? ""));
    }
  }

  const mapped = rows.map((r) => {
    const id = String(r.id ?? "");
    const cid = r.campaign_id != null ? String(r.campaign_id) : "";
    const camp = cid ? campById.get(cid) : undefined;
    return mapRequestRow(r, {
      creatives: byReq.get(id) ?? [],
      startAt: camp?.startAt ?? null,
      endAt: camp?.endAt ?? null,
      campaignStatus: camp?.status ?? null,
      campaignPausedBy: camp?.pausedBy ?? null,
      campaignPublicReason: camp?.publicReason ?? null,
      holdStatus: holdByReq.get(id) ?? null,
      renewals: renewalsByReq.get(id) ?? null,
    });
  });

  const currentBanner = findCurrentFeedAdBanner(
    mapped.map((r) => {
      const camp = r.campaignId ? campById.get(r.campaignId) : undefined;
      return {
        id: r.id,
        status: r.status,
        startAt: r.startAt,
        endAt: r.endAt,
        // D-8: 관리자가 종료한 캠페인은 「진행 중 1개」로 세지 않는다
        campaignStatus: camp?.status ?? null,
      };
    })
  );

  return NextResponse.json({
    ok: true,
    requests: mapped,
    catalog,
    currentBanner,
    canCreateBanner: currentBanner == null,
  });
}

/** POST — create request + HOLD */
export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedUserIdStrict();
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const sb = tryCreateSupabaseServiceClient();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  let body: {
    productId?: string;
    placement?: string;
    targetCategoryId?: string;
    targetTopicSlug?: string;
    destinationType?: string;
    destinationId?: string;
    destinationUrl?: string;
    creatives?: CreativeIn[];
    idempotencyKey?: string;
    /** 화면에 보였던 금액·기간 — 지금 상품 값과 다르면 보류하지 않고 409 price_changed (광고 감사 FB-01) */
    expectedPointCost?: number;
    expectedDurationDays?: number;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const idempotencyKey = (
    req.headers.get("idempotency-key") ??
    body.idempotencyKey ??
    ""
  )
    .trim()
    .slice(0, 128);

  // F7: replay same Idempotency-Key → existing request, no second HOLD.
  // R-47: 상품 조회·가격 대조보다 먼저 — 이미 된 신청에 「가격 변경」을 돌려주지 않는다(상위노출 R-04 · 연장 R-37 과 같은 순서).
  if (idempotencyKey) {
    const { data: existing } = await sb
      .from("feed_ad_requests")
      .select("*")
      .eq("user_id", auth.userId)
      .eq("idempotency_key", idempotencyKey)
      .maybeSingle();
    if (existing?.id) {
      return NextResponse.json({
        ok: true,
        requestId: String(existing.id),
        status: String((existing as { status?: string }).status ?? "pending_review"),
        idempotentReplay: true,
      });
    }
  }

  // 광고 제재 (설계 plan.html v3 §7 · 2026-12-01): 광고 제한 중인 회원은 새 피드 배너 신청 불가 → 403 ad_restricted.
  // 같은 키 재전송(이미 만든 신청 돌려주기)보다 뒤.
  const adRestricted = await blockIfAdRestricted(sb, [{ type: "member", id: auth.userId }]);
  if (adRestricted) return adRestricted;

  /** R-54: 상품 조회 오류 = 503 「불러오지 못했어요」(「상품 없음」 아님) */
  let product: Awaited<ReturnType<typeof getFeedAdProductOrThrow>>;
  try {
    product = await getFeedAdProductOrThrow(sb, String(body.productId ?? ""));
  } catch (e) {
    console.warn("[me/feed-ad-requests] product load failed", e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: "catalog_load_failed" }, { status: 503 });
  }
  if (!product) {
    return NextResponse.json({ ok: false, error: "product_not_found" }, { status: 400 });
  }
  /**
   * FB-01 (2026-11-26): 회원이 본 금액·기간과 지금 상품 값이 같을 때만 포인트를 보류한다.
   * 예전에는 대조 없이 그 순간 DB 금액으로 보류 → 화면을 연 사이 어드민이 올리면 본 적 없는 금액이 묶였다.
   */
  {
    const expCost = Math.floor(Number(body.expectedPointCost));
    const expDays = Math.floor(Number(body.expectedDurationDays));
    if (!Number.isFinite(expCost) || expCost < 1 || !Number.isFinite(expDays) || expDays < 1) {
      return NextResponse.json({ ok: false, error: "product_not_found" }, { status: 400 });
    }
    if (expCost !== product.pointCost || expDays !== product.durationDays) {
      return NextResponse.json(
        {
          ok: false,
          error: "price_changed",
          product: { id: product.id, pointCost: product.pointCost, durationDays: product.durationDays },
        },
        { status: 409 }
      );
    }
  }

  // ONE MEMBER = ONE CURRENT BANNER — block second open lifecycle before creatives/HOLD.
  {
    const { data: openRows } = await sb
      .from("feed_ad_requests")
      .select("id, status, campaign_id, start_at, end_at")
      .eq("user_id", auth.userId)
      .in("status", [...FEED_AD_POTENTIALLY_OPEN_REQUEST_STATUSES])
      .order("created_at", { ascending: false })
      .limit(30);

    const openList = (openRows ?? []) as Record<string, unknown>[];
    const campaignIds = openList
      .map((r) => (r.campaign_id != null ? String(r.campaign_id) : ""))
      .filter(Boolean);
    const campWindows = new Map<string, { status: string | null; startAt: string | null; endAt: string | null }>();
    if (campaignIds.length) {
      const { data: camps } = await sb
        .from("feed_ad_campaigns")
        .select("id, status, start_at, end_at")
        .in("id", campaignIds);
      for (const c of camps ?? []) {
        const row = c as Record<string, unknown>;
        campWindows.set(String(row.id ?? ""), {
          status: row.status != null ? String(row.status) : null,
          startAt: row.start_at != null ? String(row.start_at) : null,
          endAt: row.end_at != null ? String(row.end_at) : null,
        });
      }
    }

    const current = findCurrentFeedAdBanner(
      openList.map((r) => {
        const cid = r.campaign_id != null ? String(r.campaign_id) : "";
        const camp = cid ? campWindows.get(cid) : undefined;
        return {
          id: String(r.id ?? ""),
          status: String(r.status ?? ""),
          startAt:
            camp?.startAt ??
            (r.start_at != null ? String(r.start_at) : null),
          endAt:
            camp?.endAt ?? (r.end_at != null ? String(r.end_at) : null),
          // D-8: 관리자 종료(캠페인 ended) 뒤에는 새 신청을 막지 않는다 · 진행 중 1개 규칙(FB-M01)은 그대로
          campaignStatus: camp?.status ?? null,
        };
      })
    );
    if (current) {
      return NextResponse.json(
        {
          ok: false,
          error: "current_banner_exists",
          requestId: current.requestId,
          displayStatus: current.displayStatus,
        },
        { status: 409 }
      );
    }
  }

  const placement = String(body.placement ?? "").trim() as FeedAdPlacement;
  const validPlacement: FeedAdPlacement[] = [
    "TRADE_HOME",
    "TRADE_CATEGORY",
    "COMMUNITY_HOME",
    "COMMUNITY_TOPIC",
  ];
  if (!validPlacement.includes(placement)) {
    return NextResponse.json({ ok: false, error: "invalid_placement" }, { status: 400 });
  }
  if (product.domain === "trade" && !placement.startsWith("TRADE_")) {
    return NextResponse.json({ ok: false, error: "placement_domain_mismatch" }, { status: 400 });
  }
  if (product.domain === "community" && !placement.startsWith("COMMUNITY_")) {
    return NextResponse.json({ ok: false, error: "placement_domain_mismatch" }, { status: 400 });
  }
  // 라운지 상품 구분 (2026-11-30): 전체 배너 상품 = 라운지 전체 · 주제 배너 상품 = 주제
  if (!feedAdProductMatchesPlacement(product, placement)) {
    return NextResponse.json({ ok: false, error: "product_scope_mismatch" }, { status: 400 });
  }
  if (placement === "TRADE_CATEGORY" && !String(body.targetCategoryId ?? "").trim()) {
    return NextResponse.json({ ok: false, error: "category_required" }, { status: 400 });
  }
  if (placement === "COMMUNITY_TOPIC" && !String(body.targetTopicSlug ?? "").trim()) {
    return NextResponse.json({ ok: false, error: "topic_required" }, { status: 400 });
  }
  const topicSlugNorm =
    placement === "COMMUNITY_TOPIC"
      ? normalizeFeedAdTopicSlug(String(body.targetTopicSlug ?? ""))
      : "";
  if (placement === "COMMUNITY_TOPIC" && !isFeedAdCommunityTopicTargetAllowed(topicSlugNorm)) {
    return NextResponse.json({ ok: false, error: "topic_not_targetable" }, { status: 400 });
  }

  // Member Product B: 1 request = 1~3 creatives (DB CHECK sort_order 1..3).
  const creativesRaw = (Array.isArray(body.creatives) ? body.creatives : [])
    .map((c) => ({
      imageUrl: String(c.imageUrl ?? "").trim(),
      imageUrlWide: String((c as CreativeIn).imageUrlWide ?? "").trim(),
      wideAnchor: normalizeFeedAdWideAnchor((c as CreativeIn).wideAnchor),
      altText: String(c.altText ?? "").trim(),
      // 정보공유 배너는 제목을 그리지 않는다(v4 §4 · 광고 감사 2026-12-01) — 저장도 비움
      headline: product.domain === "community" ? "" : String(c.headline ?? "").trim(),
    }))
    .filter((c) => c.imageUrl.length > 0);
  if (creativesRaw.length < 1) {
    return NextResponse.json({ ok: false, error: "creatives_required" }, { status: 400 });
  }
  // 결함 7-12 (광고 설계 v4 · Owner 2026-12-01): 라운지 = 그림 1장 · 거래 = 3장까지.
  // 넘게 보내면 말없이 버리지 않고 막는다(예전: 2~3장을 보내도 1장만 남김). 오류 코드 creatives_max_one · creatives_max_three.
  const countError = feedAdMemberCreativeCountError(product.domain, creativesRaw.length);
  if (countError) return NextResponse.json({ ok: false, error: countError }, { status: 400 });
  // v4 §4: 라운지 배너 필수 = 2:1 한 장 · 넓은 화면용(3.6:1)은 선택 (넓은 그림만 있고 필수 그림이 없으면 막음)
  const pairError = feedAdCommunitySlidesPairError(product.domain, creativesRaw);
  if (pairError) return NextResponse.json({ ok: false, error: pairError }, { status: 400 });
  for (const c of creativesRaw) {
    for (const url of [c.imageUrl, ...(product.domain === "community" && c.imageUrlWide ? [c.imageUrlWide] : [])]) {
      if (isProductionReachableFeedAdCreativeUrl(url)) continue;
      return NextResponse.json(
        { ok: false, error: feedAdCreativeUrlRejectReason(url) ?? "creative_url_invalid" },
        { status: 400 }
      );
    }
  }
  const creatives = creativesRaw;

  // DS-3 예외 (Owner 2026-12-01): 라운지 신청만 「연결 없음 (그림만)」(명시한 "none") 허용 · 마켓은 연결 필수
  const dest = normalizeFeedAdDestination(
    {
      destinationType: String(body.destinationType ?? ""),
      destinationId: body.destinationId,
      destinationUrl: body.destinationUrl,
    },
    { domain: product.domain }
  );
  if (!dest.ok) {
    return NextResponse.json({ ok: false, error: dest.error }, { status: 400 });
  }
  /** FB-05: 내 공개 글만 연결 · 회원 목적지 종류 제한 (보류 전) */
  {
    const own = await checkMemberFeedAdDestination(sb, auth.userId, {
      destinationType: dest.value.destinationType,
      destinationId: dest.value.destinationId,
    });
    if (!own.ok) {
      return NextResponse.json(
        { ok: false, error: own.error },
        { status: own.error === "destination_check_failed" ? 503 : 400 }
      );
    }
  }

  // D-7 ③: 보류(포인트) 전에 남은 자리를 서버가 다시 센다(위치+업종/주제 · 화면 안내와 같은 함수). 가득이면 409 · 보류 0.
  // 마지막 판정은 승인 때 DB 트리거 — 신청 단계는 자리를 잡지 않는다.
  {
    const pool = await loadFeedAdPoolRemaining(sb, placement, {
      targetCategoryId: placement === "TRADE_CATEGORY" ? String(body.targetCategoryId ?? "").trim() : null,
      targetTopicSlug: placement === "COMMUNITY_TOPIC" ? topicSlugNorm : null,
    });
    if (!pool.ok) {
      return NextResponse.json(
        { ok: false, error: "capacity_check_failed" },
        { status: 503 }
      );
    }
    if (pool.remaining <= 0) {
      return NextResponse.json(
        {
          ok: false,
          error: "capacity_full",
          used: pool.used,
          capacity: pool.capacity,
        },
        { status: 409 }
      );
    }
  }

  const requestId = randomUUID();

  const insertPayload: Record<string, unknown> = {
    id: requestId,
    user_id: auth.userId,
    product_id: product.id,
    domain: product.domain,
    placement,
    target_category_id:
      placement === "TRADE_CATEGORY" ? String(body.targetCategoryId ?? "").trim() : null,
    target_topic_slug: placement === "COMMUNITY_TOPIC" ? topicSlugNorm : null,
    destination_type: dest.value.destinationType,
    destination_id: dest.value.destinationId,
    destination_url: dest.value.destinationUrl,
    duration_days: product.durationDays,
    point_cost: product.pointCost,
    status: "pending_review",
  };
  if (idempotencyKey) {
    insertPayload.idempotency_key = idempotencyKey;
  }

  const { error: insErr } = await sb.from("feed_ad_requests").insert(insertPayload);

  if (insErr) {
    /**
     * 광고 감사 2026-12-01: 회원당 검토 중 신청 1건 — DB 고유 조건(feed_ad_requests_one_pending_per_user_uidx)이
     * 동시에 들어온 두 번째 신청을 막는다(예전: 확인 뒤 잠금 없이 넣어 신청·보류가 2건씩 생겼다).
     */
    if (/feed_ad_requests_one_pending_per_user_uidx/.test(insErr.message ?? "")) {
      // 같은 신청 키로 다시 보낸 것(앞 요청이 먼저 들어감)이면 그 신청을 돌려준다 — 두 번째 보류 없음
      if (idempotencyKey) {
        const { data: same } = await sb
          .from("feed_ad_requests")
          .select("id, status, hold_id, point_cost")
          .eq("user_id", auth.userId)
          .eq("idempotency_key", idempotencyKey)
          .maybeSingle();
        // 앞 요청의 보류가 끝난 뒤에만 그 신청을 돌려준다 — 보류 중·보류 실패로 곧 지워질 신청을 성공으로 알리지 않는다(재감사)
        const sameRow = (same ?? null) as { id?: string; hold_id?: string | null; point_cost?: number | null } | null;
        if (sameRow?.id && (sameRow.hold_id || Number(sameRow.point_cost ?? 0) <= 0)) {
          return NextResponse.json({
            ok: true,
            requestId: String(sameRow.id),
            status: String((same as { status?: string }).status ?? "pending_review"),
            idempotentReplay: true,
          });
        }
      }
      return NextResponse.json({ ok: false, error: "current_banner_exists" }, { status: 409 });
    }
    if (insErr.message?.includes("feed_ad_requests") && (insErr as { code?: string }).code !== "23505") {
      return NextResponse.json(
        { ok: false, error: "table_missing", hint: "run migration 20261024120000" },
        { status: 503 }
      );
    }
    // Unique idempotency race: return existing row (no second HOLD).
    if (
      idempotencyKey &&
      (/duplicate|unique|feed_ad_requests_user_idempotency/i.test(insErr.message ?? "") ||
        (insErr as { code?: string }).code === "23505")
    ) {
      const { data: raced } = await sb
        .from("feed_ad_requests")
        .select("*")
        .eq("user_id", auth.userId)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (raced?.id) {
        return NextResponse.json({
          ok: true,
          requestId: String(raced.id),
          status: String((raced as { status?: string }).status ?? "pending_review"),
          idempotentReplay: true,
        });
      }
    }
    return internalErrorResponse("save_failed", "[me/feed-ad-requests POST insert]", insErr);
  }

  const creativeRows = (withAnchor: boolean) =>
    creatives.map((c, i) => ({
      request_id: requestId,
      sort_order: i + 1,
      image_url: c.imageUrl,
      ...(product.domain === "community" ? { image_url_wide: c.imageUrlWide || null } : {}),
      // v4 §4: 넓은 칸 안전 띠 위치 (가운데 = null 로 둔다)
      ...(withAnchor && product.domain === "community" && c.wideAnchor !== "center"
        ? { image_wide_anchor: c.wideAnchor }
        : {}),
      alt_text: c.altText,
      headline: c.headline,
    }));
  let { error: crErr } = await sb.from("feed_ad_request_creatives").insert(creativeRows(true));
  // 운영 DB 에 위치 칸(20271201170000)이 아직 없으면 위치 없이(= 가운데) 저장한다
  if (crErr && isFeedAdWideAnchorColumnMissingError(crErr)) {
    ({ error: crErr } = await sb.from("feed_ad_request_creatives").insert(creativeRows(false)));
  }
  if (crErr) {
    await sb.from("feed_ad_requests").delete().eq("id", requestId);
    return internalErrorResponse("save_failed", "[me/feed-ad-requests POST creatives]", crErr);
  }

  /**
   * 광고 감사 2026-12-01: 포인트 차감 + 보류 행 + 신청 hold_id 를 DB 함수 하나(한 트랜잭션)로 — 예전에는 따로 실행돼
   * 보류 행 저장이 실패하고 되돌림 적립까지 실패하면 신청은 지워지고 차감만 남았다. 실패 응답은 코드만(DB 원문 없음).
   */
  const cost = Math.max(0, Math.floor(Number(product.pointCost) || 0));
  const { data: holdData, error: holdErr } = await sb.rpc("member_feed_ad_request_hold", {
    p_user_id: auth.userId,
    p_request_id: requestId,
    p_amount: cost,
    p_description: buildPointLedgerDescription("point_desc_feed_ad_hold"),
  });
  const hold = (holdData ?? {}) as { ok?: boolean; error?: string };
  if (holdErr) {
    console.error("[me/feed-ad-requests POST hold]", holdErr.message);
    // 응답이 끊긴 경우 함수는 이미 커밋됐을 수 있다 — 신청의 hold_id 를 다시 읽어 보류가 됐으면 성공으로 둔다(재감사:
    // 무조건 지우면 보류 행은 FK 로 함께 지워지고 포인트 차감만 남는다)
    const { data: after, error: afterErr } = await sb.from("feed_ad_requests").select("hold_id").eq("id", requestId).maybeSingle();
    if (!afterErr && (after as { hold_id?: string | null } | null)?.hold_id) {
      return NextResponse.json({ ok: true, requestId, status: "pending_review" });
    }
    // 보류가 아직 안 보여도 지우지 않는다 — 함수가 아직 실행 중이면 지우기가 그 뒤에 실행돼 보류 행만 FK 로 지워지고 차감이 남는다(재감사 2차).
    // 신청은 「검토 중」으로 남고(보류 없으면 승인 시 hold_missing 으로 막힘) 회원은 취소할 수 있다 — 돈이 어긋나는 경로를 없앤다.
    if (afterErr) console.error("[me/feed-ad-requests POST hold re-read]", afterErr.message);
    return NextResponse.json({ ok: false, error: "hold_failed" }, { status: 500 });
  }
  if (holdErr || hold.ok !== true) {
    // 함수가 실패하면 차감·보류는 함께 되돌려졌다 — 신청(과 소재: FK)만 지운다
    await sb.from("feed_ad_requests").delete().eq("id", requestId);
    const insufficient = hold.error === "insufficient_balance";
    return NextResponse.json(
      { ok: false, error: insufficient ? "insufficient_balance" : "hold_failed" },
      { status: insufficient ? 402 : 500 }
    );
  }

  return NextResponse.json({ ok: true, requestId, status: "pending_review" });
}
