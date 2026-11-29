package com.dibay.app;

import android.content.Context;
import android.os.Bundle;
import android.util.Log;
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

/**
 * 「가입 완료」 광고 측정 신호 — 웹이 서버 가입 판정으로 1회 부른다(중복·대상 판단은 웹
 * {@code lib/ads-measurement/signup-ad-event.client.ts}).
 *
 * <p>설계 {@code docs/audit/ads-signup-event-design-2026-11-29.md}. Meta {@code fb_mobile_complete_registration} ·
 * Firebase {@code sign_up} · TikTok {@code Registration} 표준 이벤트. 매개변수 = 가입 방법만.
 * 부품이 초기화되지 않았으면(값 없는 빌드 등) 그 부품만 건너뛴다 — 앱 동작에 영향 없음.
 * 통화·알림·푸시 경로와 무관.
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
