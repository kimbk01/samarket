/**
 * 어드민 알림음 4단계 — 옛 통화 소리 쓰기 API 닫음(410). 표·읽기 GET 은 유지, 쓰기는 어드민 SSOT 하나.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const requireAdminApiUser = vi.fn();
const from = vi.fn();

vi.mock("@/lib/admin/require-admin-api", () => ({
  requireAdminApiUser: (...a: unknown[]) => requireAdminApiUser(...a),
}));
vi.mock("@/lib/chat/supabase-server", () => ({
  getSupabaseServer: () => ({ from: (...a: unknown[]) => from(...a) }),
}));

import { GET, PATCH } from "@/app/api/admin/messenger-call-sounds/route";
import { POST as UPLOAD } from "@/app/api/admin/messenger-call-sounds/upload/route";

describe("stage4 — /api/admin/messenger-call-sounds 쓰기 닫음", () => {
  beforeEach(() => {
    requireAdminApiUser.mockReset();
    from.mockReset();
    requireAdminApiUser.mockResolvedValue({ ok: true, userId: "admin-1" });
  });

  it("PATCH → 410, DB 를 건드리지 않는다", async () => {
    const res = await PATCH();
    expect(res.status).toBe(410);
    const body = (await res.json()) as { ok: boolean; error: string; write_api: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("legacy_call_sound_write_closed");
    expect(body.write_api).toBe("/api/admin/notification-sound-ssot");
    expect(from).not.toHaveBeenCalled();
  });

  it("업로드 POST → 410, DB·저장소를 건드리지 않는다", async () => {
    const res = await UPLOAD();
    expect(res.status).toBe(410);
    expect(from).not.toHaveBeenCalled();
  });

  it("관리자가 아니면 410 대신 권한 응답(경로 존재를 알리지 않음)", async () => {
    requireAdminApiUser.mockResolvedValue({
      ok: false,
      response: NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 }),
    });
    expect((await PATCH()).status).toBe(403);
    expect((await UPLOAD()).status).toBe(403);
  });

  it("읽기 GET 은 그대로 옛 표를 읽는다", async () => {
    const maybeSingle = vi.fn(async () => ({ data: { id: "default", incoming_ringtone_volume: 0.72 }, error: null }));
    from.mockReturnValue({ select: () => ({ eq: () => ({ maybeSingle }) }) });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(from).toHaveBeenCalledWith("admin_messenger_call_sound_settings");
    const body = (await res.json()) as { ok: boolean; row: { incoming_ringtone_volume: number } };
    expect(body.row.incoming_ringtone_volume).toBe(0.72);
  });
});
