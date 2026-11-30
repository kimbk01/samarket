/**
 * 음성→영상 전환 1단계 — heartbeat 가 「전환 가능」을 저장하고 응답으로 양쪽 가능 여부를 돌려주는지.
 * 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §4-4
 *
 * 실제 PostgREST 호출 모양(조회 칸·UPDATE 내용·응답 본문)을 확인한다.
 * 이 변경 전(main 5a5428650)에는 UPDATE 에 전환 칸이 없고 응답이 { ok: true } 뿐이라 아래 시험이 실패한다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const updatePayloads: Array<Record<string, unknown>> = [];
const selectColumns: string[] = [];
const mockMaybeSingle = vi.fn();

vi.mock("@/lib/supabase/resolve-service-supabase-for-api", () => ({
  resolveServiceSupabaseForApi: () => ({
    from: () => ({
      select: (cols: string) => {
        selectColumns.push(cols);
        return { eq: () => ({ maybeSingle: mockMaybeSingle }) };
      },
      update: (payload: Record<string, unknown>) => {
        updatePayloads.push(payload);
        return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
      },
    }),
  }),
}));

vi.mock("@/lib/community-messenger/service", () => ({}));

function sessionRow(over: Record<string, unknown> = {}) {
  return {
    id: "sess-1",
    initiator_user_id: "caller-1",
    recipient_user_id: "callee-1",
    status: "active",
    call_kind: "voice",
    session_mode: "direct",
    caller_video_upgrade_capable: false,
    callee_video_upgrade_capable: false,
    ...over,
  };
}

describe("heartbeat → 영상 전환 가능 표시", () => {
  beforeEach(() => {
    updatePayloads.length = 0;
    selectColumns.length = 0;
    mockMaybeSingle.mockReset();
  });

  it("조회에 통화 종류·전환 칸을 포함한다(추가 조회 없이 같은 조회 1회)", async () => {
    mockMaybeSingle.mockResolvedValue({ data: sessionRow() });
    const { heartbeatCommunityMessengerCallSession } = await import("../call-session-heartbeat");
    await heartbeatCommunityMessengerCallSession({ userId: "caller-1", sessionId: "sess-1", heartbeatPurpose: "active" });
    expect(selectColumns).toHaveLength(1);
    for (const col of ["call_kind", "session_mode", "caller_video_upgrade_capable", "callee_video_upgrade_capable"]) {
      expect(selectColumns[0]).toContain(col);
    }
  });

  it("건 사람이 videoUpgradeCapable=true 를 보내면 caller 칸만 켠다", async () => {
    mockMaybeSingle.mockResolvedValue({ data: sessionRow() });
    const { heartbeatCommunityMessengerCallSession } = await import("../call-session-heartbeat");
    const res = await heartbeatCommunityMessengerCallSession({
      userId: "caller-1",
      sessionId: "sess-1",
      heartbeatPurpose: "active",
      videoUpgradeCapable: true,
    });
    expect(res.ok).toBe(true);
    expect(updatePayloads[0]?.caller_video_upgrade_capable).toBe(true);
    expect(updatePayloads[0]).not.toHaveProperty("callee_video_upgrade_capable");
    // 상대(받은 사람)가 아직 표시 안 함 → 전환 불가
    expect(res.videoUpgradeAvailable).toBe(false);
    expect(res.callKind).toBe("voice");
  });

  it("받은 사람이 보내고 건 사람은 이미 켜져 있으면 전환 가능", async () => {
    mockMaybeSingle.mockResolvedValue({ data: sessionRow({ caller_video_upgrade_capable: true }) });
    const { heartbeatCommunityMessengerCallSession } = await import("../call-session-heartbeat");
    const res = await heartbeatCommunityMessengerCallSession({
      userId: "callee-1",
      sessionId: "sess-1",
      heartbeatPurpose: "active",
      videoUpgradeCapable: true,
    });
    expect(updatePayloads[0]?.callee_video_upgrade_capable).toBe(true);
    expect(updatePayloads[0]).not.toHaveProperty("caller_video_upgrade_capable");
    expect(res.videoUpgradeAvailable).toBe(true);
  });

  it("구버전 앱(값 안 보냄)은 칸을 건드리지 않고, 상대가 켜져 있어도 전환 불가", async () => {
    mockMaybeSingle.mockResolvedValue({ data: sessionRow({ caller_video_upgrade_capable: true }) });
    const { heartbeatCommunityMessengerCallSession } = await import("../call-session-heartbeat");
    const res = await heartbeatCommunityMessengerCallSession({
      userId: "callee-1",
      sessionId: "sess-1",
      heartbeatPurpose: "active",
    });
    expect(updatePayloads[0]).not.toHaveProperty("callee_video_upgrade_capable");
    expect(updatePayloads[0]).not.toHaveProperty("caller_video_upgrade_capable");
    expect(res.videoUpgradeAvailable).toBe(false);
  });

  it("상대가 이미 영상으로 바꿨으면 응답 통화 종류가 video", async () => {
    mockMaybeSingle.mockResolvedValue({
      data: sessionRow({ call_kind: "video", caller_video_upgrade_capable: true, callee_video_upgrade_capable: true }),
    });
    const { heartbeatCommunityMessengerCallSession } = await import("../call-session-heartbeat");
    const res = await heartbeatCommunityMessengerCallSession({
      userId: "callee-1",
      sessionId: "sess-1",
      heartbeatPurpose: "active",
      videoUpgradeCapable: true,
    });
    expect(res.callKind).toBe("video");
    expect(res.videoUpgradeAvailable).toBe(true);
  });

  it("실패 응답 형태는 그대로(통화 아님 → not_live, 전환 값 없음)", async () => {
    mockMaybeSingle.mockResolvedValue({ data: sessionRow({ status: "ended" }) });
    const { heartbeatCommunityMessengerCallSession } = await import("../call-session-heartbeat");
    const res = await heartbeatCommunityMessengerCallSession({
      userId: "caller-1",
      sessionId: "sess-1",
      videoUpgradeCapable: true,
    });
    expect(res).toEqual({ ok: false, error: "not_live" });
    expect(updatePayloads).toHaveLength(0);
  });
});

describe("resolveCallVideoUpgradeAvailable", () => {
  it("긴급 끄기(serverEnabled=false)면 양쪽 가능이어도 불가", async () => {
    const { resolveCallVideoUpgradeAvailable } = await import("../call-video-upgrade-policy");
    expect(
      resolveCallVideoUpgradeAvailable({
        row: { session_mode: "direct", caller_video_upgrade_capable: true, callee_video_upgrade_capable: true },
        isCaller: true,
        selfCapableNow: true,
        serverEnabled: false,
      }),
    ).toBe(false);
  });

  it("그룹 통화는 불가", async () => {
    const { resolveCallVideoUpgradeAvailable } = await import("../call-video-upgrade-policy");
    expect(
      resolveCallVideoUpgradeAvailable({
        row: { session_mode: "group", caller_video_upgrade_capable: true, callee_video_upgrade_capable: true },
        isCaller: true,
        selfCapableNow: true,
      }),
    ).toBe(false);
  });

  it("기본값은 켜짐", async () => {
    const { CM_CALL_VIDEO_UPGRADE_SERVER_ENABLED } = await import("../call-video-upgrade-policy");
    expect(CM_CALL_VIDEO_UPGRADE_SERVER_ENABLED).toBe(true);
  });
});

describe("영상 전환 칸이 아직 없을 때(DB 미적용·스키마 캐시 지연)", () => {
  beforeEach(() => {
    updatePayloads.length = 0;
    selectColumns.length = 0;
    mockMaybeSingle.mockReset();
  });

  it("조회가 칸 없음(42703)이면 예전 칸 목록으로 다시 읽어 heartbeat 를 기록한다 — not_found 로 통화가 끊기지 않음", async () => {
    mockMaybeSingle
      .mockResolvedValueOnce({ data: null, error: { code: "42703", message: "column community_messenger_call_sessions.caller_video_upgrade_capable does not exist" } })
      .mockResolvedValueOnce({
        data: { id: "sess-1", initiator_user_id: "caller-1", recipient_user_id: "callee-1", status: "active" },
        error: null,
      });
    const { heartbeatCommunityMessengerCallSession } = await import("../call-session-heartbeat");
    const res = await heartbeatCommunityMessengerCallSession({
      userId: "caller-1",
      sessionId: "sess-1",
      heartbeatPurpose: "active",
      videoUpgradeCapable: true,
    });
    expect(res.ok).toBe(true);
    expect(res.videoUpgradeAvailable).toBe(false);
    expect(selectColumns).toHaveLength(2);
    expect(selectColumns[1]).not.toContain("video_upgrade_capable");
    expect(updatePayloads).toHaveLength(1);
    expect(updatePayloads[0]).toHaveProperty("caller_last_heartbeat_at");
    expect(updatePayloads[0]).not.toHaveProperty("caller_video_upgrade_capable");
  });

  it("칸 없음 판정", async () => {
    const { isCallVideoUpgradeColumnMissingError } = await import("../call-video-upgrade-policy");
    expect(isCallVideoUpgradeColumnMissingError({ code: "42703" })).toBe(true);
    expect(isCallVideoUpgradeColumnMissingError({ code: "PGRST204" })).toBe(true);
    expect(
      isCallVideoUpgradeColumnMissingError({ message: "Could not find the 'callee_video_upgrade_capable' column" }),
    ).toBe(true);
    expect(isCallVideoUpgradeColumnMissingError({ code: "57014", message: "statement timeout" })).toBe(false);
    expect(isCallVideoUpgradeColumnMissingError(null)).toBe(false);
  });
});
