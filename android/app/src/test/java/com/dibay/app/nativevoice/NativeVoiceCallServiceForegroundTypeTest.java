package com.dibay.app.nativevoice;

import static org.junit.Assert.assertEquals;

import android.Manifest;
import android.app.Application;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import androidx.test.core.app.ApplicationProvider;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.Shadows;
import org.robolectric.annotation.Config;

/**
 * 음성→영상 전환 2단계 — 음성 통화 FGS 종류.
 * 매니페스트에 카메라를 더해도 일반 음성 통화는 지금까지와 같은 「전화·마이크」로만 시작해야 한다(카메라 권한 없는 기기
 * 회귀 방지). 영상을 켠 통화만 카메라를 더한다. 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §4-5.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = Application.class)
public class NativeVoiceCallServiceForegroundTypeTest {
  private static final String CALL = "fgs-type-call-1";
  private static final int VOICE_TYPES =
      ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL | ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
  private Context context;

  @Before
  public void setUp() {
    context = ApplicationProvider.getApplicationContext();
    NativeVoiceCallService.resetOwnerForTests();
  }

  @After
  public void tearDown() {
    NativeVoiceCallService.setCameraActive(context, CALL, false);
    NativeVoiceCallService.resetOwnerForTests();
  }

  private NativeVoiceCallService startWith(String action) {
    Intent intent = new Intent(context, NativeVoiceCallService.class);
    intent.setAction(action);
    intent.putExtra("callId", CALL);
    return Robolectric.buildService(NativeVoiceCallService.class, intent).create().startCommand(0, 1).get();
  }

  @Test
  public void plainVoiceCallStartsWithPhoneCallAndMicrophoneOnly() {
    NativeVoiceCallService.startConnected(context, CALL);
    NativeVoiceCallService service = startWith("com.dibay.app.nativevoice.CONNECTED");
    assertEquals(VOICE_TYPES, service.getForegroundServiceType());
  }

  @Test
  public void ringingVoiceCallAlsoWithoutCamera() {
    NativeVoiceCallService.startRinging(context, CALL);
    NativeVoiceCallService service = startWith("com.dibay.app.nativevoice.RINGING");
    assertEquals(VOICE_TYPES, service.getForegroundServiceType());
  }

  @Test
  public void videoUpgradeAddsCameraWhenPermissionGranted() {
    Shadows.shadowOf((Application) context).grantPermissions(Manifest.permission.CAMERA);
    NativeVoiceCallService.startConnected(context, CALL);
    NativeVoiceCallService.setCameraActive(context, CALL, true);
    NativeVoiceCallService service = startWith("com.dibay.app.nativevoice.CAMERA");
    assertEquals(
        VOICE_TYPES | ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA, service.getForegroundServiceType());
  }

  @Test
  public void videoUpgradeWithoutCameraPermissionStaysVoiceTypes() {
    Shadows.shadowOf((Application) context).denyPermissions(Manifest.permission.CAMERA);
    NativeVoiceCallService.startConnected(context, CALL);
    NativeVoiceCallService.setCameraActive(context, CALL, true);
    NativeVoiceCallService service = startWith("com.dibay.app.nativevoice.CAMERA");
    assertEquals(VOICE_TYPES, service.getForegroundServiceType());
  }

  @Test
  public void otherCallCannotTurnOnCamera() {
    Shadows.shadowOf((Application) context).grantPermissions(Manifest.permission.CAMERA);
    NativeVoiceCallService.startConnected(context, CALL);
    NativeVoiceCallService.setCameraActive(context, "other-call", true);
    NativeVoiceCallService service = startWith("com.dibay.app.nativevoice.CONNECTED");
    assertEquals(VOICE_TYPES, service.getForegroundServiceType());
  }
}
