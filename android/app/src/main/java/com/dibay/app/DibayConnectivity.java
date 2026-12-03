package com.dibay.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * 기기 인터넷 상태 — 설계 `docs/audit/loading-spinner-network-notice-design-2026-11-22.md` §3-5 (P3).
 *
 * <p>1차: OS 가 이미 검증해 둔 값 {@code NET_CAPABILITY_VALIDATED}(API 23+ · 「the system found actual connectivity to
 * the general Internet the last time it checked」). 요청 0건.
 * <p>2차(검증됨인데 DIBAY 문서를 못 받았을 때만): 확인 요청 1건 — 웹 P2 와 같은 주소·같은 8초 상한
 * (`https://www.gstatic.com/generate_204`, 쿠키·사용자 정보 없음). 결과로 「휴대폰 연결 불안정」과 「DIBAY 연결 문제」를 가른다.
 */
final class DibayConnectivity {
  private static final String TAG = "DibayConnectivity";
  static final String CHECK_URL = "https://www.gstatic.com/generate_204";
  /** 웹 `NAVIGATION_STALL_DEADLINE_MS` 와 같은 8초 */
  static final int CHECK_TIMEOUT_MS = 8000;

  enum Verdict {
    DEVICE_OFFLINE,
    DEVICE_UNSTABLE,
    DIBAY_UNREACHABLE,
  }

  interface Callback {
    void onVerdict(Verdict verdict);
  }

  private DibayConnectivity() {}

  /** true = OS 가 인터넷 검증됨 · false = 연결 없음/검증 안 됨 · null = 알 수 없음(권한·API) */
  static Boolean isInternetValidated(Context ctx) {
    try {
      ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm == null) return null;
      Network n = cm.getActiveNetwork();
      if (n == null) return Boolean.FALSE;
      NetworkCapabilities caps = cm.getNetworkCapabilities(n);
      if (caps == null) return Boolean.FALSE;
      return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
          && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    } catch (Exception e) {
      Log.w(TAG, "validated_check_failed " + e.getClass().getSimpleName());
      return null;
    }
  }

  /**
   * 인터넷 복귀 감시 (설계 `docs/audit/resume-network-recovery-audit-2026-12-03.md` §5-2 D9 · Owner 「PR D 구현」 2026-12-03).
   *
   * <p>OS 기본 네트워크가 「인터넷 검증됨」(INTERNET + VALIDATED)이 될 때 메인 스레드에서 {@code listener.onValidated(fromLost)}.
   * {@code fromLost} = 직전에 「검증 안 됨/연결 없음」을 본 뒤의 진짜 복귀(true) · 등록 직후 첫 상태(false).
   * 같은 상태가 반복 통지되면 한 번만 부른다. 요청 0건(OS 가 이미 검증한 값만 읽음).
   */
  interface ValidatedListener {
    void onValidated(boolean fromLost);
  }

  /** 등록 — 해제는 {@link #unregisterValidatedWatcher}. 실패하면 null(구형 기기·권한 — 동작 없음). */
  static ConnectivityManager.NetworkCallback registerValidatedWatcher(Context ctx, ValidatedListener listener) {
    try {
      ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm == null) return null;
      Handler main = new Handler(Looper.getMainLooper());
      ConnectivityManager.NetworkCallback cb =
          new ConnectivityManager.NetworkCallback() {
            /** null = 아직 모름(등록 직후) · TRUE 검증됨 · FALSE 검증 안 됨/연결 없음 — 메인 스레드에서만 읽고 쓴다 */
            private Boolean last = null;

            private void post(final boolean validated) {
              main.post(
                  () -> {
                    Boolean prev = last;
                    last = validated;
                    if (!validated) return;
                    if (Boolean.TRUE.equals(prev)) return;
                    listener.onValidated(Boolean.FALSE.equals(prev));
                  });
            }

            @Override
            public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
              post(
                  caps != null
                      && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                      && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED));
            }

            @Override
            public void onLost(Network network) {
              post(false);
            }
          };
      cm.registerDefaultNetworkCallback(cb);
      return cb;
    } catch (Exception e) {
      Log.w(TAG, "validated_watch_register_failed " + e.getClass().getSimpleName());
      return null;
    }
  }

  static void unregisterValidatedWatcher(Context ctx, ConnectivityManager.NetworkCallback cb) {
    if (cb == null) return;
    try {
      ConnectivityManager cm = (ConnectivityManager) ctx.getSystemService(Context.CONNECTIVITY_SERVICE);
      if (cm != null) cm.unregisterNetworkCallback(cb);
    } catch (Exception e) {
      Log.w(TAG, "validated_watch_unregister_failed " + e.getClass().getSimpleName());
    }
  }

  /** 웹 브리지 값 — "1" 검증됨 · "0" 인터넷 없음 · "" 알 수 없음 */
  static String bridgeValue(Context ctx) {
    Boolean v = isInternetValidated(ctx);
    return v == null ? "" : (v ? "1" : "0");
  }

  /**
   * DIBAY 문서를 못 받은 뒤 판정. OS 가 「인터넷 없음」이면 요청 없이 DEVICE_OFFLINE.
   * 그 밖에는 확인 요청 1건(백그라운드) → 메인 스레드 콜백.
   */
  static void classifyAfterDibayFailure(Context ctx, Callback cb) {
    Handler main = new Handler(Looper.getMainLooper());
    Boolean validated = isInternetValidated(ctx);
    if (Boolean.FALSE.equals(validated)) {
      main.post(() -> cb.onVerdict(Verdict.DEVICE_OFFLINE));
      return;
    }
    new Thread(
            () -> {
              Verdict v;
              long started = System.currentTimeMillis();
              HttpURLConnection conn = null;
              try {
                conn = (HttpURLConnection) new URL(CHECK_URL).openConnection();
                conn.setConnectTimeout(CHECK_TIMEOUT_MS);
                conn.setReadTimeout(CHECK_TIMEOUT_MS);
                conn.setUseCaches(false);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestMethod("GET");
                int code = conn.getResponseCode();
                long took = System.currentTimeMillis() - started;
                v = took >= CHECK_TIMEOUT_MS ? Verdict.DEVICE_UNSTABLE : Verdict.DIBAY_UNREACHABLE;
                Log.i(TAG, "check code=" + code + " tookMs=" + took + " verdict=" + v);
              } catch (java.net.SocketTimeoutException e) {
                v = Verdict.DEVICE_UNSTABLE;
                Log.i(TAG, "check timeout verdict=" + v);
              } catch (Exception e) {
                v = Verdict.DEVICE_OFFLINE;
                Log.i(TAG, "check failed " + e.getClass().getSimpleName() + " verdict=" + v);
              } finally {
                if (conn != null) conn.disconnect();
              }
              final Verdict out = v;
              main.post(() -> cb.onVerdict(out));
            },
            "dibay-connectivity-check")
        .start();
  }
}
