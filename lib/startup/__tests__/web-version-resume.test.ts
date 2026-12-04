/**
 * C3 — 복귀 시 웹 버전 확인 · 안전 순간 1회 새로고침 (docs/audit/app-entry-resume-stabilization-plan-2026-11-08.md §4 C3).
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasNewerWebDeploy,
  isSafeMomentForWebUpdateReload,
  resetWebVersionResumeCheckForTests,
  runWebVersionResumeCheck,
  WEB_VERSION_CHECK_MIN_GAP_MS,
  WEB_VERSION_CHECK_MIN_HIDDEN_MS,
  type SafeReloadInput,
} from "@/lib/startup/web-version-resume.client";
import { isMemberReadExemptPath } from "@/lib/auth/enforce-api-member-read-policy";
import { GET } from "@/app/api/app/web-version/route";

vi.mock("@/lib/telemetry/entry-telemetry.client", () => ({ noteEntryUpdateReload: vi.fn(), noteEntryUpdateSkip: vi.fn() }));
vi.mock("@/lib/call/own-live-call", () => ({ readOwnLiveCall: () => null }));

const SAFE: SafeReloadInput = { pathname: "/philife", visible: true, liveCall: false, editing: false, modalOpen: false };

function deps(over: Partial<{ remote: string | null; local: string | null; state: SafeReloadInput; now: number }> = {}) {
  const reload = vi.fn();
  const fetchRemoteSha = vi.fn(async () => (over.remote === undefined ? "bbbbbbb" : over.remote));
  return {
    reload,
    fetchRemoteSha,
    d: {
      now: () => over.now ?? 1_000_000_000,
      localSha: () => (over.local === undefined ? "aaaaaaa" : over.local),
      fetchRemoteSha,
      reload,
      readState: () => over.state ?? SAFE,
    },
  };
}

const LONG = WEB_VERSION_CHECK_MIN_HIDDEN_MS + 1;

beforeEach(() => resetWebVersionResumeCheckForTests());

describe("판정 함수", () => {
  it("버전은 둘 다 7자리 SHA 이고 다를 때만 새 배포", () => {
    expect(hasNewerWebDeploy("aaaaaaa", "bbbbbbb")).toBe(true);
    expect(hasNewerWebDeploy("aaaaaaa", "aaaaaaa")).toBe(false);
    expect(hasNewerWebDeploy("", "bbbbbbb")).toBe(false);
    expect(hasNewerWebDeploy("aaaaaaa", null)).toBe(false);
    expect(hasNewerWebDeploy("aaaaaaa", "<html>")).toBe(false);
  });

  it("허브 목록 화면만 안전 — 채팅방·작성·결제·주문은 아님", () => {
    for (const p of ["/", "/philife", "/market", "/stores", "/community-messenger", "/mypage", "/philife/"]) {
      expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: p })).toBe(true);
    }
    for (const p of [
      "/community-messenger/rooms/abc",
      "/write",
      "/stores/abc/checkout",
      "/orders/store/1/chat",
      "/philife/123",
      "/market/abc",
      "/community-messenger/calls/x",
    ]) {
      expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: p })).toBe(false);
    }
  });

  it("통화 중·입력 중·모달 열림·화면 숨김이면 안전하지 않다", () => {
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, liveCall: true })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, editing: true })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, modalOpen: true })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, visible: false })).toBe(false);
  });
});

describe("복귀 처리", () => {
  it("1분 이상 백그라운드 + 새 배포 + 안전 → 새로고침 1회", async () => {
    const { d, reload } = deps();
    expect(await runWebVersionResumeCheck(LONG, d)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("짧은 백그라운드는 확인 요청조차 보내지 않는다", async () => {
    const { d, fetchRemoteSha, reload } = deps();
    expect(await runWebVersionResumeCheck(WEB_VERSION_CHECK_MIN_HIDDEN_MS - 1, d)).toBe(false);
    expect(fetchRemoteSha).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("같은 배포면 새로고침 없음", async () => {
    const { d, reload } = deps({ remote: "aaaaaaa" });
    expect(await runWebVersionResumeCheck(LONG, d)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("새 배포여도 안전하지 않으면(채팅방) 새로고침 없음", async () => {
    const { d, reload } = deps({ state: { ...SAFE, pathname: "/community-messenger/rooms/x" } });
    expect(await runWebVersionResumeCheck(LONG, d)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("확인 간격 1분 — 바로 다시 복귀하면 확인 요청 없음", async () => {
    const first = deps({ remote: "aaaaaaa" });
    await runWebVersionResumeCheck(LONG, first.d);
    const second = deps({ now: 1_000_000_000 + WEB_VERSION_CHECK_MIN_GAP_MS - 1 });
    expect(await runWebVersionResumeCheck(LONG, second.d)).toBe(false);
    expect(second.fetchRemoteSha).not.toHaveBeenCalled();
  });

  it("확인 실패(네트워크)는 무시", async () => {
    const { d, reload } = deps({ remote: null });
    expect(await runWebVersionResumeCheck(LONG, d)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it("번들 버전을 모르면(로컬 개발) 확인하지 않는다", async () => {
    const { d, fetchRemoteSha } = deps({ local: null });
    expect(await runWebVersionResumeCheck(LONG, d)).toBe(false);
    expect(fetchRemoteSha).not.toHaveBeenCalled();
  });
});

describe("기준 1분 (설계 app-entry-reaudit-2026-12-04 9절)", () => {
  it("기준값은 숨김 1분·확인 간격 1분", () => {
    expect(WEB_VERSION_CHECK_MIN_HIDDEN_MS).toBe(60_000);
    expect(WEB_VERSION_CHECK_MIN_GAP_MS).toBe(60_000);
  });

  it("59초 숨김(앱 잠깐 전환) → 확인 요청 없음", async () => {
    const { d, fetchRemoteSha, reload } = deps();
    expect(await runWebVersionResumeCheck(59_000, d)).toBe(false);
    expect(fetchRemoteSha).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("10분 숨김(시험폰 12:38 장면) + 새 배포 + 허브 → 돌아온 순간 새로고침", async () => {
    const { d, reload } = deps({ state: { ...SAFE, pathname: "/home" } });
    expect(await runWebVersionResumeCheck(10 * 60_000, d)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("직전 확인 1분 뒤 복귀는 다시 확인", async () => {
    const first = deps({ remote: "aaaaaaa" });
    await runWebVersionResumeCheck(LONG, first.d);
    const second = deps({ now: 1_000_000_000 + WEB_VERSION_CHECK_MIN_GAP_MS });
    expect(await runWebVersionResumeCheck(LONG, second.d)).toBe(true);
    expect(second.fetchRemoteSha).toHaveBeenCalledTimes(1);
  });

  it("허브가 아닌 화면(채팅방)은 1분 기준에서도 새로고침 안 함", async () => {
    const { d, reload } = deps({ state: { ...SAFE, pathname: "/community-messenger/rooms/abc" } });
    expect(await runWebVersionResumeCheck(10 * 60_000, d)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("하위 화면·파일 고르기 (재감사 2026-12-04)", () => {
  it("허브 주소라도 ? 뒤 값이 있으면(메신저 친구 고르기·설정) 안전하지 않음", () => {
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/community-messenger", search: "?section=pick" })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/community-messenger", search: "?section=settings" })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/community-messenger", search: "" })).toBe(true);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/community-messenger", search: "?" })).toBe(true);
  });

  it("채팅 목록 값(하단 탭 주소 section=chats&inbox=unread·친구·통화·보관함)은 안전", () => {
    for (const q of ["?section=chats&inbox=unread", "?section=friends", "?section=calls", "?section=archive", "?inbox=unread"]) {
      expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/community-messenger", search: q })).toBe(true);
    }
  });

  it("하위 화면·다른 값·다른 허브의 값은 안전하지 않음", () => {
    for (const q of ["?section=search", "?section=pick&mode=group", "?section=settings&settings=call", "?section=chats&room=1"]) {
      expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/community-messenger", search: q })).toBe(false);
    }
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/market", search: "?section=chats" })).toBe(false);
  });

  it("라운지 탭 주소(/market?location=all)·목록 거르기 값은 안전 (시험폰 16:59)", () => {
    for (const [p, q] of [
      ["/market", "?location=all"],
      ["/market", "?category=abc&sort=new"],
      ["/philife", "?category=golf"],
      ["/philife", "?nav=all&sort=latest"],
      ["/stores", "?tab=all"],
      ["/stores", "?sort=near"],
      ["/market", "?radius=5&priceMin=0&priceMax=100&filters%5Bbrand%5D=x"],
      ["/philife", "?mode=local&q=visa"],
      ["/community-messenger", "?tab=friends&from=home"],
    ] as const) {
      expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: p, search: q })).toBe(true);
    }
  });

  it("겹쳐 뜨는 화면 값(내정보 edit·마켓 locSheet)·홈의 값은 안전하지 않음", () => {
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/mypage", search: "?edit=profile" })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/mypage", search: "?tab=settings&section=region-language" })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/market", search: "?location=all&locSheet=1" })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/home", search: "?x=1" })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/community-messenger", search: "?section=chats&open=r1" })).toBe(false);
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, pathname: "/philife", search: "?filters%5Bx%5D=1" })).toBe(false);
  });

  it("파일 고르기 창이 열려 있으면 안전하지 않음", () => {
    expect(isSafeMomentForWebUpdateReload({ ...SAFE, fileChooserOpen: true })).toBe(false);
  });

  it("친구 고르기 화면에서 10분 뒤 복귀 + 새 배포 → 새로고침 안 함", async () => {
    const { d, reload } = deps({ state: { ...SAFE, pathname: "/community-messenger", search: "?section=pick" } });
    expect(await runWebVersionResumeCheck(10 * 60_000, d)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("버전 API", () => {
  it("현재 배포 SHA 7자리·캐시 금지·DB/인증 없음", async () => {
    const prev = process.env.VERCEL_GIT_COMMIT_SHA;
    process.env.VERCEL_GIT_COMMIT_SHA = "9a488885db4f546c7476c3a9b3cf32954d1b7f25";
    const res = GET();
    process.env.VERCEL_GIT_COMMIT_SHA = prev;
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual({ sha: "9a48888" });
    const src = readFileSync("app/api/app/web-version/route.ts", "utf8");
    expect(src).not.toMatch(/supabase|cookies\(|requireAuth/i);
  });

  it("회원 읽기 게이트 제외 (DB 조회 없음)", () => {
    expect(isMemberReadExemptPath("/api/app/web-version")).toBe(true);
  });
});

describe("연결 · 통화 코드 무변경", () => {
  it("AppBootProvider 에서 시작하고, 통화 판정은 readOwnLiveCall 읽기만 한다", () => {
    expect(readFileSync("components/app/AppBootProvider.tsx", "utf8")).toContain("startWebVersionResumeCheck();");
    const src = readFileSync("lib/startup/web-version-resume.client.ts", "utf8");
    expect(src).toContain('import { readOwnLiveCall } from "@/lib/call/own-live-call";');
    expect(src).not.toMatch(/setInterval|scheduleChunkReloadOnce/);
  });
});

describe("누른 탭을 먹지 않음 (설계 resume-network-recovery-2026-12-03 §5-2 D5)", () => {
  it("응답을 기다리는 동안 사용자가 화면을 눌렀으면 새로고침 없음", async () => {
    const { d, reload } = deps();
    const now = d.now();
    expect(await runWebVersionResumeCheck(LONG, { ...d, lastInputAt: () => now + 500 })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
  it("복귀 전(숨기기 전)에 누른 것은 상관없음 → 새로고침", async () => {
    const { d, reload } = deps();
    const now = d.now();
    expect(await runWebVersionResumeCheck(LONG, { ...d, lastInputAt: () => now - 60_000 })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it("진행 중인 화면 이동이 있으면 새로고침 없음", async () => {
    const { d, reload } = deps({ state: { ...SAFE, navigating: true } });
    expect(await runWebVersionResumeCheck(LONG, d)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe("새로고침 건너뛴 이유 기록 (재감사 10-4 6번 · E6)", () => {
  beforeEach(() => resetWebVersionResumeCheckForTests());
  const run = async (over: Parameters<typeof deps>[0]) => {
    const { d, reload } = deps(over);
    const noteSkip = vi.fn();
    const reloaded = await runWebVersionResumeCheck(LONG, { ...d, noteSkip });
    return { reloaded, reload, noteSkip };
  };

  it("확인 실패 → fetch_failed 와 숨김 시간", async () => {
    const r = await run({ remote: null });
    expect(r.reloaded).toBe(false);
    expect(r.noteSkip).toHaveBeenCalledWith("fetch_failed", LONG);
  });

  it("같은 배포면 기록 없음(새로고침할 것이 없음)", async () => {
    const r = await run({ remote: "aaaaaaa" });
    expect(r.noteSkip).not.toHaveBeenCalled();
  });

  it("새 배포인데 막힌 이유를 하나씩 남긴다", async () => {
    const cases: [SafeReloadInput, string][] = [
      [{ ...SAFE, visible: false }, "hidden"],
      [{ ...SAFE, liveCall: true }, "call"],
      [{ ...SAFE, editing: true }, "editing"],
      [{ ...SAFE, modalOpen: true }, "modal"],
      [{ ...SAFE, navigating: true }, "navigating"],
      [{ ...SAFE, fileChooserOpen: true }, "file_chooser"],
      [{ ...SAFE, pathname: "/community-messenger/rooms/abc" }, "not_hub"],
      [{ ...SAFE, pathname: "/community-messenger", search: "?section=pick" }, "query"],
    ];
    for (const [state, reason] of cases) {
      resetWebVersionResumeCheckForTests();
      const r = await run({ state });
      expect(r.reload).not.toHaveBeenCalled();
      expect(r.noteSkip).toHaveBeenCalledWith(reason, LONG);
    }
  });

  it("응답 기다리는 동안 누름 → interacted", async () => {
    const { d } = deps();
    const noteSkip = vi.fn();
    await runWebVersionResumeCheck(LONG, { ...d, noteSkip, lastInputAt: () => d.now() + 1 });
    expect(noteSkip).toHaveBeenCalledWith("interacted", LONG);
  });

  it("파일 고르기 창에서 돌아온 복귀 → file_chooser", async () => {
    const { d, reload } = deps();
    const noteSkip = vi.fn();
    await runWebVersionResumeCheck(LONG, { ...d, noteSkip }, { fileChooserAtReturn: true });
    expect(reload).not.toHaveBeenCalled();
    expect(noteSkip).toHaveBeenCalledWith("file_chooser", LONG);
  });

  it("안전하면 새로고침하고 건너뜀 기록 없음", async () => {
    const r = await run({});
    expect(r.reloaded).toBe(true);
    expect(r.noteSkip).not.toHaveBeenCalled();
  });
});

describe("건너뜀 기록 상한 — 1단계 독립 재감사 2", () => {
  it("같은 이유는 문서당 1번 · 모두 합쳐 2번까지", async () => {
    resetWebVersionResumeCheckForTests();
    const noteSkip = vi.fn();
    let t = 1_000_000_000;
    const base = deps({ state: { ...SAFE, pathname: "/chats/room" } }).d;
    for (let i = 0; i < 3; i++) {
      t += WEB_VERSION_CHECK_MIN_GAP_MS + 1;
      const now = t;
      await runWebVersionResumeCheck(LONG, { ...base, now: () => now, noteSkip });
    }
    expect(noteSkip).toHaveBeenCalledTimes(1);
    for (const remote of [null, null] as const) {
      t += WEB_VERSION_CHECK_MIN_GAP_MS + 1;
      const now = t;
      await runWebVersionResumeCheck(LONG, { ...base, now: () => now, noteSkip, fetchRemoteSha: async () => remote });
    }
    t += WEB_VERSION_CHECK_MIN_GAP_MS + 1;
    const now = t;
    await runWebVersionResumeCheck(LONG, { ...base, now: () => now, noteSkip, readState: () => ({ ...SAFE, editing: true }) });
    expect(noteSkip.mock.calls.map((c) => c[0])).toEqual(["not_hub", "fetch_failed"]);
  });
});

