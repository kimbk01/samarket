/**
 * 홈 선반 직렬 사슬 설계 2026-12-04 §5-3 — 회원 확인과 나란히 시작하는 선반 요청 (화면 쪽 동작 시험).
 *
 * - 미리 시작 조건: 로그인 쿠키 접근 토큰이 갱신 여유(90초) 밖일 때만.
 * - 확인 중 결과가 로그인 필요·오류면 뼈대 유지 → 회원 확정 뒤 1번만 다시 받는다(무한 재시도 없음).
 * - 확인 중 요청이 진행 중이면 회원 확정 요청은 합류(요청 1번).
 * - 주소: 세션/교체 · id 앞 8글자 · 상한.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stringToBase64URL } from "@supabase/ssr";
import {
  canStartHomeStoresShelfBeforeMembership,
  forgetHomeStoresShelfFetchSingleFlight,
  loadHomeStoresShelfForPhase,
  type HomeStoresShelfEarlyRef,
} from "@/lib/home/home-stores-shelf-client";
import {
  buildHomeStoresShelfUrl,
  classifyHomeStoresShelfResponse,
  decideHomeStoresShelfOutcome,
  parseHomeStoresShelfQuery,
} from "@/lib/home/home-stores-shelf-contract";

const NOW = Date.UTC(2026, 11, 4, 0, 0, 0);

function jwt(exp: number): string {
  const b = (o: unknown) => stringToBase64URL(JSON.stringify(o));
  return `${b({ alg: "HS256" })}.${b({ exp, sub: "u1" })}.sig`;
}
function authCookie(expiresAtSec: number): string {
  const session = { access_token: jwt(expiresAtSec), expires_at: expiresAtSec, refresh_token: "r" };
  return `other=1; sb-abcd-auth-token=${encodeURIComponent(`base64-${stringToBase64URL(JSON.stringify(session))}`)}`;
}

const okBody = (gate = "ok") => ({ ok: true, viewer_gate: gate, stores: [] });

function jsonResponse(status: number, body: unknown) {
  return { status, json: async () => body } as unknown as Response;
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  forgetHomeStoresShelfFetchSingleFlight();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("미리 시작 조건 (만료 토큰 가드)", () => {
  it("토큰이 충분히 남았으면 시작", async () => {
    expect(await canStartHomeStoresShelfBeforeMembership(authCookie(NOW / 1000 + 3600), NOW)).toBe(true);
  });
  it("만료 90초 이내·만료·쿠키 없음·깨진 쿠키면 시작하지 않는다", async () => {
    expect(await canStartHomeStoresShelfBeforeMembership(authCookie(NOW / 1000 + 60), NOW)).toBe(false);
    expect(await canStartHomeStoresShelfBeforeMembership(authCookie(NOW / 1000 - 10), NOW)).toBe(false);
    expect(await canStartHomeStoresShelfBeforeMembership("other=1", NOW)).toBe(false);
    expect(await canStartHomeStoresShelfBeforeMembership("sb-abcd-auth-token=base64-%%%", NOW)).toBe(false);
  });
});

describe("응답 해석·단계별 처리", () => {
  it("401·login_required = 로그인 필요 · 5xx·형식 오류 = 오류", () => {
    expect(classifyHomeStoresShelfResponse(401, null).kind).toBe("login_required");
    expect(classifyHomeStoresShelfResponse(200, okBody("login_required")).kind).toBe("login_required");
    expect(classifyHomeStoresShelfResponse(500, { ok: false }).kind).toBe("error");
    expect(classifyHomeStoresShelfResponse(null, null).kind).toBe("error");
    expect(classifyHomeStoresShelfResponse(200, { ok: true }).kind).toBe("error");
    expect(classifyHomeStoresShelfResponse(200, okBody("address_required")).kind).toBe("ok");
  });
  it("확인 중에는 정상만 그리고, 회원 확정이면 그대로 그린다", () => {
    expect(decideHomeStoresShelfOutcome({ kind: "login_required" }, "checking")).toBe("wait_for_member");
    expect(decideHomeStoresShelfOutcome({ kind: "error" }, "checking")).toBe("wait_for_member");
    expect(decideHomeStoresShelfOutcome({ kind: "login_required" }, "member")).toBe("apply");
  });
});

describe("확인 중 시작 → 회원 확정", () => {
  const url = "/api/home/stores-shelf?mode=rotate";

  it("확인 중 요청이 진행 중이면 회원 확정 요청은 합류 — 요청 1번", async () => {
    let resolve!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise<Response>((r) => (resolve = r)));
    const earlyRef: HomeStoresShelfEarlyRef = { current: null };
    const early = loadHomeStoresShelfForPhase({ url, language: "ko", phase: "checking", earlyRef });
    const member = loadHomeStoresShelfForPhase({ url, language: "ko", phase: "member", earlyRef });
    resolve(jsonResponse(200, okBody()));
    expect((await early).action).toBe("apply");
    const m = await member;
    expect(m.action === "apply" && m.outcome.kind).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("합류한 확인 중 요청이 401 이면 회원 확정 뒤 1번만 다시 받는다", async () => {
    let resolve!: (r: Response) => void;
    fetchMock
      .mockImplementationOnce(() => new Promise<Response>((r) => (resolve = r)))
      .mockResolvedValueOnce(jsonResponse(200, okBody()));
    const earlyRef: HomeStoresShelfEarlyRef = { current: null };
    const early = loadHomeStoresShelfForPhase({ url, language: "ko", phase: "checking", earlyRef });
    const member = loadHomeStoresShelfForPhase({ url, language: "ko", phase: "member", earlyRef });
    resolve(jsonResponse(401, { ok: false, error: "login_required" }));
    expect((await early).action).toBe("wait_for_member");
    const m = await member;
    expect(m.action === "apply" && m.outcome.kind).toBe("ok");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("확인 중 요청이 이미 끝나 로그인 필요였다면 회원 확정 요청이 곧 다시 1번 — 또 실패해도 더 부르지 않는다", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, okBody("login_required")))
      .mockResolvedValueOnce(jsonResponse(500, { ok: false }));
    const earlyRef: HomeStoresShelfEarlyRef = { current: null };
    expect((await loadHomeStoresShelfForPhase({ url, language: "ko", phase: "checking", earlyRef })).action).toBe(
      "wait_for_member"
    );
    const m = await loadHomeStoresShelfForPhase({ url, language: "ko", phase: "member", earlyRef });
    expect(m.action === "apply" && m.outcome.kind).toBe("error");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("네트워크 실패 = 오류 (매장 없음으로 바꾸지 않음)", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    const m = await loadHomeStoresShelfForPhase({ url, language: "ko", phase: "member", earlyRef: { current: null } });
    expect(m.action === "apply" && m.outcome.kind).toBe("error");
  });
});

describe("요청 주소", () => {
  const a = "a1111111-0000-4000-8000-000000000001";
  const b = "B2222222-0000-4000-8000-000000000002";
  it("세션 = keep · 교체 = seen, id 앞 8글자(소문자)", () => {
    expect(buildHomeStoresShelfUrl({ mode: "session", keep: [a], seen: [] })).toBe(
      "/api/home/stores-shelf?mode=session&keep=a1111111"
    );
    const u = new URL(buildHomeStoresShelfUrl({ mode: "rotate", keep: [], seen: [a, b] }), "http://x");
    expect(parseHomeStoresShelfQuery(u.searchParams)).toEqual({ mode: "rotate", keep: [], seen: ["a1111111", "b2222222"] });
  });
  it("상한(keep 5·seen 80)과 잘못된 값 거르기", () => {
    const many = Array.from({ length: 120 }, (_, i) => `${i.toString(16).padStart(8, "0")}-x`);
    const u = new URL(buildHomeStoresShelfUrl({ mode: "rotate", keep: [], seen: many }), "http://x");
    expect(parseHomeStoresShelfQuery(u.searchParams).seen).toHaveLength(80);
    const q = parseHomeStoresShelfQuery(new URLSearchParams("mode=session&keep=zzzz,a1111111,a1111111,12"));
    expect(q).toEqual({ mode: "session", keep: ["a1111111"], seen: [] });
    expect(parseHomeStoresShelfQuery(new URLSearchParams("mode=weird")).mode).toBe("rotate");
  });
});

describe("구조 확인 — 홈 선반 배선", () => {
  it("선반은 새 라우트 1번만 부르고, 로그인 쿠키가 있으면 회원 확인 중에도 뼈대로 그린다", async () => {
    const { readFileSync } = await import("node:fs");
    const section = readFileSync("components/home-hub/HomeStoresSection.tsx", "utf8");
    expect(section).toContain("loadHomeStoresShelfForPhase(");
    expect(section).not.toContain("/api/home/store-menus");
    expect(section).not.toContain("fetchStoresHomeFeedDeduped");
    expect(section).toContain('if (res.action === "wait_for_member") return;');
    const feed = readFileSync("components/home-hub/HomeDiscoverFeed.tsx", "utf8");
    expect(feed).toContain("membershipChecking && !memberPending ? null : (");
    expect(readFileSync("components/home-hub/HomeScreen.tsx", "utf8")).toContain("memberPending={memberPending}");
  });
});

/** 설계 app-entry-reaudit-2026-12-04 설계 5 (#863 보완) — 고치기 전: 마감 없음 → 멈춘 응답이 영원히 「불러오는 중」 */
describe("공유 요청 마감", () => {
  const url = "/api/home/stores-shelf?mode=rotate";
  it("응답이 멈추면 12초 뒤 「오류」 · 다음 요청은 새로 나간다", async () => {
    vi.useFakeTimers();
    try {
      fetchMock.mockImplementationOnce(
        (_u: string, init?: RequestInit) =>
          new Promise((_r, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))
          )
      );
      fetchMock.mockResolvedValueOnce(jsonResponse(200, okBody()));
      const ref: HomeStoresShelfEarlyRef = { current: null };
      const p = loadHomeStoresShelfForPhase({ url, language: "ko", phase: "member", earlyRef: ref });
      await vi.advanceTimersByTimeAsync(11_999);
      let settled = false;
      void p.then(() => (settled = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await expect(p).resolves.toEqual({ action: "apply", outcome: { kind: "error" } });
      const again = await loadHomeStoresShelfForPhase({ url, language: "ko", phase: "member", earlyRef: ref });
      expect(again.action === "apply" && again.outcome.kind).toBe("ok");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
  it("화면 언어 머리글을 보낸다", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, okBody()));
    await loadHomeStoresShelfForPhase({ url, language: "en", phase: "member", earlyRef: { current: null } });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)["Accept-Language"]).toMatch(/^en-US/);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
