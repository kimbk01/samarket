package com.dibay.app.nativevoice;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.IBinder;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import com.dibay.app.IncomingCallUiCopy;
import com.dibay.app.R;
import com.dibay.app.DibayNativeLocale;

/** Foreground service for native voice calls. WebView is not involved. */
public class NativeVoiceCallService extends Service {
  /**
   * A-3 (2026-10-27): versioned silent FGS channel. The v1 channel was created with the system
   * default notification sound, so the first CONNECTING post played it ("띠딕" on answer).
   * An existing channel's sound cannot be changed by the app — new id, same as video v2.
   */
  public static final String CHANNEL_ID = "dibay_native_voice_call_v2";
  /** @deprecated v1 channel with default sound — do not create/post new ongoing FGS here. */
  public static final String LEGACY_CHANNEL_ID = "dibay_native_voice_call";
  /** SSOT §5 — 통화 전용 알림 묶음. 일반 DIBAY 알림과 OS 자동 묶음 금지. */
  static final String CALL_NOTIFICATION_GROUP = "dibay.call.ongoing";
  /** 첫 연결 시각(벽시계) — 알림 통화 시간. STOP 에서 지운다. */
  private static final java.util.concurrent.ConcurrentHashMap<String, Long> CONNECTED_WALL_AT =
      new java.util.concurrent.ConcurrentHashMap<>();
  private static final int NOTIFICATION_ID = 93001;
  private static final String ACTION_RINGING = "com.dibay.app.nativevoice.RINGING";
  private static final String ACTION_CONNECTING = "com.dibay.app.nativevoice.CONNECTING";
  private static final String ACTION_CONNECTED = "com.dibay.app.nativevoice.CONNECTED";
  private static final String ACTION_STOP = "com.dibay.app.nativevoice.STOP";
  /** 음성→영상 전환 — 연결된 통화의 FGS 종류만 다시 지정(카메라 추가·제거). 알림·오디오 포커스는 그대로. */
  private static final String ACTION_CAMERA = "com.dibay.app.nativevoice.CAMERA";
  /** 카메라를 쓰는 통화(전환 중). null = 카메라 없음 → 기존과 같은 종류(전화·마이크)만. */
  private static volatile String cameraCallId;
  private static final String EXTRA_CALL_ID = "callId";
  /**
   * 소유권 정리 (call-termination-authority-audit §2-3, A5): FGS·진행 중 알림은 알림 ID 가 하나라서, 지금 이
   * 서비스를 쓰는 callId 를 기억하고 같은 callId 의 정지만 받는다. 다른 통화 정리가 현재 통화 FGS 를 끊지 않게 한다.
   */
  private static final Object OWNER_LOCK = new Object();
  private static volatile String ownerCallId;

  private AudioFocusRequest audioFocusRequest;

  public static void startRinging(Context context, String callId) {
    start(context, callId, ACTION_RINGING);
  }

  public static void startConnecting(Context context, String callId) {
    start(context, callId, ACTION_CONNECTING);
  }

  public static void startConnected(Context context, String callId) {
    start(context, callId, ACTION_CONNECTED);
  }

  /**
   * Android 14+ 는 통화 중 카메라를 쓰려면 FGS 종류에 카메라가 있어야 한다. 화면이 보일 때(전환 버튼·화면 복귀)만 부른다.
   * 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §4-5.
   */
  public static void setCameraActive(Context context, String callId, boolean active) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    String sid = callId.trim();
    String owner = ownerCallId;
    if (owner == null || !owner.equals(sid)) return;
    String next = active ? sid : null;
    if (next == null ? cameraCallId == null : next.equals(cameraCallId)) return;
    String previous = cameraCallId;
    cameraCallId = next;
    NativeVoiceCallLog.info("native_call_service_camera_type", sid, "active=" + active);
    Intent intent = new Intent(context, NativeVoiceCallService.class);
    intent.setAction(ACTION_CAMERA);
    intent.putExtra(EXTRA_CALL_ID, sid);
    try {
      context.startService(intent);
    } catch (RuntimeException error) {
      // 실패하면 기록을 되돌려 다음 요청(화면 복귀 등)에서 다시 시도한다.
      cameraCallId = previous;
      NativeVoiceCallLog.warn(
          "native_call_service_camera_type_failed", sid, "err=" + error.getClass().getSimpleName());
    }
  }

  public static void stop(Context context, String callId, String reason) {
    if (context == null) return;
    String sid = callId != null ? callId.trim() : "";
    synchronized (OWNER_LOCK) {
      String owner = ownerCallId;
      if (owner != null && !owner.equals(sid)) {
        NativeVoiceCallLog.info(
            "native_call_service_stop_skip_foreign_owner",
            sid,
            "owner=" + owner + " reason=" + (reason != null ? reason : ""));
        return;
      }
      ownerCallId = null;
    }
    stopNow(context, sid, reason);
  }

  /** ⑥ 고아 회수 — 이 lane 에 살아 있는 세션이 0개일 때만 호출. 소유 기록과 관계없이 정지한다. */
  public static void stopOrphan(Context context, String reason) {
    if (context == null) return;
    String owner;
    synchronized (OWNER_LOCK) {
      owner = ownerCallId;
      ownerCallId = null;
    }
    NativeVoiceCallLog.info(
        "native_call_service_orphan_stop", owner != null ? owner : "none", "reason=" + (reason != null ? reason : ""));
    stopNow(context, owner != null ? owner : "", reason);
  }

  /** 현재 FGS 소유 callId (없으면 null). Runtime 고아 회수·테스트용. */
  static String currentOwnerCallId() {
    return ownerCallId;
  }

  static void resetOwnerForTests() {
    ownerCallId = null;
  }

  private static void stopNow(Context context, String callId, String reason) {
    Context app = context.getApplicationContext();
    NotificationManager manager = (NotificationManager) app.getSystemService(Context.NOTIFICATION_SERVICE);
    if (manager != null) {
      manager.cancel(NOTIFICATION_ID);
    }
    Intent intent = new Intent(app, NativeVoiceCallService.class);
    intent.setAction(ACTION_STOP);
    intent.putExtra(EXTRA_CALL_ID, callId);
    intent.putExtra("reason", reason != null ? reason : "stop");
    app.startService(intent);
  }

  private static void start(Context context, String callId, String action) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    synchronized (OWNER_LOCK) {
      ownerCallId = callId.trim();
    }
    Intent intent = new Intent(context, NativeVoiceCallService.class);
    intent.setAction(action);
    intent.putExtra(EXTRA_CALL_ID, callId.trim());
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.startForegroundService(intent);
    } else {
      context.startService(intent);
    }
  }

  @Override
  public int onStartCommand(Intent intent, int flags, int startId) {
    if (intent == null) {
      // START_STICKY restart with null intent — do not re-promote ghost FGS.
      releaseAudioFocus();
      stopForeground(true);
      stopSelf();
      return START_NOT_STICKY;
    }
    String action = intent.getAction() != null ? intent.getAction() : "";
    String callId = intent.getStringExtra(EXTRA_CALL_ID);
    if (callId == null || callId.trim().isEmpty()) {
      callId = "unknown";
    }
    if (ACTION_STOP.equals(action)) {
      CONNECTED_WALL_AT.remove(callId);
      if (callId.equals(cameraCallId)) cameraCallId = null;
      String owner = ownerCallId;
      if (owner != null && !owner.equals(callId)) {
        // 이전 통화의 STOP 이 새 통화 START 뒤에 도착 — 새 통화 FGS 를 끊지 않는다.
        NativeVoiceCallLog.info("native_call_service_stop_intent_stale", callId, "owner=" + owner);
        return START_NOT_STICKY;
      }
      releaseAudioFocus();
      stopForeground(true);
      stopSelf();
      return START_NOT_STICKY;
    }
    ensureChannel();
    if (ACTION_CONNECTED.equals(action) || ACTION_CONNECTING.equals(action)) {
      requestAudioFocus(callId);
    }
    if (ACTION_CAMERA.equals(action)) {
      startForegroundTyped(callId, buildNotification(callId, ACTION_CONNECTED));
      return START_NOT_STICKY;
    }
    startForegroundTyped(callId, buildNotification(callId, action));
    return START_NOT_STICKY;
  }

  /**
   * FGS 종류를 명시한다. 카메라가 없을 때는 지금까지와 같은 「전화·마이크」(매니페스트에 카메라를 더해도 기존 음성 통화가
   * 카메라 조건을 요구받지 않게). 카메라 추가가 거절되면(권한·백그라운드) 카메라 없이 다시 시도 — 통화는 유지.
   */
  private void startForegroundTyped(String callId, Notification notification) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
      startForeground(NOTIFICATION_ID, notification);
      return;
    }
    int base =
        android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL
            | android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
    boolean camera =
        callId != null
            && callId.equals(cameraCallId)
            && androidx.core.content.ContextCompat.checkSelfPermission(
                    this, android.Manifest.permission.CAMERA)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
    if (camera) {
      try {
        startForeground(
            NOTIFICATION_ID, notification, base | android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA);
        return;
      } catch (RuntimeException error) {
        NativeVoiceCallLog.warn(
            "native_call_service_camera_type_rejected", callId, "err=" + error.getClass().getSimpleName());
      }
    }
    startForeground(NOTIFICATION_ID, notification, base);
  }

  @Override
  public IBinder onBind(Intent intent) {
    return null;
  }

  private Notification buildNotification(String callId, String action) {
    // SSOT docs/dibay-call-minimized-surface-cta-ssot.md §5 — 진행 중 통화 알림 = 통화 카드(CallStyle).
    // 제목 = 상대 이름, 본문 = 「음성 통화 중」(키), 통화 시간, 통화 전용 묶음(일반 알림과 자동 묶음 금지).
    // 채널·중요도·소리는 그대로(DEFAULT + onlyAlertOnce + silent — heads-up 없음, 사용자 채널 설정 보존).
    String sid = callId != null ? callId.trim() : "";
    NativeVoiceCallRuntime.Session session = sid.isEmpty() ? null : NativeVoiceCallRuntime.getSession(sid);
    String peerName =
        session != null && session.callerName != null && !session.callerName.trim().isEmpty()
            ? IncomingCallUiCopy.sanitizeNickname(session.callerName.trim())
            : "";
    if (peerName.isEmpty()) peerName = "DIBAY";
    boolean connected = ACTION_CONNECTED.equals(action);
    boolean connecting = ACTION_CONNECTING.equals(action);
    int textRes =
        connected
            ? R.string.dibay_call_ch_voice_ongoing_name
            : connecting ? R.string.dibay_voice_call_connecting : R.string.dibay_voice_call_incoming;
    NotificationCompat.Builder builder =
        new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(peerName)
            .setContentText(DibayNativeLocale.string(this, textRes))
            .setOngoing(!ACTION_RINGING.equals(action))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setGroup(CALL_NOTIFICATION_GROUP)
            .setOnlyAlertOnce(true)
            .setSilent(true);
    if (connected && !sid.isEmpty()) {
      Long at = CONNECTED_WALL_AT.get(sid);
      if (at == null) {
        at = System.currentTimeMillis();
        CONNECTED_WALL_AT.put(sid, at);
      }
      builder.setWhen(at).setShowWhen(true).setUsesChronometer(true);
    }

    // CONNECTING + CONNECTED: return-to-call + hangup (zombie guard — a live FGS must always offer hangup).
    if ((connected || connecting) && !sid.isEmpty()) {
      PendingIntent contentPi = returnToCallIntent(sid, session);
      if (contentPi != null) {
        builder.setContentIntent(contentPi);
      }
      PendingIntent hangUpPi = hangUpIntent(sid);
      if (hangUpPi != null) {
        String endLabel = DibayNativeLocale.string(this, R.string.dibay_call_end_call);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
          try {
            Person person = new Person.Builder().setName(peerName).setImportant(true).build();
            builder.setStyle(
                NotificationCompat.CallStyle.forOngoingCall(person, hangUpPi));
          } catch (IllegalArgumentException | IllegalStateException error) {
            NativeVoiceCallLog.warn(
                "ongoing_notification_callstyle_failed", sid, "err=" + error.getClass().getSimpleName());
            builder.addAction(new NotificationCompat.Action.Builder(R.drawable.ic_call_end, endLabel, hangUpPi).build());
          }
        } else {
          builder.addAction(new NotificationCompat.Action.Builder(R.drawable.ic_call_end, endLabel, hangUpPi).build());
        }
      }
    }

    return builder.build();
  }

  private PendingIntent returnToCallIntent(String callId, NativeVoiceCallRuntime.Session session) {
    Intent intent = new Intent(this, NativeVoiceCallActivity.class);
    intent.setFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
    intent.putExtra(NativeVoiceCallActivity.EXTRA_CALL_ID, callId);
    boolean outgoing = session != null && session.initiator;
    intent.putExtra(
        NativeVoiceCallActivity.EXTRA_UI_MODE,
        outgoing ? NativeVoiceCallActivity.UI_MODE_OUTGOING : NativeVoiceCallActivity.UI_MODE_INCOMING);
    if (session != null) {
      intent.putExtra("roomId", session.roomId);
      intent.putExtra("callerId", session.callerId);
      intent.putExtra("callerName", session.callerName);
      intent.putExtra("mediaType", session.mediaType);
    }
    return PendingIntent.getActivity(
        this,
        (callId + ":ongoing_content").hashCode(),
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  private PendingIntent hangUpIntent(String callId) {
    Intent intent = new Intent(this, NativeVoiceCallActionReceiver.class);
    intent.setAction(NativeVoiceCallActionReceiver.ACTION_END);
    intent.putExtra(NativeVoiceCallActivity.EXTRA_CALL_ID, callId);
    return PendingIntent.getBroadcast(
        this,
        (callId + ":ongoing_hangup").hashCode(),
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  private void ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
    NotificationManager manager = getSystemService(NotificationManager.class);
    if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;
    // DEFAULT — this channel is only the foreground-service-required / CallStyle chip
    // notification (this class), never the actual incoming-ring alert (that is
    // NativeVoiceCallNotification's separate dibay_native_voice_incoming_v2 channel).
    // DEFAULT shows the status-bar chip reliably but never triggers a heads-up popup
    // (heads-up requires IMPORTANCE_HIGH specifically).
    NotificationChannel channel =
        new NotificationChannel(
            CHANNEL_ID, DibayNativeLocale.string(this, R.string.dibay_call_ch_voice_ongoing_name), NotificationManager.IMPORTANCE_DEFAULT);
    channel.setDescription(DibayNativeLocale.string(this, R.string.dibay_call_ch_voice_ongoing_desc));
    // A-3: ongoing chip only — the ring is the incoming channel's job, never this one.
    channel.setSound(null, null);
    channel.enableVibration(false);
    channel.setShowBadge(false);
    manager.createNotificationChannel(channel);
  }

  private void requestAudioFocus(String callId) {
    AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
    if (audioManager == null) return;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      AudioAttributes attrs =
          new AudioAttributes.Builder()
              .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
              .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
              .build();
      audioFocusRequest =
          new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
              .setAudioAttributes(attrs)
              .build();
      audioManager.requestAudioFocus(audioFocusRequest);
    } else {
      audioManager.requestAudioFocus(null, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
    }
    NativeVoiceCallLog.info("audio_route_applied", callId, "focus=voice");
  }

  private void releaseAudioFocus() {
    AudioManager audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
    if (audioManager == null) return;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
      audioManager.abandonAudioFocusRequest(audioFocusRequest);
      audioFocusRequest = null;
    } else {
      audioManager.abandonAudioFocus(null);
    }
  }
}
