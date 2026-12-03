/**
 * 어드민 감사 5단계 G2 — 매장 로고·갤러리 지우기(`set_store_media`) · 카카오 ID·웹사이트 정정(`set_store_contact`).
 * 사진 정리는 사장님 저장과 같은 함수(`cleanupReplacedStoreProfileImages`) · 사유 필수 · 감사 · 홈·탐색 캐시 무효화.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const appendAuditLog = vi.fn(async () => undefined);
const bump = vi.fn();
const clearHome = vi.fn();
const invalidateSlug = vi.fn();
const cleanup = vi.fn(async () => ({ status: "none" }));

type Row = Record<string, unknown>;
let storeRow: Row;
let updateCalls: Row[];

function makeSb() {
  return {
    from(_table: string) {
      let updating = false;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => (updating ? Promise.resolve({ data: null, error: null }) : b),
        update: (patch: Row) => {
          updating = true;
          updateCalls.push(patch);
          return b;
        },
        maybeSingle: async () => ({ data: storeRow, error: null }),
      };
      return b;
    },
  };
}

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" } }),
}));
vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: async () => true }));
vi.mock("@/lib/auth/get-route-user-id", () => ({ getRouteUserId: async () => "admin-1" }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => makeSb() }));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: (...a: unknown[]) => appendAuditLog(...(a as [])) }));
vi.mock("@/lib/audit/request-meta", () => ({ getAuditRequestMeta: () => ({ ip: null, userAgent: null }) }));
vi.mock("@/lib/admin-business/load-business-control-center-detail", () => ({ loadBusinessControlCenterDetail: vi.fn() }));
vi.mock("@/lib/stores/store-public-shared-cache-generation", () => ({
  bumpStorePublicSharedCacheGeneration: (r: string) => bump(r),
}));
vi.mock("@/lib/stores/store-home-feed-server-cache", () => ({ clearStoreHomeFeedServerCache: () => clearHome() }));
vi.mock("@/lib/stores/store-public-cache-invalidate-server", () => ({
  invalidateStorePublicCachesForSlugOnServer: (s: string) => invalidateSlug(s),
}));
vi.mock("@/lib/stores/owner-catalog/store-profile-image-cleanup.server", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@/lib/stores/owner-catalog/store-profile-image-cleanup.server");
  return { ...actual, cleanupReplacedStoreProfileImages: (...a: unknown[]) => cleanup(...(a as [])) };
});
vi.mock("@/lib/me/load-me-stores-for-user", () => ({ invalidateMeStoresListServerCache: vi.fn() }));
vi.mock("@/lib/stores/discovery/invalidate-discovery-after-store-write", () => ({ invalidateDiscoveryAfterStoreWrite: vi.fn() }));
vi.mock("@/lib/stores/discovery/invalidate-discovery-store-projections", () => ({ invalidateDiscoveryGlobalDistancePolicy: vi.fn() }));
vi.mock("@/lib/stores/after-canonical-store-location-write", () => ({ afterCanonicalStoreLocationWrite: vi.fn() }));
vi.mock("@/lib/stores/sync-store-orders-checkout-geo", () => ({
  refreshStoreOrdersCheckoutGeoAfterStoreLocationChanged: vi.fn(),
}));
vi.mock("@/lib/delivery/delivery-ops-settings", () => ({
  DELIVERY_OPS_SETTING_KEYS: {},
  invalidateDeliveryDistanceSettingsCache: vi.fn(),
}));

import { PATCH } from "@/app/api/admin/stores/[id]/route";
import { ADMIN_STORE_PATCH_COMMANDS } from "@/lib/admin-business/admin-store-patch-commands";

const ctx = { params: Promise.resolve({ id: "store-1" }) };
function req(body: unknown) {
  return new Request("http://localhost/api/admin/stores/store-1", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }) as never;
}

const G1 = "https://cdn.test/storage/v1/object/public/store-images/stores/store-1/g1.webp";
const G2 = "https://cdn.test/storage/v1/object/public/store-images/stores/store-1/g2.webp";
const LOGO = "https://cdn.test/storage/v1/object/public/store-images/stores/store-1/logo.webp";

beforeEach(() => {
  appendAuditLog.mockClear();
  bump.mockClear();
  clearHome.mockClear();
  invalidateSlug.mockClear();
  cleanup.mockClear();
  updateCalls = [];
  storeRow = {
    id: "store-1",
    owner_user_id: "owner-1",
    approval_status: "approved",
    is_visible: true,
    store_name: "One",
    slug: "store-one",
    phone: null,
    description: null,
    email: null,
    kakao_id: "old_kakao",
    website_url: "http://old.example",
    profile_image_url: LOGO,
    gallery_images_json: [G1, { url: G2 }],
  };
});

describe("G2 set_store_media — 로고·갤러리 지우기", () => {
  it("명령표에 있다 (stores.profile_image_url · stores.gallery_images_json)", () => {
    expect(Object.keys(ADMIN_STORE_PATCH_COMMANDS)).toContain("set_store_media");
    expect(ADMIN_STORE_PATCH_COMMANDS.set_store_media.writes).toEqual([
      "stores.profile_image_url",
      "stores.gallery_images_json",
    ]);
  });

  it("사유가 없으면 400 reason_required · 쓰기 없음", async () => {
    const res = await PATCH(req({ action: "set_store_media", profile_image_url: null }), ctx);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("reason_required");
    expect(updateCalls).toHaveLength(0);
  });

  it("로고 지우기 → profile_image_url=null · 같은 정리 함수 · 감사 · 홈·매장 캐시 무효화", async () => {
    const res = await PATCH(req({ action: "set_store_media", profile_image_url: null, reason: "부적절한 로고" }), ctx);
    expect(res.status).toBe(200);
    expect(updateCalls[0]).toEqual({ profile_image_url: null });
    expect(cleanup).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: "store-1",
        before: { profile_image_url: LOGO, gallery_images_json: [G1, { url: G2 }] },
        after: { profile_image_url: null, gallery_images_json: [G1, { url: G2 }] },
      })
    );
    const audit = (appendAuditLog.mock.calls[0] as unknown[])[1] as Row;
    expect(audit.action).toBe("store.set_store_media");
    expect(audit.after_json).toMatchObject({ reason: "부적절한 로고", profile_image_url: null });
    expect(clearHome).toHaveBeenCalled();
    expect(invalidateSlug).toHaveBeenCalledWith("store-one");
    expect(bump).toHaveBeenCalled();
  });

  it("갤러리 사진 1장 지우기 → 남은 항목 그대로 저장", async () => {
    const res = await PATCH(req({ action: "set_store_media", gallery_images_json: [{ url: G2 }], reason: "타 매장 사진" }), ctx);
    expect(res.status).toBe(200);
    expect(updateCalls[0]).toEqual({ gallery_images_json: [{ url: G2 }] });
  });

  it("지금 없는 사진을 넣거나 로고를 새 주소로 바꾸려 하면 400 (지우기만)", async () => {
    const add = await PATCH(
      req({ action: "set_store_media", gallery_images_json: [G1, "https://evil.test/x.png"], reason: "추가 시도" }),
      ctx
    );
    expect(add.status).toBe(400);
    const swap = await PATCH(req({ action: "set_store_media", profile_image_url: "https://evil.test/x.png", reason: "교체 시도" }), ctx);
    expect(swap.status).toBe(400);
    const empty = await PATCH(req({ action: "set_store_media", reason: "아무것도 없음" }), ctx);
    expect(empty.status).toBe(400);
    expect(updateCalls).toHaveLength(0);
  });
});

describe("G2 set_store_contact — 카카오 ID·웹사이트 정정", () => {
  it("명령표 writes 에 stores.kakao_id · stores.website_url", () => {
    expect(ADMIN_STORE_PATCH_COMMANDS.set_store_contact.writes).toEqual(
      expect.arrayContaining(["stores.kakao_id", "stores.website_url"])
    );
  });

  it("kakao_id·website_url 만 보내도 저장 (빈 값 = 지우기) · 감사 before 에 이전 값", async () => {
    const res = await PATCH(req({ action: "set_store_contact", kakao_id: "  new_kakao ", website_url: "" }), ctx);
    expect(res.status).toBe(200);
    expect(updateCalls[0]).toEqual({ kakao_id: "new_kakao", website_url: null });
    const audit = (appendAuditLog.mock.calls[0] as unknown[])[1] as Row;
    expect(audit.before_json).toMatchObject({ kakao_id: "old_kakao", website_url: "http://old.example" });
    expect(invalidateSlug).toHaveBeenCalledWith("store-one");
  });
});
