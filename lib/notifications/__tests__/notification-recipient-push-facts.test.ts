/**
 * 2026-12-06 4번 — 받는 사람 사실 DB 함수 1번 = 지금 경로(언어 2 · 설정 4 · 대상 2)와 같은 판정.
 * 같은 표 데이터로 ① 지금 함수들(`loadNotificationUserLanguage` · `readNormalizedNotificationPreferenceSnapshot` ·
 * `loadActivePushTargets`) ② 새 로더(DB 함수 결과를 SQL 과 같은 규칙으로 흉내) 를 돌려 결과를 비교한다.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { loadNotificationUserLanguage } from "@/lib/notifications/notification-user-language";
import { readNormalizedNotificationPreferenceSnapshot } from "@/lib/notifications/policy/notification-preference-storage-reader.server";
import { loadActivePushTargets } from "@/lib/push/dispatch/load-active-push-targets";
import {
  loadNotificationRecipientPushFacts,
  resetNotificationRecipientPushFactsMissingForTests,
} from "@/lib/notifications/notification-recipient-push-facts.server";

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

/** SQL 함수 `notification_recipient_push_facts` 와 같은 규칙 (마이그레이션 20271206200200) */
function simulateRpc(t: Tables, uid: string, env: string, includeWeb: boolean) {
  const mine = (name: string) => (t[name] ?? []).filter((r) => r.user_id === uid);
  const pick = (r: Row, cols: string[]) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null]));
  const ts = (v: unknown) => (typeof v === "string" ? Date.parse(v) : Number.NEGATIVE_INFINITY);
  const langDevice = mine("user_devices")
    .filter((d) => d.is_active === true && d.app_language != null)
    .sort((a, b) => (a.last_seen_at == null ? 1 : b.last_seen_at == null ? -1 : ts(b.last_seen_at) - ts(a.last_seen_at)))[0];
  const descNullsFirst = (a: unknown, b: unknown) => (a == null && b == null ? 0 : a == null ? -1 : b == null ? 1 : ts(b) - ts(a));
  return {
    lang_settings: mine("user_settings").map((r) => pick(r, ["preferred_language"])),
    lang_device: langDevice?.app_language ?? null,
    ns: mine("user_notification_settings").map((r) => {
      const { user_id: _u, ...rest } = r;
      return rest;
    }),
    legacy: mine("user_settings").map((r) =>
      pick(r, ["push_enabled", "chat_push_enabled", "do_not_disturb_enabled", "do_not_disturb_start", "do_not_disturb_end"])
    ),
    owner: mine("owner_notification_settings").map((r) => {
      const { user_id: _u, ...rest } = r;
      return rest;
    }),
    admin: mine("admin_notification_preferences").map((r) => pick(r, ["sound_enabled"])),
    devices: mine("user_devices")
      .filter((d) => d.is_active === true && d.environment === env)
      .sort((a, b) => descNullsFirst(a.last_seen_at, b.last_seen_at) || descNullsFirst(a.updated_at, b.updated_at))
      .map((r) =>
        pick(r, [
          "id",
          "platform",
          "device_id",
          "push_token",
          "push_provider",
          "environment",
          "last_seen_at",
          "updated_at",
          "app_language",
          "app_version",
          "apns_environment",
        ])
      ),
    web: includeWeb ? mine("web_push_subscriptions").map((r) => pick(r, ["id", "endpoint", "key_p256dh", "key_auth", "platform", "is_active"])) : [],
  };
}

/** 표 데이터로 실제 필터·정렬을 하는 가짜 Supabase (지금 경로용) + rpc (새 경로용) */
function fakeSb(t: Tables, opts?: { rpcError?: { code: string; message: string } }) {
  const calls: string[] = [];
  const sb = {
    rpc: async (name: string, args: { p_user: string; p_environment: string; p_include_web: boolean }) => {
      calls.push(`rpc:${name}`);
      if (opts?.rpcError) return { data: null, error: opts.rpcError };
      return { data: simulateRpc(t, args.p_user, args.p_environment, args.p_include_web), error: null };
    },
    from: (table: string) => {
      calls.push(table);
      let rows = [...(t[table] ?? [])];
      let cols: string[] | null = null;
      const sorts: { col: string; asc: boolean; nullsFirst: boolean }[] = [];
      let limit: number | null = null;
      const chain: Record<string, unknown> = {};
      chain.select = (c: string) => {
        cols = c.split(",").map((s) => s.trim());
        return chain;
      };
      chain.eq = (k: string, v: unknown) => ((rows = rows.filter((r) => r[k] === v)), chain);
      chain.not = (k: string, _op: string, _v: unknown) => ((rows = rows.filter((r) => r[k] != null)), chain);
      chain.order = (col: string, o?: { ascending?: boolean; nullsFirst?: boolean }) => {
        const asc = o?.ascending ?? true;
        sorts.push({ col, asc, nullsFirst: o?.nullsFirst ?? !asc });
        return chain;
      };
      chain.limit = (n: number) => ((limit = n), chain);
      const finish = () => {
        const ts = (v: unknown) => Date.parse(String(v));
        const out = [...rows].sort((a, b) => {
          for (const s of sorts) {
            const av = a[s.col];
            const bv = b[s.col];
            if (av == null && bv == null) continue;
            if (av == null) return s.nullsFirst ? -1 : 1;
            if (bv == null) return s.nullsFirst ? 1 : -1;
            const d = s.asc ? ts(av) - ts(bv) : ts(bv) - ts(av);
            if (d) return d;
          }
          return 0;
        });
        const lim = limit == null ? out : out.slice(0, limit);
        return lim.map((r) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c] ?? null])) : r));
      };
      chain.maybeSingle = async () => {
        const r = finish();
        if (r.length > 1) return { data: null, error: { code: "PGRST116", message: "multiple rows" } };
        return { data: r[0] ?? null, error: null };
      };
      chain.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
        Promise.resolve({ data: finish(), error: null }).then(ok, bad);
      return chain;
    },
  };
  return { sb: sb as never, calls };
}

const U = "11111111-1111-1111-1111-111111111111";
const NOW = new Date("2026-12-06T14:00:00Z");

const nsRow = {
  user_id: U,
  service_enabled: true,
  trade_chat_enabled: true,
  community_chat_enabled: true,
  order_enabled: true,
  store_enabled: true,
  trade_events_enabled: true,
  community_social_enabled: false,
  notice_enabled: true,
  marketing_enabled: false,
  marketing_consent_source: null,
  sound_enabled: true,
  vibration_enabled: false,
  quiet_hours_enabled: true,
  quiet_hours_start: "22:00:00",
  quiet_hours_end: "07:00:00",
};
const settingsRow = (lang: string | null) => ({
  user_id: U,
  preferred_language: lang,
  push_enabled: true,
  chat_push_enabled: true,
  do_not_disturb_enabled: false,
  do_not_disturb_start: null,
  do_not_disturb_end: null,
});
const device = (id: string, extra: Row) => ({
  user_id: U,
  id,
  platform: "android",
  device_id: `dev-${id}`,
  push_token: `tok-${id}`,
  push_provider: "fcm",
  environment: "production",
  is_active: true,
  last_seen_at: "2026-12-05T10:00:00Z",
  updated_at: "2026-12-05T10:00:00Z",
  app_language: "en",
  app_version: "1.3.2 (105)",
  apns_environment: null,
  ...extra,
});

const SCENARIOS: Record<string, { tables: Tables; env: "production" | "preview" | "development" }> = {
  "보통 회원 (설정·기기·웹 구독)": {
    env: "production",
    tables: {
      user_notification_settings: [nsRow],
      user_settings: [settingsRow("ko")],
      user_devices: [device("a", {})],
      web_push_subscriptions: [
        { user_id: U, id: "w1", endpoint: "https://push.example/1", key_p256dh: "p", key_auth: "a", platform: "web", is_active: true },
      ],
    },
  },
  "새 회원 (행 없음)": { env: "production", tables: {} },
  "언어 미지정 · 기기 여러 대(꺼짐·다른 환경·언어 없음·iPhone VoIP)": {
    env: "production",
    tables: {
      user_settings: [settingsRow(null)],
      user_devices: [
        device("old", { last_seen_at: "2026-12-01T00:00:00Z", app_language: "ko" }),
        device("off", { is_active: false, last_seen_at: "2026-12-06T00:00:00Z", app_language: "en" }),
        device("dev", { environment: "development", last_seen_at: "2026-12-06T01:00:00Z" }),
        device("nolang", { app_language: null, last_seen_at: "2026-12-06T02:00:00Z" }),
        device("nulls", { last_seen_at: null, updated_at: "2026-12-04T00:00:00Z", app_language: "en" }),
        device("ios", { platform: "ios", push_provider: "apns", apns_environment: "production", last_seen_at: "2026-12-03T00:00:00Z" }),
        device("voip", { platform: "ios", push_provider: "voip_apns", apns_environment: "production", last_seen_at: "2026-12-03T00:00:00Z" }),
      ],
    },
  },
  "매장 주인·관리자 설정": {
    env: "production",
    tables: {
      user_notification_settings: [nsRow],
      user_settings: [settingsRow("en")],
      owner_notification_settings: [
        { user_id: U, optional_push_enabled: false, optional_sound_enabled: true, quiet_hours_enabled: true, quiet_hours_start: "23:00", quiet_hours_end: "06:00" },
      ],
      admin_notification_preferences: [{ user_id: U, sound_enabled: false }],
      user_devices: [device("a", { app_language: "ko" })],
    },
  },
  "알림 설정 행 2개 (설정 읽기 실패)": {
    env: "production",
    tables: { user_notification_settings: [nsRow, { ...nsRow, sound_enabled: false }], user_devices: [device("a", {})] },
  },
  "user_settings 2행 (언어 없음·설정 읽기 실패) · 꺼진 웹 구독": {
    env: "production",
    tables: {
      user_settings: [settingsRow("ko"), settingsRow("en")],
      user_devices: [device("a", { app_language: "ko" })],
      web_push_subscriptions: [
        { user_id: U, id: "w0", endpoint: "https://push.example/0", key_p256dh: "p", key_auth: "a", platform: "web", is_active: false },
      ],
    },
  },
  "미리보기 환경 (웹 구독 안 읽음)": {
    env: "preview",
    tables: {
      user_devices: [device("p", { environment: "preview" })],
      web_push_subscriptions: [
        { user_id: U, id: "w1", endpoint: "https://push.example/1", key_p256dh: "p", key_auth: "a", platform: "web", is_active: true },
      ],
    },
  },
};

describe("4번 — 받는 사람 사실 DB 함수 1번 = 지금 경로 8번과 같은 판정", () => {
  beforeEach(() => resetNotificationRecipientPushFactsMissingForTests());

  for (const [name, s] of Object.entries(SCENARIOS)) {
    it(name, async () => {
      const legacy = fakeSb(s.tables);
      const language = await loadNotificationUserLanguage(legacy.sb, U);
      let snapshot: unknown;
      let readFailed = false;
      try {
        snapshot = await readNormalizedNotificationPreferenceSnapshot(U, { now: NOW }, legacy.sb);
      } catch {
        readFailed = true;
      }
      const targets = await loadActivePushTargets(legacy.sb, U, { fcmMode: "multi_device_fcm", environment: s.env });

      const next = fakeSb(s.tables);
      const facts = await loadNotificationRecipientPushFacts(next.sb, U, { environment: s.env, now: NOW });
      expect(facts).not.toBeNull();
      expect(facts!.language).toBe(language);
      if (readFailed) expect(facts!.preferences).toEqual({ readFailed: true });
      else expect(facts!.preferences).toEqual({ snapshot });
      expect(facts!.targets).toEqual(targets);

      // 지금 경로 8번(웹 구독은 production 만) → 새 경로 1번
      expect(legacy.calls.length).toBe(s.env === "production" ? 8 : 7);
      expect(next.calls).toEqual(["rpc:notification_recipient_push_facts"]);
    });
  }

  it("함수가 없으면 null(지금 경로) · 5분 동안 다시 부르지 않음", async () => {
    const { sb, calls } = fakeSb({}, { rpcError: { code: "PGRST202", message: "Could not find the function" } });
    expect(await loadNotificationRecipientPushFacts(sb, U)).toBeNull();
    expect(await loadNotificationRecipientPushFacts(sb, U)).toBeNull();
    expect(calls).toEqual(["rpc:notification_recipient_push_facts"]);
  });

  it("권한 오류(42501)도 5분 동안 다시 부르지 않음", async () => {
    const { sb, calls } = fakeSb({}, { rpcError: { code: "42501", message: "permission denied" } });
    expect(await loadNotificationRecipientPushFacts(sb, U)).toBeNull();
    expect(await loadNotificationRecipientPushFacts(sb, U)).toBeNull();
    expect(calls).toEqual(["rpc:notification_recipient_push_facts"]);
  });

  it("다른 오류도 null(지금 경로)", async () => {
    const { sb } = fakeSb({}, { rpcError: { code: "57014", message: "timeout" } });
    expect(await loadNotificationRecipientPushFacts(sb, U)).toBeNull();
  });
});
