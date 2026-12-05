import { NextRequest, NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  loadResolvedCompositionPolicy,
  upsertCompositionPolicyOverridesWithCas,
} from "@/lib/stores/composition/stores-composition-policy-db";
import { parseExpectedCompositionPolicyRevision } from "@/lib/stores/composition/stores-composition-policy-concurrency";
import { validateCompositionPolicyBatch } from "@/lib/stores/composition/stores-composition-policy-validation";
import { homeBannerBeforeRestPolicyEnabled } from "@/lib/stores/composition/stores-composition-insertion-live";
import { STAGE2_HOME_BANNER_BEFORE_REST_SLOT } from "@/lib/stores/advertising/delivery-ad-stage2-surface-contract";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { getCanonicalCompositionRows } from "@/lib/stores/composition/stores-composition-canonical-registry";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { invalidateStoreHomeCompositionSharedCache } from "@/lib/stores/composition/stores-composition-home-feed-meta-shared.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Pre–Stage-2 Production overrides kept rest/paid/coupon at 9/10/11.
 * Stage 2 inserts homeBannerBeforeRest at canonical 9 and shifts rest→10+.
 * Realign only this tail so PUT does not fail duplicate_order.
 */
const STAGE2_HOME_ORDER_REALIGN_SLOTS = new Set([
  "homeBannerBeforeRest",
  "slot6RestStores",
  "homePaidAdInsertion",
  "homeCouponInsertion",
]);

/** GET — Stage 2 HOME before-rest Banner physical enable (composition-owned). */
export async function GET() {
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }
  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }
  try {
    const { rows, revision } = await loadResolvedCompositionPolicy(sb, "home");
    return NextResponse.json({
      ok: true,
      enabled: homeBannerBeforeRestPolicyEnabled(rows),
      slot: STAGE2_HOME_BANNER_BEFORE_REST_SLOT,
      revision,
      humanLabelKo: "배달 홈 매장 목록 위 배너",
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "load_failed";
    return internalErrorResponse("load_failed", "[/api/admin/stores-home-before-rest-banner GET]", msg, 500);
  }
}

/**
 * PUT — toggle HOME physical Banner slot only.
 * Does not touch native rest_stores / homePaidAdInsertion enable flags.
 */
export async function PUT(req: NextRequest) {
  // v4 W1 API-06 — 관리자 쓰기 = `business` 권한 키.
  const permGate = await requireAdminPermission("business");
  if (!permGate.ok) return permGate.response;
  const userId = await getRouteUserId();
  if (!userId) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  if (typeof body.enabled !== "boolean") {
    return NextResponse.json({ ok: false, error: "invalid_enabled" }, { status: 400 });
  }
  const expectedRevision = parseExpectedCompositionPolicyRevision(body.expectedRevision);
  if (expectedRevision === "invalid") {
    return NextResponse.json({ ok: false, error: "invalid_expected_revision" }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  try {
    const current = await loadResolvedCompositionPolicy(sb, "home");
    const canonicalOrderBySlot = new Map(
      getCanonicalCompositionRows("home").map((r) => [r.slot, r.order])
    );
    const compositionRows = current.rows.map((r) => ({
      surface: "home" as const,
      slot: r.slot,
      contentType: r.contentType,
      enabled:
        r.slot === STAGE2_HOME_BANNER_BEFORE_REST_SLOT ? body.enabled === true : r.enabled,
      order: STAGE2_HOME_ORDER_REALIGN_SLOTS.has(r.slot)
        ? (canonicalOrderBySlot.get(r.slot) ?? r.order)
        : r.order,
      max: r.max,
      interval: { consumed: false as const, reason: "NOT_CONSUMED" as const },
    }));

    const validationError = validateCompositionPolicyBatch("home", compositionRows);
    if (validationError) {
      return NextResponse.json(
        { ok: false, error: validationError.code, detail: validationError },
        { status: 400 }
      );
    }

    const cas = await upsertCompositionPolicyOverridesWithCas(
      sb,
      "home",
      compositionRows,
      { userId, nickname: userId.slice(0, 8) },
      expectedRevision
    );
    if (!cas.ok) {
      if (cas.error === "stale_revision") {
        return NextResponse.json(
          {
            ok: false,
            error: "stale_revision",
            currentRevision: "currentRevision" in cas ? cas.currentRevision : -1,
          },
          { status: 409 }
        );
      }
      return NextResponse.json({ ok: false, error: cas.error }, { status: 400 });
    }

    await appendAdminRouteAudit(sb, req, {
      actorId: userId,
      targetType: "stores_composition_policy",
      targetId: "home",
      action: "stores_composition_policy.home_before_rest_banner_toggle",
      before: {
        enabled: homeBannerBeforeRestPolicyEnabled(current.rows),
        revision: current.revision,
      },
      after: { enabled: body.enabled === true, revision: cas.revision },
    });

    /** 매장 홈 구성 정책 공유 캐시(공개 콘텐츠 공유 캐시 3단계) — 저장 성공 뒤 지움 */
    invalidateStoreHomeCompositionSharedCache();
    return NextResponse.json({
      ok: true,
      enabled: body.enabled === true,
      revision: cas.revision,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "save_failed";
    return internalErrorResponse("save_failed", "[/api/admin/stores-home-before-rest-banner PUT]", msg, 500);
  }
}
