/**
 * 어드민 감사 5단계 C 묶음 — 설정 저장 (SY2·SY3·SY4·PR3 · docs/audit/admin-full-audit-2026-12-03.md §3-5·§5-5).
 *
 * - SY2: 앱 설정 PUT 은 통째 교체(`bundle`)를 받지 않고, 키별 형식을 검사한다.
 * - SY3: 바뀐 칸만 받고, 화면이 본 판(`expectedUpdatedAt`)과 저장된 판이 다르면 409 — 덮어쓰지 않는다.
 * - SY4: 로그인 수단 하나 저장은 그 수단 줄만 쓴다(다른 수단·중복 로그인 정책을 같이 쓰지 않는다).
 * - PR3: OS 화면·첫 진입 화면 저장도 판 대조 409.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { makeStage5cFakeSb, type Row } from "@/lib/admin/__tests__/helpers/stage5c-fake-sb";
import { APP_SETTINGS_BUNDLE_KEY } from "@/lib/admin-settings/app-settings-keys";
import { STARTUP_CONFIG_SETTINGS_KEY } from "@/lib/startup/startup-config";

const state = vi.hoisted(() => ({ sb: null as unknown }));

vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: async () => ({ ok: true, userId: "admin-1" }),
}));
vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireAdminPermission: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb }),
  requireAdminPermissionForApiUser: async () => ({ ok: true, actor: { userId: "admin-1" }, sb: state.sb }),
}));
vi.mock("@/lib/admin/trade-admin/trade-admin-guards", () => ({ requireTradeAdmin: async () => ({ ok: true }) }));
vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => state.sb }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => state.sb }));
vi.mock("@/lib/supabase/try-supabase-server", () => ({ tryCreateSupabaseServiceClient: () => state.sb }));
vi.mock("@/lib/admin/audit/append-admin-route-audit", () => ({ appendAdminRouteAudit: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/append-audit-log", () => ({ appendAuditLog: vi.fn(async () => undefined) }));
vi.mock("@/lib/admin-settings/admin-setting-shared-cache.server", () => ({
  invalidateAdminSettingSharedCache: () => undefined,
  readAdminSettingShared: async () => ({ data: null, error: null }),
}));
vi.mock("@/lib/admin-settings/get-app-settings-server", () => ({ invalidateAppSettingsServerCache: () => undefined }));
vi.mock("@/lib/auth/get-route-user-id", () => ({ getRouteUserId: async () => "admin-1" }));
vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: async () => true }));
vi.mock("@/lib/admin/app-entry/startup-config-last-change", () => ({
  STARTUP_CONFIG_AUDIT_ACTION: "startup_config.update",
  loadStartupConfigLastChange: async () => ({ at: null, actorId: null, actorLabel: null }),
}));
vi.mock("@/lib/admin/app-entry/overview-server", () => ({ loadAppEntryInstalls: async () => ({ ok: false }) }));
vi.mock("@/lib/i18n/admin-server-language", () => ({ adminServerText: async (k: string) => k }));

function req(url: string, method: string, body?: unknown) {
  return new NextRequest(new URL(url, "http://localhost"), {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const T0 = "2026-12-03T01:00:00.000Z";
const T_OTHER = "2026-12-03T02:00:00.000Z";

function bundleRow(settings: Row, updatedAt = T0): Row {
  return {
    key: APP_SETTINGS_BUNDLE_KEY,
    value_json: { payload: { version: 1, settings, changeLogs: [] } },
    updated_at: updatedAt,
  };
}

describe("SY2·SY3 — 앱 설정 PUT", () => {
  let fake: ReturnType<typeof makeStage5cFakeSb>;
  beforeEach(() => {
    fake = makeStage5cFakeSb({
      admin_settings: [bundleRow({ chatEnabled: true, maxMessageLength: 1000, defaultCurrency: "PHP" })],
      profiles: [{ id: "admin-1", display_name: "관리자" }],
    });
    state.sb = fake.sb;
  });

  it("GET 은 저장된 판(updatedAt)을 함께 돌려준다", async () => {
    const { GET } = await import("@/app/api/admin/app-settings/route");
    const j = (await (await GET(req("/api/admin/app-settings", "GET"))).json()) as { updatedAt?: string | null };
    expect(j.updatedAt).toBe(T0);
  });

  it("통째 교체(bundle)는 400 — 저장하지 않는다", async () => {
    const { PUT } = await import("@/app/api/admin/app-settings/route");
    const res = await PUT(
      req("/api/admin/app-settings", "PUT", { bundle: { version: 1, settings: { chatEnabled: false }, changeLogs: [] }, expectedUpdatedAt: T0 })
    );
    expect(res.status).toBe(400);
    expect(fake.calls.some((c) => c.table === "admin_settings" && c.mode !== "select")).toBe(false);
  });

  it("형식이 틀린 칸은 400 (chatEnabled 에 글자)", async () => {
    const { PUT } = await import("@/app/api/admin/app-settings/route");
    const res = await PUT(req("/api/admin/app-settings", "PUT", { settings: { chatEnabled: "yes" }, expectedUpdatedAt: T0 }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { key?: string }).key).toBe("chatEnabled");
  });

  it("모르는 칸은 400", async () => {
    const { PUT } = await import("@/app/api/admin/app-settings/route");
    const res = await PUT(req("/api/admin/app-settings", "PUT", { settings: { hackedKey: 1 }, expectedUpdatedAt: T0 }));
    expect(res.status).toBe(400);
  });

  it("판 없이 보내면 400 expected_updated_at_required", async () => {
    const { PUT } = await import("@/app/api/admin/app-settings/route");
    const res = await PUT(req("/api/admin/app-settings", "PUT", { settings: { chatEnabled: false } }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toBe("expected_updated_at_required");
  });

  it("다른 관리자가 먼저 저장(판 다름) → 409, 저장 안 함", async () => {
    const { PUT } = await import("@/app/api/admin/app-settings/route");
    fake.tables.admin_settings[0].updated_at = T_OTHER;
    const res = await PUT(req("/api/admin/app-settings", "PUT", { settings: { chatEnabled: false }, expectedUpdatedAt: T0 }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error?: string }).error).toBe("stale_updated_at");
    const saved = (fake.tables.admin_settings[0].value_json as { payload: { settings: Row } }).payload.settings;
    expect(saved.chatEnabled).toBe(true);
  });

  it("읽은 뒤 쓰기 직전에 판이 바뀌어도 409 (조건부 UPDATE)", async () => {
    const racing = makeStage5cFakeSb(
      { admin_settings: [bundleRow({ chatEnabled: true })], profiles: [] },
      {
        beforeWrite: (table, _mode, tables) => {
          if (table === "admin_settings") tables.admin_settings[0].updated_at = T_OTHER;
        },
      }
    );
    state.sb = racing.sb;
    const { PUT } = await import("@/app/api/admin/app-settings/route");
    const res = await PUT(req("/api/admin/app-settings", "PUT", { settings: { chatEnabled: false }, expectedUpdatedAt: T0 }));
    expect(res.status).toBe(409);
  });

  it("판이 같으면 바뀐 칸만 덮고 나머지 저장값은 그대로, 새 판을 돌려준다", async () => {
    const { PUT } = await import("@/app/api/admin/app-settings/route");
    const res = await PUT(req("/api/admin/app-settings", "PUT", { settings: { chatEnabled: false }, expectedUpdatedAt: T0 }));
    expect(res.status).toBe(200);
    const j = (await res.json()) as { updatedAt?: string };
    const row = fake.tables.admin_settings[0];
    const saved = (row.value_json as { payload: { settings: Row } }).payload.settings;
    expect(saved.chatEnabled).toBe(false);
    expect(saved.maxMessageLength).toBe(1000);
    expect(saved.defaultCurrency).toBe("PHP");
    expect(j.updatedAt).toBe(row.updated_at);
    expect(j.updatedAt).not.toBe(T0);
  });
});

describe("SY3 — 화면은 바뀐 칸만 보내고 409 를 받으면 다시 읽는다 (구조 확인)", () => {
  const root = process.cwd();
  const read = (p: string) => readFileSync(join(root, p), "utf8");
  it("app-settings-client 가 expectedUpdatedAt 을 보낸다", () => {
    expect(read("lib/admin-settings/app-settings-client.ts")).toContain("expectedUpdatedAt");
  });
  it("거래 정책 화면은 기준값과 다른 칸만 보낸다(diffAppSettings) · 409 면 다시 읽는다", () => {
    const src = read("components/admin/trade/AdminTradeSettingsPage.tsx");
    expect(src).toContain("diffAppSettings");
    expect(src).not.toContain("persistAppSettingsToServer(pickTradeAppSettings(appValues))");
    expect(src).toContain("isAdminConflictErrorCode");
  });
  it("일반 설정(공용 편집기)도 409 면 다시 읽고 안내한다", () => {
    const src = read("components/admin/settings/useAppSettingsSectionEditor.ts");
    expect(src).toContain("isAdminConflictErrorCode");
    expect(src).toContain("adminConflictReloadedCode");
  });
});

describe("SY4 — 로그인 수단 저장은 그 수단 줄만", () => {
  let fake: ReturnType<typeof makeStage5cFakeSb>;
  beforeEach(() => {
    fake = makeStage5cFakeSb({
      auth_login_settings: [
        { id: "google", provider: "google", label: "Google", enabled: true, sort_order: 1 },
        { id: "kakao", provider: "kakao", label: "Kakao", enabled: false, sort_order: 2 },
        { id: "naver", provider: "naver", label: "Naver", enabled: true, sort_order: 3 },
        { id: "apple", provider: "apple", label: "Apple", enabled: true, sort_order: 4 },
        { id: "password", provider: "password", label: "운영", enabled: true, sort_order: 99 },
      ],
      auth_duplicate_login_policy: [
        { id: "default", compare_same_login_id: true, compare_same_device: false, compare_same_browser: false, compare_same_ip: false },
      ],
    });
    state.sb = fake.sb;
  });

  it("google 줄만 보내면 google 만 쓰고, 꺼 둔 kakao 를 기본값(켜짐)으로 되돌리지 않는다 · 정책 표는 쓰지 않는다", async () => {
    const { PUT } = await import("@/app/api/admin/auth-settings/route");
    const res = await PUT(
      req("/api/admin/auth-settings", "PUT", { settings: [{ provider: "google", label: "Google", enabled: false, sort_order: 1 }] })
    );
    expect(res.status).toBe(200);
    const kakao = fake.tables.auth_login_settings.find((r) => r.provider === "kakao");
    expect(kakao?.enabled).toBe(false);
    expect(fake.tables.auth_login_settings.find((r) => r.provider === "google")?.enabled).toBe(false);
    const writes = fake.calls.filter((c) => c.mode === "upsert");
    expect(writes.map((c) => c.table)).toEqual(["auth_login_settings"]);
    expect((writes[0].payload as Row[]).map((r) => r.provider)).toEqual(["google"]);
  });

  it("중복 로그인 정책만 보내면 정책 표만 쓴다", async () => {
    const { PUT } = await import("@/app/api/admin/auth-settings/route");
    const res = await PUT(req("/api/admin/auth-settings", "PUT", { sessionPolicy: { compare_same_ip: true } }));
    expect(res.status).toBe(200);
    expect(fake.calls.filter((c) => c.mode === "upsert").map((c) => c.table)).toEqual(["auth_duplicate_login_policy"]);
  });

  it("화면: 수단 저장은 그 수단 줄 하나만 보낸다 (구조 확인)", () => {
    const src = readFileSync(join(process.cwd(), "components/admin/settings/AuthLoginSettingsForm.tsx"), "utf8");
    const start = src.indexOf("const saveProvider");
    const end = src.indexOf("const savePolicy");
    const block = src.slice(start, end);
    expect(block).not.toContain("settings: legacySettings");
    expect(block).not.toContain("sessionPolicy,");
  });
});

describe("PR3 — 첫 진입 화면·OS 화면 판 대조", () => {
  it("첫 진입 화면: 판이 다르면 409, 같으면 저장", async () => {
    const fake = makeStage5cFakeSb({
      admin_settings: [
        { key: STARTUP_CONFIG_SETTINGS_KEY, value_json: { payload: { version: 3, initialSurface: "home", updatedAt: T0 } }, updated_at: T_OTHER },
      ],
    });
    state.sb = fake.sb;
    const { PUT, GET } = await import("@/app/api/admin/startup-config/route");
    const g = (await (await GET()).json()) as { settingsUpdatedAt?: string | null };
    expect(g.settingsUpdatedAt).toBe(T_OTHER);
    const stale = await PUT(req("/api/admin/startup-config", "PUT", { config: { initialSurface: "market" }, expectedUpdatedAt: T0 }));
    expect(stale.status).toBe(409);
    const ok = await PUT(req("/api/admin/startup-config", "PUT", { config: { initialSurface: "market" }, expectedUpdatedAt: T_OTHER }));
    expect(ok.status).toBe(200);
  });

  it("OS 화면: 판이 다르면 409, 행이 없을 때(null)는 처음 저장", async () => {
    const fake = makeStage5cFakeSb({
      os_launch_config: [{ id: "default", background_color: "#075740", updated_at: T_OTHER, updated_by: "x" }],
    });
    state.sb = fake.sb;
    const { PUT } = await import("@/app/api/admin/os-launch/route");
    const stale = await PUT(req("/api/admin/os-launch", "PUT", { backgroundColor: "#112233", expectedUpdatedAt: T0 }));
    expect(stale.status).toBe(409);
    expect(fake.tables.os_launch_config[0].background_color).toBe("#075740");
    const ok = await PUT(req("/api/admin/os-launch", "PUT", { backgroundColor: "#112233", expectedUpdatedAt: T_OTHER }));
    expect(ok.status).toBe(200);
    expect(fake.tables.os_launch_config[0].background_color).toBe("#112233");

    const empty = makeStage5cFakeSb({ os_launch_config: [] });
    state.sb = empty.sb;
    const first = await PUT(req("/api/admin/os-launch", "PUT", { backgroundColor: "#112233", expectedUpdatedAt: null }));
    expect(first.status).toBe(200);
  });
});
