package com.dibay.app.nativevoice;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.Application;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/**
 * 음성→영상 전환(레거시 방식) 2단계 Android — 판정 고정.
 * 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §3·§4.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = Application.class)
public class NativeVoiceCallVideoUpgradeTest {
  private static final String CALL = "call-video-upgrade-1";

  @After
  public void tearDown() {
    NativeVoiceCallVideoUpgrade.clear(CALL);
  }

  @Test
  public void videoButtonOnlyWhenConnectedAndBothAppsCapable() {
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.get(CALL);
    // 구버전 상대(서버가 전환 불가) → 회색
    assertFalse(NativeVoiceCallVideoUpgrade.canTapVideo(true, state));
    state.available = true;
    assertTrue(NativeVoiceCallVideoUpgrade.canTapVideo(true, state));
    // 벨 울리는 중·연결 전 → 누를 수 없음(설계 T14)
    assertFalse(NativeVoiceCallVideoUpgrade.canTapVideo(false, state));
    // 서버 긴급 끄기로 불가가 됐어도 이미 켠 카메라는 끌 수 있다
    state.available = false;
    state.localPublishing = true;
    assertTrue(NativeVoiceCallVideoUpgrade.canTapVideo(true, state));
    assertFalse(NativeVoiceCallVideoUpgrade.canTapVideo(true, null));
  }

  @Test
  public void remoteVideoNeedsCameraEnabledAndUnmuted() {
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.get(CALL);
    assertFalse(state.remoteVideoOn());
    state.remoteCameraEnabled = true;
    assertFalse(state.remoteVideoOn());
    state.remoteVideoUnmuted = true;
    assertTrue(state.remoteVideoOn());
    assertTrue(state.anyVideoOn());
    // 상대가 화면 밖으로 가 카메라를 멈추면(enableLocalVideo false) 음성 화면 모양으로
    state.remoteCameraEnabled = false;
    assertFalse(state.anyVideoOn());
  }

  @Test
  public void tapToVideoHintOnlyOncePerCallWhileMyCameraOff() {
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.get(CALL);
    state.remoteCameraEnabled = true;
    state.remoteVideoUnmuted = true;
    assertTrue(NativeVoiceCallVideoUpgrade.shouldShowTapToVideoHint(state));
    state.tapToVideoHintShown = true;
    assertFalse(NativeVoiceCallVideoUpgrade.shouldShowTapToVideoHint(state));
    state.tapToVideoHintShown = false;
    state.localPublishing = true;
    assertFalse(NativeVoiceCallVideoUpgrade.shouldShowTapToVideoHint(state));
  }

  @Test
  public void speakerOnlyWhenNoHeadsetAndNotAlreadyOn() {
    assertTrue(NativeVoiceCallVideoUpgrade.shouldRouteToSpeakerOnLocalStart(false, false));
    assertFalse(NativeVoiceCallVideoUpgrade.shouldRouteToSpeakerOnLocalStart(false, true));
    assertFalse(NativeVoiceCallVideoUpgrade.shouldRouteToSpeakerOnLocalStart(true, false));
  }

  @Test
  public void notAllowedErrorsMatchServerPolicyCodes() {
    assertTrue(NativeVoiceCallVideoUpgrade.isNotAllowedError("store_order_video_calls_disabled"));
    assertTrue(NativeVoiceCallVideoUpgrade.isNotAllowedError("trade_chat_calls_disabled"));
    assertFalse(NativeVoiceCallVideoUpgrade.isNotAllowedError("status=500"));
    assertFalse(NativeVoiceCallVideoUpgrade.isNotAllowedError(null));
  }

  @Test
  public void heartbeatResponseSetsAvailabilityAndServerKind() {
    NativeVoiceCallVideoUpgrade.get(CALL); // 통화 화면이 만든 상태(연결됨)
    NativeVoiceCallApi.applyVideoUpgradeHeartbeat(
        CALL, "{\"ok\":true,\"callKind\":\"voice\",\"videoUpgradeAvailable\":true}");
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.peek(CALL);
    assertNotNull(state);
    assertTrue(state.available);
    assertFalse(state.serverVideo);

    NativeVoiceCallApi.applyVideoUpgradeHeartbeat(
        CALL, "{\"ok\":true,\"callKind\":\"video\",\"videoUpgradeAvailable\":false}");
    assertFalse(state.available);
    assertTrue(state.serverVideo);
  }

  @Test
  public void oldServerResponseWithoutFieldsMeansUnavailable() {
    NativeVoiceCallVideoUpgrade.get(CALL);
    NativeVoiceCallApi.applyVideoUpgradeHeartbeat(CALL, "{\"ok\":true}");
    assertFalse(NativeVoiceCallVideoUpgrade.peek(CALL).available);
    NativeVoiceCallApi.applyVideoUpgradeHeartbeat(CALL, "not json");
    assertFalse(NativeVoiceCallVideoUpgrade.peek(CALL).available);
  }

  @Test
  public void lateHeartbeatAfterCallEndDoesNotRecreateState() {
    // 세션 없음 + 상태 없음(정리 끝) → 늦게 온 응답이 상태를 다시 만들지 않는다
    NativeVoiceCallApi.applyVideoUpgradeHeartbeat(
        CALL, "{\"ok\":true,\"videoUpgradeAvailable\":true}");
    assertNull(NativeVoiceCallVideoUpgrade.peek(CALL));
  }

  @Test
  public void remoteMuteFalseAloneTurnsRemoteVideoOn() {
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.get(CALL);
    NativeVoiceCallVideoUpgrade.applyRemoteMute(state, false);
    assertTrue(state.remoteVideoOn());
    NativeVoiceCallVideoUpgrade.applyRemoteMute(state, true);
    assertFalse(state.remoteVideoOn());
    NativeVoiceCallVideoUpgrade.applyRemoteVideoState(state, true);
    assertTrue(state.remoteVideoOn());
    NativeVoiceCallVideoUpgrade.applyRemoteVideoState(state, false);
    assertFalse(state.remoteVideoOn());
  }

  @Test
  public void clearRemovesCallState() {
    NativeVoiceCallVideoUpgrade.get(CALL).available = true;
    NativeVoiceCallVideoUpgrade.clear(CALL);
    assertNull(NativeVoiceCallVideoUpgrade.peek(CALL));
  }
}
