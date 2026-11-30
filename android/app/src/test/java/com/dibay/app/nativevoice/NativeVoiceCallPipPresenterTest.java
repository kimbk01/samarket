package com.dibay.app.nativevoice;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

import android.app.Application;
import android.app.PictureInPictureParams;
import android.app.RemoteAction;
import android.content.Context;
import android.util.Rational;
import androidx.test.core.app.ApplicationProvider;
import com.dibay.app.R;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

/**
 * 음성→영상 전환 4단계 — 음성 통화 PiP 버튼·비율.
 * 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §15 · SSOT docs/dibay-call-minimized-surface-cta-ssot.md §3.
 * Telegram CallPipActions: 카메라를 쓰던 통화만 카메라 버튼, 영상이 보이면 영상 통화와 같은 비율.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = Application.class)
public class NativeVoiceCallPipPresenterTest {
  private static final String CALL = "pip-presenter-call-1";

  private Context context() {
    return ApplicationProvider.getApplicationContext();
  }

  @Test
  public void plainVoiceCallKeepsMicAndEndAt3x4() {
    PictureInPictureParams params = NativeVoiceCallPipPresenter.buildParams(context(), CALL, false, true, 3);
    assertNotNull(params);
    assertEquals(new Rational(3, 4), params.getAspectRatio());
    List<RemoteAction> actions = params.getActions();
    assertEquals(2, actions.size());
    assertEquals(context().getString(R.string.dibay_call_control_mute), actions.get(0).getTitle().toString());
    assertEquals(context().getString(R.string.dibay_call_end_call), actions.get(1).getTitle().toString());
  }

  @Test
  public void upgradedCallWithCameraOnShowsMicCameraEndAt9x16() {
    PictureInPictureParams params =
        NativeVoiceCallPipPresenter.buildParams(context(), CALL, false, true, 3, true, true, true);
    assertEquals(new Rational(9, 16), params.getAspectRatio());
    List<RemoteAction> actions = params.getActions();
    assertEquals(3, actions.size());
    assertEquals(context().getString(R.string.dibay_video_camera_off), actions.get(1).getTitle().toString());
    assertEquals(context().getString(R.string.dibay_call_end_call), actions.get(2).getTitle().toString());
  }

  @Test
  public void cameraTurnedOffInPipStillOffersCameraOn() {
    PictureInPictureParams params =
        NativeVoiceCallPipPresenter.buildParams(context(), CALL, false, true, 3, true, true, false);
    List<RemoteAction> actions = params.getActions();
    assertEquals(3, actions.size());
    assertEquals(context().getString(R.string.dibay_video_camera_on), actions.get(1).getTitle().toString());
  }

  @Test
  public void onlyPeerVideoNoCameraButtonButVideoAspect() {
    // 상대만 영상(나는 카메라를 안 씀) → Telegram 처럼 카메라 버튼 없음, 영상은 보이므로 9:16.
    PictureInPictureParams params =
        NativeVoiceCallPipPresenter.buildParams(context(), CALL, true, true, 3, true, false, false);
    assertEquals(new Rational(9, 16), params.getAspectRatio());
    List<RemoteAction> actions = params.getActions();
    assertEquals(2, actions.size());
    assertEquals(context().getString(R.string.dibay_call_control_unmute), actions.get(0).getTitle().toString());
  }
}
