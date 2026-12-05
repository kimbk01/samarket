/**
 * 사장님 입점 계약 API — P1(기록 free_until = 신청서와 같은 출처) · P2(실매장만) · P3(업종 바뀌면 같은 버전 재서명).
 * 설계: docs/audit/dipick-audit-2026-12-05/design-partner.md
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let storeKind: string;
let agreements: Array<Record<string, unknown>>;
let offerFreeUntil: string | null;
const record = vi.fn();
const buildOffer = vi.fn();
const loadOverride = vi.fn();
let fromCalls: { table: string; select: string }[];

vi.mock("@/lib/auth/get-route-user-id", () => ({ getRouteUserId: async () => "owner-1" }));
vi.mock("@/lib/auth/server-guards", () => ({ validateActiveSession: async () => ({ ok: true }) }));
vi.mock("@/lib/stores/owner-product-gate", () => ({ getStoreIfOwner: async () => ({ ok: true }) }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({
  tryGetSupabaseForStores: () => ({
    from: (table: string) => {
      const entry = { table, select: "" };
      fromCalls.push(entry);
      const b = {
        select: (cols: string) => {
          entry.select = cols;
          return b;
        },
        eq: () => b,
        maybeSingle: async () => ({
          data: { store_category_id: "cat-1", store_topic_id: "top-1", ...(storeKind ? { store_kind: storeKind } : {}) },
          error: null,
        }),
      };
      return b;
    },
  }),
}));
vi.mock("@/lib/stores/partner/store-partner-agreement.server", () => ({
  listStorePartnerAgreements: async () => ({ ok: true, rows: agreements, tableMissing: false }),
  loadStoreLaunchFreeOverride: async (...a: unknown[]) => {
    loadOverride(...a);
    return { ok: true, override: null };
  },
  loadLegalDocumentsByIds: async () => ({}),
  buildStorePartnerOfferForStore: async (...a: unknown[]) => {
    buildOffer(...a);
    return {
    ok: true,
    offer: {
      terms: { id: "doc-1", version: "1.0", locale: "ko", title: "T", body: "B" },
      freeUntil: offerFreeUntil,
      freePromoActive: offerFreeUntil != null,
      feePercentAfter: 7,
      fixedFeePhpAfter: 0,
      feeScope: "category",
    },
    };
  },
  recordStorePartnerAgreement: async (...a: unknown[]) => {
    record(...a);
    return { ok: true, row: { id: "ag-new" } };
  },
}));

import { GET, POST } from "@/app/api/me/stores/[storeId]/partner-agreement/route";

const ctx = { params: Promise.resolve({ storeId: "s1" }) };
const getReq = () => ({ nextUrl: new URL("http://localhost/api/me/stores/s1/partner-agreement?locale=ko") }) as never;
const postReq = () =>
  new Request("http://localhost/api/me/stores/s1/partner-agreement", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ documentId: "doc-1", version: "1.0", locale: "ko", agreeTerms: true, agreeFee: true }),
  }) as never;

const ag = (over: Record<string, unknown> = {}) => ({
  id: "ag-1",
  documentVersion: "1.0",
  storeCategoryId: "cat-1",
  storeTopicId: "top-1",
  legalDocumentId: "doc-1",
  source: "application",
  ...over,
});

beforeEach(() => {
  storeKind = "real";
  agreements = [];
  offerFreeUntil = "2027-02-28";
  record.mockReset();
  buildOffer.mockReset();
  loadOverride.mockReset();
  fromCalls = [];
});

describe("P2 샘플·시험 매장", () => {
  it("GET — 카드 없음(needsReconsent false · consentNeed null · partnerEligible false)", async () => {
    storeKind = "sample";
    const json = (await (await GET(getReq(), ctx)).json()) as Record<string, unknown>;
    expect(json.needsReconsent).toBe(false);
    expect(json.consentNeed).toBeNull();
    expect(json.partnerEligible).toBe(false);
  });

  it("D3 GET — 샘플 매장은 조건 계산(약관·무료일·요율)·어드민 무료 수정값 조회 0회, 동의 목록만 · 응답 모양 유지", async () => {
    storeKind = "sample";
    agreements = [ag()];
    const json = (await (await GET(getReq(), ctx)).json()) as Record<string, unknown>;
    expect(buildOffer).not.toHaveBeenCalled();
    expect(loadOverride).not.toHaveBeenCalled();
    expect(json.current).toBeNull();
    expect(json.ok).toBe(true);
    expect(Array.isArray(json.agreements)).toBe(true);
    expect((json.agreements as unknown[]).length).toBe(1);
    expect(json).toHaveProperty("documents");
    expect(json).toHaveProperty("taxonomy");
  });

  it("D3 — 매장 종류는 업종과 같은 stores 1회 조회로 읽는다 (별도 store_kind 조회 없음)", async () => {
    await GET(getReq(), ctx);
    const storeReads = fromCalls.filter((c) => c.table === "stores");
    expect(storeReads).toHaveLength(1);
    expect(storeReads[0]!.select).toContain("store_kind");
    expect(storeReads[0]!.select).toContain("store_category_id");
  });

  it("D3 — store_kind 빈 값이면 실매장으로 본다 (loadStoreKindForPartnerGate 와 같은 규칙)", async () => {
    storeKind = "";
    const json = (await (await GET(getReq(), ctx)).json()) as Record<string, unknown>;
    expect(json.partnerEligible).toBe(true);
    expect(json.consentNeed).toBe("first");
    expect(buildOffer).toHaveBeenCalledTimes(1);
  });

  it("POST — 409 partner_agreement_not_real_store, 동의 기록 0회", async () => {
    storeKind = "sample";
    const res = await POST(postReq(), ctx);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("partner_agreement_not_real_store");
    expect(record).not.toHaveBeenCalled();
  });

  it("실매장 동의 0건 → consentNeed first", async () => {
    const json = (await (await GET(getReq(), ctx)).json()) as Record<string, unknown>;
    expect(json.consentNeed).toBe("first");
    expect(json.needsReconsent).toBe(true);
  });
});

describe("P1·P3 재동의 기록", () => {
  it("기록 free_until = 화면 조건(오픈 기념 끝) · 고정 수수료 함께", async () => {
    const res = await POST(postReq(), ctx);
    expect(res.status).toBe(200);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0]?.[1]).toMatchObject({ freeUntil: "2027-02-28", source: "reconsent", fixedFeePhpAfter: 0 });
  });

  it("같은 버전·같은 업종 동의가 있으면 already (기록 없음)", async () => {
    agreements = [ag()];
    const json = (await (await POST(postReq(), ctx)).json()) as Record<string, unknown>;
    expect(json.already).toBe(true);
    expect(record).not.toHaveBeenCalled();
  });

  it("같은 버전이지만 업종이 바뀌었으면 다시 서명 (taxonomy_changed)", async () => {
    agreements = [ag({ storeTopicId: "top-old" })];
    const g = (await (await GET(getReq(), ctx)).json()) as Record<string, unknown>;
    expect(g.consentNeed).toBe("taxonomy_changed");
    await POST(postReq(), ctx);
    expect(record).toHaveBeenCalledTimes(1);
  });
});
