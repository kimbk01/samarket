/**
 * 2026-12-06 수정 D (Owner 「1·2·3번 구현 승인」) — 내정보 요약·홈 회원 카드 숫자 = DB 함수 1번.
 *
 * ① 같은 값: 같은 가짜 DB 로 「지금 경로(목적지 화면 함수)」와 「DB 함수 경로」를 돌려 필드가 똑같아야 한다.
 *    DB 함수 결과는 마이그레이션 SQL 조건을 그대로 옮긴 `sqlMirror`(아래)가 같은 가짜 DB 에서 만든다.
 *    가장자리 값: 판매자·관리자 삭제, 대소문자·공백 상태값, 100·200건 상한, 모르는 제안 상태, 탈퇴·차단 이웃,
 *    숨긴 주문, 회수된 쿠폰 캠페인, 곧 만료 쿠폰, 회원 행 없음.
 * ② 함수 없음(PGRST202)·오류·시간 초과 → 지금 경로 그대로.
 * ③ 요청 1번 Supabase 호출 수 ≤ 예산 (`/api/me/mypage-summary` 신규 · `/api/home/hero-card` 내림).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase, type FakeCall, type FakeDb } from "@/lib/mypage/__tests__/helpers/fake-postgrest";
import { ROUTE_SUPABASE_CALL_BUDGET } from "@/lib/perf/request-budget";

type Row = Record<string, unknown>;

let db: FakeDb = {};
let calls: FakeCall[] = [];
let rpcMode: "ok" | "missing" | "error" | "hang" = "ok";

/* ---------------- 마이그레이션 SQL 조건을 그대로 옮김 (TS 로더 코드를 쓰지 않는다) ---------------- */
const WS = /^[ \t\n\r\f\v]+|[ \t\n\r\f\v]+$/g;
const btrim = (s: unknown) => String(s).replace(WS, "");
const lower = (s: unknown) => String(s).toLowerCase();
const t = (name: string) => (db[name] ?? []) as Row[];
const byTs = (col: string, dir: "asc" | "desc") => (a: Row, b: Row) => {
  const x = String(a[col]);
  const y = String(b[col]);
  const c = x < y ? -1 : x > y ? 1 : 0;
  return dir === "asc" ? c : -c;
};

function sqlMirror(p_user: string, p_fields: string[] | null, nowMs: number): Record<string, unknown> {
  const want = (f: string) => p_fields == null || p_fields.includes(f);
  const out: Record<string, unknown> = {};
  if (want("salesActiveCount")) {
    out.salesActiveCount = t("posts").filter(
      (p) =>
        p.user_id === p_user &&
        p.owner_state !== "owner_deleted" &&
        p.moderation_state !== "admin_deleted" &&
        !["hidden", "blinded", "deleted"].includes(lower(p.status)) &&
        lower(btrim(p.status)) !== "sold" &&
        lower(btrim(p.seller_listing_state)) !== "completed"
    ).length;
  }
  if (want("favoritesCount")) {
    out.favoritesCount = t("favorites").filter((f) => {
      if (f.user_id !== p_user) return false;
      const p = t("posts").find((x) => x.id === f.post_id);
      return !!p && !(lower(p.status) === "hidden" && p.moderation_state === "admin_deleted");
    }).length;
  }
  if (want("offersReceivedPending")) {
    out.offersReceivedPending = t("price_offers")
      .filter((o) => o.seller_id === p_user)
      .sort(byTs("created_at", "desc"))
      .slice(0, 100)
      .filter((o) => !["accepted", "rejected", "withdrawn"].includes(lower(btrim(o.status)))).length;
  }
  if (want("communityPostsCount")) {
    out.communityPostsCount = t("community_posts")
      .filter((c) => c.user_id === p_user && c.is_hidden === false && c.status === "active")
      .slice(0, 100).length;
  }
  if (want("neighborFollowCount")) {
    out.neighborFollowCount = t("user_relationships").filter((r) => {
      if (r.user_id !== p_user || r.type !== "neighbor_follow" || r.target_user_id === p_user) return false;
      const pr = t("profiles").find((x) => x.id === r.target_user_id);
      return (
        !!pr && pr.deleted_at == null && !["deleted", "withdrawn", "deactivated", "blocked"].includes(lower(btrim(pr.status)))
      );
    }).length;
  }
  if (want("storeOrdersActiveCount")) {
    const active = ["pending", "accepted", "preparing", "delivering", "ready_for_pickup", "arrived"];
    out.storeOrdersActiveCount = t("store_orders").filter(
      (o) =>
        o.buyer_user_id === p_user &&
        active.includes(String(o.order_status)) &&
        !t("store_order_buyer_hides").some((h) => h.buyer_user_id === p_user && h.order_id === o.id)
    ).length;
  }
  const pr = t("profiles").find((x) => x.id === p_user);
  if (want("pointsBalance")) out.pointsBalance = pr ? Number(pr.points ?? 0) : 0;
  if (want("trust")) {
    const snap = t("member_trust_snapshots").find((s) => s.member_id === p_user);
    out.trust = pr
      ? { trust_score: snap ? snap.manner_battery_percent : pr.trust_score, manner_score: pr.manner_score }
      : null;
  }
  if (want("couponsAvailableCount")) {
    out.couponsAvailableCount = t("coupon_user_entitlements")
      .filter((e) => e.buyer_user_id === p_user)
      .sort(byTs("expires_at", "asc"))
      .slice(0, 200)
      .filter((e) => {
        const c = t("store_coupon_campaigns").find((x) => x.id === e.campaign_id);
        return (
          ["available", "restored"].includes(String(e.status)) &&
          String(c?.lifecycle_state ?? "") !== "revoked" &&
          Date.parse(String(e.expires_at)) > nowMs
        );
      }).length;
  }
  if (want("giftCertificatesOwned")) {
    out.giftCertificatesOwned = t("gift_certificate_instances")
      .filter((g) => g.current_owner_user_id === p_user)
      .slice(0, 300)
      .filter((g) => ["ACTIVE", "GIFT_LOCKED"].includes(String(g.status))).length;
  }
  return out;
}

/* ---------------- 가짜 Supabase (PostgREST + rpc + 배너 표) ---------------- */
function makeSb() {
  const fake = createFakeSupabase(db, { calls });
  const bannerChain = (): unknown => {
    const c: Record<string, unknown> = {};
    for (const m of ["select", "eq", "or", "order", "limit", "in", "lte", "gte"]) {
      c[m] = (...args: unknown[]) => {
        calls.push({ table: "my_page_banners", op: m, args });
        return c;
      };
    }
    c.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
    return c;
  };
  return {
    from: (table: string) => (table === "my_page_banners" ? bannerChain() : fake.from(table)),
    rpc: (fn: string, args: { p_user: string; p_fields: string[] | null }) => {
      calls.push({ table: `rpc:${fn}`, op: "rpc", args: [args] });
      if (rpcMode === "missing") {
        return Promise.resolve({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
      }
      if (rpcMode === "error") return Promise.resolve({ data: null, error: { code: "57014", message: "timeout" } });
      if (rpcMode === "hang") return new Promise(() => {});
      return Promise.resolve({ data: sqlMirror(args.p_user, args.p_fields, Date.now()), error: null });
    },
  } as never;
}

vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => makeSb() }));

/** 요청 1번의 Supabase 호출 수 = 표 조회(select·delete) + DB 함수(rpc) */
const queryCount = () => calls.filter((c) => c.op === "select" || c.op === "rpc").length;
/** 예전 코드(DB 함수 없음)의 호출 수 — 실패한 함수 호출 1번은 빼고 표 조회만 */
const tableQueryCount = () => calls.filter((c) => c.op === "select").length;

/* ---------------- 가장자리 값을 담은 고정 데이터 ---------------- */
const U = "u1";
const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

function seed(): FakeDb {
  const now = Date.now();
  const post = (id: string, o: Row) => ({
    id,
    user_id: U,
    status: "active",
    seller_listing_state: "inquiry",
    owner_state: "visible",
    moderation_state: "visible",
    updated_at: `2026-12-01T00:00:${id.padStart(2, "0")}Z`,
    created_at: "2026-12-01T00:00:00Z",
    ...o,
  });
  const posts = [
    post("a", {}),
    post("b", { status: "sold" }),
    post("c", { seller_listing_state: "completed" }),
    post("d", { status: "hidden" }),
    post("e", { owner_state: "owner_deleted" }),
    post("f", { moderation_state: "admin_deleted" }),
    post("g", { status: "Blinded" }),
    post("h", { status: "reserved", seller_listing_state: "reserved" }),
    post("i", { status: " SOLD " }),
    post("j", { seller_listing_state: "COMPLETED " }),
    post("k", { user_id: "other" }),
    post("l", { user_id: "other", status: "hidden", moderation_state: "admin_deleted" }),
    post("m", { user_id: "other", moderation_state: "admin_deleted" }),
  ];
  const favorites = ["a", "d", "l", "m", "gone", "k"].map((pid, i) => ({
    id: `fav${i}`,
    user_id: U,
    post_id: pid,
    created_at: `2026-12-0${i + 1}T00:00:00Z`,
  }));
  favorites.push({ id: "favx", user_id: "other", post_id: "a", created_at: "2026-12-01T00:00:00Z" });

  const offerStatuses = ["pending", "PENDING ", "accepted", "Rejected", "withdrawn", "weird", ""];
  const price_offers: Row[] = [];
  for (let i = 0; i < 105; i++) {
    price_offers.push({
      id: `o${i}`,
      product_id: "a",
      buyer_id: "buyer",
      seller_id: U,
      original_price: 100,
      offered_price: 90,
      message: null,
      // 가장 오래된 5건(i<5)은 모두 pending — 100건 상한 밖이라 세지 않아야 한다
      status: i < 5 ? "pending" : offerStatuses[i % offerStatuses.length],
      created_at: iso(Date.parse("2026-11-01T00:00:00Z") + i * 60_000),
      updated_at: null,
    });
  }

  const community_posts: Row[] = [];
  for (let i = 0; i < 103; i++) {
    community_posts.push({ id: `cp${i}`, user_id: U, is_hidden: false, status: "active", created_at: iso(now - i * 1000) });
  }
  community_posts.push({ id: "cph1", user_id: U, is_hidden: true, status: "active", created_at: iso(now) });
  community_posts.push({ id: "cph2", user_id: U, is_hidden: false, status: "hidden", created_at: iso(now) });
  community_posts.push({ id: "cph3", user_id: U, is_hidden: false, status: "deleted", is_deleted: true, created_at: iso(now) });

  const rel = (target: string, type = "neighbor_follow") => ({
    id: `r-${target}-${type}`,
    user_id: U,
    target_user_id: target,
    type,
    created_at: "2026-12-01T00:00:00Z",
  });
  const user_relationships = [rel("t1"), rel("t2"), rel("t3"), rel("t4"), rel("t5"), rel(U), rel("t6"), rel("t7", "block")];

  const profiles: Row[] = [
    { id: U, status: "active", deleted_at: null, points: 1234, trust_score: 61.5, manner_score: 40, nickname: "me" },
    { id: "t1", status: "active", deleted_at: null, points: 0, trust_score: 50, manner_score: 50 },
    { id: "t2", status: "blocked", deleted_at: null, points: 0, trust_score: 50, manner_score: 50 },
    { id: "t3", status: "active", deleted_at: "2026-11-01T00:00:00Z", points: 0, trust_score: 50, manner_score: 50 },
    { id: "t4", status: " Withdrawn", deleted_at: null, points: 0, trust_score: 50, manner_score: 50 },
    { id: "t6", status: "suspended", deleted_at: null, points: 0, trust_score: 50, manner_score: 50 },
    { id: "t7", status: "active", deleted_at: null, points: 0, trust_score: 50, manner_score: 50 },
  ];

  const order = (id: string, st: string, buyer = U) => ({ id, buyer_user_id: buyer, order_status: st });
  const store_orders = [
    order("so1", "pending"),
    order("so2", "accepted"),
    order("so3", "delivering"),
    order("so4", "completed"),
    order("so5", "Pending"),
    order("so6", "arrived"),
    order("so7", "pending", "other"),
  ];
  const store_order_buyer_hides = [
    { order_id: "so2", buyer_user_id: U },
    { order_id: "so3", buyer_user_id: "other" },
  ];

  const store_coupon_campaigns = [
    { id: "camp", lifecycle_state: "active" },
    { id: "campRevoked", lifecycle_state: "revoked" },
  ];
  const ent = (id: string, status: string, expiresMs: number, campaign = "camp") => ({
    id,
    buyer_user_id: U,
    campaign_id: campaign,
    store_id: "",
    status,
    reserved_php: 0,
    expires_at: iso(expiresMs),
    redeemed_order_id: null,
    created_at: "2026-11-01T00:00:00Z",
    coupon_number: id,
    offer_snapshot: null,
    // 지금 경로는 PostgREST 포함 조회로 캠페인을 같은 행에 받는다
    store_coupon_campaigns: store_coupon_campaigns.find((c) => c.id === campaign),
  });
  const coupon_user_entitlements: Row[] = [];
  for (let i = 0; i < 194; i++) coupon_user_entitlements.push(ent(`old${i}`, "redeemed", Date.parse("2000-01-01T00:00:00Z") + i * 1000));
  coupon_user_entitlements.push(ent("soon", "available", now + DAY)); // 곧 만료 = 보유
  coupon_user_entitlements.push(ent("revokedCamp", "available", Date.parse("2099-01-01T00:00:00Z"), "campRevoked"));
  coupon_user_entitlements.push(ent("revokedEnt", "revoked", Date.parse("2099-01-01T00:00:01Z")));
  coupon_user_entitlements.push(ent("avail", "available", Date.parse("2099-01-02T00:00:00Z")));
  coupon_user_entitlements.push(ent("restored", "restored", Date.parse("2099-01-03T00:00:00Z")));
  coupon_user_entitlements.push(ent("caseAvail", "Available", Date.parse("2099-01-04T00:00:00Z")));
  coupon_user_entitlements.push(ent("beyond200", "available", Date.parse("2099-02-01T00:00:00Z"))); // 200건 밖
  coupon_user_entitlements.push(ent("expired", "available", now - DAY)); // 만료(정렬상 앞쪽)

  const gift_certificate_instances = ["ACTIVE", "ACTIVE", "GIFT_LOCKED", "FULLY_REDEEMED", "active"].map((s, i) => ({
    id: `g${i}`,
    current_owner_user_id: U,
    status: s,
  }));
  gift_certificate_instances.push({ id: "gx", current_owner_user_id: "other", status: "ACTIVE" });

  return {
    posts,
    favorites,
    price_offers,
    community_posts,
    community_post_images: [],
    user_relationships,
    profiles,
    test_users: [],
    store_orders,
    store_order_buyer_hides,
    store_coupon_campaigns,
    coupon_user_entitlements,
    gift_certificate_instances,
    gift_certificate_transfers: [],
    member_trust_snapshots: [{ member_id: U, manner_battery_percent: 72.25 }],
    stores: [],
  };
}

type CountField =
  | "salesActiveCount"
  | "favoritesCount"
  | "offersReceivedPending"
  | "communityPostsCount"
  | "neighborFollowCount"
  | "storeOrdersActiveCount"
  | "pointsBalance"
  | "couponsAvailableCount"
  | "giftCertificatesOwned"
  | "trust";

beforeEach(async () => {
  db = seed();
  calls = [];
  rpcMode = "ok";
  const { resetMemberHomeSummaryCountsMissingForTests } = await import("@/lib/mypage/member-home-summary-counts.server");
  resetMemberHomeSummaryCountsMissingForTests();
});

async function loadBoth(uid: string, fields?: readonly CountField[]) {
  const { loadMypageSummaryFieldsServer } = await import("@/lib/mypage/mypage-summary.server");
  const loadBanners = async () => [];
  const legacy = await loadMypageSummaryFieldsServer(makeSb(), uid, {
    fields,
    timeoutMs: 5000,
    deps: { loadBanners, loadSummaryCounts: async () => null },
  });
  calls = [];
  const viaRpc = await loadMypageSummaryFieldsServer(makeSb(), uid, { fields, timeoutMs: 5000, deps: { loadBanners } });
  return { legacy, viaRpc, rpcCalls: calls.filter((c) => c.op === "rpc"), allCalls: [...calls] };
}

describe("① 같은 값 — 지금 경로 = DB 함수 경로 (가장자리 데이터)", () => {
  it("회원 u1: 모든 숫자 칸이 지금 경로와 같다", async () => {
    const { legacy, viaRpc, rpcCalls } = await loadBoth(U);
    expect(rpcCalls).toHaveLength(1);
    expect(viaRpc).toEqual(legacy);
    // 고정 데이터가 실제로 가장자리를 밟는지(우연히 0=0 이 아님)
    expect(legacy.salesActiveCount).toEqual({ status: "ok", value: 2 }); // a, h
    expect(legacy.favoritesCount).toEqual({ status: "ok", value: 4 }); // a, d, m, k (l·없는 글 제외)
    expect(legacy.communityPostsCount).toEqual({ status: "ok", value: 100 }); // 103 → 상한 100
    expect(legacy.neighborFollowCount).toEqual({ status: "ok", value: 2 }); // t1, t6
    expect(legacy.storeOrdersActiveCount).toEqual({ status: "ok", value: 3 }); // so1, so3, so6
    expect(legacy.pointsBalance).toEqual({ status: "ok", value: 1234 });
    expect(legacy.couponsAvailableCount).toEqual({ status: "ok", value: 3 }); // soon, avail, restored
    expect(legacy.giftCertificatesOwned).toEqual({ status: "ok", value: 3 });
    expect(legacy.trust).toEqual({ status: "ok", value: { trust_score: 72.25, manner_score: 40 } });
    const pending100 = (db.price_offers as Row[])
      .slice(5)
      .filter((o) => !["accepted", "rejected", "withdrawn"].includes(String(o.status).trim().toLowerCase())).length;
    expect(legacy.offersReceivedPending).toEqual({ status: "ok", value: pending100 });
  });

  it("회원 행 없는 사람: 신뢰 = 확인 불가, 포인트 = 0 — 두 경로 같음", async () => {
    const { legacy, viaRpc } = await loadBoth("nobody");
    expect(viaRpc).toEqual(legacy);
    expect(legacy.trust).toEqual({ status: "unavailable" });
    expect(legacy.pointsBalance).toEqual({ status: "ok", value: 0 });
  });

  it("홈 회원 카드 일부 칸: 고른 칸만 DB 함수에 묻고 결과 같음", async () => {
    const pick = ["pointsBalance", "trust", "salesActiveCount", "storeOrdersActiveCount"] as const;
    const { legacy, viaRpc, rpcCalls } = await loadBoth(U, pick);
    expect(viaRpc).toEqual(legacy);
    expect((rpcCalls[0]!.args[0] as { p_fields: string[] }).p_fields.sort()).toEqual([...pick].sort());
    expect(viaRpc.favoritesCount).toEqual({ status: "hidden" });
    expect(viaRpc.banners).toEqual({ status: "hidden" });
  });

  it("데이터가 바뀌어도 같다 — 스냅숏 없음·포인트 음수", async () => {
    db.member_trust_snapshots = [];
    (db.profiles as Row[])[0]!.points = -50;
    const { legacy, viaRpc } = await loadBoth(U);
    expect(viaRpc).toEqual(legacy);
    expect(legacy.trust).toEqual({ status: "ok", value: { trust_score: 61.5, manner_score: 40 } });
    expect(legacy.pointsBalance).toEqual({ status: "ok", value: -50 });
  });
});

describe("② DB 함수 없음·오류·시간 초과 → 지금 경로 그대로", () => {
  for (const mode of ["missing", "error", "hang"] as const) {
    it(`${mode}`, async () => {
      const { loadMypageSummaryFieldsServer } = await import("@/lib/mypage/mypage-summary.server");
      const loadBanners = async () => [];
      const legacy = await loadMypageSummaryFieldsServer(makeSb(), U, {
        timeoutMs: 300,
        deps: { loadBanners, loadSummaryCounts: async () => null },
      });
      rpcMode = mode;
      const fallback = await loadMypageSummaryFieldsServer(makeSb(), U, { timeoutMs: 300, deps: { loadBanners } });
      expect(fallback).toEqual(legacy);
    });
  }

  it("함수 없음(PGRST202)은 5분 동안 다시 묻지 않는다", async () => {
    rpcMode = "missing";
    const { loadMemberHomeSummaryCounts } = await import("@/lib/mypage/member-home-summary-counts.server");
    expect(await loadMemberHomeSummaryCounts(makeSb(), U, ["pointsBalance"])).toBeNull();
    expect(await loadMemberHomeSummaryCounts(makeSb(), U, ["pointsBalance"])).toBeNull();
    expect(calls.filter((c) => c.op === "rpc")).toHaveLength(1);
  });

  it("모양이 다른 응답(숫자 아님)은 받지 않는다", async () => {
    const { loadMemberHomeSummaryCounts } = await import("@/lib/mypage/member-home-summary-counts.server");
    const sb = { rpc: async () => ({ data: { pointsBalance: "x" }, error: null }) } as never;
    expect(await loadMemberHomeSummaryCounts(sb, U, ["pointsBalance"])).toBeNull();
  });
});

describe("③ 요청 1번 Supabase 호출 수 ≤ 예산 (로그인 확인 1 포함)", () => {
  const AUTH = 1;

  it("/api/me/mypage-summary — DB 함수 1 + 배너 1 (+로그인 1)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth/api-session", () => ({ requireAuthenticatedUserId: async () => ({ ok: true, userId: U }) }));
    vi.doMock("@/lib/supabase/resolve-service-supabase-for-api", () => ({ resolveServiceSupabaseForApi: () => makeSb() }));
    const { GET } = await import("@/app/api/me/mypage-summary/route");
    calls = [];
    const res = await GET();
    expect(res.status).toBe(200);
    const n = queryCount() + AUTH;
    expect(n).toBe(3);
    const budget = ROUTE_SUPABASE_CALL_BUDGET["/api/me/mypage-summary"];
    expect(budget).toBeDefined();
    expect(n).toBeLessThanOrEqual(budget!);

    // 같은 데이터, DB 함수 없음(적용 전) = 예전 호출 수 — 줄어든 폭 기록
    rpcMode = "missing";
    calls = [];
    const before = await GET();
    expect(before.status).toBe(200);
    expect(tableQueryCount() + AUTH).toBeGreaterThanOrEqual(14);
    // 두 응답의 fields 가 같다(generatedAt 만 다름)
    rpcMode = "ok";
    const a = (await (await GET()).json()) as { fields: unknown };
    rpcMode = "missing";
    const { resetMemberHomeSummaryCountsMissingForTests } = await import("@/lib/mypage/member-home-summary-counts.server");
    resetMemberHomeSummaryCountsMissingForTests();
    const b = (await (await GET()).json()) as { fields: unknown };
    expect(a.fields).toEqual(b.fields);
  });

  it("/api/home/hero-card — 숫자 4칸이 DB 함수 1번 (예전 6번)", async () => {
    vi.resetModules();
    vi.doMock("@/lib/auth/api-session", () => ({ requireAuthenticatedUserId: async () => ({ ok: true, userId: U }) }));
    vi.doMock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => makeSb() }));
    // 구매 거래중 = 구매 내역 행 읽기(예산 주석: 거래방·거래 채팅 2번) — 같은 가짜 DB 에서 2번 읽는 것으로 흉내
    vi.doMock("@/lib/mypage/trade-history-load-server", () => ({
      loadPurchaseHistoryRows: async (sb: { from: (t: string) => PromiseLike<unknown> & Record<string, (...a: unknown[]) => unknown> }) => {
        await (sb.from("item_trade_rooms") as unknown as { select: (c: string) => PromiseLike<unknown> }).select("id");
        await (sb.from("product_chats") as unknown as { select: (c: string) => PromiseLike<unknown> }).select("id");
        return { rows: [{ id: "room1", trade_flow_status: "chatting" }], roomsAsBuyer: [] };
      },
    }));
    db.transaction_reviews = [];
    db.community_friend_requests = [{ id: "fr1", addressee_id: U, status: "pending" }];
    const { GET } = await import("@/app/api/home/hero-card/route");
    calls = [];
    const res = await GET();
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.points).toBe(1234);
    expect(body.salesActive).toBe(2);
    expect(body.ordersActive).toBe(3);
    expect(body.trust).toEqual({ trust_score: 72.25, manner_score: 40 });
    expect(body.purchasesTrading).toBe(1);
    expect(body.friendRequests).toBe(1);
    // 로그인 1 + DB 함수 1 + 구매 3(행 2 + 후기 1) + 친구 요청 1 + 매장 1
    const n = queryCount() + AUTH;
    expect(n).toBe(7);
    expect(n).toBeLessThanOrEqual(ROUTE_SUPABASE_CALL_BUDGET["/api/home/hero-card"]!);
    expect(ROUTE_SUPABASE_CALL_BUDGET["/api/home/hero-card"]).toBeLessThanOrEqual(8);

    rpcMode = "missing";
    calls = [];
    const before = (await (await GET()).json()) as Record<string, unknown>;
    expect(tableQueryCount() + AUTH).toBe(12);
    expect(before).toEqual(body);
  });
});
