/**
 * CUT 2 — server load of eligible campaign candidates for resolvePopupAd.
 */

import { ptrRevealCampaignRevision } from "@/lib/platform-popup/ptr-reveal-payload";
import { withPlatformPopupDestinationRevision } from "@/lib/platform-popup/popup-campaign-revision";
import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidateTag, unstable_cache } from "next/cache";
import { tryCreateSupabaseServiceClient } from "@/lib/supabase/try-supabase-server";
import {
  evaluatePlatformPopupCandidateGates,
  type PlatformPopupCandidate,
  type PlatformPopupPresentationScope,
  type PlatformPopupPtrBandAsset,
} from "@/lib/platform-popup/resolve-popup-ad";
import { normalizePtrBandVariant, PTR_REVEAL_PRESENTATION } from "@/lib/platform-popup/ptr-reveal-contract";
import type {
  PlatformPopupApprovalStatus,
  PlatformPopupCampaignStatus,
  PlatformPopupCtaType,
  PlatformPopupSuppressionMode,
  PlatformPopupTargetSurface,
} from "@/lib/platform-popup/types";
import type { PlatformPopupSuppressionRecord } from "@/lib/platform-popup/suppression";
import {
  loadPopupEntityDestinationLookups,
  loadPopupEventDestinationLookups,
  popupCtaInputEntityKey,
  popupCtaInputEventId,
  resolvePopupCandidateCtaLookup,
} from "@/lib/platform-popup/popup-event-destination-availability";
import {
  popupStoreCtaLegacyStoreId,
  rewritePopupStoreCtaTargetToSlug,
} from "@/lib/platform-popup/popup-store-cta-target";
import { loadEligibleBannerStoreIds } from "@/lib/stores/advertising/load-banner-store-eligibility";

export const PLATFORM_POPUP_LAST_IMPRESSIONS_RPC = "platform_popup_last_impressions";

/** PostgREST 함수 없음(PGRST202) · Postgres 함수 없음(42883) */
function isMissingPopupRpcError(e: { code?: string | null; message?: string | null } | null | undefined): boolean {
  const code = String(e?.code ?? "");
  return code === "PGRST202" || code === "42883";
}

/**
 * 광고 감사 2026-12-01 후속 — 팝업 조회(resolve·ptr-reveal)의 보는 사람과 무관한 읽기 3종(캠페인·소재·노출 위치)을
 * 서버 공유 캐시에 둔다. 운영 12-02: 조회 1회당 Supabase 5.8건(예산 2.4). 어드민 저장 경로가 `invalidatePlatformPopupCatalog()`
 * 로 즉시 만료하고, 부르지 않는 경로(시간 경과·DB 직접 변경)는 자연 만료 60초가 상한(피드 배너 공유 캐시와 같은 값).
 * 시작·끝·승인 판정은 요청 때(`resolvePopupAd`) — 캐시가 살아 있어도 끝난 팝업은 나가지 않는다.
 */
export const PLATFORM_POPUP_CATALOG_CACHE_TAG = "platform-popup:catalog";
const PLATFORM_POPUP_CATALOG_REVALIDATE_SECONDS = 60;

type PlatformPopupCatalog = { campaigns: unknown[]; creatives: unknown[]; surfaces: unknown[] };

async function readPlatformPopupCatalog(sb: SupabaseClient, scope: PlatformPopupPresentationScope): Promise<PlatformPopupCatalog> {
  const isPtr = scope === "ptr_reveal";
  let q = sb.from("platform_popup_campaigns").select("*").in("status", ["scheduled", "active"]).eq("approval_status", "approved");
  if (isPtr) q = q.eq("presentation_type", PTR_REVEAL_PRESENTATION);
  const { data: campaigns, error } = await q.order("priority", { ascending: false });
  if (error) throw new Error(error.message || "platform_popup_catalog_campaigns_failed");
  const ids = ((campaigns ?? []) as { id: string }[]).map((c) => c.id);
  if (!ids.length) return { campaigns: [], creatives: [], surfaces: [] };
  const [cr, su] = await Promise.all([
    sb
      .from("platform_popup_creatives")
      .select(isPtr ? "*" : "id, campaign_id, status, aspect_w, aspect_h, asset_path, asset_url, alt_text, creative_mode")
      .in("campaign_id", ids)
      .eq("status", "ready"),
    sb.from("platform_popup_campaign_surfaces").select("campaign_id, surface").in("campaign_id", ids),
  ]);
  if (cr.error) throw new Error(cr.error.message || "platform_popup_catalog_creatives_failed");
  if (su.error) throw new Error(su.error.message || "platform_popup_catalog_surfaces_failed");
  return { campaigns: campaigns ?? [], creatives: cr.data ?? [], surfaces: su.data ?? [] };
}

const loadPlatformPopupCatalogCachedInternal = unstable_cache(
  async (scope: PlatformPopupPresentationScope): Promise<PlatformPopupCatalog> => {
    const sb = tryCreateSupabaseServiceClient();
    if (!sb) throw new Error("platform_popup_catalog_no_service_client");
    return readPlatformPopupCatalog(sb, scope);
  },
  ["platform-popup:catalog:v1"],
  { revalidate: PLATFORM_POPUP_CATALOG_REVALIDATE_SECONDS, tags: [PLATFORM_POPUP_CATALOG_CACHE_TAG] }
);

/** 공유 캐시 읽기 — 실패(캐시하지 않음)면 null → 호출한 쪽이 예전처럼 직접 읽는다 */
async function loadPlatformPopupCatalogShared(scope: PlatformPopupPresentationScope): Promise<PlatformPopupCatalog | null> {
  try {
    return await loadPlatformPopupCatalogCachedInternal(scope);
  } catch (e) {
    console.error("[platform-popup] catalog cache read failed", e instanceof Error ? e.message : e);
    return null;
  }
}

/** 팝업 캠페인·소재·노출 위치·순서가 바뀐 뒤 부른다 — 다음 고객 조회부터 새 목록. 요청 밖에서 불려도 저장을 막지 않는다 */
export function invalidatePlatformPopupCatalog(): void {
  try {
    revalidateTag(PLATFORM_POPUP_CATALOG_CACHE_TAG, { expire: 0 });
  } catch (e) {
    console.warn("[platform-popup] catalog invalidate skipped:", e instanceof Error ? e.message : e);
  }
}

type CampaignRow = {
  id: string;
  status: string;
  approval_status: string;
  priority: number;
  start_at: string | null;
  end_at: string | null;
  timezone: string | null;
  cta_type: string;
  cta_target: string | null;
  external_url: string | null;
  suppression_mode: string | null;
  suppression_duration_seconds: number | null;
  presentation_type: string | null;
  frequency_mode: string | null;
  cta_label: string | null;
  title: string | null;
  body: string | null;
  /** 오너 신청 팝업의 매장 — ADC-02 매장 자격 게이트 */
  owner_store_id?: string | null;
  /** ptr_reveal 마이그레이션 이후 — interruptive 쿼리에는 포함하지 않음 */
  audience_mode?: string | null;
  audience_user_ids?: string[] | null;
  /** 진입 감사 4단계 (20271117120000) — 적용 전에는 없음 */
  queue_class?: string | null;
  auto_dismiss_seconds?: number | null;
  cta_bg_color?: string | null;
  cta_text_color?: string | null;
  list_store_ids?: string[] | null;
  tooltip_anchor?: string | null;
};

type CreativeRow = {
  id: string;
  campaign_id: string;
  status: string;
  aspect_w: number;
  aspect_h: number;
  asset_path: string;
  asset_url: string | null;
  alt_text: string | null;
  creative_mode: string | null;
  /** PTR 마이그레이션 이후 컬럼 — ptr_reveal 범위에서만 `*` 로 읽음 */
  variant?: string | null;
};

type SurfaceRow = {
  campaign_id: string;
  surface: string;
};

type SuppressionRow = {
  campaign_id: string;
  mode: string;
  session_key: string | null;
  suppress_until: string | null;
  campaign_revision: string | null;
  timezone: string | null;
  created_at: string;
};

type ImpressionRow = {
  campaign_id: string;
  created_at: string;
};

export async function loadPlatformPopupCandidates(
  sb: SupabaseClient,
  input: {
    userId?: string | null;
    anonymousDeviceKey?: string | null;
    /** D-21 ②: 「이번 실행만」 숨김 행은 이 앱 실행 키와 같은 것만 읽는다 */
    sessionKey?: string | null;
    /** 생략 = 기존 팝업 경로(쿼리 불변). `ptr_reveal` = PTR 띠 캠페인만 + 변형별 소재 */
    presentationScope?: PlatformPopupPresentationScope;
    /**
     * 광고 감사 2026-12-01 후속(요청 예산 초과): 고객 조회 경로(resolve·ptr-reveal)만 true — 보는 사람과 무관한
     * 캠페인·소재·노출 위치를 서버 공유 캐시(60초, 어드민 저장 때 즉시 만료)에서 읽는다. 어드민 화면은 생략(늘 새로 읽음).
     */
    sharedCatalog?: boolean;
    /**
     * 계약 충돌 1 (Owner 「× 하면 하루 안 뜸」 · 권장안 2026-12-02): 회원 조회일 때 이 기기의 손님 숨김(user_id 없음)도 함께 읽는다.
     * 로그인 직후 손님 숨김 복사(`reconcile-guest`)가 끝나기 전에 조회해도 손님 때 닫은 팝업이 다시 나오지 않는다.
     */
    guestDeviceKey?: string | null;
  }
): Promise<PlatformPopupCandidate[]> {
  const isPtr = input.presentationScope === "ptr_reveal";
  const catalog = input.sharedCatalog ? await loadPlatformPopupCatalogShared(isPtr ? "ptr_reveal" : "interruptive") : null;
  // interruptive: 기존 select 문자열 불변. ptr_reveal: audience_* 포함(스키마 타입 생성 전이라 * + CampaignRow 캐스트).
  const campaignQuery = () => isPtr
    ? sb
        .from("platform_popup_campaigns")
        .select("*")
        .in("status", ["scheduled", "active"])
        .eq("approval_status", "approved")
        .eq("presentation_type", PTR_REVEAL_PRESENTATION)
    : sb
        .from("platform_popup_campaigns")
        // 진입 감사 4단계: `*` — 대기열·자동 닫힘·형태 열(20271117120000)이 운영에 적용되기 전에도 같은 코드가 동작한다
        // (없는 열은 기본값). ptr_reveal 범위와 같은 방식.
        .select("*")
        .in("status", ["scheduled", "active"])
        .eq("approval_status", "approved");
  const { data: campaigns, error } = catalog
    ? { data: catalog.campaigns, error: null }
    : await campaignQuery().order("priority", { ascending: false });

  if (error || !campaigns?.length) return [];

  const ids = (campaigns as unknown as CampaignRow[]).map((c) => c.id);
  // ADC-01: 기존 행이 매장 UUID 로 저장한 매장 CTA → slug 로 해석해 서빙 (매장 상세는 slug 조회).
  const legacyStoreIds = (campaigns as unknown as CampaignRow[])
    .map((c) => popupStoreCtaLegacyStoreId({ ctaType: c.cta_type, ctaTarget: c.cta_target }))
    .filter((id): id is string => Boolean(id));
  const ownerStoreIds = (campaigns as unknown as CampaignRow[])
    .map((c) => String(c.owner_store_id ?? "").trim())
    .filter(Boolean);
  const [legacySlugById, eligibleOwnerStoreIds] = await Promise.all([
    loadPopupStoreSlugsById(sb, legacyStoreIds),
    // ADC-02: 배너(ADS-06)와 같은 매장 자격 — approved · is_visible. 조회 오류 → 빈 집합(fail-closed).
    ownerStoreIds.length ? loadEligibleBannerStoreIds(sb, ownerStoreIds) : Promise.resolve(null),
  ]);
  const ctaTargetOf = (c: CampaignRow): string | null => {
    const legacyId = popupStoreCtaLegacyStoreId({ ctaType: c.cta_type, ctaTarget: c.cta_target });
    if (!legacyId) return c.cta_target;
    const slug = legacySlugById.get(legacyId);
    // 매장 행 없음 → 열 수 없는 CTA. null target 은 CTA 검증에서 탈락(fail-closed).
    if (!slug) return null;
    return rewritePopupStoreCtaTargetToSlug({
      ctaType: c.cta_type,
      ctaTarget: c.cta_target,
      storeId: legacyId,
      slug,
    });
  };
  const ctaInputOf = (c: CampaignRow) => ({
    ctaType: c.cta_type,
    ctaTarget: ctaTargetOf(c),
    externalUrl: c.external_url,
  });
  // EVT-03: event destinations must exist, be public and running — one batched read.
  const eventIds = (campaigns as unknown as CampaignRow[])
    .map((c) => popupCtaInputEventId(ctaInputOf(c)))
    .filter((id): id is string => Boolean(id));

  // G-7: 거래 글·커뮤니티 글·매장 CTA 도 존재·공개 확인 — 종류별 1회 조회
  const entityKeys = (campaigns as unknown as CampaignRow[])
    .map((c) => popupCtaInputEntityKey(ctaInputOf(c)))
    .filter((k): k is string => Boolean(k));

  const [{ data: creatives }, { data: surfaces }, suppressions, eventLookups, entityLookups] =
    await Promise.all([
      catalog
        ? Promise.resolve({ data: catalog.creatives })
        : sb
        .from("platform_popup_creatives")
        .select(
          isPtr
            ? "*"
            : "id, campaign_id, status, aspect_w, aspect_h, asset_path, asset_url, alt_text, creative_mode"
        )
        .in("campaign_id", ids)
        .eq("status", "ready"),
      catalog
        ? Promise.resolve({ data: catalog.surfaces })
        : sb
        .from("platform_popup_campaign_surfaces")
        .select("campaign_id, surface")
        .in("campaign_id", ids),
      loadSuppressions(sb, ids, input),
      loadPopupEventDestinationLookups(sb, eventIds),
      loadPopupEntityDestinationLookups(sb, entityKeys),
    ]);

  const creativeByCampaign = new Map<string, CreativeRow>();
  const ptrBandsByCampaign = new Map<string, NonNullable<PlatformPopupCandidate["ptrBands"]>>();
  for (const row of (creatives ?? []) as unknown as CreativeRow[]) {
    if (isPtr) {
      const variant = normalizePtrBandVariant(row.variant);
      const bands = ptrBandsByCampaign.get(row.campaign_id) ?? {};
      const asset: PlatformPopupPtrBandAsset = {
        id: row.id,
        assetUrl: row.asset_url,
        assetPath: row.asset_path,
        altText: row.alt_text,
        aspectW: row.aspect_w,
        aspectH: row.aspect_h,
      };
      bands[variant] = asset;
      ptrBandsByCampaign.set(row.campaign_id, bands);
      // 자격 판정용 대표 소재 = 휴대폰 띠(default), 없으면 태블릿 띠 (광고 설계 v4 §3-7 — `ptrBandRepresentativeVariant`)
      if (variant === "default") creativeByCampaign.set(row.campaign_id, row);
      else if (variant === "tablet" && !bands.default) creativeByCampaign.set(row.campaign_id, row);
      continue;
    }
    if (!creativeByCampaign.has(row.campaign_id)) creativeByCampaign.set(row.campaign_id, row);
  }

  const surfacesByCampaign = new Map<string, PlatformPopupTargetSurface[]>();
  for (const row of (surfaces ?? []) as SurfaceRow[]) {
    const list = surfacesByCampaign.get(row.campaign_id) ?? [];
    list.push(row.surface as PlatformPopupTargetSurface);
    surfacesByCampaign.set(row.campaign_id, list);
  }

  const suppressByCampaign = new Map<string, PlatformPopupSuppressionRecord[]>();
  for (const row of suppressions) {
    const list = suppressByCampaign.get(row.campaign_id) ?? [];
    list.push({
      mode: row.mode as PlatformPopupSuppressionMode,
      sessionKey: row.session_key,
      suppressUntil: row.suppress_until,
      campaignRevision: row.campaign_revision,
      timezone: row.timezone,
      createdAt: row.created_at,
    });
    suppressByCampaign.set(row.campaign_id, list);
  }

  const candidates: PlatformPopupCandidate[] = (campaigns as unknown as CampaignRow[]).map((c) => {
    const cr = creativeByCampaign.get(c.id) ?? null;
    return {
      id: c.id,
      status: c.status as PlatformPopupCampaignStatus,
      approvalStatus: c.approval_status as PlatformPopupApprovalStatus,
      priority: c.priority,
      startAt: c.start_at,
      endAt: c.end_at,
      timezone: c.timezone,
      surfaces: surfacesByCampaign.get(c.id) ?? [],
      presentationType: c.presentation_type,
      frequencyMode: c.frequency_mode,
      creative: cr
        ? {
            id: cr.id,
            status: cr.status as "draft" | "ready" | "rejected",
            aspectW: cr.aspect_w,
            aspectH: cr.aspect_h,
            creativeMode: cr.creative_mode,
            assetPath: cr.asset_path,
            assetUrl: cr.asset_url,
            altText: cr.alt_text,
          }
        : null,
      ctaType: c.cta_type as PlatformPopupCtaType,
      ctaTarget: ctaTargetOf(c),
      externalUrl: c.external_url,
      ctaLabel: c.cta_label,
      title: c.title,
      body: c.body,
      suppressionMode: c.suppression_mode,
      suppressionDurationSeconds: c.suppression_duration_seconds,
      ...(c.owner_store_id && eligibleOwnerStoreIds
        ? { ownerStoreEligible: eligibleOwnerStoreIds.has(String(c.owner_store_id).trim()) }
        : {}),
      ctaLookup: resolvePopupCandidateCtaLookup(ctaInputOf(c), eventLookups, entityLookups),
      suppressions: suppressByCampaign.get(c.id) ?? [],
      /**
       * CAMPAIGN 숨김 기준 revision = 지금 노출 소재 id (PTR 은 휴대폰 띠). 어드민 소재 교체는 새 소재 행을
       * 만들므로(`admin-campaign-writer` 업로드) id 가 바뀌고, 숨김 행의 revision 과 달라져 다시 노출된다
       * (계약 §4 「Hides for the applicable campaign revision」). 숨김 기록 시 앱이 본 소재 id 를 보낸다.
       */
      // Owner 결정 2: PTR 은 띠 3종(휴대폰·태블릿·로고) 소재 버전을 이은 값 — 태블릿 띠·로고만 바꿔도 새 버전
      // D-2: 소재 기준값 + CTA 목적지 해시 — 제목·본문 수정은 바뀌지 않는다
      campaignRevision: withPlatformPopupDestinationRevision(
        isPtr ? ptrRevealCampaignRevision(ptrBandsByCampaign.get(c.id)) ?? cr?.id ?? null : cr?.id ?? null,
        ctaInputOf(c)
      ),
      lastImpressionAt: null,
      queueClass: c.queue_class ?? null,
      autoDismissSeconds: c.auto_dismiss_seconds ?? null,
      ctaBgColor: c.cta_bg_color ?? null,
      ctaTextColor: c.cta_text_color ?? null,
      listStoreIds: Array.isArray(c.list_store_ids) ? c.list_store_ids : null,
      tooltipAnchor: c.tooltip_anchor ?? null,
      ...(isPtr
        ? {
            ptrBands: ptrBandsByCampaign.get(c.id) ?? {},
            audienceMode: c.audience_mode ?? "all",
            audienceUserIds: Array.isArray(c.audience_user_ids) ? c.audience_user_ids : [],
          }
        : {}),
    };
  });

  /**
   * 빌드 전 감사 P4 (2026-11-17): 마지막 노출(교체 순서)은 보는 사람과 무관한 자격(승인·상태·기간·노출 위치·형태·소재·
   * 이동 대상)을 통과한 후보만 읽는다 — 조회 수 = 실제 나올 수 있는 후보 수(보통 1~3). 예전에는 불러온 캠페인 전부
   * (최대 50)마다 1번씩 읽었다. 탈락 후보는 어차피 1위가 될 수 없어 결과는 같다.
   */
  const now = new Date();
  const scope: PlatformPopupPresentationScope = isPtr ? "ptr_reveal" : "interruptive";
  const survivorIds = selectPlatformPopupLastImpressionCandidateIds(candidates, { now, scope });
  const lastImpressions = await loadLastImpressions(sb, survivorIds, input);
  for (const cand of candidates) {
    const at = lastImpressions.get(cand.id);
    if (at) cand.lastImpressionAt = at;
  }
  return candidates;
}

/** P4: 마지막 노출을 읽을 후보 — 보는 사람 판정·영역 판정을 뺀 자격 함수(`evaluatePlatformPopupCandidateGates`)를 통과한 것 */
export function selectPlatformPopupLastImpressionCandidateIds(
  candidates: readonly PlatformPopupCandidate[],
  ctx: { now: Date; scope: PlatformPopupPresentationScope }
): string[] {
  return candidates
    .filter((c) => evaluatePlatformPopupCandidateGates(c, { now: ctx.now, scope: ctx.scope, resolvedSurface: null, viewer: null }).ok)
    .map((c) => c.id);
}

/** ADC-01 — 매장 UUID → slug (기존 UUID CTA 행 해석용). 조회 오류 → 빈 맵(해당 CTA 미노출). */
async function loadPopupStoreSlugsById(
  sb: SupabaseClient,
  storeIds: readonly string[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(storeIds)];
  if (!ids.length) return out;
  const { data, error } = await sb.from("stores").select("id, slug").in("id", ids);
  if (error) {
    console.error("[loadPopupStoreSlugsById]", error.message);
    return out;
  }
  for (const row of (data ?? []) as { id?: unknown; slug?: unknown }[]) {
    const id = String(row.id ?? "").trim().toLowerCase();
    const slug = String(row.slug ?? "").trim();
    if (id && slug) out.set(id, slug);
  }
  return out;
}

/** 숨김 조회 filter 에 넣을 수 있는 앱 실행 키 — 형식 밖이면 「이번 실행만」 행은 읽지 않는다(PostgREST 필터 주입 방지) */
const POPUP_SESSION_KEY_FILTER_RE = /^[A-Za-z0-9_-]{1,128}$/;
/** 손님 기기 키·회원 id 를 숨김 조회 filter 에 넣을 때 — 형식 밖이면 손님 숨김을 함께 읽지 않는다(PostgREST filter 주입 방지) */
const POPUP_DEVICE_KEY_FILTER_RE = /^[A-Za-z0-9_-]{1,128}$/;
const POPUP_USER_ID_FILTER_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * D-21 ② (Owner 「설계안대로」 2026-11-04): 숨김 조회 = **효과 있는 행 + 기간 안**만.
 * - 다시 보지 않기(CAMPAIGN): 기간 없음 → 항상 읽는다(revision 비교는 `isPlatformPopupSuppressionActive`)
 * - 오늘 하루(TODAY)·기간(DURATION): `suppress_until` 이 지금보다 뒤인 것만
 * - 이번 실행만(SESSION): 지금 앱 실행 키와 같은 것만
 * - CLOSE(×) 는 효과가 없는 기록이라 읽지 않는다(PU-31 이후 새로 쓰지도 않음)
 */
export function buildPlatformPopupEffectiveSuppressionFilter(input: {
  now: Date;
  sessionKey?: string | null;
}): string {
  const nowIso = input.now.toISOString();
  const parts = ["mode.eq.CAMPAIGN", `and(mode.in.(TODAY,DURATION),suppress_until.gt.${nowIso})`];
  const sessionKey = String(input.sessionKey ?? "").trim();
  if (sessionKey && POPUP_SESSION_KEY_FILTER_RE.test(sessionKey)) {
    parts.push(`and(mode.eq.SESSION,session_key.eq.${sessionKey})`);
  }
  return parts.join(",");
}

async function loadSuppressions(
  sb: SupabaseClient,
  campaignIds: string[],
  input: { userId?: string | null; anonymousDeviceKey?: string | null; sessionKey?: string | null; guestDeviceKey?: string | null }
): Promise<SuppressionRow[]> {
  if (!campaignIds.length) return [];
  let q = sb
    .from("platform_popup_user_suppressions")
    .select(
      "campaign_id, mode, session_key, suppress_until, campaign_revision, timezone, created_at"
    )
    .in("campaign_id", campaignIds)
    .or(buildPlatformPopupEffectiveSuppressionFilter({ now: new Date(), sessionKey: input.sessionKey }));

  const guestKey = String(input.guestDeviceKey ?? "").trim();
  if (input.userId && POPUP_DEVICE_KEY_FILTER_RE.test(guestKey) && POPUP_USER_ID_FILTER_RE.test(input.userId)) {
    // 회원 숨김 + 이 기기의 손님 숨김 (한 번에 읽기 · 조회 수 그대로)
    q = q.or(`user_id.eq.${input.userId},and(user_id.is.null,anonymous_device_key.eq.${guestKey})`);
  } else if (input.userId) {
    q = q.eq("user_id", input.userId);
  } else if (input.anonymousDeviceKey) {
    q = q.eq("anonymous_device_key", input.anonymousDeviceKey);
  } else {
    return [];
  }

  const { data } = await q;
  return (data ?? []) as SuppressionRow[];
}

/**
 * Latest impression per campaign for this actor — rotation authority.
 * 진입 감사 PO-5 (2026-11-17): 캠페인마다 최신 1행을 따로 읽는다. 예전에는 전체에서 `캠페인 수 × 3` 행만 읽어,
 * 한 캠페인의 노출이 많으면 다른 캠페인의 마지막 노출이 빠져 「안 본 것」으로 잡혔다(교체 순서 왜곡).
 * 인덱스 `platform_popup_campaign_events_campaign_created_idx` (campaign_id, created_at).
 */
async function loadLastImpressions(
  sb: SupabaseClient,
  campaignIds: string[],
  input: { userId?: string | null; anonymousDeviceKey?: string | null }
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!campaignIds.length) return out;
  if (!input.userId && !input.anonymousDeviceKey) return out;

  // 상한은 자격 통과 후보(P4)에 적용 — 보통 1~3개
  const ids = campaignIds.slice(0, 50);
  // 광고 감사 2026-12-01 후속: 후보마다 1번씩 읽던 것을 DB 함수 1번으로(같은 규칙: 캠페인별 최신 1행).
  // 운영 12-02: 홈 팝업 4개 → 조회 1회당 이 읽기만 4번. 함수가 아직 없으면(배포가 DB 적용보다 먼저) 예전 방식.
  const single = await sb.rpc(PLATFORM_POPUP_LAST_IMPRESSIONS_RPC, {
    p_campaign_ids: ids,
    p_user_id: input.userId ?? null,
    p_anonymous_device_key: input.userId ? null : input.anonymousDeviceKey ?? null,
  });
  if (!single.error) {
    for (const row of (Array.isArray(single.data) ? single.data : []) as ImpressionRow[]) {
      if (row?.campaign_id && row.created_at && !out.has(row.campaign_id)) out.set(row.campaign_id, row.created_at);
    }
    return out;
  }
  if (!isMissingPopupRpcError(single.error)) {
    console.error("[loadLastImpressions] rpc failed", single.error.message);
  }
  const rows = await Promise.all(
    ids.map(async (campaignId) => {
      let q = sb
        .from("platform_popup_campaign_events")
        .select("campaign_id, created_at")
        .eq("campaign_id", campaignId)
        .eq("event_type", "impression")
        .order("created_at", { ascending: false })
        .limit(1);
      if (input.userId) {
        q = q.eq("user_id", input.userId);
      } else if (input.anonymousDeviceKey) {
        q = q.eq("anonymous_device_key", input.anonymousDeviceKey);
      }
      const { data } = await q;
      return ((data ?? []) as ImpressionRow[])[0] ?? null;
    })
  );
  for (const row of rows) {
    if (row && !out.has(row.campaign_id)) out.set(row.campaign_id, row.created_at);
  }
  return out;
}
