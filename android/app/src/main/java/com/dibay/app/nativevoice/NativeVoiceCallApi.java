package com.dibay.app.nativevoice;

import android.content.Context;
import android.webkit.CookieManager;
import com.dibay.app.DibayServerOrigin;
import com.dibay.app.DibayCanonicalDeviceIdStore;
import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.json.JSONObject;

/** Native HTTP facade for voice runtime. Uses the same server APIs as Web V4. */
public final class NativeVoiceCallApi {
  public interface PatchCallback {
    void onDone(boolean ok, int status, String error);
  }

  public interface TokenCallback {
    void onDone(TokenConnection connection, String error);
  }

  public interface RealtimeCredentialsCallback {
    void onDone(RealtimeCredentials credentials, String error);
  }

  public static final class RealtimeCredentials {
    public final String accessToken;
    public final String expiresAt;

    RealtimeCredentials(String accessToken, String expiresAt) {
      this.accessToken = accessToken;
      this.expiresAt = expiresAt;
    }
  }

  public static final class TokenConnection {
    public final String appId;
    public final String channelName;
    public final String uid;
    public final String token;

    TokenConnection(String appId, String channelName, String uid, String token) {
      this.appId = appId;
      this.channelName = channelName;
      this.uid = uid;
      this.token = token;
    }
  }

  private NativeVoiceCallApi() {}

  public static void acceptAsync(Context context, String callId, PatchCallback callback) {
    patchAsync(context, callId, "accept", "accept_patch_start", "accept_patch_done", 0L, callback);
  }

  public static void rejectAsync(Context context, String callId, PatchCallback callback) {
    patchAsync(context, callId, "reject", "reject_patch_start", "reject_patch_done", 2_000L, callback);
  }

  public static void endAsync(Context context, String callId, PatchCallback callback) {
    endAsync(context, callId, null, callback);
  }

  /**
   * E-C2-B Phase A — optional TRUSTED {@code clientEndedReason} on action=end (outgoing fail only).
   * Null/empty reason → identical body to legacy {@link #endAsync(Context, String, PatchCallback)}.
   */
  public static void endAsync(
      Context context, String callId, String clientEndedReason, PatchCallback callback) {
    patchAsync(
        context,
        callId,
        "end",
        clientEndedReason,
        "end_patch_start",
        "end_patch_done",
        2_000L,
        callback);
  }

  public static void missedAsync(Context context, String callId, PatchCallback callback) {
    patchAsync(context, callId, "missed", "missed_patch_start", "missed_patch_done", 2_000L, callback);
  }

  /**
   * Native presence lease renew — Cookie PATCH action=heartbeat + nativePresenceCapable=true.
   * WebView-independent. NOT a 10s HB clone. Capability signal = explicit body flag.
   */
  public static void presenceRenewAsync(Context context, String callId, PatchCallback callback) {
    patchHeartbeatCapableAsync(context, callId, callback);
  }

  /** Native production active-call heartbeat — legacy HB only, not shadow lease cadence. */
  public static void activeHeartbeatAsync(Context context, String callId, PatchCallback callback) {
    patchActiveHeartbeatAsync(context, callId, callback);
  }

  private static final java.util.Set<String> MEDIA_CONNECTED_REPORTED =
      java.util.Collections.newSetFromMap(new java.util.concurrent.ConcurrentHashMap<>());

  /**
   * Media evidence — Agora remote uid joined (caller and callee). Fire-and-forget, once per session.
   * Server stamps connected_at (active + null CAS). Does not touch runtime/notification state.
   */
  public static void reportMediaConnectedOnce(Context context, String callId, int remoteUid) {
    if (context == null || callId == null || remoteUid == 0) return;
    String sid = callId.trim();
    if (sid.isEmpty() || !MEDIA_CONNECTED_REPORTED.add(sid)) return;
    Context app = context.getApplicationContext();
    new Thread(
            () -> {
              HttpURLConnection conn = null;
              try {
                String origin = DibayServerOrigin.resolve(app);
                if (origin == null || origin.isEmpty()) return;
                URL url =
                    new URL(
                        origin
                            + "/api/community-messenger/calls/sessions/"
                            + URLEncoder.encode(sid, "UTF-8"));
                conn = open(app, origin, url, 0L);
                conn.setRequestMethod("PATCH");
                conn.setDoOutput(true);
                JSONObject bodyJson = new JSONObject();
                bodyJson.put("action", "media_connected");
                bodyJson.put("evidence", "remote_user_joined");
                bodyJson.put("remoteUid", String.valueOf(remoteUid & 0xFFFFFFFFL));
                bodyJson.put("platform", "android");
                byte[] body = bodyJson.toString().getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(body.length);
                try (OutputStream os = conn.getOutputStream()) {
                  os.write(body);
                }
                int status = conn.getResponseCode();
                readBody(conn, status);
                if (status >= 200 && status < 300) {
                  NativeVoiceCallLog.info("media_connected_patch_done", sid, "status=" + status);
                } else {
                  NativeVoiceCallLog.warn("media_connected_patch_failed", sid, "status=" + status);
                }
              } catch (Exception error) {
                NativeVoiceCallLog.warn(
                    "media_connected_patch_failed", sid, "err=" + error.getClass().getSimpleName());
              } finally {
                if (conn != null) conn.disconnect();
              }
            })
        .start();
  }

  /** 음성→영상 전환 — 서버 통화 종류를 영상으로 기록(설계 §4-2). 영상 통화 금지 방이면 서버가 거절한다. */
  public static void upgradeToVideoAsync(Context context, String callId, PatchCallback callback) {
    patchAsync(
        context,
        callId,
        "upgrade_to_video",
        "upgrade_patch_start",
        "upgrade_patch_done",
        0L,
        callback);
  }

  /** Phase V V1 — dead code until Realtime wiring (V2). Memory-only; never log token values. */
  public static void fetchRealtimeCredentialsAsync(
      Context context, RealtimeCredentialsCallback callback) {
    if (context == null) return;
    Context app = context.getApplicationContext();
    NativeVoiceCallLog.info("realtime_cred_fetch_start", "realtime_cred");
    new Thread(
            () -> {
              HttpURLConnection conn = null;
              try {
                String origin = DibayServerOrigin.resolve(app);
                if (origin == null || origin.isEmpty()) {
                  finishRealtimeCredentials(callback, null, "no_server_origin");
                  return;
                }
                URL url =
                    new URL(origin + "/api/community-messenger/calls/realtime-credentials");
                conn = open(app, origin, url);
                conn.setRequestMethod("GET");
                int status = conn.getResponseCode();
                String body = readBody(conn, status);
                JSONObject json =
                    body != null && !body.isEmpty() ? new JSONObject(body) : new JSONObject();
                String accessToken = json.optString("accessToken", "");
                String expiresAt = json.optString("expiresAt", "");
                if (status < 200
                    || status >= 300
                    || !json.optBoolean("ok", false)
                    || accessToken.isEmpty()
                    || expiresAt.isEmpty()) {
                  finishRealtimeCredentials(
                      callback,
                      null,
                      "status="
                          + status
                          + " error="
                          + json.optString("error", "realtime_cred_failed"));
                  return;
                }
                NativeVoiceCallLog.info("realtime_cred_fetch_done", "realtime_cred", "status=" + status);
                finishRealtimeCredentials(
                    callback, new RealtimeCredentials(accessToken, expiresAt), null);
              } catch (Exception error) {
                finishRealtimeCredentials(callback, null, error.getClass().getSimpleName());
              } finally {
                if (conn != null) conn.disconnect();
              }
            })
        .start();
  }

  /** Caller-side join entry — uses the same token contract as callee accept. */
  public static void startCallerJoinAsync(
      Context context,
      String callId,
      String roomId,
      String peerUserId,
      String peerName,
      String mediaType) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    NativeVoiceCallRuntime.handleOutgoing(
        context.getApplicationContext(),
        callId.trim(),
        roomId,
        peerUserId,
        peerName,
        mediaType);
  }

  public static void fetchTokenAsync(Context context, String callId, TokenCallback callback) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    Context app = context.getApplicationContext();
    String sid = callId.trim();
    NativeVoiceCallLog.info("token_fetch_start", sid);
    new Thread(
            () -> {
              HttpURLConnection conn = null;
              try {
                String origin = DibayServerOrigin.resolve(app);
                if (origin == null || origin.isEmpty()) {
                  finishToken(callback, null, "no_server_origin");
                  return;
                }
                URL url =
                    new URL(
                        origin
                            + "/api/community-messenger/calls/sessions/"
                            + URLEncoder.encode(sid, "UTF-8")
                            + "/token");
                conn = open(app, origin, url);
                conn.setRequestMethod("GET");
                int status = conn.getResponseCode();
                String body = readBody(conn, status);
                JSONObject json = body != null && !body.isEmpty() ? new JSONObject(body) : new JSONObject();
                JSONObject connection = json.optJSONObject("connection");
                if (status < 200 || status >= 300 || !json.optBoolean("ok", false) || connection == null) {
                  finishToken(callback, null, "status=" + status + " reason=" + json.optString("reason", json.optString("error", "token_failed")));
                  return;
                }
                TokenConnection token =
                    new TokenConnection(
                        connection.optString("appId", ""),
                        connection.optString("channelName", ""),
                        connection.optString("uid", ""),
                        connection.optString("token", ""));
                if (token.appId.isEmpty() || token.channelName.isEmpty() || token.uid.isEmpty()) {
                  finishToken(callback, null, "missing_connection_fields");
                  return;
                }
                NativeVoiceCallLog.info("token_fetch_done", sid, "status=" + status);
                finishToken(callback, token, null);
              } catch (Exception error) {
                finishToken(callback, null, error.getClass().getSimpleName());
              } finally {
                if (conn != null) conn.disconnect();
              }
            })
        .start();
  }

  private static void patchHeartbeatCapableAsync(
      Context context, String callId, PatchCallback callback) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    Context app = context.getApplicationContext();
    String sid = callId.trim();
    NativeVoiceCallLog.info("presence_renew_patch_start", sid);
    new Thread(
            () -> {
              HttpURLConnection conn = null;
              try {
                String origin = DibayServerOrigin.resolve(app);
                if (origin == null || origin.isEmpty()) {
                  finishPatch(callback, false, 0, "no_server_origin");
                  return;
                }
                URL url =
                    new URL(
                        origin
                            + "/api/community-messenger/calls/sessions/"
                            + URLEncoder.encode(sid, "UTF-8"));
                conn = open(app, origin, url, 0L);
                conn.setRequestMethod("PATCH");
                conn.setDoOutput(true);
                String deviceId = resolveDeviceId(app);
                JSONObject bodyJson = new JSONObject();
                bodyJson.put("action", "heartbeat");
                bodyJson.put("nativePresenceCapable", true);
                bodyJson.put("heartbeatPurpose", "native_lease");
                if (deviceId != null && !deviceId.isEmpty()) {
                  bodyJson.put("deviceId", deviceId);
                }
                byte[] body = bodyJson.toString().getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(body.length);
                try (OutputStream os = conn.getOutputStream()) {
                  os.write(body);
                }
                int status = conn.getResponseCode();
                String responseBody = readBody(conn, status);
                boolean ok = status >= 200 && status < 300;
                String error = null;
                if (!ok) {
                  error = "status=" + status;
                  try {
                    if (responseBody != null && !responseBody.isEmpty()) {
                      JSONObject json = new JSONObject(responseBody);
                      String apiError = json.optString("error", "");
                      if (apiError != null && !apiError.trim().isEmpty()) {
                        error = apiError.trim();
                      }
                    }
                  } catch (Exception ignored) {
                  }
                  NativeVoiceCallLog.warn(
                      "presence_renew_patch_failed", sid, "status=" + status + " err=" + error);
                } else {
                  NativeVoiceCallLog.info("presence_renew_patch_done", sid, "status=" + status);
                }
                finishPatch(callback, ok, status, ok ? null : error);
              } catch (Exception error) {
                finishPatch(callback, false, 0, error.getClass().getSimpleName());
              } finally {
                if (conn != null) conn.disconnect();
              }
            })
        .start();
  }

  private static void patchActiveHeartbeatAsync(
      Context context, String callId, PatchCallback callback) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    Context app = context.getApplicationContext();
    String sid = callId.trim();
    NativeVoiceCallLog.info("active_heartbeat_patch_start", sid);
    new Thread(
            () -> {
              HttpURLConnection conn = null;
              try {
                String origin = DibayServerOrigin.resolve(app);
                if (origin == null || origin.isEmpty()) {
                  finishPatch(callback, false, 0, "no_server_origin");
                  return;
                }
                URL url =
                    new URL(
                        origin
                            + "/api/community-messenger/calls/sessions/"
                            + URLEncoder.encode(sid, "UTF-8"));
                conn = open(app, origin, url, 0L);
                conn.setRequestMethod("PATCH");
                conn.setDoOutput(true);
                String deviceId = resolveDeviceId(app);
                JSONObject bodyJson = new JSONObject();
                bodyJson.put("action", "heartbeat");
                bodyJson.put("heartbeatPurpose", "active");
                // 음성→영상 전환(레거시 방식) — 이 앱은 상대 영상을 받을 수 있다(설계 §4-4). 서버가 양쪽 가능 여부를 돌려준다.
                bodyJson.put("videoUpgradeCapable", true);
                if (deviceId != null && !deviceId.isEmpty()) {
                  bodyJson.put("deviceId", deviceId);
                }
                byte[] body = bodyJson.toString().getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(body.length);
                try (OutputStream os = conn.getOutputStream()) {
                  os.write(body);
                }
                int status = conn.getResponseCode();
                String responseBody = readBody(conn, status);
                boolean ok = status >= 200 && status < 300;
                String error = null;
                if (!ok) {
                  error = "status=" + status;
                  try {
                    if (responseBody != null && !responseBody.isEmpty()) {
                      JSONObject json = new JSONObject(responseBody);
                      String apiError = json.optString("error", "");
                      if (apiError != null && !apiError.trim().isEmpty()) {
                        error = apiError.trim();
                      }
                    }
                  } catch (Exception ignored) {
                  }
                  NativeVoiceCallLog.warn(
                      "active_heartbeat_patch_failed", sid, "status=" + status + " err=" + error);
                } else {
                  NativeVoiceCallLog.info("active_heartbeat_patch_done", sid, "status=" + status);
                  applyVideoUpgradeHeartbeat(sid, responseBody);
                }
                finishPatch(callback, ok, status, ok ? null : error);
              } catch (Exception error) {
                finishPatch(callback, false, 0, error.getClass().getSimpleName());
              } finally {
                if (conn != null) conn.disconnect();
              }
            })
        .start();
  }

  /** heartbeat 성공 응답의 영상 전환 값 반영(설계 §4-4). 값이 없으면(구 서버) 전환 불가로 둔다. */
  static void applyVideoUpgradeHeartbeat(String sid, String responseBody) {
    boolean available = false;
    boolean serverVideo = false;
    try {
      if (responseBody != null && !responseBody.isEmpty()) {
        JSONObject json = new JSONObject(responseBody);
        available = json.optBoolean("videoUpgradeAvailable", false);
        serverVideo = "video".equals(json.optString("callKind", ""));
      }
    } catch (Exception ignored) {
    }
    // 끝난 통화에 늦게 온 응답이 상태를 다시 만들지 않게 — 살아 있는 세션만(없으면 기존 상태만 갱신).
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallActivity.liveVideoState(sid);
    if (state == null) return;
    boolean changed = state.available != available || state.serverVideo != serverVideo;
    state.available = available;
    state.serverVideo = serverVideo;
    if (changed) {
      NativeVoiceCallLog.info(
          "video_upgrade_availability", sid, "available=" + available + " serverVideo=" + serverVideo);
      NativeVoiceCallActivity.onVideoUpgradeStateChanged(sid);
    }
  }

  private static void patchAsync(
      Context context,
      String callId,
      String action,
      String startMarker,
      String doneMarker,
      long cookieTimeoutMs,
      PatchCallback callback) {
    patchAsync(context, callId, action, null, startMarker, doneMarker, cookieTimeoutMs, callback);
  }

  private static void patchAsync(
      Context context,
      String callId,
      String action,
      String clientEndedReason,
      String startMarker,
      String doneMarker,
      long cookieTimeoutMs,
      PatchCallback callback) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    Context app = context.getApplicationContext();
    String sid = callId.trim();
    NativeVoiceCallLog.info(startMarker, sid);
    new Thread(
            () -> {
              HttpURLConnection conn = null;
              try {
                String origin = DibayServerOrigin.resolve(app);
                if (origin == null || origin.isEmpty()) {
                  finishPatch(callback, false, 0, "no_server_origin");
                  return;
                }
                URL url =
                    new URL(
                        origin
                            + "/api/community-messenger/calls/sessions/"
                            + URLEncoder.encode(sid, "UTF-8"));
                conn = open(app, origin, url, cookieTimeoutMs);
                conn.setRequestMethod("PATCH");
                conn.setDoOutput(true);
                String deviceId = resolveDeviceId(app);
                JSONObject bodyJson = new JSONObject();
                bodyJson.put("action", action);
                if (clientEndedReason != null && !clientEndedReason.trim().isEmpty()) {
                  bodyJson.put("clientEndedReason", clientEndedReason.trim());
                }
                if (deviceId != null && !deviceId.isEmpty()) {
                  bodyJson.put("deviceId", deviceId);
                }
                byte[] body = bodyJson.toString().getBytes(StandardCharsets.UTF_8);
                conn.setFixedLengthStreamingMode(body.length);
                try (OutputStream os = conn.getOutputStream()) {
                  os.write(body);
                }
                int status = conn.getResponseCode();
                String responseBody = readBody(conn, status);
                boolean ok = status >= 200 && status < 300;
                String error = null;
                if (!ok) {
                  error = "status=" + status;
                  try {
                    if (responseBody != null && !responseBody.isEmpty()) {
                      JSONObject json = new JSONObject(responseBody);
                      String apiError = json.optString("error", "");
                      if (apiError != null && !apiError.trim().isEmpty()) {
                        error = apiError.trim();
                      }
                    }
                  } catch (Exception ignored) {
                  }
                  NativeVoiceCallLog.warn(
                      "error_terminal", sid, "action=" + action + " status=" + status + " err=" + error);
                } else {
                  NativeVoiceCallLog.info(doneMarker, sid, "status=" + status);
                }
                finishPatch(callback, ok, status, ok ? null : error);
              } catch (Exception error) {
                finishPatch(callback, false, 0, error.getClass().getSimpleName());
              } finally {
                if (conn != null) conn.disconnect();
              }
            })
        .start();
  }

  private static String resolveDeviceId(Context context) {
    String canonical = DibayCanonicalDeviceIdStore.resolveOrEmpty(context);
    if (!canonical.isEmpty()) return canonical;
    // Legacy fallback only when register never ran — claim may not match push device_id.
    try {
      String androidId =
          android.provider.Settings.Secure.getString(
              context.getContentResolver(), android.provider.Settings.Secure.ANDROID_ID);
      if (androidId != null && !androidId.trim().isEmpty()) return androidId.trim();
    } catch (Exception ignored) {
    }
    return android.os.Build.MANUFACTURER + ":" + android.os.Build.MODEL;
  }

  private static HttpURLConnection open(Context context, String origin, URL url) throws Exception {
    return open(context, origin, url, 0L);
  }

  private static HttpURLConnection open(Context context, String origin, URL url, long cookieTimeoutMs)
      throws Exception {
    HttpURLConnection conn = (HttpURLConnection) url.openConnection();
    conn.setConnectTimeout(8_000);
    conn.setReadTimeout(8_000);
    conn.setRequestProperty("Accept", "application/json");
    conn.setRequestProperty("Content-Type", "application/json");
    String cookie =
        cookieTimeoutMs > 0L
            ? readCookieBounded(origin, cookieTimeoutMs)
            : CookieManager.getInstance().getCookie(origin);
    if (cookie != null && !cookie.isEmpty()) {
      conn.setRequestProperty("Cookie", cookie);
    }
    return conn;
  }

  private static String readCookieBounded(String origin, long timeoutMs) {
    FutureTask<String> task =
        new FutureTask<>(
            () -> {
              try {
                return CookieManager.getInstance().getCookie(origin);
              } catch (Exception ignored) {
                return null;
              }
            });
    Thread thread = new Thread(task, "dibay-native-voice-cookie");
    thread.setDaemon(true);
    thread.start();
    try {
      String cookie = task.get(timeoutMs, TimeUnit.MILLISECONDS);
      return cookie != null ? cookie : "";
    } catch (TimeoutException timeout) {
      NativeVoiceCallLog.warn("terminal_patch_cookie_timeout", "cookie", "timeoutMs=" + timeoutMs);
      return "";
    } catch (Exception ignored) {
      return "";
    }
  }

  private static String readBody(HttpURLConnection conn, int status) {
    try {
      InputStream stream = status >= 200 && status < 300 ? conn.getInputStream() : conn.getErrorStream();
      if (stream == null) return "";
      try (BufferedReader reader =
          new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
        StringBuilder out = new StringBuilder();
        String line;
        while ((line = reader.readLine()) != null) {
          out.append(line);
        }
        return out.toString();
      }
    } catch (Exception error) {
      return "";
    }
  }

  private static void finishPatch(PatchCallback callback, boolean ok, int status, String error) {
    if (callback != null) callback.onDone(ok, status, error);
  }

  private static void finishToken(TokenCallback callback, TokenConnection connection, String error) {
    if (callback != null) callback.onDone(connection, error);
  }

  private static void finishRealtimeCredentials(
      RealtimeCredentialsCallback callback, RealtimeCredentials credentials, String error) {
    if (callback != null) callback.onDone(credentials, error);
  }
}
