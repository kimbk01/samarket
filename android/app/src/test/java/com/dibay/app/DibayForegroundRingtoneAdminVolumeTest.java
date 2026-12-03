package com.dibay.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.content.Context;
import android.media.AudioAttributes;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import androidx.test.core.app.ApplicationProvider;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowMediaPlayer;

/**
 * 어드민 알림음 4단계 B — 수신 벨 볼륨 비율(FCM ringtone_volume).
 * 필드 없음·이상값 = 1.0(지금 그대로), 0.2~1 = 플레이어 음량 비율. AudioAttributes(STREAM_RING) 는 그대로.
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34, application = Application.class)
public class DibayForegroundRingtoneAdminVolumeTest {
  private Context context;

  @Before
  public void setUp() {
    context = ApplicationProvider.getApplicationContext();
    IncomingCallRingtoneSsotCache.clearForTests();
    IncomingCallRingOwner.clearForTests();
    DibayForegroundRingtone.lastStartVolumeForTests = -1f;
  }

  @After
  public void tearDown() {
    IncomingCallRingOwner.stopAll(context);
    IncomingCallRingtoneSsotCache.clearForTests();
    IncomingCallRingOwner.clearForTests();
  }

  @Test
  public void parseVolume_missingOrInvalid_isFullVolume() {
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.parseVolume(null), 0f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.parseVolume(""), 0f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.parseVolume("abc"), 0f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.parseVolume("NaN"), 0f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.parseVolume("0.1"), 0f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.parseVolume("0"), 0f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.parseVolume("1.5"), 0f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.parseVolume("-0.5"), 0f);
  }

  @Test
  public void parseVolume_inRange_keepsRatio() {
    assertEquals(0.2f, IncomingCallRingtoneSsotCache.parseVolume("0.2"), 0.0001f);
    assertEquals(0.7f, IncomingCallRingtoneSsotCache.parseVolume(" 0.7 "), 0.0001f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.parseVolume("1"), 0f);
  }

  @Test
  public void volumeCache_isCallIdScoped_andClearedWithCall() {
    IncomingCallRingtoneSsotCache.putVolume("call-a", "0.3");
    IncomingCallRingtoneSsotCache.putVolume("call-b", null);
    assertEquals(0.3f, IncomingCallRingtoneSsotCache.volumeForCallId("call-a"), 0.0001f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.volumeForCallId("call-b"), 0f);
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.volumeForCallId("unknown"), 0f);
    IncomingCallRingtoneSsotCache.clear("call-a");
    assertEquals(1.0f, IncomingCallRingtoneSsotCache.volumeForCallId("call-a"), 0f);
  }

  @Test
  public void ringOwner_passesCachedVolume_toForegroundRingtone() {
    IncomingCallRingtoneSsotCache.putVolume("vol-call-1", "0.4");
    assertTrue(IncomingCallRingOwner.start(context, "vol-call-1"));
    assertEquals(0.4f, DibayForegroundRingtone.lastStartVolumeForTests, 0.0001f);
  }

  @Test
  public void ringOwner_withoutVolumeField_startsAtFullVolume() {
    assertTrue(IncomingCallRingOwner.start(context, "vol-call-2"));
    assertEquals(1.0f, DibayForegroundRingtone.lastStartVolumeForTests, 0f);
  }

  @Test
  public void ringOwner_silentPolicy_doesNotStartRingtone() {
    IncomingCallRingtoneSsotCache.put("vol-call-3", null, "call_incoming_voice", "A", "silent", "audio");
    IncomingCallRingtoneSsotCache.putVolume("vol-call-3", "0.5");
    assertTrue(IncomingCallRingOwner.start(context, "vol-call-3"));
    assertEquals(-1f, DibayForegroundRingtone.lastStartVolumeForTests, 0f);
  }

  @Test
  public void normalizeVolume_outOfRange_isFullVolume() {
    assertEquals(1.0f, DibayForegroundRingtone.normalizeVolume(Float.NaN), 0f);
    assertEquals(1.0f, DibayForegroundRingtone.normalizeVolume(0.05f), 0f);
    assertEquals(1.0f, DibayForegroundRingtone.normalizeVolume(3f), 0f);
    assertEquals(0.5f, DibayForegroundRingtone.normalizeVolume(0.5f), 0f);
  }

  @Test
  public void applyPlayerVolume_setsBothChannels_andKeepsRingAttributes() {
    MediaPlayer player = new MediaPlayer();
    player.setAudioAttributes(
        new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .setLegacyStreamType(android.media.AudioManager.STREAM_RING)
            .build());
    DibayForegroundRingtone.applyPlayerVolume(player, 0.3f);
    ShadowMediaPlayer shadow = shadowOf(player);
    assertEquals(0.3f, shadow.getLeftVolume(), 0.0001f);
    assertEquals(0.3f, shadow.getRightVolume(), 0.0001f);
    player.release();
  }

  @Test
  public void applyPlayerVolume_fullVolume_leavesPlayerUntouched() {
    MediaPlayer player = new MediaPlayer();
    ShadowMediaPlayer shadow = shadowOf(player);
    float initialLeft = shadow.getLeftVolume();
    float initialRight = shadow.getRightVolume();
    DibayForegroundRingtone.applyPlayerVolume(player, 1.0f);
    // 1.0 = setVolume 을 부르지 않는다(플레이어 기본값 그대로 — 지금 동작과 같음).
    assertEquals(initialLeft, shadow.getLeftVolume(), 0f);
    assertEquals(initialRight, shadow.getRightVolume(), 0f);
    player.release();
  }

  @Test
  public void applyRingtoneVolume_api28Plus_setsRatio() {
    Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
    Ringtone ringtone = RingtoneManager.getRingtone(context, uri);
    if (ringtone == null) {
      // Robolectric 에 기본 벨 파일이 없어 null — 숨은 생성자(API 34 `Ringtone(Context, boolean)`)로 같은 클래스를 만든다.
      try {
        java.lang.reflect.Constructor<Ringtone> c =
            Ringtone.class.getDeclaredConstructor(Context.class, boolean.class);
        c.setAccessible(true);
        ringtone = c.newInstance(context, true);
      } catch (Exception ignored) {
        ringtone = null;
      }
    }
    // 그래도 만들 수 없으면 건너뜀(skipped 로 보고) — 판단 불가를 PASS 로 세지 않는다.
    org.junit.Assume.assumeNotNull(ringtone);
    assertTrue(DibayForegroundRingtone.applyRingtoneVolume(ringtone, 0.25f));
    assertEquals(0.25f, ringtone.getVolume(), 0.0001f);
    assertFalse(DibayForegroundRingtone.applyRingtoneVolume(ringtone, 1.0f));
  }
}
