/**
 * 하단 탭 컨트롤러 동작 시험 — 계약 v2 (Owner 2026-11-15). 문자열이 아니라 상태 전이를 잠근다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetBottomNavControllerForTest,
  BOTTOM_NAV_SETTLE_WATCHDOG_MS,
  beginBottomNavShowing,
  checkBottomNavWatchdog,
  failBottomNavShowing,
  getBottomNavControllerState,
  isBottomNavShowing,
  isBottomNavTargetReached,
  parseBottomNavTarget,
  settleBottomNavForLocation,
  subscribeBottomNavController,
} from "@/lib/main-menu/bottom-nav-controller";
import { createAppResumeCoordinator } from "@/lib/app-resume/app-resume-coordinator";

let navigated: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-15T04:00:00Z"));
  navigated = [];
  __resetBottomNavControllerForTest({ documentNavigate: (h) => navigated.push(h) });
});
afterEach(() => {
  __resetBottomNavControllerForTest();
  vi.useRealTimers();
});

describe("목표 주소", () => {
  it("경로·검색 정규화", () => {
    expect(parseBottomNavTarget("/community-messenger/?section=chats&inbox=unread")).toEqual({
      href: "/community-messenger?section=chats&inbox=unread",
      path: "/community-messenger",
      search: "section=chats&inbox=unread",
    });
    expect(isBottomNavTargetReached({ path: "/mypage" }, "/mypage/")).toBe(true);
    expect(isBottomNavTargetReached({ path: "/mypage" }, "/mypage/settings")).toBe(false);
  });
});

describe("손 뗀 순간 → showing → 경로 확정 → idle", () => {
  it("누른 탭 하나만 showing, 경로 도착 때 끝", () => {
    const seen: string[] = [];
    const off = subscribeBottomNavController(() => seen.push(getBottomNavControllerState().phase));
    beginBottomNavShowing({ tabId: "community", href: "/philife" });
    const st = getBottomNavControllerState();
    expect(st.phase).toBe("showing");
    if (st.phase === "showing") expect(st.tabId).toBe("community");
    settleBottomNavForLocation("/stores");
    expect(isBottomNavShowing()).toBe(true);
    settleBottomNavForLocation("/philife");
    expect(isBottomNavShowing()).toBe(false);
    expect(seen).toEqual(["showing", "idle"]);
    off();
  });

  it("연타 = 마지막 탭이 이긴다", () => {
    beginBottomNavShowing({ tabId: "community", href: "/philife" });
    beginBottomNavShowing({ tabId: "my", href: "/mypage" });
    const st = getBottomNavControllerState();
    expect(st.phase === "showing" && st.tabId).toBe("my");
    settleBottomNavForLocation("/philife");
    expect(isBottomNavShowing()).toBe(true);
    settleBottomNavForLocation("/mypage");
    expect(isBottomNavShowing()).toBe(false);
  });

  it("거부 = 원래 탭으로(idle). 다른 이동 id 의 거부는 무시", () => {
    const first = beginBottomNavShowing({ tabId: "community", href: "/philife" });
    const second = beginBottomNavShowing({ tabId: "my", href: "/mypage" });
    failBottomNavShowing(first ?? undefined);
    expect(isBottomNavShowing()).toBe(true);
    failBottomNavShowing(second ?? undefined);
    expect(isBottomNavShowing()).toBe(false);
  });
});

describe("멈춤 감시 — 8초 안에 확정 안 되면 문서 이동 1회", () => {
  it("시간 초과 → location.replace(목표)", () => {
    beginBottomNavShowing({ tabId: "my", href: "/mypage" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS - 1);
    expect(navigated).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(navigated).toEqual(["/mypage"]);
    expect(isBottomNavShowing()).toBe(false);
  });

  it("제때 확정되면 문서 이동 없음", () => {
    beginBottomNavShowing({ tabId: "my", href: "/mypage" });
    settleBottomNavForLocation("/mypage");
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS * 2);
    expect(navigated).toEqual([]);
  });

  it("기기 잠자기(타이머 멈춤) 뒤 복귀 판정 — 시계 기준으로 바로 전환", () => {
    beginBottomNavShowing({ tabId: "my", href: "/mypage" });
    /** 타이머는 돌지 않고 시계만 흐른 상황(백그라운드 WebView) */
    vi.setSystemTime(Date.now() + BOTTOM_NAV_SETTLE_WATCHDOG_MS + 5_000);
    checkBottomNavWatchdog();
    expect(navigated).toEqual(["/mypage"]);
  });

  it("아직 시간이 남았으면 복귀 판정은 감시만 다시 건다", () => {
    beginBottomNavShowing({ tabId: "my", href: "/mypage" });
    vi.setSystemTime(Date.now() + 1_000);
    checkBottomNavWatchdog();
    expect(navigated).toEqual([]);
    expect(isBottomNavShowing()).toBe(true);
  });
});

describe("복귀 조정자 ui 레인 — 보이는 즉시 동기 실행", () => {
  it("인증 판정·온라인 대기 없이 noteVisible 안에서 실행, auth 작업보다 먼저", async () => {
    const order: string[] = [];
    let resolveSession: (v: "fresh") => void = () => {};
    const c = createAppResumeCoordinator(
      {
        now: () => Date.now(),
        resolveSession: () => new Promise((r) => (resolveSession = r)),
        waitForIdle: () => Promise.resolve(),
        isOnline: () => false,
        waitForOnline: () => new Promise(() => {}),
        hasOwnLiveCall: () => false,
      },
      { visible: false }
    );
    c.register({ id: "ui", lane: "ui", auth: "none", run: () => void order.push("ui") });
    c.register({ id: "auth", lane: "auth", auth: "required", run: () => void order.push("auth") });
    c.noteVisible("visibilitychange");
    expect(order).toEqual(["ui"]);
    resolveSession("fresh");
    await Promise.resolve();
    expect(order).toEqual(["ui"]);
  });
});

describe("최종 점검 (2026-11-15) — 멈춤·누수 방지", () => {
  it("목표 경로가 지금 경로와 같으면(쿼리만 다른 이동) 시작하지 않는다 — 8초 뒤 문서 이동 방지", () => {
    expect(
      beginBottomNavShowing({ tabId: "orders", href: "/stores/owner/orders?tab=new", fromPath: "/stores/owner/orders/" })
    ).toBeNull();
    expect(isBottomNavShowing()).toBe(false);
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS * 2);
    expect(navigated).toEqual([]);
  });

  it("이동 중 다른 경로로 가면(뒤로가기·다른 이동·리다이렉트) 그 이동이 이긴다 — 뼈대 잔존·감시 문서 이동 없음", () => {
    beginBottomNavShowing({ tabId: "community", href: "/philife", fromPath: "/philife/post/1" });
    settleBottomNavForLocation("/philife/post/1");
    expect(isBottomNavShowing()).toBe(true);
    settleBottomNavForLocation("/home");
    expect(isBottomNavShowing()).toBe(false);
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS * 2);
    expect(navigated).toEqual([]);
  });
});

describe("방치 후 멈춤 S3 (2026-11-22) — 연타해도 첫 누름부터 센다", () => {
  it("같은 탭 연타는 첫 누름부터 센다 — 8초 뒤 문서 이동 1회", () => {
    beginBottomNavShowing({ tabId: "t0", href: "/philife", fromPath: "/market" });
    vi.advanceTimersByTime(3_000);
    beginBottomNavShowing({ tabId: "t0", href: "/philife", fromPath: "/market" });
    vi.advanceTimersByTime(3_000);
    beginBottomNavShowing({ tabId: "t0", href: "/philife", fromPath: "/market" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS - 6_000 - 1);
    expect(navigated).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(navigated).toEqual(["/philife"]);
    expect(isBottomNavShowing()).toBe(false);
  });

  it("다른 탭을 누르면 그 순간부터 다시 센다 — 묶음당 1번까지(설계 app-resume-nav-flicker 1-2), 마지막에 누른 탭으로", () => {
    beginBottomNavShowing({ tabId: "t0", href: "/philife", fromPath: "/market" });
    vi.advanceTimersByTime(3_000);
    beginBottomNavShowing({ tabId: "t1", href: "/stores", fromPath: "/market" }); // 다시 셈(1번째) → 3초 기준
    vi.advanceTimersByTime(3_000);
    beginBottomNavShowing({ tabId: "t2", href: "/mypage", fromPath: "/market" }); // 상한 — 3초 기준 유지
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS - 3_000 - 1);
    expect(navigated).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(navigated).toEqual(["/mypage"]);
    expect(isBottomNavShowing()).toBe(false);
  });

  it("감사 재현: 5초 간격 12회(60초) 연타 — 다시 세기 상한 1번이라 문서 이동이 일어난다(F2 유지)", () => {
    const tabs = ["/philife", "/stores", "/community-messenger", "/mypage"];
    for (let i = 0; i < 12; i += 1) {
      beginBottomNavShowing({ tabId: `t${i}`, href: tabs[i % 4], fromPath: "/market" });
      vi.advanceTimersByTime(5_000);
    }
    /** 0초 /philife → 5초 /stores(다시 셈) → 10초 /community-messenger(유지) → 13초 만료 */
    expect(navigated[0]).toBe("/community-messenger");
    expect(navigated.length).toBeGreaterThanOrEqual(1);
  });

  it("경로가 바뀐 뒤 누른 것은 새 이동 — 새로 센다", () => {
    beginBottomNavShowing({ tabId: "a", href: "/philife", fromPath: "/market" });
    vi.advanceTimersByTime(6_000);
    settleBottomNavForLocation("/philife");
    beginBottomNavShowing({ tabId: "b", href: "/stores", fromPath: "/philife" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS - 1);
    expect(navigated).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(navigated).toEqual(["/stores"]);
  });

  it("진행 중인 이동 요청이 있으면 그 요청을 중단(Next 문서 이동 1회)하고 직접 문서 이동하지 않는다 · 계측 1건", () => {
    const reports: { waitedMs: number; path: string; result: string }[] = [];
    let expired = 0;
    __resetBottomNavControllerForTest({
      documentNavigate: (h) => navigated.push(h),
      expireInflightNavigation: () => {
        expired += 1;
        return true;
      },
      reportWatchdog: (r) => reports.push(r),
    });
    beginBottomNavShowing({ tabId: "my", href: "/mypage", fromPath: "/market" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
    expect(expired).toBe(1);
    expect(navigated).toEqual([]);
    expect(reports).toEqual([
      expect.objectContaining({ waitedMs: BOTTOM_NAV_SETTLE_WATCHDOG_MS, path: "/mypage", result: "rsc_aborted", waitedOn: "navigation" }),
    ]);
  });

  it("진행 중인 이동 요청이 없으면 직접 문서 이동하고 계측에 doc_nav 를 남긴다 (문서 이동보다 계측이 먼저)", () => {
    const order: string[] = [];
    const reports: { waitedMs: number; path: string; result: string }[] = [];
    __resetBottomNavControllerForTest({
      documentNavigate: (h) => {
        order.push("navigate");
        navigated.push(h);
      },
      expireInflightNavigation: () => false,
      reportWatchdog: (r) => {
        order.push("report");
        reports.push(r);
      },
    });
    beginBottomNavShowing({ tabId: "my", href: "/mypage", fromPath: "/market" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
    expect(navigated).toEqual(["/mypage"]);
    expect(reports).toEqual([
      expect.objectContaining({ waitedMs: BOTTOM_NAV_SETTLE_WATCHDOG_MS, path: "/mypage", result: "doc_nav", waitedOn: "after_head" }),
    ]);
    expect(order).toEqual(["report", "navigate"]);
  });
});

/** 설계 app-entry-reaudit-2026-12-04 설계 1 — 인터넷 없음이면 문서 이동하지 않는다(고치기 전: 8초 뒤 location.replace → 네이티브 오류 화면) */
describe("인터넷 없음 — 감시가 문서 이동하지 않고 기다림", () => {
  it("기다리는 동안 문서 이동 0 · 연결 돌아온 뒤 8초 지나면 지금처럼 1회", () => {
    let waiting = true;
    __resetBottomNavControllerForTest({
      documentNavigate: (h) => navigated.push(h),
      isWaitingForConnectivity: () => waiting,
    });
    beginBottomNavShowing({ tabId: "home", href: "/home" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS * 4);
    expect(navigated).toEqual([]);
    expect(isBottomNavShowing()).toBe(true);
    waiting = false;
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS);
    expect(navigated).toEqual(["/home"]);
  });

  it("기다리는 중 경로가 목표로 확정되면 문서 이동 없음", () => {
    __resetBottomNavControllerForTest({
      documentNavigate: (h) => navigated.push(h),
      isWaitingForConnectivity: () => true,
    });
    beginBottomNavShowing({ tabId: "home", href: "/home" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS * 2);
    settleBottomNavForLocation("/home");
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS * 2);
    expect(navigated).toEqual([]);
    expect(isBottomNavShowing()).toBe(false);
  });

  it("보류된 이동을 다시 보낸 순간부터 다시 8초 — 독립 재감사 3", () => {
    let waiting = true;
    let onRetry: (() => void) | null = null;
    __resetBottomNavControllerForTest({
      documentNavigate: (h) => navigated.push(h),
      isWaitingForConnectivity: () => waiting,
      subscribeHeldRetry: (l) => {
        onRetry = l;
        return () => {};
      },
    });
    beginBottomNavShowing({ tabId: "home", href: "/home" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS + 7_000);
    expect(onRetry).not.toBeNull();
    waiting = false;
    onRetry!();
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS - 1);
    expect(navigated).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(navigated).toEqual(["/home"]);
  });

  it("E1(재감사 10-4 3번): 연결이 8초 안에 돌아와 다시 보내도 처음 누른 시각 기준으로 끊지 않는다", () => {
    let waiting = true;
    let onRetry: (() => void) | null = null;
    __resetBottomNavControllerForTest({
      documentNavigate: (h) => navigated.push(h),
      isWaitingForConnectivity: () => waiting,
      subscribeHeldRetry: (l) => {
        onRetry = l;
        return () => {};
      },
    });
    beginBottomNavShowing({ tabId: "home", href: "/home" });
    // 이동 시작 때 이미 구독(고치기 전: 첫 감시 판정 = 8초 뒤에야 구독 → 4초 복귀를 놓쳐 8초에 끊음)
    expect(onRetry).not.toBeNull();
    vi.advanceTimersByTime(4_000);
    waiting = false;
    onRetry!();
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS - 1);
    expect(navigated).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(navigated).toEqual(["/home"]);
  });

  it("기다림 60초 상한: 판정이 계속 「인터넷 없음」(네이티브 값 굳음)이어도 브라우저가 연결됨이면 빠져나간다 — 1단계 독립 재감사 1", () => {
    __resetBottomNavControllerForTest({
      documentNavigate: (h) => navigated.push(h),
      isWaitingForConnectivity: () => true,
      browserOffline: () => false,
    });
    beginBottomNavShowing({ tabId: "home", href: "/home" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS + 50_000);
    expect(navigated).toEqual([]);
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS * 2);
    expect(navigated).toEqual(["/home"]);
  });

  it("기다림 60초 상한: 브라우저도 「인터넷 없음」이면 계속 기다린다", () => {
    __resetBottomNavControllerForTest({
      documentNavigate: (h) => navigated.push(h),
      isWaitingForConnectivity: () => true,
      browserOffline: () => true,
    });
    beginBottomNavShowing({ tabId: "home", href: "/home" });
    vi.advanceTimersByTime(BOTTOM_NAV_SETTLE_WATCHDOG_MS * 20);
    expect(navigated).toEqual([]);
    expect(isBottomNavShowing()).toBe(true);
  });
});
