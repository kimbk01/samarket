/**
 * 어드민 감사 5단계 — 사장님 알림 설정 읽기 전용 (GET /api/admin/stores/[id]/owner-notification-settings).
 * 매장 사장님 계정의 `owner_notification_settings` 를 사장님 화면과 같은 기본값·정규화로 보여 준다. 쓰기 없음.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let routeAdmin = true;
let storeRow: Record<string, unknown> | null;
let settingsRow: Record<string, unknown> | null;
let settingsError: { code?: string; message: string } | null;
const eqs: Array<[string, string, unknown]> = [];

function makeSb() {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {
        select: () => b,
        eq: (c: string, v: unknown) => {
          eqs.push([table, c, v]);
          return b;
        },
        maybeSingle: async () =>
          table === "stores"
            ? { data: storeRow, error: null }
            : { data: settingsRow, error: settingsError },
      };
      return b;
    },
  };
}

vi.mock("@/lib/auth/is-route-admin", () => ({ isRouteAdmin: async () => routeAdmin }));
vi.mock("@/lib/stores/try-supabase-stores", () => ({ tryGetSupabaseForStores: () => makeSb() }));

import { GET } from "@/app/api/admin/stores/[id]/owner-notification-settings/route";

const ctx = { params: Promise.resolve({ id: "store-1" }) };
const req = () => new Request("http://localhost/x") as never;

beforeEach(() => {
  routeAdmin = true;
  storeRow = { id: "store-1", owner_user_id: "owner-1" };
  settingsRow = { optional_push_enabled: false, optional_sound_enabled: null, quiet_hours_enabled: true, quiet_hours_start: "22:00", quiet_hours_end: " 07:00 " };
  settingsError = null;
  eqs.length = 0;
});

describe("사장님 알림 설정 — 관리자 읽기 전용", () => {
  it("관리자가 아니면 403", async () => {
    routeAdmin = false;
    expect((await GET(req(), ctx)).status).toBe(403);
  });

  it("매장 사장님 계정의 설정을 사장님 화면과 같은 정규화로 (null = 기본 켜짐, 시간 공백 제거)", async () => {
    const j = (await (await GET(req(), ctx)).json()) as { ok: boolean; settings: Record<string, unknown>; saved: boolean };
    expect(j.ok).toBe(true);
    expect(j.saved).toBe(true);
    expect(j.settings).toEqual({
      optional_push_enabled: false,
      optional_sound_enabled: true,
      quiet_hours_enabled: true,
      quiet_hours_start: "22:00",
      quiet_hours_end: "07:00",
    });
    expect(eqs).toContainEqual(["owner_notification_settings", "user_id", "owner-1"]);
  });

  it("저장한 적 없으면 기본값 + saved=false", async () => {
    settingsRow = null;
    const j = (await (await GET(req(), ctx)).json()) as { settings: Record<string, unknown>; saved: boolean };
    expect(j.saved).toBe(false);
    expect(j.settings.optional_push_enabled).toBe(true);
  });

  it("없는 매장 404", async () => {
    storeRow = null;
    expect((await GET(req(), ctx)).status).toBe(404);
  });
});
