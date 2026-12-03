package com.dibay.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

/**
 * Incoming ring SSOT — notification channel stays silent to avoid double ring.
 *
 * <p>Volume-domain contract (product): HW volume keys during incoming ring MUST adjust
 * {@link AudioManager#STREAM_RING}, never STREAM_MUSIC. Do not reuse outgoing ringback's
 * in-call signalling usage here — that maps volume away from ringer.
 *
 * <p>어드민 알림음 4단계 B (docs/audit/admin-notifications-stage4-call-ring-design-2026-12-03.md): 어드민 볼륨 비율을
 * 플레이어 음량({@link MediaPlayer#setVolume} · API 28+ {@link Ringtone#setVolume})으로만 곱한다. 기기 벨 음량(STREAM_RING)
 * 위에 비율이 얹히는 것이며 AudioAttributes·반복·채널·종료는 그대로. 무음·진동 모드는 지금처럼 소리 없음(STREAM_ALARM 우회 없음).
 */
public final class DibayForegroundRingtone {
  private static final String TAG = "DIBAY_CALL";
  private static Ringtone active;
  private static MediaPlayer activePlayer;
  /** Robolectric unit tests — 마지막 start 에 적용하려 한 비율. */
  static volatile float lastStartVolumeForTests = -1f;

  private DibayForegroundRingtone() {}

  public static void start(Context context, String callId) {
    start(context, callId, null, IncomingCallRingtoneSsotCache.POLICY_DEFAULT);
  }

  public static void start(Context context, String callId, String ringtoneUrl) {
    start(context, callId, ringtoneUrl, null);
  }

  public static void start(Context context, String callId, String ringtoneUrl, String policy) {
    start(context, callId, ringtoneUrl, policy, IncomingCallRingtoneSsotCache.DEFAULT_VOLUME);
  }

  public static void start(
      Context context, String callId, String ringtoneUrl, String policy, float volume) {
    if (context == null) return;
    float ringVolume = normalizeVolume(volume);
    lastStartVolumeForTests = ringVolume;
    stop(null);
    String sid = callId != null ? callId.trim() : "";
    Context app = context.getApplicationContext();
    String resolvedPolicy =
        IncomingCallRingtoneSsotCache.normalizePolicy(policy, ringtoneUrl);

    if (IncomingCallRingtoneSsotCache.POLICY_SILENT.equals(resolvedPolicy)) {
      Log.i(
          TAG,
          "[DIBAY_CALL] native_call_ringtone_silent callId="
              + sid
              + " reason=admin_disabled source=native_foreground");
      return;
    }

    if (IncomingCallRingtoneSsotCache.POLICY_CUSTOM.equals(resolvedPolicy)
        && ringtoneUrl != null
        && !ringtoneUrl.trim().isEmpty()) {
      if (startAdminRingtone(app, sid, ringtoneUrl.trim(), ringVolume)) {
        return;
      }
      Log.i(
          TAG,
          "[DIBAY_CALL] native_call_ringtone_custom_load_failed_fallback callId="
              + sid
              + " reason=custom_load_failed");
    }

    startDefaultRingtone(app, sid, ringVolume);
  }

  /** 0.2~1 밖·NaN 이면 1.0 (지금 그대로). */
  static float normalizeVolume(float volume) {
    if (Float.isNaN(volume)
        || volume < IncomingCallRingtoneSsotCache.MIN_VOLUME
        || volume > IncomingCallRingtoneSsotCache.DEFAULT_VOLUME) {
      return IncomingCallRingtoneSsotCache.DEFAULT_VOLUME;
    }
    return volume;
  }

  /** MediaPlayer 음량 비율 — 1.0 이면 부르지 않는다(지금 그대로). */
  static void applyPlayerVolume(MediaPlayer player, float volume) {
    if (player == null || volume >= IncomingCallRingtoneSsotCache.DEFAULT_VOLUME) return;
    player.setVolume(volume, volume);
  }

  /** Ringtone 음량 비율 — API 28+ 만(그 미만은 지금 그대로), 1.0 이면 부르지 않는다. */
  static boolean applyRingtoneVolume(Ringtone ringtone, float volume) {
    if (ringtone == null || volume >= IncomingCallRingtoneSsotCache.DEFAULT_VOLUME) return false;
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false;
    ringtone.setVolume(volume);
    return true;
  }

  /**
   * Incoming ringtone volume domain = system ringer.
   *
   * <p>Always {@link AudioAttributes#USAGE_NOTIFICATION_RINGTONE} + legacy {@link
   * AudioManager#STREAM_RING}. On API 36 devices, the prior API≥34 branch that used in-call
   * signalling usage for incoming MediaPlayer left MODE_NORMAL volume keys on STREAM_MUSIC while
   * RING index stayed unchanged — product failure for ringer volume control.
   */
  private static AudioAttributes buildRingAudioAttributes() {
    return new AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .setLegacyStreamType(AudioManager.STREAM_RING)
        .build();
  }

  private static boolean startAdminRingtone(
      Context app, String callId, String ringtoneUrl, float volume) {
    try {
      Uri uri = Uri.parse(ringtoneUrl);
      String scheme = uri != null ? uri.getScheme() : null;
      boolean remote = "http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme);
      boolean local = "file".equalsIgnoreCase(scheme) || "content".equalsIgnoreCase(scheme);
      if (!remote && !local) {
        Log.w(
            TAG,
            "[DIBAY_CALL] native_call_ringtone_admin_play_failed_fallback callId="
                + callId
                + " reason=unsupported_uri_scheme");
        return false;
      }

      MediaPlayer player = new MediaPlayer();
      player.setAudioAttributes(buildRingAudioAttributes());
      player.setLooping(true);
      if (remote) {
        player.setDataSource(ringtoneUrl);
      } else {
        player.setDataSource(app, uri);
      }
      applyPlayerVolume(player, volume);
      player.setOnPreparedListener(
          prepared -> {
            try {
              prepared.start();
              Log.i(
                  TAG,
                  "[DIBAY_CALL] native_call_ringtone_admin_play_success callId=" + callId);
              DibayCallLog.once("ring_start", callId, "source=native_foreground_admin_url");
            } catch (Exception e) {
              Log.w(
                  TAG,
                  "[DIBAY_CALL] native_call_ringtone_admin_play_failed_fallback callId="
                      + callId
                      + " err="
                      + e.getMessage());
              releasePlayer();
              startDefaultRingtone(app, callId, volume);
            }
          });
      player.setOnErrorListener(
          (mp, what, extra) -> {
            Log.w(
                TAG,
                "[DIBAY_CALL] native_call_ringtone_admin_play_failed_fallback callId="
                    + callId
                    + " what="
                    + what
                    + " extra="
                    + extra);
            releasePlayer();
            startDefaultRingtone(app, callId, volume);
            return true;
          });
      activePlayer = player;
      Log.i(TAG, "[DIBAY_CALL] native_call_ringtone_admin_play_start callId=" + callId);
      player.prepareAsync();
      return true;
    } catch (Exception e) {
      Log.w(
          TAG,
          "[DIBAY_CALL] native_call_ringtone_admin_play_failed_fallback callId="
              + callId
              + " err="
              + e.getMessage());
      releasePlayer();
      return false;
    }
  }

  private static void startDefaultRingtone(Context app, String callId, float volume) {
    try {
      Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
      if (uri == null) return;
      Ringtone ringtone = RingtoneManager.getRingtone(app, uri);
      if (ringtone == null) return;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
        ringtone.setAudioAttributes(buildRingAudioAttributes());
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        ringtone.setLooping(true);
      }
      applyRingtoneVolume(ringtone, volume);
      ringtone.play();
      active = ringtone;
      Log.i(TAG, "[DIBAY_CALL] native_call_ringtone_default_fallback callId=" + callId);
      DibayCallLog.once("ring_start", callId, "source=native_foreground");
    } catch (Exception e) {
      Log.w(TAG, "[DIBAY_CALL] ring_start_failed err=" + e.getMessage());
    }
  }

  public static void stop(String callId) {
    boolean playerReleased = releasePlayer();
    boolean ringtoneReleased = releaseRingtone();
    boolean released = playerReleased || ringtoneReleased;
    if (callId != null && !callId.trim().isEmpty()) {
      String sid = callId.trim();
      DibayCallLog.once("ring_stop", sid, "source=native_foreground");
      Log.i(TAG, "[DIBAY_CALL] native_call_ringtone_stop_release callId=" + sid);
    } else if (released) {
      Log.i(TAG, "[DIBAY_CALL] native_call_ringtone_stop_release callId=");
    }
  }

  private static boolean releaseRingtone() {
    if (active == null) return false;
    try {
      active.stop();
    } catch (Exception ignored) {
    }
    active = null;
    return true;
  }

  private static boolean releasePlayer() {
    if (activePlayer == null) return false;
    try {
      if (activePlayer.isPlaying()) {
        activePlayer.stop();
      }
    } catch (Exception ignored) {
    }
    try {
      activePlayer.reset();
    } catch (Exception ignored) {
    }
    try {
      activePlayer.release();
    } catch (Exception ignored) {
    }
    activePlayer = null;
    return true;
  }
}
