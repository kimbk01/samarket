package com.dibay.app;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import com.dibay.app.callv4.CallV4Lane;
import com.dibay.app.nativevideo.NativeVideoCallLane;
import com.dibay.app.nativevoice.NativeVoiceCallLane;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.concurrent.ConcurrentHashMap;

/**
 * FCM 수신 — data-only 페이로드 → 채팅 알림(제목·본문) + 수신 통화(Full Screen).
 * notification 블록 없이 data-only 로 보내야 background/killed 에서도 onMessageReceived 가 호출된다.
 */
public class DibayFirebaseMessagingService extends FirebaseMessagingService {
  private static final String TAG = "DIBAY_FCM";
  /** @deprecated use {@link DibayNotificationChannelRegistry#DEFAULT_MESSAGE_CHANNEL_ID} */
  static final String MESSAGES_CHANNEL_ID = DibayNotificationChannelRegistry.DEFAULT_MESSAGE_CHANNEL_ID;
  private static final long EVENT_DEDUPE_MS = 10_000L;
  private static final int PUSH_IMAGE_CONNECT_TIMEOUT_MS = 10_000;
  private static final int PUSH_IMAGE_READ_TIMEOUT_MS = 10_000;
  private static final int PUSH_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
  private static final ConcurrentHashMap<String, Long> recentNotificationEventIds =
      new ConcurrentHashMap<>();

  @Override
  public void onMessageReceived(RemoteMessage message) {
    Map<String, String> data = message.getData();
    if (data == null || data.isEmpty()) {
      RemoteMessage.Notification n = message.getNotification();
      if (n != null) {
        DibayCallAuthEligibilityStore.PresentDecision decision =
            DibayCallAuthEligibilityStore.presentDecision(this, "");
        if (!decision.ok) {
          Log.w(TAG, "[fcm] notification_block_dropped reason=" + decision.reason);
          return;
        }
        showMessageNotification(n.getTitle(), n.getBody(), null, null, null, null, 0, null);
      }
      return;
    }

    Log.i(TAG, "[fcm] message_received");
    String type = FcmPayloadResolver.resolveType(data);
    Log.i(TAG, "[fcm] data_type_detected type=" + type);
    boolean appVisible = MainActivity.isAppVisibleForIncomingCall();

    String title = firstNonEmpty(data.get("title"));
    String body = firstNonEmpty(data.get("body"));
    if (title == null && message.getNotification() != null) {
      title = message.getNotification().getTitle();
    }
    if (body == null && message.getNotification() != null) {
      body = message.getNotification().getBody();
    }

    // Terminal call dismissals may still run (stop ring) without tray — identity gate below
    // only blocks user-facing presentation paths.
    if (IncomingCallTerminalHandler.isTerminalPushType(type)
        || IncomingCallTerminalHandler.isTerminalPushType(data.get("call_push_kind"))) {
      String callId = FcmPayloadResolver.resolveCallId(data);
      if (callId != null) {
        String kind = IncomingCallTerminalHandler.normalizeTerminalKind(type);
        if ("answered_elsewhere".equals(kind)
            && isAnsweredOnThisDevice(data)) {
          Log.i(TAG, "[DIBAY_CALL] answered_elsewhere_ignored_winner callId=" + callId);
          return;
        }
        IncomingCallTerminalHandler.handle(this, callId, kind, "fcm:" + type);
      }
      if ("missed_call".equals(type)) {
        if (!allowAuthenticatedPresentation(data, type)) return;
        handleMissedCallNotificationOnly(data, title, body, appVisible);
      }
      return;
    }

    if ("incoming_call".equals(type)) {
      // IncomingCallPushDelivery applies the same gate; keep early drop for logs.
      if (!allowAuthenticatedPresentation(data, type)) return;
      handleIncomingCall(message, data, title, body, appVisible);
      return;
    }

    if (FcmPayloadResolver.isStandardRouteType(type) || "unknown".equals(type)) {
      if (!allowAuthenticatedPresentation(data, type)) return;
      if (appVisible && FcmPayloadResolver.isStandardRouteType(type)) {
        Log.i(TAG, "[fcm] foreground_skip_system_notification type=" + type);
        return;
      }
      showStandardOrEnvelopeNotification(data, title, body, type);
      return;
    }

    Log.i(TAG, "[fcm] unknown_type_fallback type=" + type);
    if (!allowAuthenticatedPresentation(data, type)) return;
    // P1: admin notice/marketing envelope must still show tray in foreground for tap wire.
    if (appVisible && !FcmPayloadResolver.isPushEnvelopePresent(data)) return;
    showStandardOrEnvelopeNotification(data, title, body, type);
  }

  /** Guest / logout / wrong-user → DROP tray/sound/badge/deeplink. */
  private boolean allowAuthenticatedPresentation(Map<String, String> data, String type) {
    String recipient = DibayCallAuthEligibilityStore.resolvePayloadRecipientUserId(data);
    DibayCallAuthEligibilityStore.PresentDecision decision =
        DibayCallAuthEligibilityStore.presentDecision(this, recipient);
    if (decision.ok) return true;
    Log.w(
        TAG,
        "[fcm] authenticated_notification_dropped type="
            + type
            + " reason="
            + decision.reason);
    return false;
  }

  private void showStandardOrEnvelopeNotification(
      Map<String, String> data, String title, String body, String type) {
    // Envelope-first route (blocks legacy url bypass when envelope present/invalid).
    String routeUrl = FcmPayloadResolver.resolveRouteUrl(data);
    if (routeUrl == null) {
      routeUrl = firstNonEmpty(data.get("routeUrl"), resolveChatRouteUrl(data));
    }
    String payloadTitle = firstNonEmpty(data.get("title"), title);
    String payloadBody = firstNonEmpty(data.get("body"), body);
    showMessageNotification(
        payloadTitle,
        payloadBody,
        routeUrl,
        data.get("tag"),
        firstNonEmpty(data.get("notificationEventId"), data.get("notificationId")),
        type,
        parseBadgeCount(data),
        data);
  }

  private static int parseBadgeCount(Map<String, String> data) {
    if (data == null) return 0;
    try {
      return Math.max(
          0,
          Integer.parseInt(
              firstNonEmpty(data.get("badgeCount"), data.get("badge_count"), "0")));
    } catch (NumberFormatException e) {
      return 0;
    }
  }

  private static String resolveChatRouteUrl(Map<String, String> data) {
    String roomId = firstNonEmpty(data.get("roomId"), data.get("room_id"));
    if (roomId != null) {
      return "dibay://chat/" + Uri.encode(roomId);
    }
    return FcmPayloadResolver.resolveRouteUrl(data);
  }

  private static boolean shouldSkipEventDedupe(String notificationEventId) {
    if (notificationEventId == null || notificationEventId.isEmpty()) return false;
    long now = System.currentTimeMillis();
    Long prev = recentNotificationEventIds.put(notificationEventId, now);
    if (prev != null && now - prev < EVENT_DEDUPE_MS) return true;
    return false;
  }

  private void handleIncomingCall(
      RemoteMessage message, Map<String, String> data, String title, String body, boolean appVisible) {
    long receivedAtMs = System.currentTimeMillis();
    IncomingCallPayload payload = FcmPayloadResolver.resolveIncomingCallPayload(data, title, body);
    if (!payload.isValid()) {
      Log.w(TAG, "[call-push] payload_invalid reason=" + payload.invalidReason);
      return;
    }
    String callId = payload.callId;
    DibayCallPushLog.logIncomingReceived(this, message, data, payload, appVisible, receivedAtMs);
    DibayCallPushLog.logPriorityCheck(message, data, callId);

    DibayCallLog.once("push_received", callId, "roomId=" + payload.roomId);
    Log.i(TAG, "[call-push] incoming_call_received callId=" + callId + " roomId=" + payload.roomId);

    if (DibayCallConsumedStore.isConsumed(this, callId)) {
      Log.i(TAG, "[DIBAY_CALL] incoming_ignored_consumed callId=" + callId);
      IncomingCallNotificationBuilder.dismissIncomingCall(this, callId);
      IncomingCallPushAckHelper.sendPresentationAsync(
          this, callId, payload.callType, "suppressed", "already_consumed", null);
      return;
    }

    DibayCallPushLog.ExpiryDecision expiry =
        DibayCallPushLog.resolveIncomingExpiry(this, data, payload, receivedAtMs);
    IncomingCallPushAckHelper.sendAsync(this, payload, expiry, receivedAtMs);
    if (expiry.expired) {
      DibayCallPushLog.info(
          "incoming_expired_ignored_server_terminal",
          callId,
          "serverExpiresAt="
              + expiry.serverExpiresAtMs
              + " effectiveExpiresAt="
              + expiry.effectiveExpiresAtMs
              + " receivedAt="
              + receivedAtMs);
      IncomingCallNotificationBuilder.dismissIncomingCall(this, callId);
      IncomingCallPushAckHelper.sendPresentationAsync(
          this, callId, payload.callType, "suppressed", "expired", null);
      return;
    }
    // Wave-1 R5/M2 MERGE: H1 delay-gated probe + KEEP terminal presentation deny.
    // Fresh (<10s) deliveries skip network probe; late deliveries validate server truth.
    // Receive-grace must not resurrect non-ringing sessions after serverExpiresAt.
    String serverStatus = null;
    if (IncomingCallSessionStatusProbe.shouldProbe(expiry)) {
      serverStatus = IncomingCallSessionStatusProbe.fetchStatus(this, callId);
    }
    boolean serverRingWindowExpired =
        expiry.serverExpiresAtMs > 0L && receivedAtMs > expiry.serverExpiresAtMs;
    if (IncomingCallSessionStatusProbe.isTerminalStatus(serverStatus)) {
      DibayCallPushLog.info(
          "incoming_late_terminal_blocked",
          callId,
          "status="
              + serverStatus
              + " deliveryDelayMs="
              + expiry.deliveryDelayMs
              + " serverRingWindowExpired="
              + serverRingWindowExpired);
      String kind =
          "active".equalsIgnoreCase(serverStatus) ? "call_answered_elsewhere" : serverStatus;
      IncomingCallTerminalHandler.handle(this, callId, kind, "incoming_status_probe");
      IncomingCallPushAckHelper.sendPresentationAsync(
          this, callId, payload.callType, "suppressed", "server_terminal:" + serverStatus, null);
      return;
    }
    if (!IncomingCallSessionStatusProbe.shouldAllowIncomingPresentation(
        serverStatus, serverRingWindowExpired)) {
      DibayCallPushLog.info(
          "incoming_stale_presentation_blocked",
          callId,
          "status="
              + (serverStatus != null ? serverStatus : "null")
              + " deliveryDelayMs="
              + expiry.deliveryDelayMs
              + " serverRingWindowExpired="
              + serverRingWindowExpired);
      DibayCallConsumedStore.mark(this, callId, "stale_incoming_blocked");
      IncomingCallNotificationBuilder.dismissIncomingCall(this, callId);
      IncomingCallPushAckHelper.sendPresentationAsync(
          this, callId, payload.callType, "suppressed", "stale_presentation", null);
      return;
    }
    if (expiry.effectiveExpiresAtMs > 0L) {
      payload = payload.withExpiresAt(formatIsoUtc(expiry.effectiveExpiresAtMs));
    }
    IncomingCallRingtoneSsotCache.putFromPayload(payload);
    // 어드민 알림음 4단계 B — 수신 벨 볼륨 비율(없거나 이상값이면 1.0 = 지금 그대로).
    IncomingCallRingtoneSsotCache.putVolume(payload.callId, data.get("ringtone_volume"));

    if (NativeVoiceCallLane.shouldHandleIncoming(this, payload.callType)) {
      DibayIncomingCallNativeStore.setRinging(this, payload, null, expiry.effectiveExpiresAtMs);
      DibayCallPushLog.info("native_voice_pending_route_skipped", callId, "reason=native_voice_runtime");
      IncomingCallPushDelivery.deliver(this, payload);
      return;
    }

    if (NativeVideoCallLane.shouldHandleIncoming(this, payload.callType)) {
      DibayIncomingCallNativeStore.setRinging(this, payload, null, expiry.effectiveExpiresAtMs);
      DibayCallPushLog.info("native_video_pending_route_skipped", callId, "reason=native_video_runtime");
      IncomingCallPushDelivery.deliver(this, payload);
      return;
    }

    String pendingRoute =
        CallV4Lane.isTelegramLaneEnabled(this)
            ? "/community-messenger/calls-v4/" + Uri.encode(callId) + "?source=native_push"
            : "/community-messenger/calls/" + Uri.encode(callId) + "?source=native_push";
    DibayIncomingCallNativeStore.setRinging(this, payload, pendingRoute, expiry.effectiveExpiresAtMs);
    MainActivity.persistCallPendingRoute(this, pendingRoute, payload, expiry.effectiveExpiresAtMs);
    MainActivity.tryInjectCallWakeRoute(this, pendingRoute);

    IncomingCallPushDelivery.deliver(this, payload);
  }

  private static String formatIsoUtc(long millis) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      return java.time.Instant.ofEpochMilli(millis).toString();
    }
    SimpleDateFormat iso = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
    iso.setTimeZone(TimeZone.getTimeZone("UTC"));
    return iso.format(new Date(millis));
  }

  private void handleMissedCallNotificationOnly(
      Map<String, String> data, String title, String body, boolean appVisible) {
    if (appVisible) {
      Log.i(TAG, "[fcm] foreground_skip_system_notification type=missed_call");
      return;
    }
    String callId = FcmPayloadResolver.resolveCallId(data);
    String routeUrl = FcmPayloadResolver.resolveRouteUrl(data);
    String roomId = firstNonEmpty(data.get("roomId"), data.get("room_id"));
    MissedCallNotificationHelper.show(this, title, body, routeUrl, callId, roomId, data.get("tag"));
  }

  @Override
  public void onNewToken(String token) {
    Log.i(TAG, "[fcm] token_refresh length=" + (token != null ? token.length() : 0));
    if (token != null && !token.trim().isEmpty()) {
      // PUSH-01 — never overwrite the bound (server-confirmed) token: it is the logout proof.
      // Record as pending and let the web layer re-register it (no upload from this service).
      DibayPendingPushTokenStore.save(this, token.trim());
      MainActivity.notifyPushTokenRotated();
    }
  }

  private static String firstNonEmpty(String... values) {
    if (values == null) return null;
    for (String value : values) {
      if (value != null && !value.trim().isEmpty()) return value.trim();
    }
    return null;
  }

  static void ensureMessagesChannelStatic(Context context) {
    DibayNotificationChannelRegistry.ensureMessageChannel(
        context, DibayNotificationChannelRegistry.DEFAULT_MESSAGE_CHANNEL_ID);
  }

  private void ensureMessagesChannel(String channelId) {
    DibayNotificationChannelRegistry.ensureMessageChannel(this, channelId);
  }

  private void showMessageNotification(
      String title,
      String body,
      String url,
      String tag,
      String notificationId,
      String type,
      int badgeCount,
      Map<String, String> data) {
    if (notificationId != null && shouldSkipEventDedupe(notificationId)) {
      Log.i(TAG, "[notify-message] native_notification_dedupe eventId=" + notificationId);
      return;
    }
    String channelId = DibayNotificationChannelRegistry.resolveMessageChannelIdFromFcmData(data);
    ensureMessagesChannel(channelId);
    Intent launch = new Intent(this, MainActivity.class);
    launch.setAction(Intent.ACTION_VIEW);
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    // P1: copy FCM data first, then overlay resolved route/type/id so envelope wins.
    if (data != null) {
      for (Map.Entry<String, String> entry : data.entrySet()) {
        String key = entry.getKey();
        String value = entry.getValue();
        if (key == null || key.isEmpty() || value == null) continue;
        if ("title".equals(key) || "body".equals(key)) continue;
        launch.putExtra(key, value);
      }
    }
    if (url != null && !url.isEmpty()) {
      if (url.startsWith("/")) {
        launch.putExtra("url", url);
      } else {
        launch.setData(Uri.parse(url));
      }
    } else if (data == null || firstNonEmpty(data.get("url")) == null) {
      launch.setAction(Intent.ACTION_MAIN);
    }
    if (type != null) launch.putExtra("type", type);
    if (notificationId != null) launch.putExtra("notificationId", notificationId);
    Log.i(
        TAG,
        "[notify-message] pending_intent_extras eventClass="
            + (data != null ? firstNonEmpty(data.get("eventClass")) : null)
            + " targetKind="
            + (data != null ? firstNonEmpty(data.get("targetKind")) : null)
            + " campaignId="
            + (data != null ? firstNonEmpty(data.get("campaignId"), data.get("campaign_id")) : null)
            + " notificationEventId="
            + notificationId
            + " url="
            + url);

    int flags = PendingIntent.FLAG_UPDATE_CURRENT;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      flags |= PendingIntent.FLAG_IMMUTABLE;
    }
    // 알림 표시 SSOT — 서버가 정한 종류·사진·묶음을 그린다. 같은 대화방은 한 장(메시지가 아래로 쌓임).
    DibayNotificationPresentation presentation = DibayNotificationPresentation.from(data);
    int tagRequestCode = tag != null ? tag.hashCode() : (int) (System.currentTimeMillis() % Integer.MAX_VALUE);
    int requestCode =
        presentation != null ? presentation.notificationIdOr(tagRequestCode) : tagRequestCode;
    PendingIntent pi = PendingIntent.getActivity(this, requestCode, launch, flags);

    String safeTitle = title != null && !title.isEmpty() ? title : "DIBAY";
    String safeBody = body != null ? body : "";

    NotificationCompat.Builder builder =
        new NotificationCompat.Builder(this, channelId)
            .setContentTitle(safeTitle)
            .setContentText(safeBody)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setDefaults(DibayNotificationChannelRegistry.legacyNotificationDefaultsForFcmData(data));
    DibayNotificationPresentation.applyBrand(this, builder);
    // App Icon Badge SSOT: domain children never carry launcher number authority.
    // Absolute appIconTotal is applied once via DibayAppIconDeliveryAdapter summary.
    builder.setNumber(0);

    NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
    if (presentation != null) {
      presentation.apply(this, builder, nm, requestCode, safeTitle, safeBody);
    }
    if (nm != null) {
      nm.notify(requestCode, builder.build());
      // Keep/update single summary carrier (do not cancel when domain tray present).
      DibayAppIconDeliveryAdapter.onDomainNotificationPosted(this, badgeCount);
      String previewKind = data != null ? firstNonEmpty(data.get("previewKind")) : null;
      String senderName = data != null ? firstNonEmpty(data.get("senderName")) : null;
      Log.i(
          TAG,
          "[notify-message] native_notification_posted channelId="
              + channelId
              + " title="
              + safeTitle
              + " body="
              + safeBody
              + " previewKind="
              + (previewKind != null ? previewKind : "-")
              + " senderName="
              + (senderName != null ? senderName : "-")
              + " badge="
              + badgeCount);

      String pushImageUrl = resolvePushImageUrl(data);
      if (pushImageUrl != null) {
        enrichMessageNotificationWithImageAsync(nm, requestCode, builder, pushImageUrl, safeBody);
      }
    }
  }

  private static String resolvePushImageUrl(Map<String, String> data) {
    if (data == null) return null;
    String raw =
        firstNonEmpty(
            data.get("bigPictureUrl"),
            data.get("big_picture_url"),
            data.get("imageUrl"),
            data.get("image_url"));
    if (raw == null) return null;
    String absolute = IncomingCallAvatarUrl.resolveAbsolute(raw);
    if (absolute != null && absolute.startsWith("https://")) {
      return absolute;
    }
    Log.w(TAG, "[notify-message] push_image_url_rejected non_https url=" + raw);
    return null;
  }

  private void enrichMessageNotificationWithImageAsync(
      NotificationManager nm,
      int notificationId,
      NotificationCompat.Builder builder,
      String imageUrl,
      String safeBody) {
    new Thread(
            () -> {
              Bitmap bitmap = loadPushImageBitmap(imageUrl);
              if (bitmap == null) {
                Log.w(TAG, "[notify-message] push_image_load_failed url=" + imageUrl);
                return;
              }
              builder.setLargeIcon(bitmap);
              builder.setStyle(
                  new NotificationCompat.BigPictureStyle()
                      .bigPicture(bitmap)
                      .bigLargeIcon((Bitmap) null)
                      .setSummaryText(safeBody));
              nm.notify(notificationId, builder.build());
              Log.i(TAG, "[notify-message] push_image_applied url=" + imageUrl);
            },
            "fcm-push-image")
        .start();
  }

  private static Bitmap loadPushImageBitmap(String httpsUrl) {
    HttpURLConnection connection = null;
    try {
      connection = (HttpURLConnection) new URL(httpsUrl).openConnection();
      connection.setConnectTimeout(PUSH_IMAGE_CONNECT_TIMEOUT_MS);
      connection.setReadTimeout(PUSH_IMAGE_READ_TIMEOUT_MS);
      connection.setInstanceFollowRedirects(true);
      connection.connect();
      if (connection.getResponseCode() != HttpURLConnection.HTTP_OK) {
        Log.w(
            TAG,
            "[notify-message] push_image_http code="
                + connection.getResponseCode()
                + " url="
                + httpsUrl);
        return null;
      }
      long contentLength = connection.getContentLengthLong();
      if (contentLength > PUSH_IMAGE_MAX_BYTES) {
        Log.w(
            TAG,
            "[notify-message] push_image_too_large bytes="
                + contentLength
                + " url="
                + httpsUrl);
        return null;
      }
      byte[] bytes = readBoundedBytes(connection.getInputStream(), PUSH_IMAGE_MAX_BYTES);
      if (bytes == null || bytes.length == 0) return null;
      return BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
    } catch (Exception error) {
      Log.w(
          TAG,
          "[notify-message] push_image_load_error url=" + httpsUrl + " err=" + error.getMessage());
      return null;
    } finally {
      if (connection != null) connection.disconnect();
    }
  }

  private static byte[] readBoundedBytes(InputStream stream, int maxBytes) throws java.io.IOException {
    ByteArrayOutputStream buffer = new ByteArrayOutputStream();
    byte[] chunk = new byte[8_192];
    int total = 0;
    int read;
    while ((read = stream.read(chunk)) != -1) {
      total += read;
      if (total > maxBytes) return null;
      buffer.write(chunk, 0, read);
    }
    stream.close();
    return buffer.toByteArray();
  }

  /** Winner device must not tear down its own active call on answered_elsewhere fan-out. */
  private boolean isAnsweredOnThisDevice(Map<String, String> data) {
    if (data == null) return false;
    String answered =
        firstNonEmpty(data.get("answeredDeviceId"), data.get("answered_device_id"));
    if (answered == null) return false;
    String local = resolveLocalDeviceId();
    return local != null && local.equals(answered);
  }

  private String resolveLocalDeviceId() {
    String canonical = DibayCanonicalDeviceIdStore.resolveOrEmpty(this);
    if (!canonical.isEmpty()) return canonical;
    try {
      String androidId =
          android.provider.Settings.Secure.getString(
              getContentResolver(), android.provider.Settings.Secure.ANDROID_ID);
      if (androidId != null && !androidId.trim().isEmpty()) return androidId.trim();
    } catch (Exception ignored) {
    }
    return android.os.Build.MANUFACTURER + ":" + android.os.Build.MODEL;
  }
}
