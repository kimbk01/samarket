/**
 * 관리자 운영 알림 담당 탭 — 감사 SD1·SD3 + 재감사 1·2·3·5·8·A·C (docs/audit/admin-full-audit-2026-12-03.md §5-1, §11).
 * 가짜 Web Locks(비동기 steal)·BroadcastChannel(멈춤 흉내)·가짜 타이머로 탭 여러 개를 흉내 낸다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADMIN_OPS_LEADER_STALE_MS,
  ADMIN_OPS_SOUND_LOCK_NAME,
  createAdminOpsLeaderElection,
  shouldStealAdminOpsLeader,
  type AdminOpsLeaderEnv,
} from "@/lib/admin/sound/admin-ops-sound-leader";
import { SAMARKET_NOTIFICATION_SOUND_LEADER_SCOPE } from "@/lib/notifications/notification-sound-leader-scope";

type Holder = { release: () => void; reject: (e: unknown) => void };

/** 이름 하나짜리 배타 잠금 — 대기열·steal(비동기) 지원 */
function createFakeLocks() {
  let holder: Holder | null = null;
  const queue: Array<{ cb: () => Promise<void>; resolve: (v: unknown) => void; reject: (e: unknown) => void; signal?: AbortSignal }> = [];
  const grant = (item: (typeof queue)[number]) => {
    let settled = false;
    const h: Holder = {
      release: () => {
        if (settled) return;
        settled = true;
        holder = null;
        item.resolve(undefined);
        next();
      },
      reject: (e) => {
        if (settled) return;
        settled = true;
        item.reject(e);
      },
    };
    holder = h;
    void item.cb().then(() => h.release());
  };
  const next = () => {
    while (!holder && queue.length) {
      const item = queue.shift()!;
      if (item.signal?.aborted) continue;
      grant(item);
    }
  };
  return {
    request(name: string, options: { steal?: boolean; signal?: AbortSignal }, cb: (lock: unknown) => Promise<void>) {
      expect(name).toBe(ADMIN_OPS_SOUND_LOCK_NAME);
      return new Promise((resolve, reject) => {
        const item = { cb: () => cb({}), resolve, reject, signal: options.signal };
        options.signal?.addEventListener("abort", () => {
          const i = queue.indexOf(item);
          if (i >= 0) {
            queue.splice(i, 1);
            reject(new DOMException("aborted", "AbortError"));
          }
        });
        if (options.steal) {
          /**
           * 실제 Web Locks 는 브라우저 안 왕복 뒤에 내준다(마이크로태스크보다 늦음) — 그 사이 같은 탭의 다음 이벤트가 또 올 수 있다.
           * 더 나쁜 순서로 흉내: 새 요청 콜백이 먼저 돌고, 빼앗긴 요청의 거절은 그 뒤.
           */
          setTimeout(() => {
            const prev = holder;
            holder = null;
            grant(item);
            setTimeout(() => prev?.reject(new DOMException("stolen", "AbortError")), 1);
          }, 5);
          return;
        }
        queue.push(item);
        next();
      });
    },
  };
}

/** 같은 이름 채널끼리 주고받는 가짜 BroadcastChannel — frozen 이면 그 탭은 보내지도 받지도 않음(iPad 숨은 탭 멈춤) */
function createBus() {
  type Ch = { name: string; ls: Set<(ev: MessageEvent) => void>; owner: { frozen: boolean } };
  const chans = new Set<Ch>();
  return (owner: { frozen: boolean }) => (name: string) => {
    const me: Ch = { name, ls: new Set(), owner };
    chans.add(me);
    return {
      postMessage(data: unknown) {
        if (me.owner.frozen) return;
        for (const c of chans) if (c !== me && c.name === name && !c.owner.frozen) c.ls.forEach((l) => l({ data } as MessageEvent));
      },
      addEventListener: (_t: string, l: (ev: MessageEvent) => void) => me.ls.add(l),
      removeEventListener: (_t: string, l: (ev: MessageEvent) => void) => me.ls.delete(l),
      close: () => chans.delete(me),
    } as unknown as BroadcastChannel;
  };
}

function tab(locks: ReturnType<typeof createFakeLocks>, bus: ReturnType<typeof createBus>, id: string, visible: boolean) {
  const state = { visible, frozen: false, fire: () => {} };
  const env: AdminOpsLeaderEnv = {
    locks,
    createChannel: bus(state),
    isVisible: () => state.visible,
    addVisibilityListener: (cb) => {
      state.fire = cb;
      return () => {};
    },
    tabId: id,
    random: () => 0,
  };
  const election = createAdminOpsLeaderElection(env);
  const seen: boolean[] = [];
  election.subscribe((v) => seen.push(v));
  return {
    election,
    seen,
    show() {
      state.visible = true;
      state.fire();
    },
    hide() {
      state.visible = false;
      state.fire();
    },
    freeze() {
      state.frozen = true;
    },
  };
}

async function flush() {
  for (let i = 0; i < 10; i++) await vi.advanceTimersByTimeAsync(5);
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("admin ops sound leader", () => {
  it("SD3 — 회원 소리 담당과 다른 이름을 쓴다", () => {
    expect(ADMIN_OPS_SOUND_LOCK_NAME).not.toContain(SAMARKET_NOTIFICATION_SOUND_LEADER_SCOPE);
  });

  it("탭이 여러 개여도 담당은 정확히 1개", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    const b = tab(locks, bus, "b", false);
    const c = tab(locks, bus, "c", false);
    await flush();
    expect([a, b, c].filter((t) => t.election.isLeader())).toHaveLength(1);
    expect(a.election.isLeader()).toBe(true);
  });

  it("재감사 v2 §6-7 — 담당 탭이 숨으면 담당을 내려놓고 보이는 탭이 1초 안에 가져온다(예전 재감사 A 는 약 26초 공백)", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    const b = tab(locks, bus, "b", false);
    await flush();
    expect(a.election.isLeader()).toBe(true);
    a.hide();
    b.show();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(b.election.isLeader()).toBe(true);
    expect(a.election.isLeader()).toBe(false);
    /** 다시 돌아오면(b 숨고 a 보임) a 가 바로 가져온다 */
    b.hide();
    a.show();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(a.election.isLeader()).toBe(true);
    expect(b.election.isLeader()).toBe(false);
  });

  it("재감사 v2 §6-7 — 보이는 탭이 하나도 없으면 숨은 담당이 그대로 담당(담당 0개 없음 · 숨어도 소리)", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    const b = tab(locks, bus, "b", false);
    await flush();
    a.hide();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(a.election.isLeader()).toBe(true);
    expect(b.election.isLeader()).toBe(false);
  });

  it("재감사 v2 §6-6 — 새 담당의 「구독 끝」 소식이 다른 탭(옛 담당)에 간다", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    const b = tab(locks, bus, "b", false);
    await flush();
    const heardByA: number[] = [];
    const heardByB: number[] = [];
    a.election.subscribePeerSubscribed(() => heardByA.push(1));
    b.election.subscribePeerSubscribed(() => heardByB.push(1));
    b.election.notifySubscribed();
    expect(heardByA).toEqual([1]);
    expect(heardByB).toEqual([]);
  });

  it("SD1 — 담당 탭이 멈추면(iPad 숨은 탭) 보이는 탭이 20초 안에 가져온다", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    const b = tab(locks, bus, "b", false);
    await flush();
    a.hide();
    a.freeze();
    b.show();
    await vi.advanceTimersByTimeAsync(ADMIN_OPS_LEADER_STALE_MS + 6_000);
    await flush();
    expect(b.election.isLeader()).toBe(true);
    expect(a.election.isLeader()).toBe(false);
  });

  it("재감사 1 — 가져오기가 연달아 불려도(visibility·focus) 담당은 1개, 담당 표시와 잠금이 어긋나지 않는다", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    const b = tab(locks, bus, "b", false);
    await flush();
    a.freeze();
    await vi.advanceTimersByTimeAsync(ADMIN_OPS_LEADER_STALE_MS + 1_000);
    b.show();
    await vi.advanceTimersByTimeAsync(1);
    b.show();
    await flush();
    expect(b.election.isLeader()).toBe(true);
    expect(a.election.isLeader()).toBe(false);
    /** b 를 닫으면 a 가 이어받는다(b 가 잠금을 쥔 채 담당 아님으로 굳으면 a 는 영원히 대기) */
    b.election.stop();
    await flush();
    expect(a.election.isLeader()).toBe(true);
  });

  it("재감사 2 — 소리가 막힌 담당 탭은, 소리가 풀린 보이는 탭이 가져온다 (소식이 오면 그 자리에서 — 재감사 3)", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    const b = tab(locks, bus, "b", true);
    await flush();
    b.election.setSelfAudioReady(true);
    a.election.setSelfAudioReady(false);
    a.election.setSelfAudioReady(true);
    a.election.setSelfAudioReady(false);
    await flush();
    expect(b.election.isLeader()).toBe(true);
    expect(a.election.isLeader()).toBe(false);
    /** 둘 다 소리가 풀린 보이는 탭이면 다시 빼앗지 않는다 */
    a.election.setSelfAudioReady(true);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(b.election.isLeader()).toBe(true);
  });

  it("담당 탭을 닫으면 기다리던 탭이 이어받는다", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    const b = tab(locks, bus, "b", false);
    await flush();
    a.election.stop();
    await flush();
    expect(b.election.isLeader()).toBe(true);
  });

  it("재감사 5 — 첫 판정 전에는 「담당 아님」을 먼저 알리지 않는다", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    expect(a.seen).toEqual([true]);
    /** 담당 탭이 바로 답하지 못하는 경우(멈춤) — 잠금도 소식도 없으면 1.5초 뒤에야 「담당 아님」 */
    a.freeze();
    const b = tab(locks, bus, "b", false);
    await flush();
    expect(b.seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(b.seen).toEqual([false]);
  });

  it("재감사 8 — 담당이 양보하면 다른 탭이 이어받고, 양보한 탭은 30초 뒤 다시 줄을 선다", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    const b = tab(locks, bus, "b", false);
    await flush();
    a.election.yieldLeadership();
    await flush();
    expect(b.election.isLeader()).toBe(true);
    expect(a.election.isLeader()).toBe(false);
    await vi.advanceTimersByTimeAsync(31_000);
    b.election.stop();
    await flush();
    expect(a.election.isLeader()).toBe(true);
  });

  it("재감사 3차 1 — 탭 하나가 양보해도 30초 동안 스스로 다시 가져오지 않고, 그 뒤 다른 탭이 가져가면 담당은 1개", async () => {
    const locks = createFakeLocks();
    const bus = createBus();
    const a = tab(locks, bus, "a", true);
    await flush();
    a.election.yieldLeadership();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(a.election.isLeader()).toBe(false);
    await vi.advanceTimersByTimeAsync(25_000);
    await flush();
    expect(a.election.isLeader()).toBe(true);
    /** 다른 탭이 소리 막힌 담당을 가져가는 경우 — a 는 담당을 내려놓아야 한다(둘 다 담당이면 안 됨) */
    const b = tab(locks, bus, "b", true);
    await flush();
    a.election.setSelfAudioReady(false);
    b.election.setSelfAudioReady(true);
    await flush();
    await flush();
    expect([a, b].filter((t) => t.election.isLeader())).toHaveLength(1);
    expect(b.election.isLeader()).toBe(true);
  });

  it("재감사 v2 §6-10 — Web Locks 가 없어도 BroadcastChannel 로 담당은 정확히 1개(보이는 탭 우선), 담당 탭이 닫히면 다른 탭이 이어받는다", async () => {
    const bus = createBus();
    const mk = (id: string, visible: boolean) => {
      const state = { visible, frozen: false, fire: () => {} };
      const election = createAdminOpsLeaderElection({
        locks: null,
        createChannel: bus(state),
        isVisible: () => state.visible,
        addVisibilityListener: (cb) => {
          state.fire = cb;
          return () => {};
        },
        tabId: id,
      });
      return {
        election,
        show() {
          state.visible = true;
          state.fire();
        },
        hide() {
          state.visible = false;
          state.fire();
        },
      };
    };
    const a = mk("a", false);
    await vi.advanceTimersByTimeAsync(10);
    const b = mk("b", true);
    await vi.advanceTimersByTimeAsync(10);
    const c = mk("c", false);
    await vi.advanceTimersByTimeAsync(6_000);
    expect([a, b, c].filter((t) => t.election.isLeader()).map((t) => t.election === b.election)).toEqual([true]);
    b.election.stop();
    await vi.advanceTimersByTimeAsync(6_000);
    /** 보이는 탭이 없으면 먼저 연 탭 */
    expect([a, c].filter((t) => t.election.isLeader())).toHaveLength(1);
    expect(a.election.isLeader()).toBe(true);
    c.show();
    await vi.advanceTimersByTimeAsync(10);
    expect(c.election.isLeader()).toBe(true);
    expect(a.election.isLeader()).toBe(false);
    a.election.stop();
    c.election.stop();
  });

  it("Web Locks 가 없으면 이 탭이 담당", () => {
    const election = createAdminOpsLeaderElection({
      locks: null,
      createChannel: () => null,
      isVisible: () => true,
      addVisibilityListener: () => () => {},
      tabId: "solo",
    });
    expect(election.isLeader()).toBe(true);
    election.stop();
  });

  it("가져오기 판정", () => {
    expect(shouldStealAdminOpsLeader({ selfVisible: true, selfIsLeader: false, leaderStale: true })).toBe(true);
    expect(shouldStealAdminOpsLeader({ selfVisible: true, selfIsLeader: false, leaderStale: false })).toBe(false);
    expect(shouldStealAdminOpsLeader({ selfVisible: false, selfIsLeader: false, leaderStale: true })).toBe(false);
    expect(shouldStealAdminOpsLeader({ selfVisible: true, selfIsLeader: true, leaderStale: true })).toBe(false);
    expect(
      shouldStealAdminOpsLeader({ selfVisible: true, selfIsLeader: false, leaderStale: false, leaderAudioReady: false, selfAudioReady: true })
    ).toBe(true);
    expect(
      shouldStealAdminOpsLeader({ selfVisible: true, selfIsLeader: false, leaderStale: false, leaderAudioReady: false, selfAudioReady: false })
    ).toBe(false);
    /** §6-7 — 담당이 숨었다고 알렸으면 보이는 탭이 가져온다 */
    expect(shouldStealAdminOpsLeader({ selfVisible: true, selfIsLeader: false, leaderStale: false, leaderVisible: false })).toBe(true);
    expect(shouldStealAdminOpsLeader({ selfVisible: false, selfIsLeader: false, leaderStale: false, leaderVisible: false })).toBe(false);
  });
});
