/**
 * 11-30 실기 I2·I4: 상대가 나가서(Agora 퇴장) 끝난 통화에서 남은 쪽이 서버에 종료를 보내지 않아
 * 서버가 「통화 중」으로 남았다(iPhone 앱 닫기 = 정상 퇴장 · iPhone 영상 받은 쪽 = 끊김도 서버 종료 없음).
 * 남은 쪽은 상대 퇴장으로 끝날 때 8초 뒤 서버에 end 를 한 번 보낸다 — Android 음성·영상 · iOS 음성·영상 모든 경로.
 * (네이티브 코드는 이 저장소에서 실행 시험이 없어 소스 구조 확인 — 실제 동작은 실기로 확인.)
 * docs/audit/call-peer-left-server-end-confirm-design-2026-11-30.md
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("상대 퇴장으로 끝난 통화 — 남은 쪽이 서버 종료를 확인한다", () => {
  it("Android 음성·영상: 상대 정상 퇴장 리스너 4곳 모두 onRemoteTerminal 뒤 서버 end 예약", () => {
    for (const p of [
      "android/app/src/main/java/com/dibay/app/nativevideo/NativeVideoCallRuntime.java",
      "android/app/src/main/java/com/dibay/app/nativevoice/NativeVoiceCallRuntime.java",
    ]) {
      const s = src(p);
      const blocks = s.split("public void onRemotePeerLeft(String reason) {").slice(1);
      expect(blocks.length, p).toBe(2);
      for (const b of blocks) {
        const body = b.slice(0, b.indexOf("}"));
        expect(body, p).toContain('onRemoteTerminal(app, sid, "ended", reason);');
        expect(body, p).toContain("confirmServerEndAfterPeerLeft(app, sid);");
      }
      const helper = s.slice(s.indexOf("private static void confirmServerEndAfterPeerLeft"));
      expect(helper).toMatch(/MAIN\.postDelayed\(/);
      expect(helper).toMatch(/Native(Voice|Video)CallApi\.endAsync\(/);
      expect(helper).toContain("CallTerminationPolicy.PEER_LEFT_SERVER_END_CONFIRM_DELAY_MS");
    }
    const policy = src("android/app/src/main/java/com/dibay/app/nativecall/CallTerminationPolicy.java");
    expect(policy).toContain("public static final long PEER_LEFT_SERVER_END_CONFIRM_DELAY_MS = 8_000L;");
  });

  it("iOS: 음성 건 쪽·받는 쪽, 영상 건 쪽·받는 쪽 모두 상대 퇴장 분기에서 서버 end 예약 (영상 받는 쪽은 끊김 포함)", () => {
    const cases: Array<[string, string, string]> = [
      ["ios/App/App/Call/NativeVoiceOutgoingCallCoordinator.swift", "ios_native_voice_outgoing_remote_left", ".voice"],
      ["ios/App/App/Call/NativeVoiceIncomingCallCoordinator.swift", "ios_native_voice_incoming_remote_left", ".voice"],
      ["ios/App/App/Call/Video/NativeVideoOutgoingCallCoordinator.swift", "ios_native_video_outgoing_remote_left", ".video"],
      ["ios/App/App/Call/Video/NativeVideoIncomingCallCoordinator.swift", 'normalized.contains("remote_offline")', ".video"],
    ];
    for (const [p, marker, media] of cases) {
      const s = src(p);
      const at = s.indexOf(marker);
      expect(at, p).toBeGreaterThan(-1);
      const branch = s.slice(at, s.indexOf("return", at));
      expect(branch, p).toContain(`NativeCallPeerLeftServerEndConfirm.schedule(sessionId: sid, media: ${media})`);
    }
    const api = src("ios/App/App/Call/NativeVoiceCallApi.swift");
    expect(api).toContain("enum NativeCallPeerLeftServerEndConfirm");
    expect(api).toContain("static let delaySeconds: TimeInterval = 8");
    expect(api).toContain("NativeVoiceCallApi.endAsync(callId: sid, completion: done)");
    expect(api).toContain("NativeVideoCallApi.endAsync(callId: sid, completion: done)");
  });

  it("서버: 이미 끝난 통화의 end 는 바꾸지 않고 idempotent (남은 쪽 확인이 기록을 덮지 않음)", async () => {
    const { isIdempotentCallSessionPatch } = await import("@/lib/community-messenger/server/call-session-transitions");
    expect(isIdempotentCallSessionPatch("ended", "end")).toBe(true);
    expect(isIdempotentCallSessionPatch("active", "end")).toBe(false);
  });
});
