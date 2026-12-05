/**
 * 주소 단일 정의 3단계 — 화면 쪽 호출량 (주소 감사 2026-12-06 §8 O5·O6·O7·O10 · 설계 §9).
 * 각 시험은 예전 동작에서 실패한다(저장 뒤 기본값 재요청 · 비회원 401 반복 · 저장 전 답이 관문 캐시에 다시 들어감 · 시 이름 재조회).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({
  userId: null as string | null,
  boot: "hydrating" as string,
  terminalGuest: false,
  recoverableGuest: false,
}));
vi.mock("@/lib/auth/get-current-user", () => ({
  getCurrentUser: () => (auth.userId ? { id: auth.userId } : null),
}));
vi.mock("@/lib/app-boot/app-boot-store", () => ({
  getAppBootSnapshot: () => ({ status: auth.boot, profile: null }),
}));
vi.mock("@/lib/auth/guest-auth-state", () => ({
  isTerminalGuestAuthEstablished: () => auth.terminalGuest,
  isRecoverableGuestAuthEstablished: () => auth.recoverableGuest,
}));
vi.mock("@/lib/stores/store-home-feed-client-cache", () => ({
  clearAllStoreHomeFeedClientCaches: () => {},
}));
vi.mock("@/lib/runtime/mypage-network-markers", () => ({
  captureCallerStack: () => "",
  nextMypageNetRequestId: () => "r",
  pushMypageNetMarker: () => {},
}));
vi.mock("@/lib/dibay/shell-fetch-trace", () => ({ logShellFetchTrace: () => {} }));

import {
  fetchAddressDefaultsSnapshot,
  invalidateAddressDefaultsSnapshotCache,
  peekFreshAddressDefaultsSnapshot,
} from "@/lib/addresses/fetch-address-defaults-client";
import {
  commitUserAddressListAfterMutation,
  readAddressListFromMutationResponse,
  stageUserAddressListFromMutationResponse,
} from "@/lib/addresses/user-addresses-sync";
import {
  fetchMandatoryAddressGateDeduped,
  invalidateMandatoryAddressGateClientCache,
} from "@/lib/addresses/mandatory-address-gate-client";
import { loadTradeBrowseMyRegion } from "@/components/trade/location/use-trade-browse-my-region";
import type { UserAddressDTO } from "@/lib/addresses/user-address-types";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function row(partial: Partial<UserAddressDTO>): UserAddressDTO {
  return {
    id: "a1",
    isDefaultMaster: true,
    cityMunicipality: "Quezon City",
    province: "Metro Manila",
    canonicalLguId: "1381300000",
    fullAddress: "Somewhere, Quezon City",
    appRegionId: null,
    ...partial,
  } as UserAddressDTO;
}

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

beforeEach(() => {
  auth.userId = "u1";
  auth.boot = "ready";
  auth.terminalGuest = false;
  auth.recoverableGuest = false;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  invalidateAddressDefaultsSnapshotCache();
  invalidateMandatoryAddressGateClientCache();
  stageUserAddressListFromMutationResponse(null);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("O5 저장 뒤 — 저장 응답 목록으로 기본값을 채운다(기본값·목록 재요청 0)", () => {
  it("commit(목록) → 요청 0, 이어진 기본값 읽기도 요청 0 · 대표·개수 일치", async () => {
    const rows = [row({ id: "m", isDefaultMaster: true }), row({ id: "b", isDefaultMaster: false })];
    const out = await commitUserAddressListAfterMutation(rows);
    expect(out).toBe(rows);
    const snap = await fetchAddressDefaultsSnapshot({ caller: "unknown" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect((snap?.defaults?.master as UserAddressDTO | null)?.id).toBe("m");
    expect(snap?.defaults?.activeCount).toBe(2);
  });

  it("저장 화면이 남긴 응답 목록 — 인자 없는 commit 도 요청 0", async () => {
    stageUserAddressListFromMutationResponse(readAddressListFromMutationResponse({ ok: true, addresses: [row({ id: "x" })] }));
    const out = await commitUserAddressListAfterMutation();
    expect(out?.map((r) => r.id)).toEqual(["x"]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(peekFreshAddressDefaultsSnapshot()?.defaults?.activeCount).toBe(1);
  });

  it("목록을 직접 넘긴 commit 도 남겨 둔 목록을 비운다 — 다음 저장에 옛 목록이 쓰이지 않는다", async () => {
    stageUserAddressListFromMutationResponse([row({ id: "old" })]);
    await commitUserAddressListAfterMutation([row({ id: "direct" })]);
    fetchMock.mockImplementation(async (input) => {
      if (String(input) === "/api/me/addresses") return jsonResponse(200, { ok: true, addresses: [row({ id: "fresh" })] });
      throw new Error(`unexpected ${String(input)}`);
    });
    const out = await commitUserAddressListAfterMutation();
    expect(out?.map((r) => r.id)).toEqual(["fresh"]);
  });

  it("응답에 목록이 없으면(구버전 서버) 목록만 1번 받고 기본값은 그 목록으로(기본값 요청 0)", async () => {
    fetchMock.mockImplementation(async (input) => {
      if (String(input) === "/api/me/addresses") return jsonResponse(200, { ok: true, addresses: [row({ id: "y" })] });
      throw new Error(`unexpected ${String(input)}`);
    });
    await commitUserAddressListAfterMutation();
    await fetchAddressDefaultsSnapshot({ caller: "unknown" });
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual(["/api/me/addresses"]);
  });

  it("주입 전에 시작한 기본값 요청의 답은 주입값을 덮지 않는다", async () => {
    let release!: (r: Response) => void;
    fetchMock.mockImplementation(() => new Promise<Response>((res) => (release = res)));
    const pending = fetchAddressDefaultsSnapshot({ caller: "unknown" });
    await commitUserAddressListAfterMutation([row({ id: "new-master" })]);
    release(jsonResponse(200, { ok: true, defaults: { master: row({ id: "old-master" }), activeCount: 1 } }));
    await pending;
    expect((peekFreshAddressDefaultsSnapshot()?.defaults?.master as UserAddressDTO).id).toBe("new-master");
  });
});

describe("O6 비회원 요청 없음 · 401 기억", () => {
  it("비회원 확정(앱 시작 = 비로그인) → 요청 0, 결과는 401 모양", async () => {
    auth.userId = null;
    auth.boot = "anonymous";
    const snap = await fetchAddressDefaultsSnapshot({ caller: "delivery_routable_gate" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(snap).toMatchObject({ ok: false, status: 401 });
  });

  it("로그인 정보 없이 받은 401 은 기억 — 다음 읽기 요청 0, 로그인하면 다시 묻는다", async () => {
    auth.userId = null;
    auth.boot = "ready";
    fetchMock.mockResolvedValue(jsonResponse(401, { ok: false, error: "login_required" }));
    await fetchAddressDefaultsSnapshot({ caller: "unknown" });
    await fetchAddressDefaultsSnapshot({ caller: "unknown" });
    await fetchAddressDefaultsSnapshot({ caller: "unknown", force: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    auth.userId = "u1";
    fetchMock.mockResolvedValue(jsonResponse(200, { ok: true, defaults: { master: null, activeCount: 0 } }));
    const snap = await fetchAddressDefaultsSnapshot({ caller: "unknown" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(snap?.ok).toBe(true);
  });

  it("앱 시작 중·시작 오류에 받은 401 은 기억하지 않는다(세션 복구 대기 — 재시도 주인이 다시 묻는다)", async () => {
    auth.userId = null;
    for (const boot of ["hydrating", "error"]) {
      auth.boot = boot;
      invalidateAddressDefaultsSnapshotCache();
      fetchMock.mockReset();
      fetchMock.mockResolvedValue(jsonResponse(401, { ok: false }));
      await fetchAddressDefaultsSnapshot({ caller: "unknown" });
      await fetchAddressDefaultsSnapshot({ caller: "unknown" });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  });

  it("회원 id 가 있는데 받은 401(토큰 갱신 중)은 기억하지 않는다", async () => {
    fetchMock.mockResolvedValue(jsonResponse(401, { ok: false }));
    await fetchAddressDefaultsSnapshot({ caller: "unknown" });
    await fetchAddressDefaultsSnapshot({ caller: "unknown" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("O7 가입 관문 캐시 — 지우면 진행 중 요청도 버린다", () => {
  it("저장 전에 시작한 요청의 답(주소 등록 필요)은 지운 뒤 전달·저장되지 않는다", async () => {
    const releases: Array<(r: Response) => void> = [];
    fetchMock.mockImplementation(
      (_input, init) =>
        new Promise<Response>((res, rej) => {
          releases.push(res);
          init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
        }),
    );
    const before = fetchMandatoryAddressGateDeduped();
    /** 첫 주소 저장 → 주소 변경 이벤트 → 캐시 지우기 */
    invalidateMandatoryAddressGateClientCache();
    await vi.waitFor(() => expect(releases.length).toBe(2));
    releases[1]!(jsonResponse(200, { ok: true, authenticated: true, needsBlock: false }));
    const res = await before;
    expect(await res.clone().json()).toMatchObject({ needsBlock: false });
    /** 캐시에 남은 답도 저장 뒤 것 */
    const again = await fetchMandatoryAddressGateDeduped();
    expect(await again.clone().json()).toMatchObject({ needsBlock: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("요청에 시간 제한이 있다 — 멈추면 실패로 끝나 다음 확인이 새로 묻는다", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementation(
        (_input, init) =>
          new Promise<Response>((_res, rej) => {
            init?.signal?.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
          }),
      );
      const p = fetchMandatoryAddressGateDeduped();
      const settled = p.then(
        () => "ok",
        () => "failed",
      );
      await vi.advanceTimersByTimeAsync(10_001);
      expect(await settled).toBe("failed");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("O10 마켓 위치 시트 — 기본값의 시 코드를 쓴다(시 이름 재조회 0)", () => {
  it("대표 주소에 시 코드가 있으면 national-lgu 요청 없이 지역을 정한다", async () => {
    await commitUserAddressListAfterMutation([row({ id: "m", canonicalLguId: "1381300000", cityMunicipality: "City of Quezon" })]);
    const result = await loadTradeBrowseMyRegion();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "ready", region: { canonicalId: "1381300000", displayName: "Quezon City" } });
  });
});
