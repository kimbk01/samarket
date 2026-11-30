package com.dibay.app;

import android.content.Context;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import com.android.installreferrer.api.InstallReferrerClient;
import com.android.installreferrer.api.InstallReferrerStateListener;
import com.android.installreferrer.api.ReferrerDetails;
import com.facebook.FacebookSdk;
import com.facebook.appevents.AppEventsConstants;
import com.facebook.appevents.AppEventsLogger;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.FirebaseApp;
import com.google.firebase.analytics.FirebaseAnalytics;
import com.tiktok.TikTokBusinessSdk;
import com.tiktok.appevents.base.EventName;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * 「가입 완료」 광고 측정 신호 — 웹이 서버 가입 판정으로 1회 부른다(중복·대상 판단은 웹
 * {@code lib/ads-measurement/signup-ad-event.client.ts}).
 *
 * <p>설계 {@code docs/audit/ads-signup-event-design-2026-11-29.md}. Meta {@code fb_mobile_complete_registration} ·
 * Firebase {@code sign_up} · TikTok {@code Registration} 표준 이벤트. 매개변수 = 가입 방법만.
 * 부품이 초기화되지 않았으면(값 없는 빌드 등) 그 부품만 건너뛴다 — 앱 동작에 영향 없음.
 * 통화·알림·푸시 경로와 무관.
 *
 * <p>{@link #installReferrer} — 가입자 설치 출처(설계 {@code docs/audit/install-attribution-design-2026-11-30.md}).
 * 웹이 가입 완료 신호 직후 1회만 부른다. 앱 시작 때는 실행하지 않는다. Play 설치 리퍼러를 1회 읽고 연결을 닫는다.
 */
@CapacitorPlugin(name = "DibayAdEvents")
public class DibayAdEventsPlugin extends Plugin {
  private static final String TAG = "DIBAY_AdEvents";

  @PluginMethod
  public void signupComplete(PluginCall call) {
    String method = normalizeMethod(call.getString("method"));
    Context ctx = getContext().getApplicationContext();
    JSObject result = new JSObject();
    result.put("meta", logMeta(ctx, method));
    result.put("firebase", logFirebase(ctx, method));
    result.put("tiktok", logTikTok());
    call.resolve(result);
  }

  /** 설치 리퍼러 읽기 시간 한도 — 넘으면 {@code available:false, reason:"timeout"} */
  static final long INSTALL_REFERRER_TIMEOUT_MS = 5000L;

  @PluginMethod
  public void installReferrer(PluginCall call) {
    Context ctx = getContext().getApplicationContext();
    AtomicBoolean done = new AtomicBoolean(false);
    Handler main = new Handler(Looper.getMainLooper());
    InstallReferrerClient client;
    try {
      client = InstallReferrerClient.newBuilder(ctx).build();
    } catch (Throwable error) {
      Log.w(TAG, "install_referrer_build_failed", error);
      call.resolve(unavailable("build_failed"));
      return;
    }
    final InstallReferrerClient c = client;
    Runnable timeout = () -> {
      if (done.compareAndSet(false, true)) {
        endQuietly(c);
        call.resolve(unavailable("timeout"));
      }
    };
    main.postDelayed(timeout, INSTALL_REFERRER_TIMEOUT_MS);
    try {
      c.startConnection(new InstallReferrerStateListener() {
        @Override
        public void onInstallReferrerSetupFinished(int responseCode) {
          if (!done.compareAndSet(false, true)) return;
          main.removeCallbacks(timeout);
          JSObject result;
          if (responseCode == InstallReferrerClient.InstallReferrerResponse.OK) {
            try {
              ReferrerDetails d = c.getInstallReferrer();
              result = new JSObject();
              result.put("available", true);
              String ref = d.getInstallReferrer();
              result.put("referrer", ref == null ? "" : ref);
              result.put("referrerClickTs", d.getReferrerClickTimestampSeconds());
              result.put("installBeginTs", d.getInstallBeginTimestampSeconds());
            } catch (Throwable error) {
              Log.w(TAG, "install_referrer_read_failed", error);
              result = unavailable("read_failed");
            }
          } else {
            result = unavailable("response_" + responseCode);
          }
          endQuietly(c);
          call.resolve(result);
        }

        @Override
        public void onInstallReferrerServiceDisconnected() {
          if (!done.compareAndSet(false, true)) return;
          main.removeCallbacks(timeout);
          endQuietly(c);
          call.resolve(unavailable("disconnected"));
        }
      });
    } catch (Throwable error) {
      if (done.compareAndSet(false, true)) {
        main.removeCallbacks(timeout);
        Log.w(TAG, "install_referrer_connect_failed", error);
        endQuietly(c);
        call.resolve(unavailable("connect_failed"));
      }
    }
  }

  private static JSObject unavailable(String reason) {
    JSObject o = new JSObject();
    o.put("available", false);
    o.put("reason", reason);
    return o;
  }

  private static void endQuietly(InstallReferrerClient c) {
    try {
      c.endConnection();
    } catch (Throwable ignored) {
      // 이미 닫힘
    }
  }

  static String normalizeMethod(String raw) {
    if (raw == null) return "other";
    switch (raw) {
      case "google":
      case "kakao":
      case "apple":
      case "email":
        return raw;
      default:
        return "other";
    }
  }

  private static boolean logMeta(Context ctx, String method) {
    try {
      if (!FacebookSdk.isInitialized()) return false;
      Bundle params = new Bundle();
      params.putString(AppEventsConstants.EVENT_PARAM_REGISTRATION_METHOD, method);
      AppEventsLogger.newLogger(ctx).logEvent(AppEventsConstants.EVENT_NAME_COMPLETED_REGISTRATION, params);
      return true;
    } catch (Throwable error) {
      Log.w(TAG, "meta_signup_event_failed", error);
      return false;
    }
  }

  private static boolean logFirebase(Context ctx, String method) {
    try {
      if (FirebaseApp.getApps(ctx).isEmpty()) return false;
      Bundle params = new Bundle();
      params.putString(FirebaseAnalytics.Param.METHOD, method);
      FirebaseAnalytics.getInstance(ctx).logEvent(FirebaseAnalytics.Event.SIGN_UP, params);
      return true;
    } catch (Throwable error) {
      Log.w(TAG, "firebase_signup_event_failed", error);
      return false;
    }
  }

  private static boolean logTikTok() {
    try {
      if (!TikTokBusinessSdk.isInitialized()) return false;
      TikTokBusinessSdk.trackTTEvent(EventName.REGISTRATION);
      return true;
    } catch (Throwable error) {
      Log.w(TAG, "tiktok_signup_event_failed", error);
      return false;
    }
  }
}
