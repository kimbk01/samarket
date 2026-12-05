import { NextRequest, NextResponse } from "next/server";
import { isRouteAdmin } from "@/lib/auth/is-route-admin";
import { requireAdminPermission } from "@/lib/admin/require-admin-permission";
import { appendAdminRouteAudit } from "@/lib/admin/audit/append-admin-route-audit";
import {
  getCompositionPolicySurfaceRevision,
  loadResolvedCompositionPolicy,
  upsertCompositionPolicyOverridesWithCas,
} from "@/lib/stores/composition/stores-composition-policy-db";
import { parseExpectedCompositionPolicyRevision } from "@/lib/stores/composition/stores-composition-policy-concurrency";
import { validateCompositionPolicyBatch } from "@/lib/stores/composition/stores-composition-policy-validation";
import {
  homeShelfDbRowsToOverrides,
  listHomeShelfProductDbRows,
  buildHomeShelfProductRpcFields,
} from "@/lib/stores/product/stores-home-shelf-product-db";
import {
  resolveHomeShelfProductCatalog,
  type StoresHomeShelfProductOverride,
} from "@/lib/stores/product/stores-home-shelf-product-resolve";
import { STORES_HOME_SHELF_PRODUCT_CATALOG } from "@/lib/stores/product/stores-home-shelf-product-catalog";
import { allowedDataSourcesForShelf } from "@/lib/stores/product/stores-home-data-source";
import {
  parseHomeShelfProductConfig,
} from "@/lib/stores/product/stores-home-shelf-product-config";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { normalizeHomeShelfSaveOrder } from "@/lib/stores/product/stores-home-shelf-save-order";
import {
  isHomeRestShelf,
  normalizeHomeShelfAdIntegrationForSave,
  syncHomePaidAdInsertionRail,
} from "@/lib/stores/product/stores-home-shelf-admin-tabs";
import { bumpStorePublicSharedCacheGeneration } from "@/lib/stores/store-public-shared-cache-generation";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import { invalidateStoreHomeCompositionSharedCache } from "@/lib/stores/composition/stores-composition-home-feed-meta-shared.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ShelfWritePayload = {
  shelfId: string;
  enabled: boolean;
  order: number;
  max: number | null;
  titleKo?: string;
  titleEn?: string;
  subtitleKo?: string;
  subtitleEn?: string;
  presentation?: string;
  couponIntegration?: string;
  adIntegration?: string;
  scheduleStart?: string | null;
  scheduleEnd?: string | null;
  productConfig?: Record<string, unknown>;
};

function parseShelves(raw: unknown): ShelfWritePayload[] | "invalid" {
  if (!Array.isArray(raw)) return "invalid";
  const out: ShelfWritePayload[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") return "invalid";
    const o = item as Record<string, unknown>;
    out.push({
      shelfId: String(o.shelfId ?? ""),
      enabled: Boolean(o.enabled),
      order: Number(o.order),
      max: o.max === null || o.max === "" ? null : Number(o.max),
      titleKo: o.titleKo != null ? String(o.titleKo) : undefined,
      titleEn: o.titleEn != null ? String(o.titleEn) : undefined,
      subtitleKo: o.subtitleKo != null ? String(o.subtitleKo) : undefined,
      subtitleEn: o.subtitleEn != null ? String(o.subtitleEn) : undefined,
      presentation: o.presentation != null ? String(o.presentation) : undefined,
      couponIntegration: o.couponIntegration != null ? String(o.couponIntegration) : undefined,
      adIntegration: o.adIntegration != null ? String(o.adIntegration) : undefined,
      scheduleStart: o.scheduleStart === null ? null : o.scheduleStart != null ? String(o.scheduleStart) : undefined,
      scheduleEnd: o.scheduleEnd === null ? null : o.scheduleEnd != null ? String(o.scheduleEnd) : undefined,
      productConfig:
        o.productConfig && typeof o.productConfig === "object"
          ? (o.productConfig as Record<string, unknown>)
          : undefined,
    });
  }
  return out;
}

export async function GET() {
  if (!(await isRouteAdmin())) {
    return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  try {
    const [dbRows, revision, resolvedPolicy] = await Promise.all([
      listHomeShelfProductDbRows(sb),
      getCompositionPolicySurfaceRevision(sb, "home"),
      loadResolvedCompositionPolicy(sb, "home"),
    ]);
    const overrides = homeShelfDbRowsToOverrides(dbRows);
    const shelves = resolveHomeShelfProductCatalog(overrides);
    return NextResponse.json({
      ok: true,
      shelves,
      revision,
      overrideCount: dbRows.length,
      rankingEditable: false,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "load_failed";
    console.error("[admin stores-home-shelves GET]", e);
    return internalErrorResponse("load_failed", "[/api/admin/stores-home-shelves GET]", msg, 500);
  }
}

export async function PUT(req: NextRequest) {
  const gate = await requireAdminPermission("business");
  if (!gate.ok) return gate.response;
  const userId = gate.actor.userId;

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }

  const shelves = parseShelves(body.shelves);
  if (shelves === "invalid") {
    return NextResponse.json({ ok: false, error: "invalid_shelves" }, { status: 400 });
  }

  const expectedRevision = parseExpectedCompositionPolicyRevision(body.expectedRevision);
  if (expectedRevision === "invalid") {
    return NextResponse.json({ ok: false, error: "invalid_expected_revision" }, { status: 400 });
  }

  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 });
  }

  const validShelfIds = new Set(STORES_HOME_SHELF_PRODUCT_CATALOG.map((s) => s.shelfId));
  for (const shelf of shelves) {
    if (!validShelfIds.has(shelf.shelfId as (typeof STORES_HOME_SHELF_PRODUCT_CATALOG)[number]["shelfId"])) {
      return NextResponse.json({ ok: false, error: "invalid_shelf_id", shelfId: shelf.shelfId }, { status: 400 });
    }
    const def = STORES_HOME_SHELF_PRODUCT_CATALOG.find((s) => s.shelfId === shelf.shelfId);
    if (def?.availability === "unavailable") {
      return NextResponse.json({ ok: false, error: "unavailable_shelf_not_editable", shelfId: shelf.shelfId }, { status: 400 });
    }
    // S1 (2026-12-05) — 선반마다 허용 원천만 (H-09 「나머지 매장」 슬롯 전용 규칙 포함).
    const requestedSource = shelf.productConfig?.dataSource;
    if (
      requestedSource !== undefined &&
      !(allowedDataSourcesForShelf(shelf.shelfId, def?.composerSlot ?? null) as readonly unknown[]).includes(
        requestedSource
      )
    ) {
      return NextResponse.json({ ok: false, error: "data_source_not_supported_for_shelf", shelfId: shelf.shelfId }, { status: 400 });
    }
  }

  /**
   * 5-B HS-03·HS-09 — 광고 연동은 「더 많은 매장」만 앱에 적용 → 일반 선반은 `off` 로 정규화.
   * 「더 많은 매장」 값은 레거시 `homePaidAdInsertion` 레일에도 같은 배치(CAS)로 동기화한다.
   */
  for (const s of shelves) {
    const def = STORES_HOME_SHELF_PRODUCT_CATALOG.find((d) => d.shelfId === s.shelfId);
    s.adIntegration = normalizeHomeShelfAdIntegrationForSave({
      shelfId: s.shelfId,
      composerSlot: def?.composerSlot ?? null,
      adIntegration: s.adIntegration,
    });
  }
  const restShelfPayload = shelves.find((s) =>
    isHomeRestShelf({
      shelfId: s.shelfId,
      composerSlot: STORES_HOME_SHELF_PRODUCT_CATALOG.find((d) => d.shelfId === s.shelfId)?.composerSlot ?? null,
    })
  );

  const productOverrides: StoresHomeShelfProductOverride[] = shelves.map((s) => ({
    shelfId: s.shelfId,
    enabled: s.enabled,
    order: s.order,
    max: s.max,
    titleKo: s.titleKo ?? null,
    titleEn: s.titleEn ?? null,
    subtitleKo: s.subtitleKo ?? null,
    subtitleEn: s.subtitleEn ?? null,
    presentation: s.presentation as StoresHomeShelfProductOverride["presentation"],
    couponIntegration: s.couponIntegration as StoresHomeShelfProductOverride["couponIntegration"],
    adIntegration: s.adIntegration as StoresHomeShelfProductOverride["adIntegration"],
    scheduleStart: s.scheduleStart,
    scheduleEnd: s.scheduleEnd,
    productConfig: s.productConfig ? parseHomeShelfProductConfig(s.productConfig) : undefined,
  }));
  const productBySlot = new Map<string, Record<string, unknown>>();
  for (const o of productOverrides) {
    const built = buildHomeShelfProductRpcFields(o);
    if (built) productBySlot.set(built.slot, built.product);
  }

  // Preserve non-shelf HOME slots (paid-ad / coupon insertion / banner) so surface batch stays complete.
  const currentPolicy = await loadResolvedCompositionPolicy(sb, "home");
  const compositionRows = syncHomePaidAdInsertionRail(
    normalizeHomeShelfSaveOrder(
      shelves,
      currentPolicy.rows.map((r) => ({
        slot: r.slot,
        contentType: r.contentType,
        enabled: r.enabled,
        order: r.order,
        max: r.max,
      }))
    ),
    restShelfPayload?.adIntegration
  ).map((row) => {
    const product = productBySlot.get(row.slot);
    return product ? { ...row, product } : row;
  });

  const validationError = validateCompositionPolicyBatch("home", compositionRows);
  if (validationError) {
    return NextResponse.json({ ok: false, error: validationError.code, detail: validationError }, { status: 400 });
  }

  try {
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
            expectedRevision,
          },
          { status: 409 }
        );
      }
      return NextResponse.json({ ok: false, error: cas.error }, { status: 400 });
    }

    /** DEF-64 — 선반 상품 설정(인기 메뉴 기준 등)이 담긴 홈 피드 응답 캐시를 인스턴스 공통 무효화 */
    bumpStorePublicSharedCacheGeneration("stores_home_shelves.update");

    await appendAdminRouteAudit(gate.sb, req, {
      actorId: userId,
      targetType: "stores_home_shelves",
      targetId: "home",
      action: "stores_home_shelves.update",
      after: {
        expectedRevision,
        revision: cas.revision,
        shelves: compositionRows.map((r) => ({ slot: r.slot, enabled: r.enabled, order: r.order, max: r.max })),
      },
    });

    /** 매장 홈 구성 정책 공유 캐시(공개 콘텐츠 공유 캐시 3단계) — 저장 성공 뒤 지움 */
    invalidateStoreHomeCompositionSharedCache();
    return NextResponse.json({ ok: true, revision: cas.revision, saved: shelves.length });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "save_failed";
    console.error("[admin stores-home-shelves PUT]", e);
    return internalErrorResponse("save_failed", "[/api/admin/stores-home-shelves PUT]", msg, 500);
  }
}
