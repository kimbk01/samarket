// @vitest-environment jsdom
/**
 * 재감사 v2 §5-1·§6-1~§6-9 — 실제 AdminStorePointPendingProvider 를 마운트해 재현 (docs/audit/admin-reaudit-fix-design-2026-12-04.md).
 * supabase 채널·담당 선출·소리 재생·탭 사이 채널만 가짜로 바꾸고 Provider 본문은 그대로 쓴다.
 * (원본 재현: 재감사 증거 proof/area6/tests/provider-sound.test.tsx · verify3/prod/bell-follower.test.tsx)
 */
import "@/lib/i18n/admin-catalog";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const leaderState = vi.hoisted(() => ({
  value: true as boolean,
  ls: new Set<(v: boolean) => void>(),
  peerSubscribed: new Set<() => void>(),
  notified: 0,
}));
vi.mock("@/lib/admin/sound/admin-ops-sound-leader", () => ({
  subscribeAdminOpsLeader: (l: (v: boolean) => void) => {
    leaderState.ls.add(l);
    l(leaderState.value);
    return () => leaderState.ls.delete(l);
  },
  isAdminOpsLeaderNow: () => leaderState.value,
  yieldAdminOpsLeader: () => undefined,
  notifyAdminOpsLeaderSubscribed: () => {
    leaderState.notified += 1;
  },
  subscribeAdminOpsLeaderPeerSubscribed: (l: () => void) => {
    leaderState.peerSubscribed.add(l);
    return () => leaderState.peerSubscribed.delete(l);
  },
}));
const meState = vi.hoisted(() => ({ permissions: ["reports", "business", "point", "support"] as string[] }));
const prefState = vi.hoisted(() => ({ row: null as null | { sound_enabled: boolean } }));
vi.mock("@/lib/notifications/fetch-admin-notification-preferences-client", () => ({
  ADMIN_OPS_SOUND_PREFERENCE_CHANGED: "samarket:admin-ops-sound-preference-changed",
  fetchAdminNotificationPreferencesRow: async () => prefState.row,
  invalidateAdminNotificationPreferencesFlight: () => undefined,
}));
const authGate = vi.hoisted(() => ({ hold: null as null | Promise<boolean> }));
vi.mock("@/lib/supabase/wait-for-realtime-auth", () => ({
  waitForSupabaseRealtimeAuth: async () => (authGate.hold ? authGate.hold : true),
  syncSupabaseRealtimeAuthFromSession: async () => true,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/admin",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/components/i18n/AppLanguageProvider", () => ({
  useI18n: () => ({ t: (k: string) => k, safeT: (k: string) => k, tt: (k: string) => k, language: "ko" }),
}));
vi.mock("@/lib/auth/get-current-user", () => ({ getCurrentUser: () => ({ id: "admin-1" }) }));
vi.mock("@/lib/admin-auth/admin-me-context", () => ({
  ADMIN_ME_SNAPSHOT_READY_EVENT: "dibay:admin-me-snapshot-ready",
  peekAdminMeSnapshot: () => null,
  fetchAdminMeSnapshot: async () => ({
    userId: "admin-1",
    role: "admin",
    uiRole: "admin",
    adminTier: null,
    permissions: meState.permissions,
    loginId: "a",
    displayName: "A",
  }),
}));
/** 종 응답 — 칸별 대기 수(시험이 바꿈) · 서버 시각 */
const bell = vi.hoisted(() => ({
  urls: [] as string[],
  counts: {} as Record<string, number>,
  serverSkewMs: 0,
}));
vi.mock("@/lib/admin/admin-fetch-client", () => ({
  adminFetch: async (url: string) => {
    bell.urls.push(String(url));
    const categories = Object.entries(bell.counts).map(([key, count]) => ({ key, count, status: "ok" }));
    const observed_at = new Date(Date.now() + bell.serverSkewMs).toISOString();
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, total: 0, categories, by_category: {}, observed_at }),
    } as unknown as Response;
  },
  clearAllAdminFetchCache: () => undefined,
  invalidateAdminFetchCache: () => undefined,
}));
type Binding = { ref: object; table: string; event: string; filter?: string; handler: (p: unknown) => void };
const rt = vi.hoisted(() => ({
  bindings: [] as Binding[],
  subscribeCbs: [] as Array<(s: string) => void>,
  channels: 0,
  removed: 0,
  rows: {} as Record<string, Record<string, unknown>[]>,
  queries: [] as string[],
}));
vi.mock("@/lib/supabase/client", () => {
  const makeChannel = () => {
    rt.channels += 1;
    const ch: Record<string, unknown> = {};
    ch.on = (_k: unknown, f: { table?: string; event?: string; filter?: string }, h: (p: unknown) => void) => {
      rt.bindings.push({ ref: ch, table: String(f.table), event: String(f.event), filter: f.filter, handler: h });
      return ch;
    };
    ch.subscribe = (cb: (s: string) => void) => {
      rt.subscribeCbs.push(cb);
      return ch;
    };
    return ch;
  };
  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    for (const k of ["select", "eq", "in", "order", "gt"]) q[k] = () => q;
    q.limit = async () => {
      rt.queries.push(table);
      return { data: rt.rows[table] ?? [], error: null };
    };
    q.maybeSingle = async () => ({ data: null, error: null });
    return q;
  };
  return {
    getSupabaseClient: () => ({
      channel: () => makeChannel(),
      from,
      removeChannel: async (ch: object) => {
        rt.removed += 1;
        for (let i = rt.bindings.length - 1; i >= 0; i--) if (rt.bindings[i].ref === ch) rt.bindings.splice(i, 1);
      },
    }),
  };
});
/** 탭 사이 채널 — 중계·종 결과 나눠 주기를 이 시험이 대신 보낸다/받는다 */
const relayBus = vi.hoisted(() => ({ ls: new Set<(m: unknown) => void>(), posts: [] as Array<{ key: string; senderLeader: boolean }> }));
vi.mock("@/lib/admin/sound/admin-ops-realtime-relay", async (orig) => {
  const m = (await orig()) as Record<string, unknown>;
  return {
    ...m,
    openAdminOpsRelay: () => ({
      post: (key: string, _payload: unknown, senderLeader: boolean) => relayBus.posts.push({ key, senderLeader }),
      listen: (fn: (m: unknown) => void) => {
        relayBus.ls.add(fn);
        return () => relayBus.ls.delete(fn);
      },
      close: () => undefined,
    }),
  };
});
const shareBus = vi.hoisted(() => ({ ls: new Set<(m: unknown) => void>(), posts: [] as unknown[] }));
vi.mock("@/lib/admin/sound/admin-cross-tab-result-share", async (orig) => {
  const m = (await orig()) as Record<string, unknown>;
  return {
    ...m,
    openAdminCrossTabResultShare: () => ({
      post: (key: string, payload: unknown, startedAt: number) => shareBus.posts.push({ key, payload, startedAt }),
      listen: (fn: (m: unknown) => void) => {
        shareBus.ls.add(fn);
        return () => shareBus.ls.delete(fn);
      },
      close: () => undefined,
    }),
  };
});
vi.mock("@/lib/community-messenger/realtime/private-broadcast-client", () => ({ messengerPrivateBroadcastChannelOptions: () => ({}) }));
const toasts = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock("@/components/admin/ui/AdminToastHost", async (orig) => {
  const m = (await orig()) as Record<string, unknown>;
  return {
    ...m,
    useAdminToast: () => ({
      info: (label: string) => toasts.list.push(label),
      success: () => undefined,
      error: () => undefined,
      warning: () => undefined,
    }),
  };
});

import { AdminStorePointPendingProvider } from "@/components/admin/store-points/AdminStorePointPendingProvider";
import { __resetAdminOpsSoundRuntimeForTests } from "@/lib/admin/sound/admin-ops-sound-runtime";
import { __resetSharedOpsStatusTrackerForTests } from "@/lib/admin/sound/admin-ops-realtime-relay";
import { ADMIN_OPS_SOUND_PREFERENCE_REV_KEY } from "@/lib/admin/sound/admin-ops-sound-preference-sync";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
let host: HTMLDivElement | null = null;
let played: string[] = [];
let visible = true;

async function flush(n = 12) {
  await act(async () => {
    for (let i = 0; i < n; i++) await Promise.resolve();
  });
}
async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await flush();
}
async function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <AdminStorePointPendingProvider>
        <div />
      </AdminStorePointPendingProvider>
    );
  });
  await flush();
  await tick(50);
}
function emit(table: string, event: "INSERT" | "UPDATE", row: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const b = rt.bindings.filter((x) => x.table === table && (x.event === event || x.event === "*"));
  expect(b.length).toBeGreaterThan(0);
  for (const x of b) x.handler({ eventType: event, new: row, old: { id: row.id }, ...extra });
}
function relayIn(key: string, payload: unknown, senderLeader: boolean) {
  for (const l of [...relayBus.ls]) l({ v: 1, key, payload, senderLeader });
}
async function setLeader(v: boolean) {
  leaderState.value = v;
  await act(async () => {
    for (const l of [...leaderState.ls]) l(v);
  });
  await flush();
  await tick(50);
}
const freshCalls = () => bell.urls.filter((u) => u.includes("fresh=1")).length;
const subscribe = (status: string) => {
  const cb = rt.subscribeCbs[rt.subscribeCbs.length - 1];
  return act(async () => {
    cb(status);
  });
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
  rt.bindings.length = 0;
  rt.subscribeCbs.length = 0;
  rt.channels = 0;
  rt.removed = 0;
  rt.rows = {};
  rt.queries.length = 0;
  bell.urls.length = 0;
  bell.counts = { store_applications: 0, reports: 0, trade_user_reports: 0, community_reports: 0 };
  bell.serverSkewMs = 0;
  relayBus.ls.clear();
  relayBus.posts.length = 0;
  shareBus.ls.clear();
  shareBus.posts.length = 0;
  toasts.list.length = 0;
  leaderState.value = true;
  leaderState.ls.clear();
  leaderState.peerSubscribed.clear();
  leaderState.notified = 0;
  meState.permissions = ["reports", "business", "point", "support"];
  prefState.row = null;
  authGate.hold = null;
  played = [];
  visible = true;
  __resetAdminOpsSoundRuntimeForTests({ play: (k) => void played.push(k) });
  __resetSharedOpsStatusTrackerForTests();
  localStorage.clear();
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (visible ? "visible" : "hidden") });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
});

describe("§5-1 — 실시간 신호 1번 = 종 새로 읽기 1번(탭 N개)", () => {
  it("담당 탭: 직접 받은 신호로 새로 읽기 1번 + 결과를 다른 탭에 나눠 준다", async () => {
    await mount();
    await tick(1000);
    const before = freshCalls();
    const sharesBefore = shareBus.posts.length;
    emit("point_charge_requests", "UPDATE", { id: "P1", status: "approved" });
    await tick(6000);
    expect(freshCalls() - before).toBe(1);
    expect(shareBus.posts.length - sharesBefore).toBe(1);
  });

  it("담당 아닌 탭(숨은 탭 포함): 중계 신호로 새로 읽지 않고, 나눠 받은 결과를 반영한다", async () => {
    leaderState.value = false;
    visible = false;
    await mount();
    await tick(1000);
    const before = freshCalls();
    relayIn("point_charge_requests:*", { eventType: "INSERT", new: { id: "PX", requested_at: new Date().toISOString() } }, true);
    await tick(6000);
    expect(freshCalls() - before).toBe(0);
  });
});

describe("§6-1·§6-2 — 다시 대기 소리", () => {
  it("탭을 열기 전에 처리된 매장이 다시 대기(재신청)로 오면 — 종 숫자가 늘었으니 울린다", async () => {
    bell.counts.store_applications = 0;
    await mount();
    await tick(1000);
    bell.counts.store_applications = 1;
    emit("stores", "UPDATE", { id: "S-old", approval_status: "pending", updated_at: "2026-12-04T10:00:00Z" });
    await tick(6000);
    expect(played).toHaveLength(1);
  });

  it("원래 대기였던 행의 다른 칸 수정(숫자 그대로)은 울리지 않는다", async () => {
    bell.counts.store_applications = 1;
    await mount();
    await tick(1000);
    emit("stores", "UPDATE", { id: "S-pend", approval_status: "pending", updated_at: "2026-12-04T10:00:01Z" });
    await tick(6000);
    expect(played).toHaveLength(0);
  });

  it("담당 교대로 구독이 다시 붙어도 두 번째 다시 대기가 울린다(기억·순번 유지)", async () => {
    await mount();
    emit("reports", "UPDATE", { id: "R1", status: "resolved" });
    emit("reports", "UPDATE", { id: "R1", status: "pending" });
    await flush();
    expect(played).toHaveLength(1);
    await setLeader(false);
    await setLeader(true);
    await tick(20_000);
    emit("reports", "UPDATE", { id: "R1", status: "resolved" });
    emit("reports", "UPDATE", { id: "R1", status: "pending" });
    await flush();
    expect(played).toHaveLength(2);
  });
});

describe("§6-3 — 다른 탭에서 「업무 알림 소리」를 끄면 담당 탭도 따른다", () => {
  it("storage 신호로 다시 읽고 울리지 않는다", async () => {
    prefState.row = { sound_enabled: true };
    await mount();
    prefState.row = { sound_enabled: false };
    window.dispatchEvent(new StorageEvent("storage", { key: ADMIN_OPS_SOUND_PREFERENCE_REV_KEY, newValue: "rev-2" }));
    await flush();
    emit("point_charge_requests", "INSERT", { id: "P1", requested_at: new Date().toISOString() });
    await flush();
    expect(played).toHaveLength(0);
  });
});

describe("§6-4 — 권한 없는 분류는 소리·안내 없음", () => {
  it("광고 권한만 있는 관리자: 거래 신고·매장 포인트 충전 소리·안내 0, 배달 경고는 울림", async () => {
    meState.permissions = ["ads"];
    await mount();
    emit("reports", "INSERT", { id: "R-perm", status: "pending", target_type: "product", created_at: new Date().toISOString() });
    emit("store_point_charge_requests", "INSERT", { id: "S-perm", requested_at: new Date().toISOString() });
    await flush();
    expect(played).toHaveLength(0);
    expect(toasts.list).toHaveLength(0);
    emit("delivery_operation_alert_events", "INSERT", { id: "D1" });
    await flush();
    expect(played).toHaveLength(1);
  });
});

describe("§6-5 — 재연결", () => {
  it("끊겼다 다시 붙으면 숫자를 1번 다시 읽고, 끊긴 사이 새로 생긴 행만 울린다", async () => {
    await mount();
    await subscribe("SUBSCRIBED");
    await tick(6000);
    const before = freshCalls();
    await subscribe("CHANNEL_ERROR");
    rt.rows.point_charge_requests = [{ id: "P-gap", requested_at: new Date().toISOString() }];
    await subscribe("SUBSCRIBED");
    await tick(6000);
    expect(freshCalls() - before).toBe(1);
    expect(rt.queries).toContain("point_charge_requests");
    expect(played).toHaveLength(1);
    /** 같은 행이 실시간으로 늦게 와도 다시 울리지 않는다 */
    emit("point_charge_requests", "INSERT", { id: "P-gap", requested_at: new Date().toISOString() });
    await tick(3000);
    expect(played).toHaveLength(1);
  });
});

describe("§6-6 — 담당 교대 빈틈", () => {
  it("담당을 내준 탭은 새 담당의 「구독 끝」까지 채널을 유지하고 받은 신호를 넘긴다", async () => {
    await mount();
    await subscribe("SUBSCRIBED");
    expect(leaderState.notified).toBe(1);
    const removedBefore = rt.removed;
    await setLeader(false);
    expect(rt.removed - removedBefore).toBe(0);
    const postsBefore = relayBus.posts.length;
    emit("point_charge_requests", "INSERT", { id: "P-handoff", requested_at: new Date().toISOString() });
    expect(relayBus.posts.slice(postsBefore)).toEqual([{ key: "point_charge_requests:*", senderLeader: false }]);
    await act(async () => {
      for (const l of [...leaderState.peerSubscribed]) l();
    });
    expect(rt.removed - removedBefore).toBe(1);
  });

  it("새 담당은 인증을 기다리는 동안 옛 담당이 넘긴 신호를 모아 두었다가 소리를 낸다", async () => {
    leaderState.value = false;
    await mount();
    let release!: (v: boolean) => void;
    authGate.hold = new Promise<boolean>((r) => {
      release = r;
    });
    await setLeader(true);
    relayIn("point_charge_requests:*", { eventType: "INSERT", new: { id: "P-gap2", requested_at: new Date().toISOString() } }, false);
    release(true);
    authGate.hold = null;
    await tick(10);
    expect(played).toHaveLength(1);
  });
});

describe("§6-8 — PC 시계가 빨라도 새 건이 울린다", () => {
  it("서버 시각이 PC 보다 30초 늦어도, 틀이 열린 뒤 만든 행은 울린다", async () => {
    bell.serverSkewMs = -30_000;
    await mount();
    await tick(1000);
    emit("point_charge_requests", "INSERT", { id: "P-skew", requested_at: new Date(Date.now() - 30_000).toISOString() });
    await flush();
    expect(played).toHaveLength(1);
  });
});

describe("§6-9 — 받은 알림 실시간은 모든 관리자에게(받는 관리자로 거름)", () => {
  it("고객센터 권한이 없어도 내 알림 행 구독이 붙는다", async () => {
    meState.permissions = ["ads"];
    await mount();
    const b = rt.bindings.filter((x) => x.table === "admin_notifications");
    expect(b).toHaveLength(1);
    expect(b[0].filter).toBe("recipient_admin_id=eq.admin-1");
    expect(rt.bindings.some((x) => x.table === "support_messages")).toBe(false);
  });
});
