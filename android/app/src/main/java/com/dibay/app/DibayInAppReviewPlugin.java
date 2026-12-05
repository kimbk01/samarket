package com.dibay.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.InstallSourceInfo;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.review.ReviewInfo;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;
import java.util.HashSet;
import java.util.Set;

/**
 * Google Play In-App Review (official Play Core Review API) — 계정당 평생 1번 스토어 리뷰 카드.
 * 설계: docs/audit/app-store-review-prompt-design-2026-12-05.md §10 (v3.1)
 *
 * <ul>
 *   <li>isStoreInstall: Play 스토어(com.android.vending) 설치본인지. APK 직접 설치본은 카드가 뜨지 않으므로 서버 기록을 쓰지 않는다.
 *   <li>isBusy: 통화·벨 중인지 (요청 0건). 소리 모드가 보통이 아니거나(벨·통화·VoIP — 다른 앱 통화 포함) 이 앱 통화 알림이 떠 있으면 바쁨.
 *       통화 코드는 바꾸지 않고 읽기만 한다(수신 채널 상수 참조).
 *   <li>beginClaim / getPending / clearPending: 서버 선점 전에 기기가 만든 토큰을 즉시 디스크에 쓴다(commit) — 앱이 죽어도 되돌릴 수 있게.
 *   <li>requestReview(token): requestReviewFlow 성공 뒤 바쁨 확인 → 「띄움」 commit → launchReviewFlow. 띄우지 않았으면 launched=false.
 *   <li>wasLaunched(token): 이 토큰으로 띄웠는지. 안 띄웠으면 그 토큰을 「포기」로 표시해 늦게 온 콜백이 띄우지 못하게 한다.
 *   <li>recentlyLaunched: 이 기기가 1년 안에 띄웠는지 (Play 한도 보호 — 다른 계정 기회를 쓰지 않게).
 * </ul>
 *
 * Google 규정: 카드 앞·중에 질문 금지, 버튼으로 호출 금지 — 웹이 조건을 보고 자동으로만 부른다.
 * Play API 는 카드가 실제로 보였는지 알려 주지 않는다 — 「띄움」은 launchReviewFlow 를 부른 것을 뜻한다.
 */
@CapacitorPlugin(name = "DibayInAppReview")
public class DibayInAppReviewPlugin extends Plugin {
  static final int CONTRACT_VERSION = 3;
  private static final String PLAY_STORE_INSTALLER = "com.android.vending";
  private static final String PREFS = "dibay_app_review_v3";
  private static final String KEY_PENDING_TOKEN = "pending_token";
  private static final String KEY_PENDING_USER = "pending_user";
  private static final String KEY_LAUNCHED_TOKEN = "launched_token";
  private static final String KEY_LAUNCHED_AT = "launched_at";
  private static final long DEVICE_GUARD_MS = 365L * 24 * 60 * 60 * 1000;

  private final Object lock = new Object();
  private final Set<String> abandoned = new HashSet<>();
  private boolean flowInFlight = false;

  private SharedPreferences prefs() {
    return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  @PluginMethod
  public void contractVersion(PluginCall call) {
    JSObject ret = new JSObject();
    ret.put("version", CONTRACT_VERSION);
    call.resolve(ret);
  }

  @PluginMethod
  public void isStoreInstall(PluginCall call) {
    JSObject ret = new JSObject();
    ret.put("storeInstall", PLAY_STORE_INSTALLER.equals(resolveInstaller(getContext())));
    call.resolve(ret);
  }

  @PluginMethod
  public void isBusy(PluginCall call) {
    String reason = busyReason(getContext());
    JSObject ret = new JSObject();
    ret.put("busy", reason != null);
    if (reason != null) ret.put("reason", reason);
    call.resolve(ret);
  }

  @PluginMethod
  public void recentlyLaunched(PluginCall call) {
    long at = prefs().getLong(KEY_LAUNCHED_AT, 0L);
    long now = System.currentTimeMillis();
    JSObject ret = new JSObject();
    ret.put("recent", at > 0L && now >= at && now - at < DEVICE_GUARD_MS);
    call.resolve(ret);
  }

  @PluginMethod
  public void beginClaim(PluginCall call) {
    String token = call.getString("token");
    String userId = call.getString("userId");
    if (token == null || token.isEmpty() || userId == null || userId.isEmpty()) {
      call.reject("invalid_args");
      return;
    }
    boolean ok;
    synchronized (lock) {
      ok = prefs().edit().putString(KEY_PENDING_TOKEN, token).putString(KEY_PENDING_USER, userId).commit();
    }
    if (!ok) {
      call.reject("persist_failed");
      return;
    }
    call.resolve(new JSObject());
  }

  @PluginMethod
  public void getPending(PluginCall call) {
    JSObject ret = new JSObject();
    synchronized (lock) {
      String token = prefs().getString(KEY_PENDING_TOKEN, null);
      String userId = prefs().getString(KEY_PENDING_USER, null);
      if (token != null && userId != null) {
        ret.put("token", token);
        ret.put("userId", userId);
      }
    }
    call.resolve(ret);
  }

  @PluginMethod
  public void clearPending(PluginCall call) {
    String token = call.getString("token");
    synchronized (lock) {
      String current = prefs().getString(KEY_PENDING_TOKEN, null);
      if (token != null && token.equals(current)) {
        prefs().edit().remove(KEY_PENDING_TOKEN).remove(KEY_PENDING_USER).commit();
      }
    }
    call.resolve(new JSObject());
  }

  @PluginMethod
  public void wasLaunched(PluginCall call) {
    String token = call.getString("token");
    boolean launched;
    synchronized (lock) {
      launched = token != null && token.equals(prefs().getString(KEY_LAUNCHED_TOKEN, null));
      if (!launched && token != null) abandoned.add(token);
    }
    JSObject ret = new JSObject();
    ret.put("launched", launched);
    call.resolve(ret);
  }

  @PluginMethod
  public void requestReview(PluginCall call) {
    String token = call.getString("token");
    if (token == null || token.isEmpty()) {
      call.reject("invalid_args");
      return;
    }
    Activity activity = getActivity();
    if (activity == null || activity.isFinishing()) {
      resolveLaunch(call, false, "activity_unavailable");
      return;
    }
    synchronized (lock) {
      if (flowInFlight) {
        resolveLaunch(call, false, "flow_in_flight");
        return;
      }
      flowInFlight = true;
    }
    ReviewManager manager = ReviewManagerFactory.create(getContext());
    manager
        .requestReviewFlow()
        .addOnCompleteListener(
            request -> {
              if (!request.isSuccessful()) {
                endFlow();
                resolveLaunch(call, false, "review_flow_request_failed");
                return;
              }
              ReviewInfo info = request.getResult();
              Activity current = getActivity();
              if (current == null || current.isFinishing()) {
                endFlow();
                resolveLaunch(call, false, "activity_unavailable");
                return;
              }
              String busy = busyReason(getContext());
              if (busy != null) {
                endFlow();
                resolveLaunch(call, false, busy);
                return;
              }
              synchronized (lock) {
                // 웹이 시간 초과 뒤 wasLaunched 로 포기한 토큰이면 늦게라도 띄우지 않는다(되돌린 기록 + 카드 = 두 번 묻기 방지)
                if (abandoned.contains(token)) {
                  flowInFlight = false;
                  resolveLaunch(call, false, "abandoned");
                  return;
                }
                boolean saved =
                    prefs()
                        .edit()
                        .putString(KEY_LAUNCHED_TOKEN, token)
                        .putLong(KEY_LAUNCHED_AT, System.currentTimeMillis())
                        .commit();
                if (!saved) {
                  flowInFlight = false;
                  resolveLaunch(call, false, "persist_failed");
                  return;
                }
              }
              manager
                  .launchReviewFlow(current, info)
                  .addOnCompleteListener(
                      launch -> {
                        endFlow();
                        // 카드가 실제로 보였는지·별점을 냈는지는 API 가 알려 주지 않는다 — 띄우기를 부른 것까지.
                        resolveLaunch(call, true, null);
                      });
            });
  }

  private void endFlow() {
    synchronized (lock) {
      flowInFlight = false;
    }
  }

  private static void resolveLaunch(PluginCall call, boolean launched, String reason) {
    JSObject ret = new JSObject();
    ret.put("launched", launched);
    if (reason != null) ret.put("reason", reason);
    call.resolve(ret);
  }

  /** 통화·벨 중이면 이유, 아니면 null. 권한 없이 읽을 수 있는 값만 쓴다. 읽기 실패는 바쁨(띄우지 않는 쪽이 안전). */
  static String busyReason(Context context) {
    try {
      AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
      if (audio != null && audio.getMode() != AudioManager.MODE_NORMAL) return "audio_mode";
    } catch (Exception ignored) {
      return "audio_mode_unknown";
    }
    try {
      NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
      if (nm == null) return null;
      for (StatusBarNotification sbn : nm.getActiveNotifications()) {
        Notification n = sbn.getNotification();
        if (n == null) continue;
        if (Notification.CATEGORY_CALL.equals(n.category)) return "call_notification";
        if (n.fullScreenIntent != null) return "call_notification";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && IncomingCallNotificationBuilder.CHANNEL_ID.equals(n.getChannelId())) {
          return "call_notification";
        }
      }
    } catch (Exception ignored) {
      return "notification_unknown";
    }
    return null;
  }

  private static String resolveInstaller(Context context) {
    try {
      PackageManager pm = context.getPackageManager();
      String pkg = context.getPackageName();
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        InstallSourceInfo info = pm.getInstallSourceInfo(pkg);
        return info.getInstallingPackageName();
      }
      //noinspection deprecation
      return pm.getInstallerPackageName(pkg);
    } catch (Exception e) {
      return null;
    }
  }
}
