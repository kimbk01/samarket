/**
 * 주소 단일 정의 3단계 — 호출량 (주소 감사 2026-12-06 §8 O2·O3·O4·O11·O12 · 설계 §9).
 * 각 시험은 예전 동작에서 실패한다(메모만 고쳐도 매장 다시 쓰기 · 한 줄씩 표시 끄기 · 같은 행 다시 읽기 · 매장 대표 왕복 · 사본 개수 빠짐).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const lguMock = vi.hoisted(() => ({ resolve: vi.fn<(...args: unknown[]) => string | null>(() => "lgu-qc") }));
vi.mock("@/lib/addresses/address-lgu-resolve", () => ({
  resolveCanonicalLguIdForAddressWrite: (...args: unknown[]) => lguMock.resolve(...args),
}));

const storeSideEffects = vi.hoisted(() => ({ after: vi.fn(async () => {}), geo: vi.fn(async () => {}) }));
vi.mock("@/lib/stores/after-canonical-store-location-write", () => ({
  afterCanonicalStoreLocationWrite: storeSideEffects.after,
}));
vi.mock("@/lib/stores/sync-store-orders-checkout-geo", () => ({
  refreshStoreOrdersCheckoutGeoAfterStoreLocationChanged: storeSideEffects.geo,
}));
vi.mock("@/lib/stores/store-location-columns.server", () => ({
  computeStoreLocationColumns: () => ({}),
}));

import {
  createUserAddressWithList,
  deleteUserAddressWithList,
  setUserAddressAsDefault,
  updateUserAddressWithList,
} from "@/lib/addresses/user-address-service";
import {
  resolveUserAddressWritePayloadForShop,
  shopAddressLocationChangedVsStored,
} from "@/lib/addresses/resolve-user-address-shop-write";
import { addressDefaultsSnapshotFromAddressList } from "@/lib/addresses/address-defaults-snapshot";

type Row = Record<string, unknown>;
type Call = { table: string; op: "select" | "update" | "insert"; filters: [string, unknown][]; or: string | null; patch: Row };

/** 표 여러 개 + `.or("a.eq.true,b.eq.true")` 를 흉내 내는 PostgREST 사슬. 모든 요청을 `calls`·`rpcCalls` 에 남긴다. */
function fakeDb(tables: Record<string, Row[]>) {
  const calls: Call[] = [];
  const rpcCalls: [string, Row][] = [];
  const rpc = async (name: string, args: Row) => {
    rpcCalls.push([name, args]);
    const rows = tables.user_addresses ?? [];
    const target = rows.find((r) => r.id === args.p_address_id && r.user_id === args.p_user_id && r.is_active === true);
    if (!target) return { data: { ok: false, error: "address_not_found" }, error: null };
    for (const r of rows) if (r.user_id === args.p_user_id && r.is_active === true) r.is_default_master = r.id === target.id;
    return { data: { ok: true }, error: null };
  };
  const from = (table: string) => {
    const rows = (tables[table] ??= []);
    const call: Call = { table, op: "select", filters: [], or: null, patch: {} };
    const orMatch = (r: Row) => {
      if (!call.or) return true;
      return call.or.split(",").some((cond) => {
        const [col, op, val] = cond.split(".");
        return op === "eq" && String(r[col!]) === val;
      });
    };
    const match = () => rows.filter((r) => call.filters.every(([k, v]) => r[k] === v) && orMatch(r));
    const run = () => {
      calls.push(call);
      if (call.op === "insert") {
        const created = { ...call.patch };
        rows.push(created);
        return { data: [created], error: null };
      }
      if (call.op === "update") {
        for (const r of match()) Object.assign(r, call.patch);
        return { data: null, error: null };
      }
      /** 실제 DB 처럼 읽은 값은 사본 — 뒤 UPDATE 가 앞서 읽은 값을 바꾸지 않게 */
      return { data: match().map((r) => ({ ...r })), error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Row) => {
        call.op = "update";
        call.patch = p;
        return q;
      },
      insert: (p: Row) => {
        call.op = "insert";
        call.patch = p;
        return q;
      },
      eq: (k: string, v: unknown) => {
        call.filters.push([k, v]);
        return q;
      },
      or: (expr: string) => {
        call.or = expr;
        return q;
      },
      order: () => q,
      limit: () => q,
      single: async () => {
        const res = run();
        const list = (res.data as Row[] | null) ?? [];
        return { data: list[0] ?? null, error: list[0] ? null : { message: "no rows" } };
      },
      maybeSingle: async () => {
        const res = run();
        const list = (res.data as Row[] | null) ?? [];
        return { data: list[0] ?? null, error: null };
      },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return q;
  };
  return { sb: { from, rpc } as never, calls, rpcCalls, tables };
}

function addr(partial: Row): Row {
  return {
    id: "a1",
    user_id: "u1",
    label_type: "home",
    linked_store_id: null,
    nickname: "Home",
    country_code: "PH",
    province: "Metro Manila",
    city_municipality: "Quezon City",
    latitude: 14.65,
    longitude: 121.03,
    place_id: null,
    formatted_address: "Diliman, Quezon City",
    street_address: "Diliman",
    road_address: "Diliman",
    detail_address: "Unit 1",
    canonical_lgu_id: "lgu-qc",
    use_for_life: true,
    use_for_trade: true,
    use_for_delivery: true,
    is_default_master: false,
    is_default_life: false,
    is_default_trade: false,
    is_default_delivery: false,
    is_active: true,
    sort_order: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...partial,
  };
}

const STORE = {
  id: "s1",
  owner_user_id: "u1",
  approval_status: "approved",
  lat: 14.6,
  lng: 121.0,
  place_id: "place-store",
  formatted_address: "1 Store St, Pasig",
  detail_address: null,
  address_line1: "1 Store St",
  address_line2: null,
  region: "Metro Manila",
  city: "Pasig",
  district: null,
  store_name: "Shop",
  slug: "shop",
};

function shopAddr(partial: Row = {}): Row {
  return addr({
    id: "shop1",
    label_type: "shop",
    linked_store_id: "s1",
    nickname: "__sam_shop:s1",
    latitude: 14.6,
    longitude: 121.0,
    place_id: "place-store",
    formatted_address: "1 Store St, Pasig",
    street_address: "1 Store St",
    road_address: "1 Store St",
    city_municipality: "Pasig",
    canonical_lgu_id: "lgu-pasig",
    ...partial,
  });
}

beforeEach(() => {
  lguMock.resolve.mockReset();
  lguMock.resolve.mockReturnValue("lgu-qc");
  storeSideEffects.after.mockClear();
  storeSideEffects.geo.mockClear();
});

describe("O2 매장 연결 주소 — 장소·좌표·도로가 바뀔 때만 매장 행을 쓴다", () => {
  it("판정: 메모·호수만 바뀐 수정은 false, 좌표·장소·도로·연결 변경은 true", () => {
    const stored = {
      labelType: "shop" as const,
      linkedStoreId: "s1",
      placeId: "place-store",
      latitude: 14.6,
      longitude: 121.0,
      streetAddress: "1 Store St",
      roadAddress: "1 Store St",
    };
    /** 화면은 수정 때 칸 전체를 보낸다 — 같은 값이면 바뀐 게 아니다 */
    expect(
      shopAddressLocationChangedVsStored(
        { deliveryNote: "벨 누르지 마세요", placeId: "place-store", latitude: 14.6, longitude: 121.0, streetAddress: "1 Store St" },
        stored,
      ),
    ).toBe(false);
    expect(shopAddressLocationChangedVsStored({ latitude: 14.61 }, stored)).toBe(true);
    expect(shopAddressLocationChangedVsStored({ placeId: "place-new" }, stored)).toBe(true);
    expect(shopAddressLocationChangedVsStored({ streetAddress: "2 New St" }, stored)).toBe(true);
    expect(shopAddressLocationChangedVsStored({ linkedStoreId: "s2" }, stored)).toBe(true);
    expect(shopAddressLocationChangedVsStored({ labelType: "shop" }, { ...stored, labelType: "home" })).toBe(true);
  });

  it("메모만 고친 매장 주소 저장 — 매장 행 UPDATE·노출 재계산·주문 좌표 갱신 0", async () => {
    const { sb, calls } = fakeDb({
      user_addresses: [addr({ id: "home1", is_default_master: true }), shopAddr()],
      stores: [{ ...STORE }],
    });
    await updateUserAddressWithList(sb, "u1", "shop1", {
      labelType: "shop",
      linkedStoreId: "s1",
      latitude: 14.6,
      longitude: 121.0,
      placeId: "place-store",
      formattedAddress: "1 Store St, Pasig",
      streetAddress: "1 Store St",
      roadAddress: "1 Store St",
      deliveryNote: "벨 누르지 마세요",
    });
    expect(calls.filter((c) => c.table === "stores" && c.op === "update")).toHaveLength(0);
    expect(storeSideEffects.after).not.toHaveBeenCalled();
    expect(storeSideEffects.geo).not.toHaveBeenCalled();
    /** 매장 행은 1번만 읽는다(스냅샷 다시 읽기 없음) */
    expect(calls.filter((c) => c.table === "stores" && c.op === "select")).toHaveLength(1);
  });

  it("핀을 옮긴 매장 주소 저장 — 매장 행을 1번 쓴다", async () => {
    const { sb, calls } = fakeDb({
      user_addresses: [addr({ id: "home1", is_default_master: true }), shopAddr()],
      stores: [{ ...STORE }],
    });
    lguMock.resolve.mockReturnValue("lgu-pasig");
    await updateUserAddressWithList(sb, "u1", "shop1", {
      labelType: "shop",
      linkedStoreId: "s1",
      latitude: 14.62,
      longitude: 121.02,
      placeId: "place-store-2",
      formattedAddress: "2 Store St, Pasig",
      streetAddress: "2 Store St",
      roadAddress: "2 Store St",
    });
    expect(calls.filter((c) => c.table === "stores" && c.op === "update")).toHaveLength(1);
    expect(storeSideEffects.after).toHaveBeenCalledTimes(1);
  });

  it("매장 쪽 값이 이미 같으면(새 매장 주소 등록 포함) 동기화를 요청해도 매장 행을 쓰지 않는다", async () => {
    const { sb, calls } = fakeDb({ user_addresses: [], stores: [{ ...STORE }] });
    await resolveUserAddressWritePayloadForShop(sb, "u1", {
      labelType: "shop",
      linkedStoreId: "s1",
      latitude: 14.6,
      longitude: 121.0,
      placeId: "place-store",
      formattedAddress: "1 Store St, Pasig",
      roadAddress: "1 Store St",
      useForLife: true,
      useForTrade: true,
      useForDelivery: true,
    });
    expect(calls.filter((c) => c.table === "stores" && c.op === "update")).toHaveLength(0);
  });
});

describe("O3 예전 표시 정리 — 한 문장, 삭제 행 제외", () => {
  it("대표 지정 시 표시 끄기는 조건부 UPDATE 1번(행 수와 무관), 표시 읽기 0", async () => {
    const { sb, calls } = fakeDb({
      user_addresses: [
        addr({ id: "a1", is_default_master: true, is_default_life: true }),
        addr({ id: "a2", nickname: "B", is_default_trade: true }),
        addr({ id: "a3", nickname: "C", is_default_delivery: true }),
        addr({ id: "gone", nickname: "D", is_active: false, is_default_life: true }),
      ],
    });
    await setUserAddressAsDefault(sb, "u1", "a2");
    const flagUpdates = calls.filter((c) => c.op === "update" && "is_default_life" in c.patch && !("is_active" in c.patch));
    expect(flagUpdates).toHaveLength(1);
    expect(flagUpdates[0]!.filters).toContainEqual(["is_active", true]);
    expect(flagUpdates[0]!.or).toBe("is_default_life.eq.true,is_default_trade.eq.true,is_default_delivery.eq.true");
    /** 예전: `select id,is_default_life…` 로 회원의 모든 행(삭제 행 포함)을 읽었다 */
    expect(calls.filter((c) => c.op === "select" && !c.filters.some(([k]) => k === "is_active" || k === "id"))).toHaveLength(0);
  });
});

describe("O4·O11 저장 뒤 목록 1번 — 같은 행 다시 읽기 없음, 요청 수 고정", () => {
  const payload = {
    labelType: "home" as const,
    nickname: "Office",
    province: "Metro Manila",
    cityMunicipality: "Quezon City",
    latitude: 14.66,
    longitude: 121.04,
    formattedAddress: "Cubao, Quezon City",
    detailAddress: "Unit 9",
    useForLife: true,
    useForTrade: true,
    useForDelivery: true,
  };

  it("새 주소(대표 있음) = 요청 5번: 같은 요청 확인 1 + 이름 중복 1 + 넣기 1 + 대표 있음 확인 1 + 목록 1", async () => {
    const { sb, calls, rpcCalls } = fakeDb({ user_addresses: [addr({ id: "a1", is_default_master: true })] });
    const out = await createUserAddressWithList(sb, "u1", payload, { clientRequestId: "req-x" });
    expect(calls.length + rpcCalls.length).toBe(5);
    expect(out.addresses.map((a) => a.id)).toContain(out.address.id);
    /** 넣은 뒤 그 행만 다시 읽는 select(id=…) 가 없다 */
    const afterInsert = calls.slice(calls.findIndex((c) => c.op === "insert") + 1);
    expect(afterInsert.filter((c) => c.op === "select" && c.filters.some(([k]) => k === "id"))).toHaveLength(0);
  });

  it("첫 주소(대표 없음) = 요청 9번 이하 — 대표 지정 1 + 위치 저장 읽기·쓰기 2 + 표시 정리 1 포함", async () => {
    const { sb, calls, rpcCalls } = fakeDb({ user_addresses: [] });
    lguMock.resolve.mockReturnValue("lgu-qc");
    const out = await createUserAddressWithList(sb, "u1", payload, { clientRequestId: "req-y" });
    expect(calls.length + rpcCalls.length).toBeLessThanOrEqual(9);
    expect(out.address.isDefaultMaster).toBe(true);
    expect(out.addresses).toHaveLength(1);
  });

  it("수정(대표 그대로) = 요청 4번 이하: 행 읽기 1 + 이름 중복 1 + 쓰기 1 + 목록 1", async () => {
    const { sb, calls, rpcCalls } = fakeDb({ user_addresses: [addr({ id: "a1", is_default_master: true })] });
    const out = await updateUserAddressWithList(sb, "u1", "a1", { nickname: "Home", detailAddress: "Unit 2" });
    expect(calls.length + rpcCalls.length).toBeLessThanOrEqual(4);
    expect(out.address.id).toBe("a1");
    expect(out.addresses).toHaveLength(1);
  });

  it("목록의 기본값 계산은 개수까지 담는다(O12 사본 개수)", () => {
    const snap = addressDefaultsSnapshotFromAddressList([{ isDefaultMaster: false }, { isDefaultMaster: true }]);
    expect(snap.ok).toBe(true);
    expect(snap.defaults?.activeCount).toBe(2);
    expect(snap.defaults?.master).toEqual({ isDefaultMaster: true });
  });
});

describe("O12 삭제 — 매장 주소를 대표로 올렸다 내리지 않는다", () => {
  it("대표를 지우고 가장 최근 행이 매장 주소여도 일반 주소가 있으면 일반 주소를 대표로(대표 지정 1번)", async () => {
    const { sb, rpcCalls, tables } = fakeDb({
      user_addresses: [
        addr({ id: "master", is_default_master: true, updated_at: "2026-01-03T00:00:00Z" }),
        shopAddr({ updated_at: "2026-01-02T00:00:00Z" }),
        addr({ id: "general", nickname: "Office", updated_at: "2026-01-01T00:00:00Z" }),
      ],
    });
    const out = await deleteUserAddressWithList(sb, "u1", "master");
    expect(rpcCalls).toEqual([["user_address_set_master", { p_user_id: "u1", p_address_id: "general" }]]);
    expect(tables.user_addresses!.find((r) => r.id === "general")!.is_default_master).toBe(true);
    expect(out.addresses.find((a) => a.isDefaultMaster)?.id).toBe("general");
    expect(out.addresses.map((a) => a.id).sort()).toEqual(["general", "shop1"]);
  });

  it("대표가 아닌 주소 삭제 = 대표 지정 없음, 응답 목록 = 남은 주소", async () => {
    const { sb, rpcCalls } = fakeDb({
      user_addresses: [addr({ id: "master", is_default_master: true }), addr({ id: "b", nickname: "B" })],
    });
    const out = await deleteUserAddressWithList(sb, "u1", "b");
    expect(rpcCalls).toHaveLength(0);
    expect(out.addresses.map((a) => a.id)).toEqual(["master"]);
  });
});
