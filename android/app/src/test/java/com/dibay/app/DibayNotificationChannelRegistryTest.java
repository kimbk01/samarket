package com.dibay.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.app.Application;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;
import androidx.test.core.app.ApplicationProvider;
import java.util.HashMap;
import java.util.Map;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 28, application = Application.class)
public class DibayNotificationChannelRegistryTest {
  private Context context;

  @Before
  public void setUp() {
    context = ApplicationProvider.getApplicationContext();
  }

  @Test
  public void resolveMessageChannelId_usesSsotFromFcmData() {
    Map<String, String> data = new HashMap<>();
    data.put("androidChannelId", "dibay_trade_v1");
    assertEquals("dibay_trade_v1", DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void resolveMessageChannelId_rejectsIncomingCallChannel() {
    Map<String, String> data = new HashMap<>();
    data.put("androidChannelId", "dibay_calls_incoming_v7");
    assertEquals(
        DibayNotificationChannelRegistry.DEFAULT_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void resolveMessageChannelId_rejectsMissedCallChannel() {
    Map<String, String> data = new HashMap<>();
    data.put("android_channel_id", "dibay_calls_missed_v1");
    assertEquals(
        DibayNotificationChannelRegistry.DEFAULT_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void resolveMessageChannelId_fallbackWhenMissing() {
    assertEquals(
        DibayNotificationChannelRegistry.DEFAULT_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(new HashMap<>()));
  }

  @Test
  public void ensureMessageChannel_createsSsotChannel() {
    String id = DibayNotificationChannelRegistry.ensureMessageChannel(context, "dibay_delivery_v1");
    assertEquals("dibay_delivery_v1", id);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      NotificationManager nm = context.getSystemService(NotificationManager.class);
      assertTrue(nm.getNotificationChannel("dibay_delivery_v1") != null);
    }
  }

  @Test
  public void isCallChannelId_detectsNativeVoiceIncoming() {
    assertTrue(DibayNotificationChannelRegistry.isCallChannelId("dibay_native_voice_incoming"));
    assertTrue(DibayNotificationChannelRegistry.isCallChannelId("dibay_native_voice_incoming_v2"));
    assertTrue(DibayNotificationChannelRegistry.isCallChannelId("dibay_native_video_incoming_v2"));
    assertFalse(DibayNotificationChannelRegistry.isAllowedMessageChannelId("dibay_native_voice_incoming"));
    assertFalse(DibayNotificationChannelRegistry.isAllowedMessageChannelId("dibay_native_voice_incoming_v2"));
  }

  @Test
  public void resolveMessageChannelId_soundModeSilentUsesSilentChannel() {
    Map<String, String> data = new HashMap<>();
    data.put("androidChannelId", "dibay_trade_v1");
    data.put("soundMode", "silent");
    assertEquals(
        DibayNotificationChannelRegistry.SILENT_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void resolveMessageChannelId_soundModeNoVibrateUsesNoVibrateChannel() {
    Map<String, String> data = new HashMap<>();
    data.put("soundMode", "no_vibrate");
    assertEquals(
        DibayNotificationChannelRegistry.NO_VIBRATE_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void resolveMessageChannelId_unknownSoundModeKeepsBaseChannel() {
    Map<String, String> data = new HashMap<>();
    data.put("androidChannelId", "dibay_trade_v1");
    data.put("soundMode", "loud");
    assertEquals("dibay_trade_v1", DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void quietChannels_areNotCallChannels() {
    assertFalse(DibayNotificationChannelRegistry.isCallChannelId(DibayNotificationChannelRegistry.SILENT_MESSAGE_CHANNEL_ID));
    assertFalse(DibayNotificationChannelRegistry.isCallChannelId(DibayNotificationChannelRegistry.NO_VIBRATE_MESSAGE_CHANNEL_ID));
  }

  @Test
  public void ensureMessageChannel_silentChannelHasNoSoundNoVibration() {
    String id =
        DibayNotificationChannelRegistry.ensureMessageChannel(
            context, DibayNotificationChannelRegistry.SILENT_MESSAGE_CHANNEL_ID);
    assertEquals(DibayNotificationChannelRegistry.SILENT_MESSAGE_CHANNEL_ID, id);
    NotificationManager nm = context.getSystemService(NotificationManager.class);
    android.app.NotificationChannel ch = nm.getNotificationChannel(id);
    assertTrue(ch != null);
    assertTrue(ch.getSound() == null);
    assertFalse(ch.shouldVibrate());
  }

  @Test
  public void ensureMessageChannel_noVibrateChannelKeepsSoundWithoutVibration() {
    String id =
        DibayNotificationChannelRegistry.ensureMessageChannel(
            context, DibayNotificationChannelRegistry.NO_VIBRATE_MESSAGE_CHANNEL_ID);
    NotificationManager nm = context.getSystemService(NotificationManager.class);
    android.app.NotificationChannel ch = nm.getNotificationChannel(id);
    assertTrue(ch != null);
    assertTrue(ch.getSound() != null);
    assertFalse(ch.shouldVibrate());
  }

  @Test
  public void legacyDefaults_followSoundMode() {
    Map<String, String> data = new HashMap<>();
    assertEquals(
        android.app.Notification.DEFAULT_ALL,
        DibayNotificationChannelRegistry.legacyNotificationDefaultsForFcmData(data));
    assertEquals(
        android.app.Notification.DEFAULT_ALL,
        DibayNotificationChannelRegistry.legacyNotificationDefaultsForFcmData(null));
    data.put("soundMode", "silent");
    assertEquals(
        android.app.Notification.DEFAULT_LIGHTS,
        DibayNotificationChannelRegistry.legacyNotificationDefaultsForFcmData(data));
    data.put("soundMode", "no_vibrate");
    assertEquals(
        android.app.Notification.DEFAULT_SOUND | android.app.Notification.DEFAULT_LIGHTS,
        DibayNotificationChannelRegistry.legacyNotificationDefaultsForFcmData(data));
  }

  // ---------------------------------------------------------------- 3단계 3-2 (2026-12-03)

  @Test
  public void v2Base_usesBenefitChannelWhenRegistered() {
    Map<String, String> data = new HashMap<>();
    data.put("androidChannelId", "dibay_admin_notice_v1");
    data.put("androidChannelIdV2", "dibay_benefit_v1");
    assertEquals(
        DibayNotificationChannelRegistry.BENEFIT_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void v2Base_unknownOrCallValueFallsBackToOldField() {
    Map<String, String> data = new HashMap<>();
    data.put("androidChannelId", "dibay_admin_notice_v1");
    data.put("androidChannelIdV2", "dibay_future_v9");
    assertEquals("dibay_admin_notice_v1", DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
    data.put("androidChannelIdV2", "dibay_calls_incoming_v7");
    assertEquals("dibay_admin_notice_v1", DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void oldFieldOnly_keepsAdminNoticeChannel() {
    Map<String, String> data = new HashMap<>();
    data.put("androidChannelId", "dibay_admin_notice_v1");
    assertEquals("dibay_admin_notice_v1", DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void silentWithV2SilentVibrate_usesSilentVibrateChannel() {
    Map<String, String> data = new HashMap<>();
    data.put("androidChannelId", "dibay_admin_notice_v1");
    data.put("soundMode", "silent");
    data.put("soundModeV2", "silent_vibrate");
    assertEquals(
        DibayNotificationChannelRegistry.SILENT_VIBRATE_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
  }

  @Test
  public void silentWithoutV2_staysSilentChannel_andV2AloneIsIgnored() {
    Map<String, String> data = new HashMap<>();
    data.put("androidChannelId", "dibay_trade_v1");
    data.put("soundMode", "silent");
    assertEquals(
        DibayNotificationChannelRegistry.SILENT_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
    data.put("soundModeV2", "loud");
    assertEquals(
        DibayNotificationChannelRegistry.SILENT_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data));
    Map<String, String> v2Only = new HashMap<>();
    v2Only.put("androidChannelId", "dibay_trade_v1");
    v2Only.put("soundModeV2", "silent_vibrate");
    assertEquals("dibay_trade_v1", DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(v2Only));
    Map<String, String> noVibrate = new HashMap<>();
    noVibrate.put("soundMode", "no_vibrate");
    noVibrate.put("soundModeV2", "silent_vibrate");
    assertEquals(
        DibayNotificationChannelRegistry.NO_VIBRATE_MESSAGE_CHANNEL_ID,
        DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(noVibrate));
  }

  @Test
  public void ensureMessageChannel_silentVibrateChannelHasNoSoundButVibrates() {
    String id =
        DibayNotificationChannelRegistry.ensureMessageChannel(
            context, DibayNotificationChannelRegistry.SILENT_VIBRATE_MESSAGE_CHANNEL_ID);
    assertEquals(DibayNotificationChannelRegistry.SILENT_VIBRATE_MESSAGE_CHANNEL_ID, id);
    NotificationManager nm = context.getSystemService(NotificationManager.class);
    android.app.NotificationChannel ch = nm.getNotificationChannel(id);
    assertTrue(ch != null);
    assertTrue(ch.getSound() == null);
    assertTrue(ch.shouldVibrate());
  }

  @Test
  public void benefitChannel_inheritsBlockedAdminNoticeSettings() {
    NotificationManager nm = context.getSystemService(NotificationManager.class);
    android.app.NotificationChannel notice =
        new android.app.NotificationChannel(
            "dibay_admin_notice_v1", "공지 알림", NotificationManager.IMPORTANCE_NONE);
    notice.enableVibration(false);
    notice.setShowBadge(false);
    notice.setLockscreenVisibility(android.app.Notification.VISIBILITY_SECRET);
    nm.createNotificationChannel(notice);
    DibayNotificationChannelRegistry.ensureMessageChannel(
        context, DibayNotificationChannelRegistry.BENEFIT_MESSAGE_CHANNEL_ID);
    android.app.NotificationChannel benefit =
        nm.getNotificationChannel(DibayNotificationChannelRegistry.BENEFIT_MESSAGE_CHANNEL_ID);
    assertTrue(benefit != null);
    assertEquals(NotificationManager.IMPORTANCE_NONE, benefit.getImportance());
    assertFalse(benefit.shouldVibrate());
    assertFalse(benefit.canShowBadge());
    assertEquals(android.app.Notification.VISIBILITY_SECRET, benefit.getLockscreenVisibility());
  }

  @Test
  public void benefitChannel_withoutAdminNoticeChannel_usesDefaults() {
    DibayNotificationChannelRegistry.ensureMessageChannel(
        context, DibayNotificationChannelRegistry.BENEFIT_MESSAGE_CHANNEL_ID);
    NotificationManager nm = context.getSystemService(NotificationManager.class);
    android.app.NotificationChannel benefit =
        nm.getNotificationChannel(DibayNotificationChannelRegistry.BENEFIT_MESSAGE_CHANNEL_ID);
    assertTrue(benefit != null);
    assertEquals(NotificationManager.IMPORTANCE_HIGH, benefit.getImportance());
    assertTrue(benefit.shouldVibrate());
    assertEquals(null, DibayNotificationChannelRegistry.inheritSourceChannelId("dibay_trade_v1"));
  }

  @Test
  public void newChannels_areNotCallChannels() {
    assertFalse(DibayNotificationChannelRegistry.isCallChannelId(DibayNotificationChannelRegistry.BENEFIT_MESSAGE_CHANNEL_ID));
    assertFalse(
        DibayNotificationChannelRegistry.isCallChannelId(
            DibayNotificationChannelRegistry.SILENT_VIBRATE_MESSAGE_CHANNEL_ID));
  }

  @Test
  public void legacyDefaults_silentVibrateKeepsVibration() {
    Map<String, String> data = new HashMap<>();
    data.put("soundMode", "silent");
    data.put("soundModeV2", "silent_vibrate");
    assertEquals(
        android.app.Notification.DEFAULT_VIBRATE | android.app.Notification.DEFAULT_LIGHTS,
        DibayNotificationChannelRegistry.legacyNotificationDefaultsForFcmData(data));
  }
}
