import { NextRequest, NextResponse } from "next/server";
import { getRouteUserId } from "@/lib/auth/get-route-user-id";
import { validateActiveSession } from "@/lib/auth/server-guards";
import { tryGetSupabaseForStores } from "@/lib/stores/try-supabase-stores";
import { getStoreIfOwner } from "@/lib/stores/owner-product-gate";
import { internalErrorResponse } from "@/lib/security/internal-error-response";
import {
  checkStorePartnerAgreementInput,
  normalizePartnerLocale,
  PARTNER_AGREEMENT_NOT_REAL_STORE_ERROR,
  parseStorePartnerAgreementInput,
  resolvePartnerConsentNeed,
  resolvePartnerStoreKind,
  type StorePartnerAgreementRow,
} from "@/lib/stores/partner/store-partner-agreement-contract";
import {
  buildStorePartnerOfferForStore,
  listStorePartnerAgreements,
  loadLegalDocumentsByIds,
  loadStoreLaunchFreeOverride,
  recordStorePartnerAgreement,
} from "@/lib/stores/partner/store-partner-agreement.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type OwnerCtx =
  | { ok: false; response: NextResponse }
  | {
      ok: true;
      sb: NonNullable<ReturnType<typeof tryGetSupabaseForStores>>;
      userId: string;
      storeId: string;
      categoryId: string | null;
      topicId: string | null;
      /** stores.store_kind — 실매장(real)만 입점 계약 대상 (P2) */
      storeKind: string;
      taxonomy: { category: TaxonomyName | null; topic: TaxonomyName | null };
    };

type TaxonomyName = { slug: string; name: string; nameEn: string | null };

function taxonomyName(v: unknown): TaxonomyName | null {
  const r = (Array.isArray(v) ? v[0] : v) as { slug?: unknown; name?: unknown; name_en?: unknown } | null | undefined;
  if (!r) return null;
  const slug = String(r.slug ?? "").trim();
  const name = String(r.name ?? "").trim();
  if (!slug && !name) return null;
  return { slug, name, nameEn: typeof r.name_en === "string" && r.name_en.trim() ? r.name_en.trim() : null };
}

async function ownerContext(context: { params: Promise<{ storeId: string }> }): Promise<OwnerCtx> {
  const userId = await getRouteUserId();
  if (!userId) return { ok: false, response: NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 }) };
  const session = await validateActiveSession(userId);
  if (!session.ok) return { ok: false, response: session.response };
  const { storeId } = await context.params;
  const sid = typeof storeId === "string" ? storeId.trim() : "";
  if (!sid) return { ok: false, response: NextResponse.json({ ok: false, error: "missing_store_id" }, { status: 400 }) };
  const sb = tryGetSupabaseForStores();
  if (!sb) {
    return { ok: false, response: NextResponse.json({ ok: false, error: "supabase_unconfigured" }, { status: 503 }) };
  }
  const gate = await getStoreIfOwner(sb, userId, sid);
  if (!gate.ok) return { ok: false, response: NextResponse.json({ ok: false, error: gate.error }, { status: gate.status }) };
  const { data: tax } = await sb
    .from("stores")
    .select(
      "store_category_id, store_topic_id, store_kind, store_categories ( slug, name, name_en ), store_topics ( slug, name, name_en )"
    )
    .eq("id", sid)
    .maybeSingle();
  const row = (tax ?? {}) as {
    store_category_id?: string | null;
    store_topic_id?: string | null;
    store_kind?: unknown;
    store_categories?: unknown;
    store_topics?: unknown;
  };
  // 업종과 같은 1회 조회로 매장 종류도 읽는다 (D3) — 판정 규칙은 `loadStoreKindForPartnerGate` 와 같음(빈 값·읽기 실패 = real)
  const storeKind = resolvePartnerStoreKind(row.store_kind);
  return {
    ok: true,
    sb,
    userId,
    storeId: sid,
    storeKind,
    categoryId: row.store_category_id ?? null,
    topicId: row.store_topic_id ?? null,
    taxonomy: { category: taxonomyName(row.store_categories), topic: taxonomyName(row.store_topics) },
  };
}

/**
 * 사장님 「입점 계약」 — 내가 동의한 계약 목록(버전·동의 시각·무료 종료일·무료 후 요율·원문) +
 * 지금 게시된 약관과 조건 + 동의 필요 이유(`consentNeed`, 실매장만 — P2·P3). 동의하지 않아도 다른 기능은 막지 않는다 (안내만).
 */
export async function GET(req: NextRequest, context: { params: Promise<{ storeId: string }> }) {
  const ctx = await ownerContext(context);
  if (!ctx.ok) return ctx.response;
  const locale = normalizePartnerLocale(req.nextUrl.searchParams.get("locale"));

  const partnerEligible = ctx.storeKind === "real";
  const agreementJson = (rows: readonly StorePartnerAgreementRow[]) =>
    rows.map((r) => ({
      id: r.id,
      version: r.documentVersion,
      locale: r.locale,
      source: r.source,
      agreedAt: r.agreedAt,
      freeUntil: r.freeUntil,
      feePercentAfter: r.feePercentAfter,
      fixedFeePhpAfter: r.fixedFeePhpAfter,
      documentId: r.legalDocumentId,
    }));
  const noStore = { "Cache-Control": "private, no-store, max-age=0, must-revalidate" };

  // 샘플·시험 매장 (D3) — 입점 계약 대상이 아니므로 조건(약관·무료일·요율) 계산 없이 동의 기록만 돌려준다.
  if (!partnerEligible) {
    const list = await listStorePartnerAgreements(ctx.sb, ctx.storeId);
    if (!list.ok) return internalErrorResponse("load_failed", "[partner-agreement GET] list", "list_failed", 500);
    const documents = await loadLegalDocumentsByIds(
      ctx.sb,
      list.rows.map((r) => r.legalDocumentId)
    );
    return NextResponse.json(
      {
        ok: true as const,
        agreements: agreementJson(list.rows),
        documents,
        taxonomy: ctx.taxonomy,
        current: null,
        consentNeed: null,
        partnerEligible: false,
        needsReconsent: false,
      },
      { headers: noStore }
    );
  }

  const [list, ov] = await Promise.all([
    listStorePartnerAgreements(ctx.sb, ctx.storeId),
    loadStoreLaunchFreeOverride(ctx.sb, ctx.storeId),
  ]);
  if (!list.ok) return internalErrorResponse("load_failed", "[partner-agreement GET] list", "list_failed", 500);
  if (!ov.ok) return internalErrorResponse("load_failed", "[partner-agreement GET] override", "override_failed", 500);
  const offer = await buildStorePartnerOfferForStore(ctx.sb, {
    locale,
    storeId: ctx.storeId,
    categoryId: ctx.categoryId,
    topicId: ctx.topicId,
    agreements: list.rows,
    overrideFreeUntil: ov.override?.freeUntil ?? null,
  });
  if (!offer.ok) return internalErrorResponse("load_failed", "[partner-agreement GET] offer", offer.error, 500);
  const documents = await loadLegalDocumentsByIds(
    ctx.sb,
    list.rows.map((r) => r.legalDocumentId)
  );
  const consentNeed = resolvePartnerConsentNeed({
    storeKind: ctx.storeKind,
    agreements: list.rows,
    currentVersion: offer.offer.terms?.version ?? null,
    storeCategoryId: ctx.categoryId,
    storeTopicId: ctx.topicId,
  });
  return NextResponse.json(
    {
      ok: true as const,
      agreements: agreementJson(list.rows),
      documents,
      taxonomy: ctx.taxonomy,
      current: offer.offer,
      consentNeed,
      partnerEligible: true,
      needsReconsent: consentNeed != null,
    },
    { headers: noStore }
  );
}

/**
 * 재동의 — 본문 `{ documentId, version, locale, agreeTerms: true, agreeFee: true }` → source 'reconsent' 1행.
 * 샘플·시험 매장은 409 `partner_agreement_not_real_store` (P2). 같은 버전이어도 업종이 바뀌었으면 다시 서명 (P3).
 */
export async function POST(req: NextRequest, context: { params: Promise<{ storeId: string }> }) {
  const ctx = await ownerContext(context);
  if (!ctx.ok) return ctx.response;
  if (ctx.storeKind !== "real") {
    return NextResponse.json({ ok: false, error: PARTNER_AGREEMENT_NOT_REAL_STORE_ERROR }, { status: 409 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "invalid_json" }, { status: 400 });
  }
  const input = parseStorePartnerAgreementInput(body);

  const [list, ov] = await Promise.all([
    listStorePartnerAgreements(ctx.sb, ctx.storeId),
    loadStoreLaunchFreeOverride(ctx.sb, ctx.storeId),
  ]);
  if (!list.ok) return internalErrorResponse("save_failed", "[partner-agreement POST] list", "list_failed", 500);
  if (!ov.ok) return internalErrorResponse("save_failed", "[partner-agreement POST] override", "override_failed", 500);
  const offer = await buildStorePartnerOfferForStore(ctx.sb, {
    locale: input?.locale ?? "ko",
    storeId: ctx.storeId,
    categoryId: ctx.categoryId,
    topicId: ctx.topicId,
    agreements: list.rows,
    overrideFreeUntil: ov.override?.freeUntil ?? null,
  });
  if (!offer.ok) return internalErrorResponse("save_failed", "[partner-agreement POST] offer", offer.error, 500);
  if (!offer.offer.terms) {
    return NextResponse.json({ ok: false, error: "partner_terms_not_published" }, { status: 409 });
  }
  const check = checkStorePartnerAgreementInput(offer.offer.terms, input);
  if (!check.ok) return NextResponse.json({ ok: false, error: check.error }, { status: 400 });
  if (!check.required) return NextResponse.json({ ok: false, error: "partner_terms_not_published" }, { status: 409 });
  const need = resolvePartnerConsentNeed({
    storeKind: ctx.storeKind,
    agreements: list.rows,
    currentVersion: check.terms.version,
    storeCategoryId: ctx.categoryId,
    storeTopicId: ctx.topicId,
  });
  if (need == null) {
    return NextResponse.json({ ok: true as const, already: true });
  }

  const recorded = await recordStorePartnerAgreement(ctx.sb, {
    storeId: ctx.storeId,
    ownerUserId: ctx.userId,
    terms: check.terms,
    freeUntil: offer.offer.freeUntil,
    storeCategoryId: ctx.categoryId,
    storeTopicId: ctx.topicId,
    feePercentAfter: offer.offer.feePercentAfter,
    fixedFeePhpAfter: offer.offer.fixedFeePhpAfter,
    source: "reconsent",
  });
  if (!recorded.ok) {
    if (recorded.error === "duplicate") return NextResponse.json({ ok: true as const, already: true });
    return internalErrorResponse("save_failed", "[partner-agreement POST] insert", recorded.error, 500);
  }
  return NextResponse.json({ ok: true as const, agreementId: recorded.row.id });
}
