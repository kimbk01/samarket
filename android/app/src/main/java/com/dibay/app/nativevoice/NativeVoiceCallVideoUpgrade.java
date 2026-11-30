package com.dibay.app.nativevoice;

import java.util.concurrent.ConcurrentHashMap;

/**
 * 음성 통화 중 영상 전환(레거시 앱 방식) — 통화별 상태 SSOT.
 *
 * <p>설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §3·§4 (Owner 「설계대로 진행」·「2단계 시작」
 * 2026-11-30). Telegram 처럼 상대에게 묻지 않는다: 내가 카메라를 켜면 상대 화면에 바로 보이고, 상대는 원하면 자기
 * 카메라를 켠다. 양쪽은 각자 켜고 끈다. 둘 다 끄면 음성 화면 모양으로 돌아간다.
 *
 * <p>화면·엔진과 분리한 순수 상태라 JVM 시험으로 판정을 고정한다.
 */
public final class NativeVoiceCallVideoUpgrade {
  /** 연결 뒤 서버 heartbeat 가 알려 준 「양쪽 앱 모두 전환 가능 + 서버 긴급 끄기 아님」. */
  public static final class State {
    public volatile boolean available;
    /** 서버가 이미 영상으로 기록했는지(heartbeat callKind). */
    public volatile boolean serverVideo;
    /** 내 카메라가 상대에게 나가는 중. */
    public volatile boolean localPublishing;
    /** 화면 밖(홈·뒤로·PiP)이라 잠시 멈춘 내 카메라 — 화면으로 돌아오면 다시 켠다. */
    public volatile boolean localPausedForBackground;
    /** 상대가 카메라를 켰는지(엔진 신호: 카메라 켜짐 && 송출 중). */
    public volatile boolean remoteCameraEnabled;
    public volatile boolean remoteVideoUnmuted;
    /** 「눌러서 카메라 켜기」 안내는 통화당 1회. */
    public volatile boolean tapToVideoHintShown;

    public boolean remoteVideoOn() {
      return remoteCameraEnabled && remoteVideoUnmuted;
    }

    /** 영상이 하나라도 켜져 있으면 영상 화면 모양. 둘 다 꺼지면 음성 화면 모양. */
    public boolean anyVideoOn() {
      return localPublishing || remoteVideoOn();
    }
  }

  private static final ConcurrentHashMap<String, State> STATES = new ConcurrentHashMap<>();

  private NativeVoiceCallVideoUpgrade() {}

  public static State get(String callId) {
    if (callId == null || callId.trim().isEmpty()) return null;
    return STATES.computeIfAbsent(callId.trim(), k -> new State());
  }

  public static State peek(String callId) {
    if (callId == null || callId.trim().isEmpty()) return null;
    return STATES.get(callId.trim());
  }

  public static void clear(String callId) {
    if (callId == null) return;
    STATES.remove(callId.trim());
  }

  /**
   * 영상 버튼을 누를 수 있는가 — 연결된 1:1 음성 통화이고, 양쪽 앱이 전환 가능할 때만(구버전 상대 = 회색).
   * 이미 내 카메라가 켜져 있으면 끄기 위해 누를 수 있다.
   */
  public static boolean canTapVideo(boolean connected, State state) {
    if (!connected || state == null) return false;
    if (state.localPublishing) return true;
    return state.available;
  }

  /**
   * onUserMuteVideo — 송출 재개(false)는 카메라도 켜진 것으로 본다(이미 영상을 켠 상대에 다시 접속해 enable 신호 없이 이
   * 신호만 오는 경우). 송출 중단(true)은 꺼짐.
   */
  public static void applyRemoteMute(State state, boolean muted) {
    if (state == null) return;
    state.remoteVideoUnmuted = !muted;
    if (!muted) state.remoteCameraEnabled = true;
  }

  /** 영상 받기를 켠 뒤 onRemoteVideoStateChanged(시작/중지) — 지원 중단 콜백이 안 와도 따라가게. */
  public static void applyRemoteVideoState(State state, boolean on) {
    if (state == null) return;
    state.remoteCameraEnabled = on;
    state.remoteVideoUnmuted = on;
  }

  /** 상대 영상이 처음 켜졌고 내 카메라가 꺼져 있으면 안내 1회. */
  public static boolean shouldShowTapToVideoHint(State state) {
    if (state == null) return false;
    return state.remoteVideoOn() && !state.localPublishing && !state.tapToVideoHintShown;
  }

  /**
   * 소리 출력 — Telegram Android 와 같게 「켠 쪽만」 스피커로. 이어폰·블루투스면 그대로. 받은 쪽은 바꾸지 않는다.
   */
  public static boolean shouldRouteToSpeakerOnLocalStart(
      boolean speakerAlreadyOn, boolean headsetOrBluetoothConnected) {
    return !speakerAlreadyOn && !headsetOrBluetoothConnected;
  }

  /**
   * 서버 거절 이유 → 사용자 문구 종류. 영상 통화 금지 방이면 「이 대화에서는 쓸 수 없음」.
   * 서버 값: lib/trade/enforce-messenger-trade-room-call-policy.ts — store_order_video_calls_disabled ·
   * trade_chat_calls_disabled.
   */
  public static boolean isNotAllowedError(String error) {
    if (error == null) return false;
    return error.contains("store_order_video_calls_disabled")
        || error.contains("trade_chat_calls_disabled");
  }
}
