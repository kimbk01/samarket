/**
 * R7 목록 표준 — system 워크스페이스 `admin_settings` JSON 번들 안 누적 기록의 서버 페이지 계약.
 * 가짜 DB(번들 로더 mock)로: `?part=` 요청은 `limit`(20/50/100)·`offset` 로 한 쪽만, `total` = 필터 후 전체 건수,
 * 화면 고정 상한 없음. 파라미터가 없으면 기존 번들 응답 그대로(다른 호출자 호환).
 * 감사 v3 (2026-12-02): 긴급 조치·내부 도구(ops-*·automation·performance-ops) API 는 코드 삭제 → 설정 변경 이력만 남음.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requireSuperAdmin = vi.fn();
const requireAdminApiUser = vi.fn();
const loadAppSettings = vi.fn();

vi.mock("@/lib/admin/require-admin-permission", () => ({
  requireSuperAdmin: (...a: unknown[]) => requireSuperAdmin(...a),
  requireAdminPermission: (...a: unknown[]) => requireSuperAdmin(...a),
}));
vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: (...a: unknown[]) => requireAdminApiUser(...a),
}));
vi.mock("@/lib/chat/supabase-server", () => ({ getSupabaseServer: () => ({}) }));
vi.mock("@/lib/admin-settings/app-settings-db", async (orig) => ({
  ...(await orig<object>()),
  loadAppSettingsBundleFromDb: (...a: unknown[]) => loadAppSettings(...a),
}));

import { GET as appSettingsGET } from "@/app/api/admin/app-settings/route";

type PageJson<T = Record<string, unknown>> = {
  ok: boolean;
  items?: T[];
  total?: number;
  limit?: number;
  offset?: number;
  bundle?: unknown;
  error?: string;
};

const req = (path: string) => new NextRequest(`https://x.test${path}`);
const iso = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString();
/** i 가 클수록 최신 — 저장 순서는 일부러 오래된 것부터. */
const rows = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));
const ok = (bundle: unknown) => ({ ok: true, bundle, source: "db" });

async function json<T = Record<string, unknown>>(res: Response): Promise<PageJson<T>> {
  return (await res.json()) as PageJson<T>;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireSuperAdmin.mockResolvedValue({ ok: true, sb: {}, actor: { userId: "admin-1" } });
  requireAdminApiUser.mockResolvedValue({ ok: true, userId: "admin-1" });
});

describe("app-settings ?part=change-logs (설정 변경 이력 — 자체 30건 쪽 대체)", () => {
  it("total = 저장 이력 전체, 쪽 단위 응답", async () => {
    loadAppSettings.mockResolvedValue(
      ok({ version: 1, settings: {}, changeLogs: rows(75, (i) => ({ id: `c${i}`, key: "siteName", createdAt: iso(i) })) })
    );
    const j = await json<{ id: string }>(await appSettingsGET(req("/api/admin/app-settings?part=change-logs&limit=50&offset=50")));
    expect(j.total).toBe(75);
    expect(j.items).toHaveLength(25);
    expect(j.items?.[0].id).toBe("c24");
  });

  it("DB 오류 → 500 (기본값으로 숨기지 않음)", async () => {
    loadAppSettings.mockResolvedValue({ ok: false, reason: "error", message: "x" });
    expect((await appSettingsGET(req("/api/admin/app-settings?part=change-logs"))).status).toBe(500);
  });
});
