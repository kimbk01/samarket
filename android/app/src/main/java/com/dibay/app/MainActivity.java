package com.dibay.app;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.app.KeyguardManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewParent;
import android.view.ViewTreeObserver;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.graphics.Color;
import android.os.SystemClock;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeWebViewClient;
import android.app.PictureInPictureParams;
import android.util.Rational;
import androidx.activity.OnBackPressedCallback;
import com.dibay.app.call.CallScreenStateReceiver;
import com.dibay.app.call.DibayActiveCallSessionManager;
import com.dibay.app.callv4.CallV4IntentHelper;
import com.dibay.app.callv4.CallV4Lane;
import com.dibay.app.nativevideo.NativeVideoCallOwner;
import com.dibay.app.nativevoice.NativeVoiceCallOwner;
import com.capacitorjs.plugins.browser.BrowserPlugin;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Collections;
import java.util.List;
import java.util.UUID;
import java.security.MessageDigest;
import java.util.concurrent.CountDownLatch;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
  /**
   * INTRO every_launch identity — one UUID per native process (static: survives Activity
   * recreation, WebView reload and document reload; a new process gets a new value).
   * Identity only: no Intro renderer / cache / navigation / timer / business logic here.
   */
  static final String LAUNCH_EPOCH = UUID.randomUUID().toString();

  /**
   * Lifecycle SSOT — native restore hint for Web AppEntryKind.
   * Set once in onCreate before Bridge loads. Values: restore | fresh | unknown.
   * Never invent restore/fresh without evidence (API&lt;R without saved state → unknown).
   */
  static String NATIVE_RESTORE_HINT = "unknown";

  /**
   * Installs {@code window.__DIBAY_LAUNCH_EPOCH__} + {@code __DIBAY_NATIVE_RESTORE_HINT__}
   * as document-start scripts before application JS.
   */
  @CapacitorPlugin(name = "DibayLaunchEpoch")
  public static class LaunchEpochPlugin extends Plugin {
    @Override
    public void load() {
      Bridge bridge = getBridge();
      WebView webView = bridge != null ? bridge.getWebView() : null;
      if (webView == null || !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
        Log.w("DibayLaunchEpoch", "launch_epoch_not_installed reason=unsupported");
        return;
      }
      try {
        String origin =
            Uri.parse(bridge.getAppUrl()).buildUpon().path(null).fragment(null).clearQuery().build().toString();
        String hint = NATIVE_RESTORE_HINT != null ? NATIVE_RESTORE_HINT : "unknown";
        String js =
            "Object.defineProperty(window,'__DIBAY_LAUNCH_EPOCH__',{value:'"
                + LAUNCH_EPOCH
                + "',writable:false,enumerable:false,configurable:false});"
                + "Object.defineProperty(window,'__DIBAY_NATIVE_RESTORE_HINT__',{value:'"
                + hint
                + "',writable:false,enumerable:false,configurable:false});"
                // 진입 감사 5단계: 이번 실행에 네이티브 인트로가 떠 있으면 소재 id (웹 인트로를 더하지 않고 팝업을 보류)
                + "Object.defineProperty(window,'__DIBAY_NATIVE_INTRO__',{value:'"
                + DibayNativeIntro.documentStartValue()
                + "',writable:false,enumerable:false,configurable:false});"
                // 방식 A (Owner 2026-11-18 · 문서 §14-2): 이번 실행에 앱 안 덮개가 있으면 "1" — 웹은 서버 본문 단계 해제(P3)를
                // 하지 않고 hydration 뒤 첫 화면 준비에 해제한다(보이는 첫 그림 = hydration 뒤 화면).
                + "Object.defineProperty(window,'__DIBAY_NATIVE_SPLASH_COVER__',{value:'"
                + DibaySplashCover.documentStartValue()
                + "',writable:false,enumerable:false,configurable:false});";
        WebViewCompat.addDocumentStartJavaScript(webView, js, Collections.singleton(origin));
        Log.i(
            "DibayLaunchEpoch",
            "launch_epoch_installed epoch="
                + LAUNCH_EPOCH
                + " restore_hint="
                + hint
                + " origin="
                + origin);
      } catch (Exception e) {
        Log.w("DibayLaunchEpoch", "launch_epoch_not_installed reason=" + e.getClass().getSimpleName());
      }
    }
  }

  /**
   * Compute restore hint from Activity saved state + ApplicationExitInfo (API 30+).
   * Does not guess: insufficient evidence → unknown.
   */
  /** Set in onStop; cleared in onStart (warm). Survives process death → next onCreate. */
  private static final String LIFECYCLE_PREFS = "dibay_lifecycle";
  private static final String LIFECYCLE_SESSION_PAUSED_KEY = "session_paused";

  /** 진입 감사 재감사: 홈 화면 아이콘(런처)으로 켠 실행인가 — 통화·알림·딥링크 실행에는 인트로를 붙이지 않는다 */
  static boolean isLauncherLaunch(Intent intent) {
    if (intent == null) return false;
    if (!Intent.ACTION_MAIN.equals(intent.getAction())) return false;
    if (intent.getData() != null) return false;
    java.util.Set<String> cats = intent.getCategories();
    return cats != null && cats.contains(Intent.CATEGORY_LAUNCHER);
  }

  /**
   * 설계 R2-1 (Owner 「R2-1 진행」 2026-11-18 · docs/audit/app-entry-device-fail-root-cause-design-2026-11-17.md §19-2):
   * 통화 경로 실행인가 — 통화 실행은 덮개를 쓰지 않는다(통화 변경 규정 · 통화 경로 동작 무변경). 넓게(보수적으로) 판단한다:
   * `dibay://call…`·`dibay://call-v4…` · V4 잠금 수락 표식 · 통화 FCM 데이터 키 · 종류 값에 「call」이 들어간 알림(부재중 등).
   */
  static boolean isCallLaunch(Intent intent) {
    if (intent == null) return false;
    // M3 (Owner 승인 2026-11-18 · 설계 §24-15): 채팅방·메신저 목록으로 가는 부재중 알림은 통화 실행이 아니다 → 덮개·알림 목적지 대기를 쓴다.
    // calls 경로(roomId 없는 단말 부재중 = calls/logs)는 지금 그대로 통화 실행으로 둔다.
    if (isMissedCallLaunchToNonCallPath(intent)) return false;
    Uri data = intent.getData();
    if (data != null && "dibay".equals(data.getScheme())) {
      String host = data.getHost();
      if ("call".equals(host) || "call-v4".equals(host)) return true;
    }
    if (intent.getBooleanExtra(CallV4IntentHelper.EXTRA_V4_LOCK_BACKGROUND_HYDRATION, false)) return true;
    Bundle ex = intent.getExtras();
    if (ex == null) return false;
    for (String k : new String[] {"call_push_kind", "dibay_call", "call_id", "callId", "call_type", "callType"}) {
      if (ex.containsKey(k)) return true;
    }
    for (String k : new String[] {"type", "notificationType", "notification_type"}) {
      Object v = ex.get(k);
      if (v instanceof String && ((String) v).toLowerCase(java.util.Locale.ROOT).contains("call")) return true;
    }
    return false;
  }

  /** M3: 종류가 정확히 `missed_call` 이고 알림 경로가 `/community-messenger/calls` 밖(채팅방·목록)인 알림 실행. */
  static boolean isMissedCallLaunchToNonCallPath(Intent intent) {
    if (intent == null) return false;
    Bundle ex = intent.getExtras();
    if (ex == null) return false;
    java.util.HashMap<String, String> data = new java.util.HashMap<>();
    for (String key : ex.keySet()) {
      if (key == null) continue;
      Object raw = ex.get(key);
      if (raw instanceof String) data.put(key, (String) raw);
    }
    if (!"missed_call".equals(FcmPayloadResolver.resolveType(data))) return false;
    String path = resolveAppPathFromPushExtras(ex);
    return path != null && !path.isEmpty() && !path.startsWith("/community-messenger/calls");
  }

  /**
   * 설계 R2-1: 시작 화면 덮개를 쓰는 실행 — 아이콘 실행 + 통화 아닌 알림 탭·딥링크.
   * 알림 탭 = `ACTION_VIEW`(경로 있음) 또는 경로 없는 알림의 `ACTION_MAIN`+`notificationId`(DibayFirebaseMessagingService).
   * 로그인 되돌아오기(`dibay://auth`)는 제외(지금 그대로).
   */
  /**
   * 범위 밖 E1 (2026-11-18 감사 · 실기 x12 실측): 복원으로 다시 만들어진 액티비티(`savedInstanceState != null`)나
   * 최근 앱 목록에서 다시 연 실행(`FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`)의 `getIntent()` 는 과제를 처음 연 옛 의도다.
   * 그 안의 옛 알림 경로를 다시 처리하면 이번 알림보다 먼저 옛 목적지로 간다(x12: r11-6 의도가 먼저 처리됨).
   * 통화 실행(`isCallLaunch`)은 건너뛰지 않는다 — 통화 경로 동작 무변경(통화 변경 규정).
   * 처리 안 된 경로는 이미 저장소(`persistPendingRoute`, 60초)에 남아 `restorePendingRouteFromPrefsIfNeeded` 가 다시 넣는다.
   * 새 알림 탭은 `onNewIntent` 로 들어온다 — 여기와 무관.
   */
  static boolean shouldSkipRestoredLaunchRoute(Intent intent, boolean restoredFromSavedState) {
    if (intent == null || isCallLaunch(intent)) return false;
    boolean fromHistory = (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
    return restoredFromSavedState || fromHistory;
  }

  static boolean isSplashCoverLaunch(Intent intent) {
    if (isLauncherLaunch(intent)) return true;
    if (intent == null || isCallLaunch(intent)) return false;
    String action = intent.getAction();
    if (Intent.ACTION_VIEW.equals(action)) {
      Uri data = intent.getData();
      return !(data != null && "dibay".equals(data.getScheme()) && "auth".equals(data.getHost()));
    }
    if (Intent.ACTION_MAIN.equals(action) && intent.getData() == null) {
      Bundle ex = intent.getExtras();
      return ex != null && ex.containsKey("notificationId");
    }
    return false;
  }

  static String computeNativeRestoreHint(android.content.Context ctx, Bundle savedInstanceState) {
    final boolean hasSavedState = savedInstanceState != null;
    SharedPreferences lifePrefs = ctx.getSharedPreferences(LIFECYCLE_PREFS, MODE_PRIVATE);
    final boolean sessionPaused = lifePrefs.getBoolean(LIFECYCLE_SESSION_PAUSED_KEY, false);
    // Consume: warm onStart also clears; consume here so a cold path cannot reuse stale pause.
    if (sessionPaused) {
      lifePrefs.edit().putBoolean(LIFECYCLE_SESSION_PAUSED_KEY, false).apply();
    }

    int exitReason = -1;
    String exitDesc = "";
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      try {
        ActivityManager am = (ActivityManager) ctx.getSystemService(ACTIVITY_SERVICE);
        if (am != null) {
          List<ApplicationExitInfo> exits = am.getHistoricalProcessExitReasons(null, 0, 1);
          if (exits != null && !exits.isEmpty()) {
            ApplicationExitInfo last = exits.get(0);
            exitReason = last.getReason();
            exitDesc = last.getDescription() != null ? last.getDescription() : "";
          }
        }
      } catch (Exception e) {
        Log.w("DibayLaunchEpoch", "exit_info_unavailable err=" + e.getClass().getSimpleName());
      }
    }

    Log.i(
        "DibayLaunchEpoch",
        "onCreate_savedInstanceState="
            + (hasSavedState ? "non_null" : "null")
            + " session_paused="
            + (sessionPaused ? 1 : 0)
            + " exit_info_reason="
            + exitReason
            + " desc="
            + exitDesc);

    // 1) Hard Activity OS restore
    if (hasSavedState) {
      return "restore";
    }

    /*
     * 2) Process died while Activity was stopped (background session).
     *    ExitInfo alone is previous-death metadata — only combine with session_paused.
     *    SIGNALED/LMK/… + paused → OS restore candidate (am kill path).
     *    OTHER/EXIT_SELF/USER_* + paused → user/OEM stop → fresh (force-stop / clear).
     * 3) No paused session → fresh (install, clear-data, launcher after clean stop).
     */
    if (sessionPaused && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && exitReason >= 0) {
      switch (exitReason) {
        case ApplicationExitInfo.REASON_SIGNALED:
        case ApplicationExitInfo.REASON_LOW_MEMORY:
        case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE:
        case ApplicationExitInfo.REASON_DEPENDENCY_DIED:
          return "restore";
        default:
          return "fresh";
      }
    }

    return "fresh";
  }

  private static final String TAG = "DIBAY_OAuth";
  private static final String WEBVIEW_LOG_TAG = "DIBAY_WebView";
  private static final long WEBVIEW_LOAD_TIMEOUT_MS = 10_000L;
  /**
   * Splash release authority = exactly two (Owner D1 · docs/dibay-app-entry-resume-hard-lock.md H1):
   * (1) web success signal (DibayBootBridge.dismissSplash / tryDismissNativeSplash) — normal path, unchanged;
   * (2) native fault judgment (DibayStartupFaultPolicy — doc loaded but JS never ran / JS ran but no release,
   *     load error, renderer gone) → release + error screen with real retry.
   * DO NOT: display timers (minimum/maximum show time, the removed 8s max-keep) — fault timers never fire on a
   * healthy start because the web signal arrives first.
   */
  /** Transient DNS/net at cold start — same backoff ladder as ScreenAwakeBridge.apply retry. */
  private static final long[] WEBVIEW_LOAD_AUTO_RETRY_DELAYS_MS = {100L, 300L, 700L};
  private static final String ROUTE_PREFS = "dibay_push_route";
  private static final String CALL_ROUTE_PREFS = "dibay_call_pending_route";
  /** R15 ZERO — one-time removal of obsolete Intro / System Start local stores. */
  private static final String R15_PURGE_PREFS = "dibay_r15_intro_zero";
  private static final String R15_INTRO_ZERO_PURGED_V1 = "r15_intro_zero_purged_v1";
  private static final String R15_PURGE_LOG_TAG = "DIBAY_R15_PURGE";
  private static final String ROUTE_LOG_TAG = "DIBAY_PUSH_ROUTE";
  public static final String PENDING_PATH_KEY = "pending_path";
  public static final String PENDING_NOTIFICATION_ID_KEY = "pending_notification_id";
  public static final String PENDING_AT_KEY = "pending_at";
  public static final String PENDING_CALL_ID_KEY = "pending_call_id";
  public static final String PENDING_ROOM_ID_KEY = "pending_room_id";
  public static final String PENDING_MEDIA_TYPE_KEY = "pending_media_type";
  public static final String PENDING_CALLER_NAME_KEY = "pending_caller_name";
  public static final String PENDING_EXPIRES_AT_KEY = "pending_expires_at";
  private static final String LAST_ACCEPT_CALL_ID_KEY = "last_accept_call_id";
  private static final String LAST_ACCEPT_CALL_AT_KEY = "last_accept_call_at";
  private static final long PENDING_ROUTE_TTL_MS = 60_000L;
  private static final long ACCEPT_ROUTE_DEDUP_MS = 8_000L;
  private static final int[] PENDING_ROUTE_RETRY_DELAYS_MS = {120, 450, 900, 2_000, 4_000};
  private static final int[] ACCEPT_ROUTE_RETRY_DELAYS_MS = {0, 50, 120, 450, 900};
  private static final int[] PENDING_TERMINAL_RETRY_DELAYS_MS = {120, 450, 900, 2_000};
  /** V4 accept handoff — wait for web_call_screen_ready before fallback (not a blind delay). */
  private static final long V4_ACCEPT_SCREEN_READY_WATCHDOG_MS = 4_000L;
  private static final long V4_ACCEPT_SCREEN_READY_FALLBACK_VERIFY_MS = 3_000L;
  private static volatile boolean appVisible = false;
  private static volatile MainActivity activeInstance = null;
  /** Web dismissSplash / native fallback — keepOnScreenCondition false when true. */
  private static volatile boolean webSplashDismissRequested = false;
  private static volatile boolean webSplashDismissPending = false;
  private static volatile long splashKeepStartElapsedMs = 0L;
  private static volatile String splashDismissSource = "none";
  /** Meaningful Home presentation ready — not shellReady / dismissSplash alias. */
  private static volatile boolean homePresentationReady = false;
  private SplashScreen installedSplashScreen = null;
  /** Match web `--sam-bg-app` (#FFFCFC) — avoid pure white WebView flash before first HTML. */
  private static final int WEBVIEW_BACKGROUND_COLOR = Color.parseColor("#FFFCFC");

  private static final java.util.concurrent.ConcurrentHashMap<String, PendingCallV4NativeSurface>
      PENDING_CALL_V4_NATIVE_SURFACE = new java.util.concurrent.ConcurrentHashMap<>();
  private static final java.util.concurrent.ConcurrentHashMap<String, PendingCallSurfaceOwner>
      PENDING_CALL_SURFACE_OWNER = new java.util.concurrent.ConcurrentHashMap<>();
  private static final java.util.concurrent.ConcurrentHashMap<String, PendingWebCallScreenReady>
      PENDING_WEB_CALL_SCREEN_READY = new java.util.concurrent.ConcurrentHashMap<>();

  private static final class PendingWebCallScreenReady {
    final String phase;
    final long tsMs;

    PendingWebCallScreenReady(String phase, long tsMs) {
      this.phase = phase != null ? phase : "connecting";
      this.tsMs = tsMs;
    }
  }

  private static final class PendingCallSurfaceOwner {
    final String owner;
    final String reason;
    final long tsMs;

    PendingCallSurfaceOwner(String owner, String reason, long tsMs) {
      this.owner = owner != null ? owner : "";
      this.reason = reason != null ? reason : "";
      this.tsMs = tsMs;
    }
  }

  private static final class PendingCallV4NativeSurface {
    final boolean visible;
    final String source;
    final String appVisibility;

    PendingCallV4NativeSurface(boolean visible, String source, String appVisibility) {
      this.visible = visible;
      this.source = source != null ? source : "";
      this.appVisibility = appVisibility != null ? appVisibility : "unknown";
    }
  }

  private DibayWebViewPermissionDelegate webViewPermissionDelegate;
  private String pendingAppPath = null;
  private String pendingNotificationId = null;
  private volatile boolean routeInjectedForCurrentPending = false;
  /** E2: 통화 아닌 경로 flush 차례 — 새 flush 가 이전 재시도 묶음을 무효로 한다(메인 스레드에서만 증가·비교). */
  private int nonCallPendingFlushGeneration = 0;
  /** E1 보완: super.onCreate(→ BridgeActivity.load → onNewIntent(getIntent())) 동안에만 true. */
  private boolean skipLaunchRouteDuringSuperOnCreate = false;
  private volatile boolean dibayWebChromeClientAttached = false;
  private volatile boolean dibayWebViewClientAttached = false;
  private volatile boolean dibayBootBridgeAttached = false;
  private volatile boolean callRouteLoadingVisible = false;
  private View callRouteLoadingOverlay = null;
  private String v4AcceptDirectCallId = null;
  private Float v4AcceptWebViewAlphaBackup = null;
  private volatile boolean v4AcceptScreenReadyReceived = false;
  private volatile boolean v4AcceptHandoffFallbackUsed = false;
  private volatile boolean v4LockBackgroundHydration = false;
  private Runnable v4AcceptScreenReadyWatchdogRunnable = null;
  private View webViewLoadErrorOverlay = null;
  private TextView webViewLoadErrorDetail = null;
  /**
   * 인터넷 복귀 감시 (설계 resume-network-recovery-audit-2026-12-03 §5-2 D9 · Owner 「PR D 구현」) — onStart 등록·onStop 해제.
   * 지금 오류 화면의 주소·사유와, 그 오류 화면에서 복귀 자동 다시 열기를 이미 썼는지(오류 화면 1번당 1회).
   */
  private android.net.ConnectivityManager.NetworkCallback validatedWatcher = null;
  private String webViewLoadErrorShownUrl = null;
  private String webViewLoadErrorShownReason = null;
  private boolean webViewLoadErrorNetworkAutoReopened = false;
  /** android-webview-renderer-gone-design §4 B·C — 프로세스 단위로 유지(Activity 재생성 후에도 반복 판정). */
  private static long lastRendererGoneAtMs = 0L;
  /** 이 Activity 의 WebView 렌더러가 죽었다 — 이 WebView 는 다시 쓸 수 없다. */
  private boolean webViewRendererGone = false;
  /** 뒤에 있을 때 렌더러가 죽음 — 다음 복귀(onStart) 때 1번 다시 만든다. */
  private boolean rendererRecreateOnReturn = false;
  /** Local→Remote handoff cover — shown once before location.replace, removed on remote shellReady. */
  private View handoffCoverOverlay = null;
  private View handoffCoverErrorPanel = null;
  private TextView handoffCoverErrorText = null;
  private boolean handoffCoverShown = false;
  private boolean handoffCoverRemoved = false;
  private String handoffPendingRemoteUrl = null;
  private volatile boolean mainFrameLoadFinished = false;
  private volatile String lastMainFrameLoadFailure = null;
  private volatile String pendingMainFrameUrl = null;
  private Runnable webViewLoadAutoRetryRunnable = null;
  private int webViewLoadAutoRetryIndex = 0;
  /** Back-press minimize for an active call — never touches call/session logic, only UI routing. */
  private OnBackPressedCallback activeCallBackPressedCallback = null;
  private final Runnable webViewLoadTimeoutRunnable =
      () -> {
        if (mainFrameLoadFinished) return;
        String url = pendingMainFrameUrl;
        String reason = lastMainFrameLoadFailure != null ? lastMainFrameLoadFailure : "net::ERR_TIMED_OUT";
        Log.e(
            WEBVIEW_LOG_TAG,
            "webview_load_timeout url=" + (url != null ? url : "") + " reason=" + reason);
        showWebViewLoadErrorOverlay(url, reason);
      };
  private final Handler mainHandler = new Handler(Looper.getMainLooper());

  public static boolean isAppVisibleForIncomingCall() {
    return appVisible;
  }

  static MainActivity getActiveInstance() {
    return activeInstance;
  }

  /**
   * PUSH-01 — FCM rotated the token while the app process is alive: ask the web layer to
   * re-register (NativePushRegistration listens for {@code dibay:push-token-rotated}). When no
   * activity is alive the next resume / cold start registers the current token instead.
   */
  public static void notifyPushTokenRotated() {
    MainActivity act = activeInstance;
    if (act == null) return;
    act.mainHandler.post(
        () -> {
          Bridge bridge = act.getBridge();
          if (bridge == null) return;
          WebView webView = bridge.getWebView();
          if (webView == null) return;
          webView.evaluateJavascript(
              "window.dispatchEvent(new CustomEvent('dibay:push-token-rotated'));", null);
        });
  }

  /** Foreground native pill visibility — Web banner fallback gate. */
  public static void notifyForegroundIncomingUiState(String callId, boolean visible) {
    MainActivity act = activeInstance;
    if (act == null) return;
    final String sid = callId != null ? callId.trim() : "";
    act.mainHandler.post(() -> act.injectForegroundIncomingUiEvent(sid, visible));
  }

  /** FCM foreground — WebView call bridge (V4: CallV4Provider incoming wake; V3: legacy banner). */
  static void deliverCallIncomingEvent(IncomingCallPayload payload) {
    MainActivity act = activeInstance;
    if (act == null || payload == null || !payload.isValid()) return;
    if (CallV4Lane.isTelegramLaneEnabled(act)) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] v4_foreground_incoming_web_delivered callId=" + payload.callId);
    }
    act.mainHandler.post(() -> act.injectCallIncomingEvent(payload));
  }

  /** V4 — IncomingCallActivity visible surface → WebView bridge (dibay:call-v4-native-surface). */
  public static void deliverCallV4NativeIncomingSurface(
      android.content.Context context, String callId, boolean visible, String source) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    if (!CallV4Lane.isTelegramLaneEnabled(context)) return;
    String sid = callId.trim();
    String appVisibility = resolveCallV4BridgeAppVisibility(context);
    String src = source != null ? source.trim() : "native";
    MainActivity act = activeInstance;
    if (act == null) {
      PENDING_CALL_V4_NATIVE_SURFACE.put(
          sid, new PendingCallV4NativeSurface(visible, src, appVisibility));
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] native_surface_bridge_queued callId="
              + sid
              + " visible="
              + visible
              + " source="
              + src);
      return;
    }
    act.mainHandler.post(() -> act.injectCallV4NativeSurfaceEvent(sid, visible, src, appVisibility));
  }

  /** V4 accept — Web call screen ready → hide native connecting surface and reveal WebView. */
  public static void onWebCallScreenReady(android.content.Context context, String callId, String phase) {
    if (callId == null || callId.trim().isEmpty()) return;
    String sid = callId.trim();
    String ph = phase != null && !phase.trim().isEmpty() ? phase.trim() : "connecting";
    Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] web_call_screen_ready callId=" + sid + " phase=" + ph);
    MainActivity act = activeInstance;
    if (act != null) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] main_activity_active_instance=present callId=" + sid);
      act.mainHandler.post(() -> act.processWebCallScreenReady(context, sid, ph));
      return;
    }
    PENDING_WEB_CALL_SCREEN_READY.put(sid, new PendingWebCallScreenReady(ph, System.currentTimeMillis()));
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] web_call_screen_ready_queued_no_main_activity callId="
            + sid
            + " activeInstance=absent");
  }

  /** V4 — atomic surface owner SSOT bridge (dibay:call-surface-owner). */
  public static void deliverCallSurfaceOwnerEvent(
      android.content.Context context, String callId, String owner, String reason) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    if (!CallV4Lane.isTelegramLaneEnabled(context)) return;
    String sid = callId.trim();
    String ownerNorm = owner != null ? owner.trim().toLowerCase() : "none";
    String src = reason != null ? reason.trim() : "native";
    long tsMs = System.currentTimeMillis();
    MainActivity act = activeInstance;
    if (act == null) {
      PENDING_CALL_SURFACE_OWNER.put(sid, new PendingCallSurfaceOwner(ownerNorm, src, tsMs));
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] surface_owner_bridge_queued callId="
              + sid
              + " owner="
              + ownerNorm
              + " reason="
              + src);
      return;
    }
    act.mainHandler.post(() -> act.injectCallSurfaceOwnerEvent(sid, ownerNorm, src, tsMs));
  }

  static String resolveCallV4BridgeAppVisibility(android.content.Context context) {
    android.content.Context app = context.getApplicationContext();
    if (DibayKeyguardHelper.isKeyguardLocked(app)) return "locked";
    if (!DibayKeyguardHelper.isInteractive(app)) return "background";
    if (isAppVisibleForIncomingCall()) return "foreground";
    return "background";
  }

  /** FCM foreground — 발신 취소를 WebView legacy call bridge 에 전달 */
  static void deliverCallCanceledEvent(String callId) {
    deliverCallTerminalEvent(null, callId, "cancelled");
  }

  /** Terminal/cancel — WebView bridge; queues when WebView unavailable. */
  public static void deliverCallTerminalEvent(android.content.Context context, String callId, String status) {
    if (callId == null || callId.trim().isEmpty()) return;
    String st = status != null ? status.trim().toLowerCase() : "cancelled";
    String sid = callId.trim();
    MainActivity act = activeInstance;
    if (act == null) {
      if (context != null) {
        DibayCallTerminalPendingQueue.enqueue(context.getApplicationContext(), sid, st);
      }
      return;
    }
    act.mainHandler.post(() -> act.deliverCallTerminalEventToWebView(sid, st));
  }

  /**
   * Lock/background FCM — silently inject wake call-route when WebView is already on app origin
   * so V3 can discover incoming and run missed timer (no UI bring-up).
   */
  public static void tryInjectCallWakeRoute(android.content.Context context, String appPath) {
    if (appPath == null || appPath.trim().isEmpty()) return;
    if (!appPath.startsWith("/community-messenger/calls/")) return;
    if (appPath.contains("action=accept") || appPath.contains("action=reject")) return;
    if (isLegacyWebCallEstablishmentRoute(appPath)) {
      logLegacyWebReplayRemoved(appPath, "inject_call_wake_route");
      return;
    }
    if (CallV4Lane.shouldSuppressV3CallReplay(context, appPath)) {
      Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] v3_wake_route_suppressed path=" + appPath.trim());
      return;
    }
    if (shouldSuppressNativeOwnedCallRouteReplay(appPath)) {
      suppressNativeOwnedCallRouteReplayStatic(context, appPath.trim(), "inject_call_wake_route");
      return;
    }
    MainActivity act = activeInstance;
    if (act == null) return;
    final String path = appPath.trim();
    act.mainHandler.post(
        () -> {
          Bridge bridge = act.getBridge();
          if (bridge == null) return;
          WebView webView = bridge.getWebView();
          if (webView == null || !act.isWebViewOnAppOrigin(webView)) return;
          act.injectWebViewRouteViaJs(webView, path, null);
          Log.i(ROUTE_LOG_TAG, "[call-route] lock_wake_route_injected path=" + path);
        });
  }

  /**
   * Lock accept — hydrate WebView route without bringing MainActivity above keyguard.
   * IncomingCallActivity keeps native connecting/call surface until unlock or handoff gates pass.
   */
  public static void tryBeginLockV4AcceptHydration(
      android.content.Context context, String callId, String acceptPath) {
    if (context == null || callId == null || callId.trim().isEmpty()) return;
    if (isLegacyWebCallEstablishmentRoute(acceptPath)) {
      logLegacyWebReplayRemoved(acceptPath, "lock_v4_accept_hydration");
      return;
    }
    final String sid = callId.trim();
    final String path =
        acceptPath != null && !acceptPath.trim().isEmpty()
            ? acceptPath.trim()
            : CallV4IntentHelper.buildV4AcceptAppPath(sid, "native_lock_accept");
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] main_activity_v4_accept_delivery_start callId=" + sid + " path=" + path);
    if (isNativeOwnedCallId(sid)) {
      suppressNativeOwnedCallRouteReplayByCallIdStatic(context, sid, path, "lock_v4_accept_hydration");
      return;
    }
    MainActivity act = activeInstance;
    if (act != null) {
      Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] lock_accept_hydration_warm callId=" + sid);
      act.mainHandler.post(() -> act.beginLockV4AcceptBackgroundHydration(sid, path));
      return;
    }
    Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] lock_accept_hydration_cold callId=" + sid);
    Intent launch = CallV4IntentHelper.buildMainActivityV4AcceptIntent(context, sid, "native_lock_accept");
    IncomingCallActivity active = IncomingCallActivity.peekActiveInstance();
    if (active != null && !active.isFinished()) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] main_activity_v4_accept_delivery_pending_kept callId="
              + sid
              + " reason=activity_context_launch");
      active.startActivity(launch);
      return;
    }
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] main_activity_v4_accept_delivery_pending_kept callId="
            + sid
            + " reason=application_context_launch");
    context.getApplicationContext().startActivity(launch);
  }

  private void beginLockV4AcceptBackgroundHydration(String callId, String acceptPath) {
    if (callId == null || callId.trim().isEmpty()) return;
    String sid = callId.trim();
    if (suppressNativeOwnedCallRouteReplayByCallIdIfNeeded(sid, acceptPath, "lock_accept_background_hydration")) {
      return;
    }
    v4LockBackgroundHydration = true;
    routeInjectedForCurrentPending = false;
    pendingAppPath = acceptPath;
    persistCallPendingRoute(getApplicationContext(), acceptPath, null, 0L);
    beginV4AcceptColdLegacyAttach(sid);
    scheduleMoveTaskToBackForLockHydration();
  }

  private void scheduleMoveTaskToBackForLockHydration() {
    mainHandler.post(
        () -> {
          if (!v4LockBackgroundHydration) return;
          if (!DibayKeyguardHelper.isKeyguardLocked(getApplicationContext())) {
            v4LockBackgroundHydration = false;
            return;
          }
          moveTaskToBack(false);
          Log.i(
              CallV4Lane.TAG,
              "[DIBAY_CALL_V4] lock_accept_hydration_task_to_back callId="
                  + (v4AcceptDirectCallId != null ? v4AcceptDirectCallId : "unknown"));
          IncomingCallActivity active = IncomingCallActivity.peekActiveInstance();
          if (active != null) {
            IncomingCallConnectingSurface.scheduleKeepOnTop(active);
          }
        });
  }

  private boolean canDeliverCallEventToWebView() {
    Bridge bridge = getBridge();
    return bridge != null && bridge.getWebView() != null;
  }

  private void deliverCallTerminalEventToWebView(String callId, String status) {
    if (canDeliverCallEventToWebView()) {
      injectCallTerminalEvent(callId, status);
      DibayCallTerminalPendingQueue.ack(getApplicationContext(), callId);
      return;
    }
    DibayCallTerminalPendingQueue.enqueue(getApplicationContext(), callId, status);
  }

  private void flushPendingTerminalEventsToWebView() {
    java.util.List<DibayCallTerminalPendingQueue.Entry> pending =
        DibayCallTerminalPendingQueue.snapshot(getApplicationContext());
    if (pending.isEmpty()) return;
    for (DibayCallTerminalPendingQueue.Entry entry : pending) {
      if (canDeliverCallEventToWebView()) {
        injectCallTerminalEvent(entry.callId, entry.status);
        DibayCallTerminalPendingQueue.ack(getApplicationContext(), entry.callId);
        Log.i("DIBAY_CALL", "[DIBAY_CALL] terminal_drained callId=" + entry.callId + " status=" + entry.status);
      }
    }
  }

  private void scheduleFlushPendingTerminalEvents() {
    mainHandler.post(
        () -> {
          flushPendingTerminalEventsToWebView();
          for (int delayMs : PENDING_TERMINAL_RETRY_DELAYS_MS) {
            mainHandler.postDelayed(this::flushPendingTerminalEventsToWebView, delayMs);
          }
        });
  }

  public static void clearNativeCalleeAcceptPending(android.content.Context context) {
    MainActivity act = activeInstance;
    if (act == null) return;
    act.mainHandler.post(() -> act.clearNativeCalleeAcceptPendingJs());
  }

  private void clearNativeCalleeAcceptPendingJs() {
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    webView.post(
        () ->
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('dibay:call-native-clear-pending'));",
                null));
  }

  private void injectCallIncomingEvent(IncomingCallPayload payload) {
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    if (DibayCallConsumedStore.isConsumed(this, payload.callId)) {
      Log.i("DIBAY_CALL", "[DIBAY_CALL] incoming_ignored_consumed callId=" + payload.callId);
      return;
    }
    if (IncomingCallActionCoordinator.isCompleted(payload.callId)) {
      Log.i("DIBAY_CALL", "[DIBAY_CALL] incoming_ignored_completed callId=" + payload.callId);
      return;
    }
    if (!IncomingCallActionCoordinator.registerIncoming(this, payload.callId)) {
      Log.i(ROUTE_LOG_TAG, "[call-native] incoming_duplicate_ignored callId=" + payload.callId);
      return;
    }
    final String callId = safeJs(payload.callId);
    final String roomId = safeJs(payload.roomId);
    final String callerId = safeJs(payload.callerId);
    final String callerName = safeJs(payload.callerName);
    final String avatar = safeJs(payload.callerAvatarUrl);
    final String callType = safeJs(payload.callType);
    final String js =
        "(function(){try{window.dispatchEvent(new CustomEvent('dibay:call-event',{detail:{type:'incoming_call',sessionId:'"
            + callId
            + "',roomId:'"
            + roomId
            + "',callerId:'"
            + callerId
            + "',callerName:'"
            + callerName
            + "',callerAvatarUrl:'"
            + avatar
            + "',callKind:'"
            + callType
            + "'}}));}catch(e){}})();";
    webView.post(() -> webView.evaluateJavascript(js, null));
    Log.i("DIBAY_CALL", "[DIBAY_CALL] incoming_received callId=" + payload.callId + " source=foreground_event");
    Log.i(ROUTE_LOG_TAG, "[call-native] foreground_incoming_event callId=" + payload.callId);
  }

  private void injectForegroundIncomingUiEvent(String callId, boolean visible) {
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    final String safeCallId = safeJs(callId);
    final String js =
        "(function(){try{window.dispatchEvent(new CustomEvent('dibay:call-event',{detail:{type:'foreground_incoming_ui',sessionId:'"
            + safeCallId
            + "',visible:"
            + (visible ? "true" : "false")
            + "}}));}catch(e){}})();";
    webView.post(() -> webView.evaluateJavascript(js, null));
    Log.i("DIBAY_CALL", "[DIBAY_CALL] foreground_incoming_ui callId=" + callId + " visible=" + visible);
  }

  private void injectCallV4NativeSurfaceEvent(
      String callId, boolean visible, String source, String appVisibility) {
    Bridge bridge = getBridge();
    if (bridge == null || bridge.getWebView() == null) {
      PENDING_CALL_V4_NATIVE_SURFACE.put(
          callId, new PendingCallV4NativeSurface(visible, source, appVisibility));
      return;
    }
    WebView webView = bridge.getWebView();
    final String safeCallId = safeJs(callId);
    final String safeSource = safeJs(source);
    final String safeVisibility = safeJs(appVisibility);
    final String surfaceType = visible ? "fullscreen_intent" : "";
    final String js =
        "(function(){try{window.dispatchEvent(new CustomEvent('dibay:call-v4-native-surface',{detail:{callId:'"
            + safeCallId
            + "',hasNativeIncomingSurface:"
            + (visible ? "true" : "false")
            + (visible ? ",nativeSurfaceType:'fullscreen_intent'" : "")
            + ",appVisibility:'"
            + safeVisibility
            + "',source:'"
            + safeSource
            + "'}}));}catch(e){}})();";
    webView.post(() -> webView.evaluateJavascript(js, null));
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] native_surface_bridge_injected callId="
            + callId
            + " visible="
            + visible
            + " source="
            + source);
  }

  private void injectCallSurfaceOwnerEvent(String callId, String owner, String reason, long tsMs) {
    Bridge bridge = getBridge();
    if (bridge == null || bridge.getWebView() == null) {
      PENDING_CALL_SURFACE_OWNER.put(
          callId, new PendingCallSurfaceOwner(owner, reason, tsMs));
      return;
    }
    WebView webView = bridge.getWebView();
    final String safeCallId = safeJs(callId);
    final String safeOwner = safeJs(owner);
    final String safeReason = safeJs(reason);
    final String js =
        "(function(){try{window.dispatchEvent(new CustomEvent('dibay:call-surface-owner',{detail:{callId:'"
            + safeCallId
            + "',owner:'"
            + safeOwner
            + "',reason:'"
            + safeReason
            + "',ts:"
            + tsMs
            + "}}));}catch(e){}})();";
    webView.post(() -> webView.evaluateJavascript(js, null));
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] surface_owner_bridge_injected callId="
            + callId
            + " owner="
            + owner
            + " reason="
            + reason);
  }

  private void flushPendingCallV4NativeSurfaceEvents() {
    if (PENDING_CALL_V4_NATIVE_SURFACE.isEmpty()) return;
    Bridge bridge = getBridge();
    if (bridge == null || bridge.getWebView() == null) return;
    for (java.util.Map.Entry<String, PendingCallV4NativeSurface> entry :
        PENDING_CALL_V4_NATIVE_SURFACE.entrySet()) {
      PendingCallV4NativeSurface pending = entry.getValue();
      injectCallV4NativeSurfaceEvent(
          entry.getKey(), pending.visible, pending.source, pending.appVisibility);
    }
    PENDING_CALL_V4_NATIVE_SURFACE.clear();
  }

  private void flushPendingCallSurfaceOwnerEvents() {
    if (PENDING_CALL_SURFACE_OWNER.isEmpty()) return;
    Bridge bridge = getBridge();
    if (bridge == null || bridge.getWebView() == null) return;
    for (java.util.Map.Entry<String, PendingCallSurfaceOwner> entry :
        PENDING_CALL_SURFACE_OWNER.entrySet()) {
      PendingCallSurfaceOwner pending = entry.getValue();
      injectCallSurfaceOwnerEvent(
          entry.getKey(), pending.owner, pending.reason, pending.tsMs);
    }
    PENDING_CALL_SURFACE_OWNER.clear();
  }

  private void injectCallTerminalEvent(String callId, String status) {
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    final String safeCallId = safeJs(callId);
    final String safeStatus = safeJs(status);
    boolean cancelled = "cancelled".equals(safeStatus) || "canceled".equals(safeStatus);
    final String js =
        cancelled
            ? "(function(){try{window.dispatchEvent(new CustomEvent('dibay:call-event',{detail:{type:'call_terminal',sessionId:'"
                + safeCallId
                + "',status:'"
                + safeStatus
                + "'}}));window.dispatchEvent(new CustomEvent('dibay:call-event',{detail:{type:'call_canceled',sessionId:'"
                + safeCallId
                + "'}}));}catch(e){}})();"
            : "(function(){try{window.dispatchEvent(new CustomEvent('dibay:call-event',{detail:{type:'call_terminal',sessionId:'"
                + safeCallId
                + "',status:'"
                + safeStatus
                + "'}}));}catch(e){}})();";
    String sid = callId != null ? callId.trim() : "";
    if (!sid.isEmpty()) {
      String consumedReason = mapWebTerminalConsumedReason(status);
      DibayCallConsumedStore.mark(this, sid, consumedReason);
      IncomingCallActionCoordinator.complete(sid, status != null ? status : "cancelled");
      IncomingCallNotificationBuilder.dismissIncomingCall(this, sid);
    }
    IncomingCallRingOwner.stop(this, callId);
    hideCallRouteLoadingOverlay();
    webView.post(() -> webView.evaluateJavascript(js, null));
    Log.i("DIBAY_CALL", "[DIBAY_CALL] terminal_received callId=" + callId + " status=" + status + " source=webview_inject");
  }

  private void injectCallCanceledEvent(String callId) {
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    final String safeCallId = safeJs(callId);
    final String js =
        "(function(){try{window.dispatchEvent(new CustomEvent('dibay:call-event',{detail:{type:'call_canceled',sessionId:'"
            + safeCallId
            + "'}}));}catch(e){}})();";
    String sid = callId != null ? callId.trim() : "";
    if (!sid.isEmpty()) {
      DibayCallConsumedStore.mark(this, sid, "cancelled");
      IncomingCallActionCoordinator.complete(sid, "cancelled");
      IncomingCallNotificationBuilder.dismissIncomingCall(this, sid);
    }
    IncomingCallRingOwner.stop(this, callId);
    webView.post(() -> webView.evaluateJavascript(js, null));
    Log.i(ROUTE_LOG_TAG, "[call-native] foreground_canceled_event callId=" + callId);
  }

  private static String mapWebTerminalConsumedReason(String status) {
    String st = status != null ? status.trim().toLowerCase() : "cancelled";
    switch (st) {
      case "rejected":
        return "declined";
      case "missed":
        return "missed";
      case "ended":
        return "ended";
      case "cancelled":
      case "canceled":
      default:
        return "cancelled";
    }
  }

  private static String safeJs(String value) {
    if (value == null) return "";
    return value.replace("\\", "\\\\").replace("'", "\\'");
  }

  public static void clearPersistedCallPendingRoute(android.content.Context context) {
    if (context == null) return;
    context
        .getSharedPreferences(CALL_ROUTE_PREFS, android.content.Context.MODE_PRIVATE)
        .edit()
        .remove(PENDING_PATH_KEY)
        .remove(PENDING_AT_KEY)
        .remove(PENDING_CALL_ID_KEY)
        .remove(PENDING_ROOM_ID_KEY)
        .remove(PENDING_MEDIA_TYPE_KEY)
        .remove(PENDING_CALLER_NAME_KEY)
        .remove(PENDING_EXPIRES_AT_KEY)
        .apply();
  }

  public static android.os.Bundle readPersistedCallPendingRoute(android.content.Context context) {
    android.os.Bundle out = new android.os.Bundle();
    if (context == null) return out;
    SharedPreferences prefs =
        context.getSharedPreferences(CALL_ROUTE_PREFS, android.content.Context.MODE_PRIVATE);
    long at = prefs.getLong(PENDING_AT_KEY, 0L);
    if (at <= 0L || System.currentTimeMillis() - at > PENDING_ROUTE_TTL_MS) {
      clearPersistedCallPendingRoute(context);
      return out;
    }
    String path = prefs.getString(PENDING_PATH_KEY, null);
    if (path == null || path.trim().isEmpty()) return out;
    if (isLegacyWebCallEstablishmentRoute(path)) {
      logLegacyWebReplayRemoved(path, "read_persisted_call_pending_route");
      clearPersistedCallPendingRoute(context);
      return out;
    }
    if (shouldSuppressNativeOwnedCallRouteReplay(path.trim())) {
      suppressNativeOwnedCallRouteReplayStatic(context, path.trim(), "read_persisted_call_pending_route");
      return out;
    }
    out.putString(PENDING_PATH_KEY, path.trim());
    out.putLong(PENDING_AT_KEY, at);
    copyStringPref(out, prefs, PENDING_CALL_ID_KEY);
    copyStringPref(out, prefs, PENDING_ROOM_ID_KEY);
    copyStringPref(out, prefs, PENDING_MEDIA_TYPE_KEY);
    copyStringPref(out, prefs, PENDING_CALLER_NAME_KEY);
    long expiresAt = prefs.getLong(PENDING_EXPIRES_AT_KEY, 0L);
    if (expiresAt > 0L) out.putLong(PENDING_EXPIRES_AT_KEY, expiresAt);
    return out;
  }

  private void persistCallPendingRoute(String appPath) {
    persistCallPendingRoute(getApplicationContext(), appPath, null, 0L);
  }

  public static void persistCallPendingRoute(
      android.content.Context context, String appPath, IncomingCallPayload payload, long effectiveExpiresAtMs) {
    if (context == null || appPath == null || appPath.trim().isEmpty()) return;
    if (isLegacyWebCallEstablishmentRoute(appPath)) {
      logLegacyWebReplayRemoved(appPath, "persist_call_pending_route");
      return;
    }
    if (CallV4Lane.shouldSuppressV3CallReplay(context, appPath)) {
      Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] v3_pending_route_suppressed path=" + appPath.trim());
      return;
    }
    if (shouldSuppressNativeOwnedCallRouteReplay(appPath)) {
      suppressNativeOwnedCallRouteReplayStatic(context, appPath.trim(), "persist_call_pending_route");
      return;
    }
    SharedPreferences.Editor editor =
        context
            .getApplicationContext()
            .getSharedPreferences(CALL_ROUTE_PREFS, android.content.Context.MODE_PRIVATE)
            .edit()
            .putString(PENDING_PATH_KEY, appPath.trim())
            .putLong(PENDING_AT_KEY, System.currentTimeMillis());
    if (payload != null && payload.isValid()) {
      editor
          .putString(PENDING_CALL_ID_KEY, payload.callId)
          .putString(PENDING_ROOM_ID_KEY, payload.roomId)
          .putString(PENDING_MEDIA_TYPE_KEY, payload.callType)
          .putString(PENDING_CALLER_NAME_KEY, payload.callerName);
    }
    if (effectiveExpiresAtMs > 0L) {
      editor.putLong(PENDING_EXPIRES_AT_KEY, effectiveExpiresAtMs);
    }
    editor.apply();
    String callId = payload != null ? payload.callId : null;
    DibayCallPushLog.info("pending_route_saved", callId, "path=" + appPath.trim());
  }

  private static void copyStringPref(android.os.Bundle out, SharedPreferences prefs, String key) {
    String value = prefs.getString(key, null);
    if (value != null && !value.trim().isEmpty()) out.putString(key, value.trim());
  }

  private static boolean isCallRouteAppPath(String appPath) {
    if (appPath == null || appPath.trim().isEmpty()) return false;
    return appPath.trim().startsWith("/community-messenger/calls/");
  }

  /** Track ① — Legacy Web Call establishment routes are not persisted or replayed. */
  private static boolean isLegacyWebCallEstablishmentRoute(String appPath) {
    if (appPath == null || appPath.trim().isEmpty()) return false;
    String path = appPath.trim();
    if (path.contains("/community-messenger/calls-v4/")) return true;
    return path.startsWith("/community-messenger/calls/")
        && (path.contains("action=accept") || path.contains("callAction=accept"));
  }

  private static void logLegacyWebReplayRemoved(String appPath, String reason) {
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] legacy_web_replay_removed path="
            + (appPath != null ? appPath.trim() : "none")
            + " reason="
            + reason);
  }

  private static boolean isNativeOwnedCallId(String callId) {
    if (callId == null || callId.trim().isEmpty()) return false;
    String sid = callId.trim();
    return NativeVoiceCallOwner.isNativeOwned(sid) || NativeVideoCallOwner.isNativeOwned(sid);
  }

  private static boolean shouldSuppressNativeOwnedCallRouteReplay(String appPath) {
    if (!isCallRouteAppPath(appPath)) return false;
    return isNativeOwnedCallId(extractCallSessionIdFromAppPath(appPath));
  }

  private static void logNativeOwnedPendingReplaySuppressed(
      String callId, String appPath, String reason) {
    Log.i(
        ROUTE_LOG_TAG,
        "[call-native] native_owned_pending_replay_suppressed callId="
            + (callId != null && !callId.isEmpty() ? callId : "unknown")
            + " path="
            + (appPath != null ? appPath : "none")
            + " reason="
            + reason);
    if (callId != null && !callId.trim().isEmpty()) {
      DibayCallPushLog.info(
          "native_owned_pending_replay_suppressed",
          callId.trim(),
          "path=" + (appPath != null ? appPath : "") + " reason=" + reason);
    }
  }

  private static void clearNativeOwnedCallRoutePersistence(android.content.Context context) {
    if (context == null) return;
    clearPersistedCallPendingRoute(context);
    clearPersistedPendingPushRoute(context);
  }

  private void clearInMemoryPendingRouteState() {
    pendingAppPath = null;
    pendingNotificationId = null;
    routeInjectedForCurrentPending = false;
    hideCallRouteLoadingOverlay();
  }

  private void suppressNativeOwnedCallRouteReplay(String appPath, String reason) {
    if (!shouldSuppressNativeOwnedCallRouteReplay(appPath)) return;
    String callId = extractCallSessionIdFromAppPath(appPath);
    logNativeOwnedPendingReplaySuppressed(callId, appPath, reason);
    clearNativeOwnedCallRoutePersistence(getApplicationContext());
    clearInMemoryPendingRouteState();
  }

  private boolean suppressNativeOwnedCallRouteReplayIfNeeded(String appPath, String reason) {
    if (!shouldSuppressNativeOwnedCallRouteReplay(appPath)) return false;
    suppressNativeOwnedCallRouteReplay(appPath, reason);
    return true;
  }

  private boolean suppressNativeOwnedCallRouteReplayByCallIdIfNeeded(
      String callId, String appPath, String reason) {
    if (!isNativeOwnedCallId(callId)) return false;
    logNativeOwnedPendingReplaySuppressed(callId, appPath, reason);
    clearNativeOwnedCallRoutePersistence(getApplicationContext());
    clearInMemoryPendingRouteState();
    return true;
  }

  private static void suppressNativeOwnedCallRouteReplayStatic(
      android.content.Context context, String appPath, String reason) {
    if (!shouldSuppressNativeOwnedCallRouteReplay(appPath)) return;
    String callId = extractCallSessionIdFromAppPath(appPath);
    logNativeOwnedPendingReplaySuppressed(callId, appPath, reason);
    clearNativeOwnedCallRoutePersistence(context);
    MainActivity act = activeInstance;
    if (act != null) {
      act.mainHandler.post(act::clearInMemoryPendingRouteState);
    }
  }

  private static void suppressNativeOwnedCallRouteReplayByCallIdStatic(
      android.content.Context context, String callId, String appPath, String reason) {
    if (!isNativeOwnedCallId(callId)) return;
    logNativeOwnedPendingReplaySuppressed(callId, appPath, reason);
    clearNativeOwnedCallRoutePersistence(context);
    MainActivity act = activeInstance;
    if (act != null) {
      act.mainHandler.post(act::clearInMemoryPendingRouteState);
    }
  }

  /** PushRouteListener consumed the persisted route — drop native backup. */
  public static void clearPersistedPendingPushRoute(android.content.Context context) {
    if (context == null) return;
    context
        .getSharedPreferences(ROUTE_PREFS, android.content.Context.MODE_PRIVATE)
        .edit()
        .remove(PENDING_PATH_KEY)
        .remove(PENDING_NOTIFICATION_ID_KEY)
        .remove(PENDING_AT_KEY)
        .apply();
  }

  private static boolean isChatMessengerRoomPendingPath(String path) {
    return path != null && path.startsWith("/community-messenger/rooms/");
  }

  private static boolean webViewPathMatchesPending(MainActivity act, String pendingPath) {
    if (act == null || pendingPath == null || pendingPath.isEmpty()) return false;
    try {
      Bridge bridge = act.getBridge();
      if (bridge == null) return false;
      WebView webView = bridge.getWebView();
      if (webView == null) return false;
      String url = webView.getUrl();
      if (url == null || url.isEmpty()) return false;
      Uri uri = Uri.parse(url);
      String current = uri.getPath();
      if (current == null) return false;
      String query = uri.getQuery();
      if (query != null && !query.isEmpty()) {
        current = current + "?" + query;
      }
      if (current.equals(pendingPath)) return true;
      String pendingPathOnly = pendingPath.split("\\?", 2)[0];
      return current.split("\\?", 2)[0].equals(pendingPathOnly) && !pendingPath.contains("?");
    } catch (Exception error) {
      return false;
    }
  }

  /**
   * SPA clearPendingPushRoute — refuse until WebView shows the pending chat room.
   * Prevents premature clear after delivery-only / router.push race on cold start.
   */
  public static void clearPersistedPendingPushRouteIfConsumed(android.content.Context context) {
    if (context == null) return;
    android.os.Bundle pending = readPersistedPendingPushRoute(context);
    String pendingPath = pending.getString(PENDING_PATH_KEY);
    if (pendingPath == null || pendingPath.isEmpty()) {
      clearPersistedPendingPushRoute(context);
      return;
    }
    if (!isChatMessengerRoomPendingPath(pendingPath)) {
      clearPersistedPendingPushRoute(context);
      MainActivity act = activeInstance;
      if (act != null) {
        act.mainHandler.post(act::clearInMemoryPendingRouteState);
      }
      return;
    }
    MainActivity act = activeInstance;
    if (webViewPathMatchesPending(act, pendingPath)) {
      ackPushRouteConsumed(context, pendingPath, pending.getString(PENDING_NOTIFICATION_ID_KEY));
      return;
    }
    Log.i(
        ROUTE_LOG_TAG,
        "[push-route] clear_refused_awaiting_ack path=" + pendingPath);
    if (act != null) {
      onPushRouteConsumerReady(context);
    }
  }

  /**
   * SPA PushRouteListener mounted — re-arm delivery until consume ACK.
   * Does not clear pending; only replays if prefs still hold a path.
   */
  public static void onPushRouteConsumerReady(android.content.Context context) {
    MainActivity act = activeInstance;
    if (act == null) {
      Log.i(ROUTE_LOG_TAG, "[push-route] consumer_ready activity=null");
      return;
    }
    act.mainHandler.post(
        () -> {
          Log.i(ROUTE_LOG_TAG, "[push-route] consumer_ready");
          act.routeInjectedForCurrentPending = false;
          act.restorePendingRouteFromPrefsIfNeeded();
          if (act.pendingAppPath == null || act.pendingAppPath.isEmpty()) {
            Log.i(ROUTE_LOG_TAG, "[push-route] consumer_ready pending=none");
            return;
          }
          Log.i(
              ROUTE_LOG_TAG,
              "[push-route] pending_route_replayed path=" + act.pendingAppPath);
          act.flushPendingAppPathIfAny();
        });
  }

  /**
   * SPA confirmed route consumption — only clear authority for chat push pending.
   * ACKED_ROUTE must equal PENDING_ROUTE after canonical normalize (no prefix / empty ACK).
   */
  public static void ackPushRouteConsumed(
      android.content.Context context, String path, String notificationId) {
    if (context == null) return;
    String target = path != null ? path.trim() : "";
    if (target.isEmpty()) {
      Log.i(ROUTE_LOG_TAG, "[push-route] route_consumed_ignored path= empty");
      return;
    }
    android.os.Bundle pending = readPersistedPendingPushRoute(context);
    String pendingPath = pending.getString(PENDING_PATH_KEY);
    if (pendingPath == null || pendingPath.isEmpty()) {
      Log.i(ROUTE_LOG_TAG, "[push-route] route_consumed_ignored pending=none");
      return;
    }
    if (!PushRouteAckMatch.matches(target, pendingPath)) {
      Log.i(
          ROUTE_LOG_TAG,
          "[push-route] route_consumed_ignored path="
              + target
              + " pending="
              + pendingPath);
      return;
    }
    clearPersistedPendingPushRoute(context);
    Log.i(ROUTE_LOG_TAG, "[push-route] route_consumed path=" + target);
    Log.i(ROUTE_LOG_TAG, "[push-route] pending_route_cleared");
    MainActivity act = activeInstance;
    if (act != null) {
      act.mainHandler.post(
          () -> {
            // Chat ACK: clear push pending memory only — do not touch call overlay UI.
            act.pendingAppPath = null;
            act.pendingNotificationId = null;
            act.routeInjectedForCurrentPending = true;
          });
    }
  }

  /** JS mount fallback when sessionStorage inject missed — SharedPreferences backup. */
  public static android.os.Bundle readPersistedPendingPushRoute(android.content.Context context) {
    android.os.Bundle out = new android.os.Bundle();
    if (context == null) return out;
    SharedPreferences prefs = context.getSharedPreferences(ROUTE_PREFS, android.content.Context.MODE_PRIVATE);
    long at = prefs.getLong(PENDING_AT_KEY, 0L);
    if (at <= 0L || System.currentTimeMillis() - at > PENDING_ROUTE_TTL_MS) {
      clearPersistedPendingPushRoute(context);
      return out;
    }
    String path = prefs.getString(PENDING_PATH_KEY, null);
    if (path == null || path.trim().isEmpty()) return out;
    if (shouldSuppressNativeOwnedCallRouteReplay(path.trim())) {
      suppressNativeOwnedCallRouteReplayStatic(context, path.trim(), "read_persisted_pending_push_route");
      return out;
    }
    out.putString(PENDING_PATH_KEY, path.trim());
    String notificationId = prefs.getString(PENDING_NOTIFICATION_ID_KEY, null);
    if (notificationId != null && !notificationId.isEmpty()) {
      out.putString(PENDING_NOTIFICATION_ID_KEY, notificationId);
    }
    out.putLong(PENDING_AT_KEY, at);
    return out;
  }

  @Override
  public void onCreate(Bundle savedInstanceState) {
    // Lifecycle SSOT: classify before Bridge injects document-start scripts.
    NATIVE_RESTORE_HINT = computeNativeRestoreHint(this, savedInstanceState);
    Log.i("DibayLaunchEpoch", "native_restore_hint=" + NATIVE_RESTORE_HINT);
    // 진입 감사 5단계 IN-1·OS-3: 로딩 시간 안의 네이티브 인트로 — 소재 고르기(웹 시작 스크립트보다 먼저)
    // 재감사: 한 프로세스에 1번(화면 다시 만들기 제외) · 아이콘 실행만(통화 수락·알림 탭·잠금화면 통화로 켜질 때 제외)
    if (!DibayNativeIntro.processSelectionDone() && isLauncherLaunch(getIntent())) {
      DibayNativeIntro.selectForLaunch(this, NATIVE_RESTORE_HINT);
    } else {
      // 화면 다시 만들기(설정 변경 등) — 이전 실행의 인트로를 다시 그리지 않는다
      // 빌드 전 감사 N2: 첫 실행이 통화·알림이었어도 이 프로세스의 「1회 고르기」는 쓴 것으로 표시
      DibayNativeIntro.markProcessSelectionDone();
      DibayNativeIntro.clearSelection();
    }
    // 실기 FAIL-2 F2′-a: 시스템 시작 화면과 같은 모습의 앱 안 덮개 — 쓸지 여부는 문서 시작 스크립트 설치(super.onCreate) 전에 정한다
    // 설계 R2-1: 아이콘 실행 + 통화 아닌 알림 탭·딥링크
    DibaySplashCover.planForLaunch(
        isSplashCoverLaunch(getIntent()),
        !DibayNativeIntro.documentStartValue().isEmpty(),
        savedInstanceState != null);
    // Capacitor: registerPlugin must run before super.onCreate or plugins stay UNIMPLEMENTED.
    registerPlugin(BrowserPlugin.class);
    registerPlugin(NativeOAuthLauncherPlugin.class);
    registerPlugin(NativeKakaoAuthPlugin.class);
    registerPlugin(NativeGoogleAuthPlugin.class);
    registerPlugin(NativeDevicePermissionsPlugin.class);
    registerPlugin(MessengerPhotoLibraryPlugin.class);
    registerPlugin(com.dibay.app.nativepush.NativePushRegisterPlugin.class);
    registerPlugin(NativeIncomingCallPlugin.class);
    registerPlugin(com.dibay.app.call.CallPermissionPlugin.class);
    registerPlugin(DibayContactsPlugin.class);
    registerPlugin(com.dibay.app.call.DibayCallAudioRoutePlugin.class);
    registerPlugin(com.dibay.app.call.NativeCallServicePlugin.class);
    registerPlugin(com.dibay.app.call.DibayCallPipPlugin.class);
    registerPlugin(NotificationSoundBridgePlugin.class);
    registerPlugin(DibayAppIconDeliveryPlugin.class);
    registerPlugin(DibayAppLanguagePlugin.class);
    registerPlugin(DibayAdEventsPlugin.class);
    registerPlugin(DibayDeviceClassPlugin.class);
    registerPlugin(DibayAppOrientationPlugin.class);
    registerPlugin(DibayPlayInAppUpdatePlugin.class);
    registerPlugin(DibayInAppReviewPlugin.class);
    registerPlugin(LaunchEpochPlugin.class);
    registerPlugin(DibayNativeIntro.NativeIntroPlugin.class);
    registerPlugin(DibaySystemBackPlugin.class);
    // 기기 저장공간 S2 — 용량 표시·사진 캐시 삭제·카메라 임시 사진 정리 (device-storage-legacy-design §4 S2)
    registerPlugin(DibayDeviceStoragePlugin.class);
    // FD3: one native app-shell orientation request, before WebView first frame.
    // Consumes FD1 classifier. TABLET_ANDROID / UNKNOWN must not receive a request.
    DibayAppOrientationPolicy.applyToAppShell(this);
    SplashScreen splashScreen = SplashScreen.installSplashScreen(this);
    installedSplashScreen = splashScreen;
    injectBootMetricOnCreate();
    // E1 보완 (실기 11-18 빌드 77 FAIL): Capacitor `BridgeActivity.load()` 가 super.onCreate 안에서
    // `onNewIntent(getIntent())` 를 불러 옛 의도가 아래 판정보다 먼저 처리됐다 → 그 호출도 같은 판정을 따른다.
    skipLaunchRouteDuringSuperOnCreate =
        shouldSkipRestoredLaunchRoute(getIntent(), savedInstanceState != null);
    try {
      super.onCreate(savedInstanceState);
    } finally {
      skipLaunchRouteDuringSuperOnCreate = false;
    }
    purgeObsoleteIntroSystemStartLocalStateOnce();
    // OS splash until web dismissSplash / homePresentationReady — no Intro/System Start product.
    // 진입 감사 5단계: 네이티브 인트로가 붙었으면 OS 시작 화면을 바로 걷는다(인트로가 로딩 시간을 채움)
    DibayNativeIntro.attach(this);
    // 실기 FAIL-2 F2′-a: 인트로가 없으면 같은 모습 덮개를 붙이고 시스템 시작 화면을 바로 넘긴다 — 덮개를 걷는 프레임에
    // WebView 내용 그리기가 함께 일어나 그 프레임이 끝날 때까지 덮개가 남는다(문서 §8). 덮개는 아래 해제 권한(웹 성공 신호 ·
    // 고장 판정)과 같은 때만 걷힌다.
    DibaySplashCover.attach(this);
    splashScreen.setKeepOnScreenCondition(
        () ->
            !webSplashDismissRequested
                && !DibayNativeIntro.isOverlayAttached()
                && !DibaySplashCover.isShowing());

    // 진입 감사 OS-1 (2026-11-17): 시작 화면 퇴장 리스너(setOnExitAnimationListener)를 등록하지 않는다.
    // 등록하면 시스템이 시작 화면을 앱 창으로 「넘겨주기」를 하는데, 넘겨받는 순간 앱 UI 스레드가 웹 준비로
    // 막혀 있으면(실측 Davey 1.3~2.1초) 넘겨주기 제한 2초를 다 채운 뒤에야 걷혔다
    // (샤오미 실측: 해제 08:12:17.004 → "Activity transferring splash screen timeout" 19.155 → 퇴장 완료 19.353).
    // 리스너가 없으면 시스템이 첫 창이 그려진 직후 시작 화면을 바로 걷는다.
    registerActiveCallBackPressedCallback();
    Log.i(WEBVIEW_LOG_TAG, "app_start package=" + getPackageName());
    String serverOrigin = DibayServerOrigin.resolve(this);
    Log.i(WEBVIEW_LOG_TAG, "capacitor_server_url=" + (serverOrigin != null ? serverOrigin : "(missing)"));
    if (serverOrigin != null && isForbiddenCapacitorServerUrl(serverOrigin)) {
      Log.e(
          WEBVIEW_LOG_TAG,
          "capacitor_server_url_forbidden url="
              + serverOrigin
              + " — rebuild with npm run cap:sync:vercel");
    }
    webViewPermissionDelegate = new DibayWebViewPermissionDelegate(this);
    attachDibayWebChromeClient();
    attachDibayWebViewClient();
    loadLocalStartupShellIfReady();
    ensureInitialRemotePathOnce();
    ensureWebViewLoadErrorOverlay();
    logNativeAuthBootState();
    Intent launchIntent = getIntent();
    if (launchIntent != null
        && launchIntent.getBooleanExtra(CallV4IntentHelper.EXTRA_V4_LOCK_BACKGROUND_HYDRATION, false)) {
      Uri data = launchIntent.getData();
      String hydrationCallId = null;
      if (data != null
          && "dibay".equals(data.getScheme())
          && "call-v4".equals(data.getHost())
          && !data.getPathSegments().isEmpty()) {
        hydrationCallId = data.getPathSegments().get(0);
      }
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] main_activity_on_create_lock_hydration callId="
              + (hydrationCallId != null ? hydrationCallId : "unknown"));
    }
    if (shouldSkipRestoredLaunchRoute(launchIntent, savedInstanceState != null)) {
      Log.i(
          ROUTE_LOG_TAG,
          "[push-route] restored_launch_intent_skipped restored="
              + (savedInstanceState != null)
              + " fromHistory="
              + ((launchIntent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0));
    } else {
      handleNotificationLaunchIntent(launchIntent);
    }
    DibayWebSafeAreaBridge.attach(this);
  }

  /** HOME_PRESENTATION_READY from web — boot handoff only (no Intro/System Start authority). */
  public static void notifyHomePresentationReady(String source) {
    homePresentationReady = true;
    Log.i(WEBVIEW_LOG_TAG, "HOME_PRESENTATION_READY source=" + (source != null ? source : "unknown"));
  }

  @Override
  public void onConfigurationChanged(android.content.res.Configuration newConfig) {
    super.onConfigurationChanged(newConfig);
    DibayWebSafeAreaBridge.requestInsetsSync(this);
    // Admin v4 §2-2 B: split screen / fold changes smallestScreenWidthDp → re-classify, re-apply route mode.
    DibayAppOrientationPolicy.reapplyOnConfigurationChanged(this);
  }

  @Override
  public void onStart() {
    super.onStart();
    if (rendererRecreateOnReturn) {
      rendererRecreateOnReturn = false;
      Log.i(WEBVIEW_LOG_TAG, "renderer_gone_recreate_on_return");
      recreate();
      return;
    }
    // Warm resume: process never died — do not treat next cold as OS restore.
    getSharedPreferences(LIFECYCLE_PREFS, MODE_PRIVATE)
        .edit()
        .putBoolean(LIFECYCLE_SESSION_PAUSED_KEY, false)
        .apply();
    appVisible = true;
    activeInstance = this;
    attachDibayWebChromeClient();
    attachDibayWebViewClient();
    flushPendingWebCallScreenReady();
    // D9 — 보이는 동안만 인터넷 복귀를 듣는다(뒤에서 돌아온 순간의 첫 상태로 떠 있는 오류 화면도 다시 연다).
    if (validatedWatcher == null) {
      validatedWatcher = DibayConnectivity.registerValidatedWatcher(this, this::onInternetValidated);
    }
    // D5: 백그라운드에서 멈춘 시작 화면 고장 판정을 이어 간다 (같은 문서·누적 시간 유지).
    Runnable pausedProbe = startupFaultPausedRunnable;
    startupFaultPausedRunnable = null;
    if (pausedProbe != null && pausedProbe == startupFaultProbeRunnable && !webSplashDismissRequested) {
      mainHandler.postDelayed(pausedProbe, STARTUP_FAULT_PROBE_TICK_MS);
    }
  }

  @Override
  public void onResume() {
    super.onResume();
    appVisible = true;
    refreshActiveCallBackPressedEnabled();
    // 통화 화면 → 메신저 복귀 요청의 실제 결과 기록(로그만). docs/audit/call-back-app-return-bal-design-2026-11-12.md §5
    com.dibay.app.call.NativeCallAppReturn.onMainResumed();
    activeInstance = this;
    attachDibayWebChromeClient();
    attachDibayWebViewClient();
    traceV4AcceptHandoffResume();
    traceWebViewAttachedForAcceptHandoff();
    flushPendingAppPathIfAny();
    restoreAcceptCallRouteIfNeeded();
    scheduleFlushPendingTerminalEvents();
    flushPendingCallV4NativeSurfaceEvents();
    flushPendingCallSurfaceOwnerEvents();
    flushPendingWebCallScreenReady();
    String callId = DibayActiveCallSessionManager.getActiveCallId();
    if (callId != null && !callId.isEmpty()) {
      CallScreenStateReceiver.register(this);
      DibayActiveCallSessionManager.onAppForeground(this, callId);
    }
    // ⑥ 고아 회수 (call-termination-authority-audit §2-3): 세션 없이 남은 통화 FGS·Agora 점유만 정리. 살아 있는 통화는 불변.
    com.dibay.app.nativevoice.NativeVoiceCallRuntime.reclaimOrphanResources(this, "app_foreground");
    com.dibay.app.nativevideo.NativeVideoCallRuntime.reclaimOrphanResources(this, "app_foreground");
    DibayWebSafeAreaBridge.syncIfPossible(this);
    // Gate 3 Step 11 — Cap prefs must not overwrite versioned App Icon on resume.
    DibayAppIconDeliveryAdapter.applyFromCapBadgeCache(this);
  }

  @Override
  public void onPause() {
    super.onPause();
  }

  @Override
  public void onDestroy() {
    // S2: 화면이 사라지면 통화 상태 알림 대상에서 뺀다(다음 MainActivity 가 다시 등록).
    DibayActiveCallSessionManager.clearStateListener(activeCallBackStateListener);
    super.onDestroy();
  }

  @Override
  public void onStop() {
    DibayConnectivity.unregisterValidatedWatcher(this, validatedWatcher);
    validatedWatcher = null;
    appVisible = false;
    if (activeInstance == this) activeInstance = null;
    // Mark paused only when leaving UI without finishing — survives OS process death.
    if (!isFinishing()) {
      getSharedPreferences(LIFECYCLE_PREFS, MODE_PRIVATE)
          .edit()
          .putBoolean(LIFECYCLE_SESSION_PAUSED_KEY, true)
          .apply();
    }
    String callId = DibayActiveCallSessionManager.getActiveCallId();
    if (callId != null && !callId.isEmpty() && DibayActiveCallSessionManager.isConnected()) {
      DibayActiveCallSessionManager.onAppBackground(callId);
    }
    super.onStop();
  }

  @Override
  public void onUserLeaveHint() {
    super.onUserLeaveHint();
    tryEnterVideoCallPip();
  }

  @Override
  public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode);
    String callId = DibayActiveCallSessionManager.getActiveCallId();
    if (callId == null || callId.isEmpty()) return;
    if (isInPictureInPictureMode) {
      DibayActiveCallSessionManager.onPipEntered(callId);
    } else {
      DibayActiveCallSessionManager.onPipExited(callId);
    }
    com.dibay.app.call.DibayCallPipPlugin plugin = com.dibay.app.call.DibayCallPipPlugin.getInstance();
    if (plugin != null) {
      plugin.emitPipModeChanged(isInPictureInPictureMode, callId);
    }
  }

  /**
   * Device back while a call is connected — minimize (PiP, else task-to-back) instead of
   * navigating/dismissing the WebView call screen. Reuses tryEnterVideoCallPip() verbatim
   * (the same method already wired from onUserLeaveHint), so this never touches
   * DibayActiveCallSessionManager/Agora/signaling — pure UI back-routing.
   *
   * <p>S2 (Owner 승인 2026-11-18 · docs/audit/android-system-nav-2026-11-17/s2-s4-design.md §3): Android 기준
   * 「할 일이 있을 때만 앱이 ◁ 를 받는다」. 이 처리는 웹 통화가 연결된 동안에만 켜고, 그 밖에는 꺼서 Android 가
   * 직접 처리하게 한다(첫 화면 = TYPE_RETURN_TO_HOME). 켜짐은 통화 상태·소유권이 바뀔 때마다 다시 계산한다.
   * 누를 때의 판단·동작(통화 중 PiP·뒤로 보내기, 아니면 다시 넘김)은 그대로다.
   */
  private void registerActiveCallBackPressedCallback() {
    if (activeCallBackPressedCallback != null) return;
    activeCallBackPressedCallback =
        new OnBackPressedCallback(false) {
          @Override
          public void handleOnBackPressed() {
            String callId = DibayActiveCallSessionManager.getActiveCallId();
            boolean callActive =
                callId != null && !callId.isEmpty() && DibayActiveCallSessionManager.isConnected();
            // S2 D2: Native Runtime 통화는 통화 화면이 별도 Activity — 메신저 뒤로는 앱 내비게이션 그대로.
            boolean nativeOwned =
                callActive && com.dibay.app.call.NativeCallAppReturn.isNativeOwnedCall(callId);
            if (!callActive || nativeOwned) {
              // 켜짐 상태가 늦게 바뀐 경우의 안전장치 — 끄고 다음 처리(또는 Android)로 넘긴다.
              setEnabled(false);
              getOnBackPressedDispatcher().onBackPressed();
              refreshActiveCallBackPressedEnabled();
              return;
            }
            Log.i("DIBAY_CALL", "[DIBAY_CALL] main_activity_back_pressed_call_active callId=" + callId);
            boolean entered = tryEnterVideoCallPip();
            if (!entered) {
              moveTaskToBack(false);
            }
          }
        };
    getOnBackPressedDispatcher().addCallback(this, activeCallBackPressedCallback);
    DibayActiveCallSessionManager.setStateListener(activeCallBackStateListener);
    refreshActiveCallBackPressedEnabled();
  }

  private final Runnable activeCallBackStateListener =
      () -> runOnUiThread(this::refreshActiveCallBackPressedEnabled);

  /** 웹 통화(네이티브 통화 화면 소유가 아닌 통화)가 연결된 동안에만 켠다. UI 스레드에서 부른다. */
  private void refreshActiveCallBackPressedEnabled() {
    OnBackPressedCallback cb = activeCallBackPressedCallback;
    if (cb == null) return;
    String callId = DibayActiveCallSessionManager.getActiveCallId();
    boolean callActive =
        callId != null && !callId.isEmpty() && DibayActiveCallSessionManager.isConnected();
    boolean enabled = callActive && !com.dibay.app.call.NativeCallAppReturn.isNativeOwnedCall(callId);
    if (cb.isEnabled() != enabled) {
      Log.i("DIBAY_CALL", "[DIBAY_CALL] main_back_callback_enabled=" + enabled + " callId=" + callId);
      cb.setEnabled(enabled);
    }
  }

  /** Bridge entry — video active call system PiP */
  public boolean requestVideoCallPipFromBridge() {
    return tryEnterVideoCallPip();
  }

  /** Video active call — system PiP when home/back; failure must not end call */
  private boolean tryEnterVideoCallPip() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
    String callId = DibayActiveCallSessionManager.getActiveCallId();
    if (callId == null || callId.isEmpty() || !DibayActiveCallSessionManager.isConnected()) return false;
    String mediaType = DibayActiveCallSessionManager.getMediaType();
    boolean isVideo = "video".equalsIgnoreCase(mediaType);
    boolean isVoice =
        "voice".equalsIgnoreCase(mediaType)
            || "audio".equalsIgnoreCase(mediaType);
    if (!isVideo && !isVoice) return false;
    // S2 D3: Native Runtime 통화는 통화 Activity 가 자기 PiP·Dock 을 소유한다. 메신저(MainActivity)는 PiP 로
    // 들어가지 않는다 — 통화 화면 복귀(startActivity)·알림 탭이 여기 onUserLeaveHint 를 일으켜 메신저가
    // PiP 로 뜨거나 막 앞으로 온 영상 화면을 다시 최소화하던 결함 제거 (실기 2026-10-30 22:16 PHT A4 FAIL).
    if (com.dibay.app.call.NativeCallAppReturn.isNativeOwnedCall(callId)) {
      Log.i("DIBAY_CALL", "[DIBAY_CALL] main_activity_pip_skipped_native_owned callId=" + callId);
      return false;
    }
    // Wave-1 M3: Native Video Activity owns PiP via minimizeConnectedCall when showing.
    if (isVideo
        && com.dibay.app.nativevideo.NativeVideoCallActivity.requestMinimizeConnectedCall(
            "main_activity_back")) {
      return true;
    }
    if (isInPictureInPictureMode()) return true;
    try {
      Rational aspect = isVideo ? new Rational(9, 16) : new Rational(16, 9);
      PictureInPictureParams params =
          new PictureInPictureParams.Builder().setAspectRatio(aspect).build();
      boolean entered = enterPictureInPictureMode(params);
      if (!entered) {
        notifyWebPipFallbackDock(callId);
      }
      return entered;
    } catch (Exception e) {
      Log.w("DIBAY_CALL", "active_call_pip_enter_failed callId=" + callId, e);
      DibayCallLog.once("active_call_pip_enter_failed", callId, "err=" + e.getClass().getSimpleName());
      notifyWebPipFallbackDock(callId);
      return false;
    }
  }

  private void notifyWebPipFallbackDock(String callId) {
    com.dibay.app.call.DibayCallPipPlugin plugin = com.dibay.app.call.DibayCallPipPlugin.getInstance();
    if (plugin != null) {
      plugin.emitPipFallbackDock(callId);
    }
    Bridge bridge = getBridge();
    if (bridge != null && bridge.getWebView() != null) {
      bridge
          .getWebView()
          .post(
              () ->
                  bridge.eval(
                      "window.dispatchEvent(new CustomEvent('dibay:call-pip-fallback-dock'))",
                      null));
    }
  }

  private void attachDibayWebChromeClient() {
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    WebChromeClient existing = null;
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      existing = webView.getWebChromeClient();
      if (existing instanceof DibayDelegatingWebChromeClient) return;
    } else if (dibayWebChromeClientAttached) {
      return;
    }
    webView.setBackgroundColor(WEBVIEW_BACKGROUND_COLOR);
    webView.setWebChromeClient(new DibayDelegatingWebChromeClient(existing, webViewPermissionDelegate));
    dibayWebChromeClientAttached = true;
    Log.i("DIBAY_WebPerm", "delegating_web_chrome_client_attached");
  }

  private void attachDibayWebViewClient() {
    Bridge bridge = getBridge();
    if (bridge == null) return;
    if (dibayWebViewClientAttached) return;
    BridgeWebViewClient existing = bridge.getWebViewClient();
    if (existing instanceof DibayBridgeWebViewClient) {
      dibayWebViewClientAttached = true;
      return;
    }
    DibayBridgeWebViewClient client =
        new DibayBridgeWebViewClient(
            bridge,
            new DibayBridgeWebViewClient.LoadMonitor() {
              @Override
              public void onMainFramePageStarted(String url) {
                // Admin v4 §2-2 B: a new document always starts in default mode; the admin shell re-requests.
                DibayAppOrientationPolicy.resetRouteOnPageStarted(MainActivity.this);
                MainActivity.this.onWebViewMainFrameStarted(url);
              }

              @Override
              public void onMainFramePageFinished(String url) {
                MainActivity.this.onWebViewMainFrameFinished(url);
              }

              @Override
              public void onMainFrameLoadFailed(String url, String reason) {
                MainActivity.this.onWebViewMainFrameFailed(url, reason);
              }

              @Override
              public void onRenderProcessGone(String url) {
                MainActivity.this.onWebViewRenderProcessGone(url);
              }

              @Override
              public void onMainFrameHttpStatus(String url, int status) {
                // C1: 401·403·429 등 오류 문서도 「완료」되어 로드 제한이 꺼진다 — 고장 판정 이유로 남긴다.
                lastMainFrameHttpStatus = status;
              }

              @Override
              public String currentMainFrameUrl() {
                return pendingMainFrameUrl;
              }
            });
    bridge.setWebViewClient(client);
    WebView webView = bridge.getWebView();
    if (webView != null) {
      webView.setBackgroundColor(WEBVIEW_BACKGROUND_COLOR);
      attachDibayBootBridge(webView);
    }
    dibayWebViewClientAttached = true;
    Log.i(WEBVIEW_LOG_TAG, "dibay_bridge_webview_client_attached");
  }

  /**
   * Web or native fallback — release OS splash after WebView visual-state commit.
   * Waits for first Web paint only.
   */
  public static void requestWebSplashDismiss(String source) {
    if (webSplashDismissRequested || webSplashDismissPending) return;
    webSplashDismissPending = true;
    splashDismissSource = source != null ? source : "unknown";
    final MainActivity act = activeInstance;
    final Handler handler = act != null ? act.mainHandler : new Handler(Looper.getMainLooper());
    handler.post(
        () -> {
          if (webSplashDismissRequested) return;
          WebView webView = null;
          try {
            Bridge bridge = act != null ? act.getBridge() : null;
            webView = bridge != null ? bridge.getWebView() : null;
          } catch (Exception ignored) {
            webView = null;
          }
          // C1: 렌더러가 죽은(또는 destroy 된) WebView 는 화면 커밋 콜백을 주지 않는다 — 기다리지 않고 해제.
          boolean deadWebView = act != null && act.webViewRendererGone;
          if (webView == null || deadWebView || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            webSplashDismissRequested = true;
            webSplashDismissPending = false;
            DibayNativeIntro.onHomeReady();
            DibaySplashCover.hide("web_no_visual_state");
            Log.i(WEBVIEW_LOG_TAG, "dismissSplash success source=" + splashDismissSource);
            return;
          }
          final long requestId = SystemClock.uptimeMillis();
          Log.i(WEBVIEW_LOG_TAG, "dismissSplash visual_state_wait requestId=" + requestId);
          webView.postVisualStateCallback(
              requestId,
              new WebView.VisualStateCallback() {
                @Override
                public void onComplete(long callbackRequestId) {
                  if (webSplashDismissRequested) return;
                  webSplashDismissRequested = true;
                  webSplashDismissPending = false;
                  DibayNativeIntro.onHomeReady();
                  DibaySplashCover.hide("web_visual_state_ready");
                  Log.i(
                      WEBVIEW_LOG_TAG,
                      "dismissSplash visual_state_ready requestId=" + callbackRequestId);
                  Log.i(WEBVIEW_LOG_TAG, "dismissSplash success source=" + splashDismissSource);
                }
              });
          // 검토 D3 (2026-11-08): 화면 커밋 콜백을 시간으로 대신하지 않는다 — 살아 있는 WebView 의 첫 그림이 늦을 뿐이면
          // 그림 전에 시작 화면이 풀려 빈 화면이 보인다(표시 타이머 금지 위반 소지). 콜백이 끝내 오지 않는 고장(렌더러 사망)은
          // 위 deadWebView 즉시 해제·onRenderProcessGone 의 오류 화면(forceReleaseSplash)·고장 판정(T_release)이 맡는다.
        });
  }

  /**
   * C1: 고장 경로 전용 즉시 해제 — 화면 커밋을 기다리지 않는다(오류 화면을 그려야 하므로).
   * 이전에는 오류 화면도 requestWebSplashDismiss 를 불러, 앞선 요청이 pending 이면 무시되어 오류 화면이 시작 화면 뒤에 갇혔다.
   */
  static void forceReleaseSplash(String source) {
    // 진입 감사 5단계: 시작 고장(오류 화면) — 네이티브 인트로도 즉시 걷는다
    DibayNativeIntro.onStartupFault();
    // 실기 FAIL-2 F2′-a: 오류 화면이 덮개 아래에 갇히지 않게 덮개도 즉시 걷는다
    DibaySplashCover.hide("fault");
    if (webSplashDismissRequested) return;
    webSplashDismissRequested = true;
    webSplashDismissPending = false;
    splashDismissSource = source != null ? source : "fault";
    Log.w(WEBVIEW_LOG_TAG, "dismissSplash force source=" + splashDismissSource);
  }

  /**
   * Show Native Handoff Cover once — before Local {@code location.replace}.
   * Idempotent: duplicate begin calls are ignored.
   * @return true when overlay is attached and visible (caller may wait for pre-draw).
   */
  private boolean showNativeHandoffCover(String pendingRemoteUrl) {
    if (handoffCoverRemoved) {
      Log.w(WEBVIEW_LOG_TAG, "handoff_cover_begin_ignored reason=already_removed");
      return false;
    }
    if (handoffCoverShown) {
      Log.i(WEBVIEW_LOG_TAG, "handoff_cover_begin_idempotent");
      return handoffCoverOverlay != null;
    }
    ensureHandoffCoverOverlay();
    if (handoffCoverOverlay == null) return false;
    handoffPendingRemoteUrl =
        pendingRemoteUrl != null && !pendingRemoteUrl.isEmpty() ? pendingRemoteUrl.trim() : null;
    if (handoffCoverErrorPanel != null) {
      handoffCoverErrorPanel.setVisibility(View.GONE);
    }
    handoffCoverOverlay.setVisibility(View.VISIBLE);
    handoffCoverOverlay.bringToFront();
    handoffCoverOverlay.requestLayout();
    handoffCoverOverlay.invalidate();
    handoffCoverShown = true;
    Log.i(
        WEBVIEW_LOG_TAG,
        "handoff_cover_show count=1 pending="
            + (handoffPendingRemoteUrl != null ? handoffPendingRemoteUrl : "(none)"));
    return true;
  }

  /**
   * Remove Native Handoff Cover once — Remote shellReady / App Ready only.
   * Idempotent. Never time-based.
   */
  private void hideNativeHandoffCover(String source) {
    if (handoffCoverRemoved) {
      Log.i(WEBVIEW_LOG_TAG, "handoff_cover_hide_idempotent source=" + source);
      return;
    }
    if (!handoffCoverShown) {
      // Remote ready without local cover (warm / web) — no-op.
      handoffCoverRemoved = true;
      return;
    }
    if (handoffCoverOverlay != null) {
      handoffCoverOverlay.setVisibility(View.GONE);
      if (handoffCoverErrorPanel != null) {
        handoffCoverErrorPanel.setVisibility(View.GONE);
      }
    }
    handoffCoverRemoved = true;
    handoffCoverShown = false;
    handoffPendingRemoteUrl = null;
    Log.i(WEBVIEW_LOG_TAG, "handoff_cover_hide count=1 source=" + (source != null ? source : "unknown"));
  }

  private void ensureHandoffCoverOverlay() {
    if (handoffCoverOverlay != null) return;
    ViewGroup decor = (ViewGroup) getWindow().getDecorView();
    handoffCoverOverlay =
        LayoutInflater.from(this).inflate(R.layout.dibay_handoff_cover, decor, false);
    handoffCoverErrorPanel = handoffCoverOverlay.findViewById(R.id.dibay_handoff_cover_error);
    handoffCoverErrorText = handoffCoverOverlay.findViewById(R.id.dibay_handoff_cover_error_text);
    Button retry = handoffCoverOverlay.findViewById(R.id.dibay_handoff_cover_retry);
    if (retry != null) {
      retry.setOnClickListener(
          v -> {
            Log.i(WEBVIEW_LOG_TAG, "handoff_cover_retry");
            if (handoffCoverErrorPanel != null) {
              handoffCoverErrorPanel.setVisibility(View.GONE);
            }
            String target = handoffPendingRemoteUrl;
            if (target == null || target.isEmpty()) {
              String origin = DibayServerOrigin.resolve(this);
              target = origin != null ? origin + "/" : null;
            }
            if (target != null) {
              reloadWebViewMainFrame(target);
            }
          });
    }
    decor.addView(handoffCoverOverlay);
  }

  private void showHandoffCoverLoadError(String url, String reason) {
    if (!handoffCoverShown || handoffCoverRemoved) return;
    ensureHandoffCoverOverlay();
    if (handoffCoverErrorPanel == null) return;
    if (url != null && !url.isEmpty()) {
      handoffPendingRemoteUrl = url;
    }
    if (handoffCoverErrorText != null) {
      String detail =
          (reason != null && !reason.isEmpty())
              ? getString(R.string.dibay_handoff_error_with_reason, reason)
              : getString(R.string.dibay_handoff_error);
      handoffCoverErrorText.setText(detail);
    }
    handoffCoverErrorPanel.setVisibility(View.VISIBLE);
    Log.e(
        WEBVIEW_LOG_TAG,
        "handoff_cover_error url=" + (url != null ? url : "") + " reason=" + (reason != null ? reason : ""));
  }

  private void injectBootMetricOnCreate() {
    webSplashDismissRequested = false;
    webSplashDismissPending = false;
    splashDismissSource = "none";
    splashKeepStartElapsedMs = SystemClock.elapsedRealtime();
    handoffCoverShown = false;
    handoffCoverRemoved = false;
    handoffPendingRemoteUrl = null;
    homePresentationReady = false;
  }

  private void attachDibayBootBridge(WebView webView) {
    if (dibayBootBridgeAttached) return;
    webView.addJavascriptInterface(new DibayBootJsBridge(), "DibayBootBridge");
    dibayBootBridgeAttached = true;
  }

  /**
   * Hybrid path only — Product contract: skip. Cap loads remote `server.url` under Native Splash.
   * No Boot HTML · no location.replace · no Handoff Cover on normal cold start.
   */
  private void loadLocalStartupShellIfReady() {
    Log.i(WEBVIEW_LOG_TAG, "startup_boot_skip reason=native_splash_direct_remote");
  }

  private boolean initialRemotePathApplied = false;

  /**
   * Lifecycle SSOT: Initial Surface is applied by Web after Intro / AppEntryKind.
   * Native must not loadUrl away from Cap `/` before the lifecycle gate (D1 race removed).
   */
  private void ensureInitialRemotePathOnce() {
    if (initialRemotePathApplied) return;
    initialRemotePathApplied = true;
    Log.i(WEBVIEW_LOG_TAG, "initial_remote_path defer_to_web reason=lifecycle_ssot");
  }

  /** Reads {@code assets/dibay-runtime-mode.json} — localRuntime XOR legacyRemoteRuntime. */
  private boolean isBundledLocalRuntimeMode() {
    try (java.io.InputStream in = getAssets().open("dibay-runtime-mode.json")) {
      byte[] buf = new byte[512];
      int n = in.read(buf);
      if (n <= 0) return false;
      String json = new String(buf, 0, n, java.nio.charset.StandardCharsets.UTF_8);
      return json.contains("\"localRuntime\": true") || json.contains("\"localRuntime\":true");
    } catch (Exception e) {
      return false;
    }
  }

  private final class DibayBootJsBridge {
    /**
     * P3 (loading-spinner 설계 §3-5): 기기 인터넷 상태 — "1" OS 검증됨 · "0" 인터넷 없음 · "" 알 수 없음.
     * 웹 `lib/net/network-health.client.ts` 가 판정 때 읽는다(요청 0건). 구 바이너리에는 이 메서드가 없다 → 웹은 확인 요청으로 대신.
     */
    @JavascriptInterface
    public String internetValidated() {
      return DibayConnectivity.bridgeValue(MainActivity.this);
    }

    @JavascriptInterface
    public void dismissSplash() {
      mainHandler.post(
          () -> {
            Log.i(WEBVIEW_LOG_TAG, "dismissSplash start bridge_js");
            requestWebSplashDismiss("DibayBootBridge");
          });
    }

    /**
     * 방식 A (Owner 2026-11-18 · 문서 §13-2·§14-2): 빌드 71 의 「커밋 확인 없는 즉시 해제」는 흰 화면을 냈다(5/24).
     * 이 이름으로 부르는 웹(운영 #426 캐시 등)이 있어도 일반 해제와 같게 화면 커밋 콜백 뒤에 걷는다.
     */
    @JavascriptInterface
    public void dismissSplashPainted() {
      mainHandler.post(
          () -> {
            Log.i(WEBVIEW_LOG_TAG, "dismissSplash start bridge_js painted_as_commit");
            requestWebSplashDismiss("DibayBootBridge.painted");
          });
    }

    /**
     * Meaningful Home presentation ready (boot metric).
     * Producer: markInitialDestinationVisualReady (web).
     * Not shellReady / DOM ready / React mounted alone.
     */
    @JavascriptInterface
    public void homePresentationReady() {
      mainHandler.post(
          () -> {
            Log.i(WEBVIEW_LOG_TAG, "homePresentationReady bridge_js");
            notifyHomePresentationReady("DibayBootBridge");
          });
    }

    /**
     * Product: Handoff Cover disabled — Native Splash is the only cold branded surface.
     */
    @JavascriptInterface
    public void beginHandoffCover(String pendingRemoteUrl) {
      Log.i(WEBVIEW_LOG_TAG, "handoff_cover_begin_ignored reason=native_splash_direct_remote");
    }

    /** Persist Admin initial surface for next cold start (never blocks current paint). */
    @JavascriptInterface
    public void setInitialSurface(String surface) {
      if (surface == null) return;
      String s = surface.trim().toLowerCase(java.util.Locale.US);
      if (!s.equals("community")
          && !s.equals("trade")
          && !s.equals("food")
          && !s.equals("chat")
          && !s.equals("my")) {
        s = "community";
      }
      getSharedPreferences("dibay_startup", MODE_PRIVATE)
          .edit()
          .putString("initial_surface", s)
          .apply();
      Log.i(WEBVIEW_LOG_TAG, "initial_surface_persisted surface=" + s);
    }

    /**
     * 알림 목적지가 있는 시작 — 웹이 스플래시 해제를 목적지까지 미루도록 보관 경로를 **동기**로 알려 준다
     * (재설계 docs/design/push-tap-entry-redesign-2026-11-13.md A). 읽기만 한다(지우기·통화 처리 없음).
     * 없음·만료·통화 경로·안전하지 않은 경로 → 빈 문자열.
     */
    @JavascriptInterface
    public String pendingLaunchRoutePath() {
      try {
        SharedPreferences prefs = getSharedPreferences(ROUTE_PREFS, MODE_PRIVATE);
        long at = prefs.getLong(PENDING_AT_KEY, 0L);
        if (at <= 0L || System.currentTimeMillis() - at > PENDING_ROUTE_TTL_MS) return "";
        String path = prefs.getString(PENDING_PATH_KEY, null);
        if (path == null) return "";
        path = path.trim();
        if (path.isEmpty() || path.startsWith("/community-messenger/calls")) return "";
        if (DibayAppRouteGuard.safeAppPath(path) == null) return "";
        return path;
      } catch (Exception e) {
        return "";
      }
    }

    /**
     * Persist full StartupConfig JSON for next cold start.
     * Boot overlay is OS splash only — Product Intro persist is removed.
     */
    @JavascriptInterface
    public void persistStartupConfig(String json) {
      Log.i(
          WEBVIEW_LOG_TAG,
          "persistStartupConfig ignored bytes=" + (json != null ? json.length() : 0));
    }

    /** Remove Native Handoff Cover — Remote App Ready / shellReady only. */
    @JavascriptInterface
    public void endHandoffCover() {
      mainHandler.post(
          () -> {
            Log.i(WEBVIEW_LOG_TAG, "handoff_cover_end bridge_js");
            hideNativeHandoffCover("DibayBootBridge");
          });
    }

    /** Pending deep-link / push path for Local Boot Shell handoff destination. */
    @JavascriptInterface
    public String getPendingRoute() {
      String path = pendingAppPath;
      if (path == null || path.isEmpty()) {
        try {
          restorePendingRouteFromPrefsIfNeeded();
        } catch (Exception ignored) {
          /* ignore */
        }
        path = pendingAppPath;
      }
      if (path == null || path.isEmpty()) return "";
      if (!path.startsWith("/")) return "";
      return path.trim();
    }

    /**
     * Persist WebView CookieManager memory cookies to disk (auth SSR cookies).
     * Idempotent; does not read or copy cookie/token values.
     */
    @JavascriptInterface
    public boolean flushAuthCookies() {
      try {
        CookieManager.getInstance().flush();
        Log.i(WEBVIEW_LOG_TAG, "flushAuthCookies ok");
        return true;
      } catch (Exception e) {
        Log.w(WEBVIEW_LOG_TAG, "flushAuthCookies failed");
        return false;
      }
    }
  }

  private void injectBootMetricField(String field) {
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    String safeField = field.replaceAll("[^a-zA-Z]", "");
    String js =
        "(function(){try{var n=performance.now();var m=window.__dibayBootMetrics||{};"
            + "window.__dibayBootMetrics=m;if(m."
            + safeField
            + "==null)m."
            + safeField
            + "=n;"
            + "window.__dibayNativeSplashDismiss=function(){"
            + "try{if(window.DibayBootBridge&&window.DibayBootBridge.dismissSplash)"
            + "window.DibayBootBridge.dismissSplash();}catch(e){}"
            + "};"
            + "}catch(e){}})();";
    webView.evaluateJavascript(js, null);
  }

  private void onWebViewMainFrameStarted(String url) {
    mainHandler.post(
        () -> {
          cancelWebViewLoadAutoRetryPending();
          mainFrameLoadFinished = false;
          lastMainFrameLoadFailure = null;
          pendingMainFrameUrl = url;
          hideWebViewLoadErrorOverlay();
          mainHandler.removeCallbacks(webViewLoadTimeoutRunnable);
          mainHandler.postDelayed(webViewLoadTimeoutRunnable, WEBVIEW_LOAD_TIMEOUT_MS);
          // C1: 새 문서 — 고장 판정을 처음부터 (HTTP 상태·관찰 시간 초기화).
          stopStartupFaultProbe();
          lastMainFrameHttpStatus = 0;
          injectBootMetricField("nativeStart");
          injectBootMetricField("webviewReady");
          Log.i(WEBVIEW_LOG_TAG, "onPageStarted url=" + (url != null ? url : ""));
        });
  }

  private void onWebViewMainFrameFinished(String url) {
    mainHandler.post(
        () -> {
          if (lastMainFrameLoadFailure != null) {
            Log.w(
                WEBVIEW_LOG_TAG,
                "webview_page_finished_ignored_after_failure url="
                    + url
                    + " reason="
                    + lastMainFrameLoadFailure);
            return;
          }
          mainFrameLoadFinished = true;
          pendingMainFrameUrl = url;
          webViewLoadAutoRetryIndex = 0;
          cancelWebViewLoadAutoRetryPending();
          mainHandler.removeCallbacks(webViewLoadTimeoutRunnable);
          hideWebViewLoadErrorOverlay();
          injectBootMetricField("firstHtml");
          maybeReplayPendingV4AcceptRouteAfterWebHydration(url);
          // C1: 문서는 왔다 — 이제부터 웹 해제 신호가 오지 않는 고장만 판정 (로드 제한은 여기서 꺼졌다).
          startStartupFaultProbe(url);
        });
  }

  // ---- C1: OS 시작 화면 고장 판정 (DibayStartupFaultPolicy) ----
  private static final long STARTUP_FAULT_PROBE_TICK_MS = 1_000L;
  private static final String STARTUP_JS_RUNNING_PROBE =
      "(function(){try{var m=window.__dibayBootMetrics;return !!(m&&m.reactMounted!=null);}catch(e){return false;}})()";
  private Runnable startupFaultProbeRunnable = null;
  private long startupFaultDocVisibleMs = 0L;
  private long startupFaultJsVisibleMs = -1L;
  /** D5: 백그라운드로 가서 멈춘 관찰 — onStart 에서 다시 건다(누적 시간 유지). */
  private Runnable startupFaultPausedRunnable = null;
  private int startupFaultAutoReloads = 0;
  private volatile int lastMainFrameHttpStatus = 0;

  private void stopStartupFaultProbe() {
    if (startupFaultProbeRunnable != null) {
      mainHandler.removeCallbacks(startupFaultProbeRunnable);
      startupFaultProbeRunnable = null;
    }
    startupFaultPausedRunnable = null;
    startupFaultDocVisibleMs = 0L;
    startupFaultJsVisibleMs = -1L;
  }

  /**
   * 시작 화면이 아직 안 풀렸을 때만 관찰한다. 앱이 보이는 동안만 시간을 센다(백그라운드·통화 화면 위 시간 제외).
   * 정상 시작은 웹 신호가 먼저 와서 DONE 으로 끝난다 — 표시 시간에 영향 없음 (D1).
   */
  private void startStartupFaultProbe(String url) {
    stopStartupFaultProbe();
    startupFaultPausedRunnable = null;
    if (webSplashDismissRequested) return;
    // 검토 D4 (2026-11-08): 통화 경로 문서는 고장 판정·오류 화면 대상에서 뺀다 — 통화 화면 동작은 이번 변경 이전 그대로
    // (통화 규정: 영향 분석·승인 없이 통화 경로 동작을 바꾸지 않는다).
    if (DibayStartupFaultPolicy.isCallRouteUrl(url)) {
      Log.i(WEBVIEW_LOG_TAG, "startup_fault_probe_skipped reason=call_route");
      return;
    }
    final String docUrl = url;
    startupFaultProbeRunnable =
        new Runnable() {
          @Override
          public void run() {
            if (isFinishing() || isDestroyed()) return;
            if (webSplashDismissRequested) {
              stopStartupFaultProbe();
              return;
            }
            if (!appVisible) {
              // 검토 D5: 백그라운드에서는 1초마다 깨우지 않는다 — 멈췄다가 onStart 에서 같은 관찰을 이어 간다(누적 시간 유지).
              startupFaultPausedRunnable = this;
              return;
            }
            startupFaultDocVisibleMs += STARTUP_FAULT_PROBE_TICK_MS;
            if (startupFaultJsVisibleMs >= 0) startupFaultJsVisibleMs += STARTUP_FAULT_PROBE_TICK_MS;
            final Runnable self = this;
            WebView wv = null;
            try {
              Bridge b = getBridge();
              wv = b != null ? b.getWebView() : null;
            } catch (Exception ignored) {
              wv = null;
            }
            if (wv == null || webViewRendererGone) {
              decideStartupFault(docUrl, self);
              return;
            }
            try {
              wv.evaluateJavascript(
                  STARTUP_JS_RUNNING_PROBE,
                  value -> {
                    if ("true".equals(value) && startupFaultJsVisibleMs < 0) startupFaultJsVisibleMs = 0L;
                    decideStartupFault(docUrl, self);
                  });
            } catch (Exception e) {
              decideStartupFault(docUrl, self);
            }
          }
        };
    mainHandler.postDelayed(startupFaultProbeRunnable, STARTUP_FAULT_PROBE_TICK_MS);
  }

  private void decideStartupFault(String docUrl, Runnable probe) {
    if (startupFaultProbeRunnable != probe) return; // 새 문서가 시작돼 이 관찰은 끝났다
    DibayStartupFaultPolicy.Verdict verdict =
        DibayStartupFaultPolicy.judge(webSplashDismissRequested, startupFaultDocVisibleMs, startupFaultJsVisibleMs);
    if (verdict == DibayStartupFaultPolicy.Verdict.WAIT) {
      mainHandler.postDelayed(probe, STARTUP_FAULT_PROBE_TICK_MS);
      return;
    }
    stopStartupFaultProbe();
    if (verdict == DibayStartupFaultPolicy.Verdict.DONE) return;
    String reason = DibayStartupFaultPolicy.faultReason(verdict, lastMainFrameHttpStatus);
    boolean callRoute = DibayStartupFaultPolicy.isCallRouteUrl(docUrl);
    DibayStartupFaultPolicy.FaultAction action =
        DibayStartupFaultPolicy.onFault(startupFaultAutoReloads, callRoute);
    Log.e(
        WEBVIEW_LOG_TAG,
        "startup_fault verdict="
            + verdict
            + " reason="
            + reason
            + " action="
            + action
            + " autoReloads="
            + startupFaultAutoReloads
            + " url="
            + (docUrl != null ? docUrl : ""));
    if (action == DibayStartupFaultPolicy.FaultAction.RELOAD_ONCE) {
      startupFaultAutoReloads++;
      reloadWebViewMainFrame(docUrl != null ? docUrl : pendingMainFrameUrl);
      return;
    }
    showWebViewLoadErrorOverlay(docUrl, reason);
  }

  private void traceV4AcceptHandoffResume() {
    if (!CallV4Lane.isTelegramLaneEnabled(this)) return;
    String callId = v4AcceptDirectCallId;
    if ((callId == null || callId.isEmpty()) && pendingAppPath != null) {
      if (CallV4Lane.isV4CalleeAcceptCallRoute(pendingAppPath)) {
        callId = extractCallSessionIdFromAppPath(pendingAppPath);
      }
    }
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] main_activity_resume callId="
            + (callId != null && !callId.isEmpty() ? callId : "none")
            + " pendingPath="
            + (pendingAppPath != null ? pendingAppPath : "none"));
  }

  private void traceWebViewAttachedForAcceptHandoff() {
    if (!CallV4Lane.isTelegramLaneEnabled(this)) return;
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    String callId = v4AcceptDirectCallId;
    if ((callId == null || callId.isEmpty()) && pendingAppPath != null) {
      if (CallV4Lane.isV4CalleeAcceptCallRoute(pendingAppPath)) {
        callId = extractCallSessionIdFromAppPath(pendingAppPath);
      }
    }
    String url = webView.getUrl();
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] webview_attached callId="
            + (callId != null && !callId.isEmpty() ? callId : "none")
            + " url="
            + (url != null ? url : "null"));
  }

  private void maybeReplayPendingV4AcceptRouteAfterWebHydration(String finishedUrl) {
    if (routeInjectedForCurrentPending) return;
    restorePendingRouteFromPrefsIfNeeded();
    if (pendingAppPath == null || pendingAppPath.isEmpty()) return;
    if (!CallV4Lane.isV4CalleeAcceptCallRoute(pendingAppPath)) return;
    if (isLegacyWebCallEstablishmentRoute(pendingAppPath)) {
      logLegacyWebReplayRemoved(pendingAppPath, "lock_accept_hydration_replay");
      clearPersistedCallPendingRoute(getApplicationContext());
      clearInMemoryPendingRouteState();
      return;
    }
    if (suppressNativeOwnedCallRouteReplayIfNeeded(pendingAppPath, "lock_accept_hydration_replay")) return;
    Bridge bridge = getBridge();
    WebView webView = bridge != null ? bridge.getWebView() : null;
    if (webView == null) return;
    if (!isWebViewOnAppOrigin(webView) && (finishedUrl == null || !isWebViewOnAppOriginUrl(finishedUrl))) {
      return;
    }
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] lock_accept_hydration_replay path="
            + pendingAppPath
            + " finishedUrl="
            + (finishedUrl != null ? finishedUrl : "null"));
    flushPendingAppPathIfAny();
  }

  private boolean isWebViewOnAppOriginUrl(String url) {
    if (url == null || url.trim().isEmpty() || url.startsWith("about:")) return false;
    try {
      Uri current = Uri.parse(url);
      String host = current.getHost();
      if (host == null || host.isEmpty()) return false;
      String origin = DibayServerOrigin.resolve(this);
      if (origin == null || origin.isEmpty()) return true;
      Uri originUri = Uri.parse(origin);
      String originHost = originUri.getHost();
      return originHost != null && originHost.equalsIgnoreCase(host);
    } catch (Exception error) {
      return false;
    }
  }

  private void onWebViewMainFrameFailed(String url, String reason) {
    mainHandler.post(
        () -> {
          lastMainFrameLoadFailure = reason;
          pendingMainFrameUrl = url;
          mainHandler.removeCallbacks(webViewLoadTimeoutRunnable);
          // While Native Handoff Cover is up, keep cover and show retry — never blank frame.
          if (handoffCoverShown && !handoffCoverRemoved) {
            boolean startupBoot =
                url != null && url.contains(DibayBridgeWebViewClient.STARTUP_BOOT_PATH);
            if (!startupBoot) {
              showHandoffCoverLoadError(url, reason);
              return;
            }
          }
          if (isTransientWebViewLoadFailure(reason)
              && webViewLoadAutoRetryIndex < WEBVIEW_LOAD_AUTO_RETRY_DELAYS_MS.length) {
            scheduleWebViewLoadAutoRetry(url, reason);
            return;
          }
          webViewLoadAutoRetryIndex = 0;
          cancelWebViewLoadAutoRetryPending();
          showWebViewLoadErrorOverlay(url, reason);
        });
  }

  /**
   * WebView 렌더러 종료 (android-webview-renderer-gone-design §4 B). 죽은 WebView 는 reload 할 수 없으므로
   * 마지막 주소를 푸시 목적지 보관소에 넣고 Activity 를 다시 만든다 — 새 화면이 시작할 때 그 주소로 이동한다.
   * 같은 프로세스의 네이티브 통화(Activity·Service)는 건드리지 않는다.
   */
  private void onWebViewRenderProcessGone(String url) {
    webViewRendererGone = true;
    mainFrameLoadFinished = false;
    mainHandler.removeCallbacks(webViewLoadTimeoutRunnable);
    cancelWebViewLoadAutoRetryPending();
    String appPath = appPathFromWebViewUrl(url);
    if (appPath != null) {
      persistPendingRoute(appPath, null);
    }
    destroyDeadWebView();
    // 웹이 없는 동안 연결 전 발신 통화의 서버 종료를 네이티브가 직접 확인 (§12-2 · 웹이 살아 있으면 웹 조회가 한다).
    com.dibay.app.nativecall.NativeOutgoingWebGoneWatch.startForEstablishingOutgoing(this);
    // 서버 통화 id 를 받기 전(발신 준비)이면 이 시도는 이어질 수 없다 — 준비 화면을 닫고 서버에 시도 취소 (§15-4).
    boolean preparingClosed =
        com.dibay.app.nativevoice.NativeVoiceCallRuntime.abandonPreparingOnWebGone(this)
            | com.dibay.app.nativevideo.NativeVideoCallRuntime.abandonPreparingOnWebGone(this);
    if (preparingClosed) {
      android.widget.Toast.makeText(
              this,
              DibayNativeLocale.string(this, R.string.dibay_call_notice_call_failed),
              android.widget.Toast.LENGTH_LONG)
          .show();
    }
    long now = System.currentTimeMillis();
    DibayRendererRecoveryPolicy.Action action =
        DibayRendererRecoveryPolicy.decide(now, lastRendererGoneAtMs, appVisible && !isFinishing());
    lastRendererGoneAtMs = now;
    Log.e(
        WEBVIEW_LOG_TAG,
        "renderer_gone action=" + action + " savedPath=" + (appPath != null ? appPath : "none"));
    mainHandler.post(
        () -> {
          if (isFinishing() || isDestroyed()) return;
          switch (action) {
            case RECREATE_NOW:
              recreate();
              break;
            case RECREATE_ON_RETURN:
              rendererRecreateOnReturn = true;
              break;
            case SHOW_ERROR:
            default:
              showWebViewLoadErrorOverlay(url, "RENDER_PROCESS_GONE");
              break;
          }
        });
  }

  /**
   * Android 규칙: 렌더러가 죽은 WebView 는 화면에서 떼고 destroy 해야 한다. 그대로 두면 recreate 전에 다른 호출이
   * 새 렌더러로 다시 로드해, 화면 밖 WebView 가 페이지를 계속 실행하고 이전 Activity 가 메모리에 남는다(실기 2026-11-01).
   */
  private void destroyDeadWebView() {
    Bridge bridge = getBridge();
    WebView dead = bridge != null ? bridge.getWebView() : null;
    if (dead == null) return;
    try {
      ViewParent parent = dead.getParent();
      if (parent instanceof ViewGroup) {
        ((ViewGroup) parent).removeView(dead);
      }
      dead.destroy();
      Log.i(WEBVIEW_LOG_TAG, "renderer_gone_dead_webview_destroyed");
    } catch (Exception error) {
      Log.w(WEBVIEW_LOG_TAG, "renderer_gone_dead_webview_destroy_failed " + error.getMessage());
    }
  }

  /** 앱 주소(같은 출처)만 경로로 바꾼다. 부팅 셸·다른 출처·허용 밖 경로는 null (홈으로 시작). */
  private String appPathFromWebViewUrl(String url) {
    if (!isWebViewOnAppOriginUrl(url)) return null;
    try {
      Uri uri = Uri.parse(url);
      String path = uri.getEncodedPath();
      if (path == null || path.isEmpty()) path = "/";
      if (path.startsWith(DibayBridgeWebViewClient.STARTUP_BOOT_PATH)) return null;
      String query = uri.getEncodedQuery();
      String fragment = uri.getEncodedFragment();
      String appPath =
          path + (query != null && !query.isEmpty() ? "?" + query : "")
              + (fragment != null && !fragment.isEmpty() ? "#" + fragment : "");
      return DibayAppRouteGuard.safeAppPath(appPath);
    } catch (Exception error) {
      return null;
    }
  }

  private static boolean isTransientWebViewLoadFailure(String reason) {
    if (reason == null || reason.isEmpty()) return false;
    return reason.contains("net::ERR_NAME_NOT_RESOLVED")
        || reason.contains("net::ERR_TIMED_OUT")
        || reason.contains("net::ERR_CONNECTION_REFUSED")
        || reason.contains("net::ERR_CONNECTION_RESET");
  }

  private void cancelWebViewLoadAutoRetryPending() {
    if (webViewLoadAutoRetryRunnable == null) return;
    mainHandler.removeCallbacks(webViewLoadAutoRetryRunnable);
    webViewLoadAutoRetryRunnable = null;
  }

  private void scheduleWebViewLoadAutoRetry(String url, String reason) {
    cancelWebViewLoadAutoRetryPending();
    final long delayMs = WEBVIEW_LOAD_AUTO_RETRY_DELAYS_MS[webViewLoadAutoRetryIndex];
    final int attempt = webViewLoadAutoRetryIndex + 1;
    webViewLoadAutoRetryIndex++;
    Log.i(
        WEBVIEW_LOG_TAG,
        "webview_load_auto_retry_scheduled url="
            + url
            + " reason="
            + reason
            + " attempt="
            + attempt
            + " delayMs="
            + delayMs);
    webViewLoadAutoRetryRunnable =
        () -> {
          webViewLoadAutoRetryRunnable = null;
          if (mainFrameLoadFinished) return;
          Log.i(
              WEBVIEW_LOG_TAG,
              "webview_load_auto_retry_fire url=" + url + " attempt=" + attempt);
          reloadWebViewMainFrame(url);
        };
    mainHandler.postDelayed(webViewLoadAutoRetryRunnable, delayMs);
  }

  private void ensureWebViewLoadErrorOverlay() {
    if (webViewLoadErrorOverlay != null) return;
    ViewGroup decor = (ViewGroup) getWindow().getDecorView();
    webViewLoadErrorOverlay =
        LayoutInflater.from(this).inflate(R.layout.dibay_webview_load_error_overlay, decor, false);
    webViewLoadErrorDetail = webViewLoadErrorOverlay.findViewById(R.id.dibay_webview_error_detail);
    Button retry = webViewLoadErrorOverlay.findViewById(R.id.dibay_webview_error_retry);
    retry.setOnClickListener(v -> retryWebViewLoad());
    decor.addView(webViewLoadErrorOverlay);
  }

  /** 네트워크 실패 안내를 고르는 중(확인 요청 대기) — 같은 실패에 두 번 판정하지 않는다 */
  private boolean webViewLoadErrorClassifying = false;

  private void showWebViewLoadErrorOverlay(String url, String reason) {
    // 렌더러 종료·웹 고장(HTTP 오류 문서·JS 미시작·해제 없음)은 네트워크 문제가 아니다 — 바로 그 문구 (§12-1 C-M2 · C1).
    boolean rendererGone = "RENDER_PROCESS_GONE".equals(reason);
    boolean webFault = reason != null && (reason.startsWith("WEB_") || reason.startsWith("HTTP_"));
    if (rendererGone || webFault) {
      showWebViewLoadErrorOverlayWith(
          url,
          reason,
          rendererGone ? R.string.dibay_webview_renderer_gone_title : R.string.dibay_webview_web_fault_title,
          rendererGone ? R.string.dibay_webview_renderer_gone_body : R.string.dibay_webview_web_fault_body);
      return;
    }
    // 통화 실행·통화 경로 문서 — 예전 판정·문구·시점 그대로(통화 변경 규정: 통화 경로 동작 무변경).
    if (DibayStartupFaultPolicy.isCallRouteUrl(url) || isCallLaunch(getIntent())) {
      boolean offline =
          reason != null
              && (reason.contains("ERR_INTERNET_DISCONNECTED")
                  || reason.contains("ERR_NAME_NOT_RESOLVED")
                  || reason.contains("ERR_ADDRESS_UNREACHABLE"));
      showWebViewLoadErrorOverlayWith(
          url,
          reason,
          offline ? R.string.dibay_webview_offline_title : R.string.dibay_webview_error_title,
          offline ? R.string.dibay_webview_offline_body : R.string.dibay_webview_error_body);
      return;
    }
    // P3 (loading-spinner 설계 §3-5): 네트워크 실패 — 휴대폰 문제인지 DIBAY 문제인지 먼저 가른다.
    // OS 검증값(요청 0건) → 검증됨이면 확인 요청 1건(8초 상한). 그동안 덮개(스피너)는 그대로 — 덮개 해제는 기존처럼 안내를 띄울 때.
    if (webViewLoadErrorClassifying) return;
    webViewLoadErrorClassifying = true;
    DibayConnectivity.classifyAfterDibayFailure(
        this,
        verdict -> {
          webViewLoadErrorClassifying = false;
          if (mainFrameLoadFinished || isFinishing() || isDestroyed()) return;
          int titleRes;
          int bodyRes;
          switch (verdict) {
            case DEVICE_OFFLINE:
              titleRes = R.string.dibay_webview_offline_title;
              bodyRes = R.string.dibay_webview_device_offline_body;
              break;
            case DEVICE_UNSTABLE:
              titleRes = R.string.dibay_webview_unstable_title;
              bodyRes = R.string.dibay_webview_unstable_body;
              break;
            default:
              titleRes = R.string.dibay_webview_dibay_title;
              bodyRes = R.string.dibay_webview_dibay_body;
              break;
          }
          Log.i(WEBVIEW_LOG_TAG, "webview_load_error_verdict reason=" + reason + " verdict=" + verdict);
          showWebViewLoadErrorOverlayWith(url, reason, titleRes, bodyRes);
        });
  }

  private void showWebViewLoadErrorOverlayWith(String url, String reason, int titleRes, int bodyRes) {
    ensureWebViewLoadErrorOverlay();
    if (webViewLoadErrorOverlay == null) return;
    TextView title = webViewLoadErrorOverlay.findViewById(R.id.dibay_webview_error_title);
    TextView body = webViewLoadErrorOverlay.findViewById(R.id.dibay_webview_error_body);
    if (title != null) {
      title.setText(titleRes);
    }
    if (body != null) {
      body.setText(bodyRes);
    }
    if (webViewLoadErrorDetail != null) {
      String detail = (url != null ? url : "") + "\n" + (reason != null ? reason : "");
      webViewLoadErrorDetail.setText(detail.trim());
      webViewLoadErrorDetail.setVisibility(View.VISIBLE);
    }
    webViewLoadErrorShownUrl = url;
    webViewLoadErrorShownReason = reason;
    webViewLoadErrorNetworkAutoReopened = false;
    webViewLoadErrorOverlay.setVisibility(View.VISIBLE);
    stopStartupFaultProbe();
    // Catastrophic path only — not a display timer. Reveal retry UI over splash.
    // C1: 화면 커밋을 기다리는 requestWebSplashDismiss 는 앞선 요청이 pending 이면 무시되어 오류 화면이 갇혔다 → 즉시 해제.
    forceReleaseSplash("webview_load_error");
    Log.e(WEBVIEW_LOG_TAG, "webview_load_error_ui_shown url=" + url + " reason=" + reason);
  }

  private void hideWebViewLoadErrorOverlay() {
    if (webViewLoadErrorOverlay == null) return;
    webViewLoadErrorOverlay.setVisibility(View.GONE);
  }

  private boolean isWebViewLoadErrorOverlayVisible() {
    return webViewLoadErrorOverlay != null && webViewLoadErrorOverlay.getVisibility() == View.VISIBLE;
  }

  /**
   * 인터넷 복귀(OS 검증) — D9 (설계 resume-network-recovery-audit-2026-12-03 §5-2).
   *
   * <p>① 네트워크 사유의 오류 화면이 떠 있으면 「다시 시도」와 같은 다시 열기 1회(오류 화면 1번당 1회 — 실패해 다시 뜨면 다음 복귀에 1회).
   * 렌더러 종료·웹 고장(HTTP·JS) 오류 화면, 통화 경로·통화 실행·진행 중 통화는 대상 아님(통화 변경 규정 — 통화 경로 동작 무변경).
   * <p>② 그 밖에 진짜 복귀(끊김 → 검증됨)면 웹에 알린다 — 웹은 DIBAY 확인 요청 1건으로 확인한 뒤 실패 화면만 다시 읽는다
   * (`lib/net/network-health.client.ts` `NATIVE_NETWORK_AVAILABLE_EVENT`). 구 웹은 이벤트를 무시한다.
   */
  private void onInternetValidated(boolean fromLost) {
    if (isFinishing() || isDestroyed()) return;
    if (isWebViewLoadErrorOverlayVisible()) {
      String reason = webViewLoadErrorShownReason;
      boolean networkReason =
          reason == null
              || !(reason.startsWith("WEB_") || reason.startsWith("HTTP_") || "RENDER_PROCESS_GONE".equals(reason));
      String activeCallId = DibayActiveCallSessionManager.getActiveCallId();
      boolean callExcluded =
          DibayStartupFaultPolicy.isCallRouteUrl(webViewLoadErrorShownUrl)
              || isCallLaunch(getIntent())
              || (activeCallId != null && !activeCallId.isEmpty());
      if (networkReason && !callExcluded && !webViewRendererGone && !webViewLoadErrorNetworkAutoReopened) {
        webViewLoadErrorNetworkAutoReopened = true;
        Log.i(WEBVIEW_LOG_TAG, "webview_network_restored_auto_reopen reason=" + reason + " fromLost=" + fromLost);
        // 재감사 4: 자동 다시 열기는 일시 오류 자동 재시도 3회를 새로 주지 않는다(하드락 H1-2-1 「이후 수동 버튼만」)
        reopenWebViewLoad(false);
      }
      return;
    }
    if (!fromLost) return;
    Bridge bridge = getBridge();
    WebView webView = bridge != null ? bridge.getWebView() : null;
    if (webView == null) return;
    Log.i(WEBVIEW_LOG_TAG, "webview_network_restored_notify_web");
    webView.post(
        () ->
            webView.evaluateJavascript(
                "(function(){try{window.dispatchEvent(new Event('dibay:native-network-available'));}catch(e){}})();",
                null));
  }

  private void retryWebViewLoad() {
    Log.i(WEBVIEW_LOG_TAG, "webview_retry_clicked");
    reopenWebViewLoad(true);
  }

  /** {@code resetAutoRetry} = 사용자 「다시 시도」만 true(일시 오류 자동 재시도 3회를 다시 준다) */
  private void reopenWebViewLoad(boolean resetAutoRetry) {
    hideWebViewLoadErrorOverlay();
    if (webViewRendererGone) {
      // 죽은 WebView 는 reload 불가 — 새 WebView 로 다시 만든다.
      recreate();
      return;
    }
    // 사용자 「다시 시도」 = 일시 오류 자동 재시도 3회를 다시 준다 · 자동 다시 열기 = 이미 쓴 것으로(실패하면 바로 오류 화면 — 하드락 H1-2-1).
    // 성공(페이지 완료)하면 기존처럼 0 으로 돌아간다.
    webViewLoadAutoRetryIndex = resetAutoRetry ? 0 : WEBVIEW_LOAD_AUTO_RETRY_DELAYS_MS.length;
    cancelWebViewLoadAutoRetryPending();
    reloadWebViewMainFrame(pendingMainFrameUrl);
  }

  private void reloadWebViewMainFrame(String preferredUrl) {
    mainFrameLoadFinished = false;
    lastMainFrameLoadFailure = null;
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    String origin = DibayServerOrigin.resolve(this);
    String loadTarget =
        preferredUrl != null && !preferredUrl.trim().isEmpty() ? preferredUrl.trim() : origin;
    if (loadTarget != null && !loadTarget.isEmpty()) {
      pendingMainFrameUrl = loadTarget;
      webView.loadUrl(loadTarget);
    } else {
      webView.reload();
    }
    mainHandler.removeCallbacks(webViewLoadTimeoutRunnable);
    mainHandler.postDelayed(webViewLoadTimeoutRunnable, WEBVIEW_LOAD_TIMEOUT_MS);
  }

  private static boolean isForbiddenCapacitorServerUrl(String origin) {
    if (origin == null || origin.isEmpty()) return false;
    String lower = origin.toLowerCase();
    return lower.contains("localhost")
        || lower.contains("127.0.0.1")
        || lower.contains("192.168.")
        || lower.contains("10.0.")
        || lower.contains("ngrok")
        || (lower.contains(".vercel.app") && !lower.equals("https://samarket.vercel.app"));
  }

  @Override
  public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    if (com.dibay.app.call.CallPermissionPlugin.handleCallMediaPermissionsResult(requestCode, permissions, grantResults)) {
      return;
    }
    if (NativeDevicePermissionsPlugin.handleCallMediaPermissionsResult(requestCode, permissions, grantResults)) {
      return;
    }
    if (webViewPermissionDelegate != null && webViewPermissionDelegate.onRequestPermissionsResult(requestCode, permissions, grantResults)) {
      return;
    }
    super.onRequestPermissionsResult(requestCode, permissions, grantResults);
  }

  private void logNativeAuthBootState() {
    String googleWebClientId = getString(R.string.google_web_client_id).trim();
    Log.i("DIBAY_Google", "google_native_boot configured=" + !googleWebClientId.isEmpty());
    if (googleWebClientId.isEmpty()) {
      Log.w("DIBAY_Google", "google_native_boot_missing set GOOGLE_WEB_CLIENT_ID in android/local.properties then Rebuild");
    } else {
      int prefixLen = Math.min(24, googleWebClientId.length());
      Log.i("DIBAY_Google", "google_native_web_client_prefix=" + googleWebClientId.substring(0, prefixLen));
      if (googleWebClientId.contains("-s690gak")) {
        Log.e(
          "DIBAY_Google",
          "google_native_web_client_id_wrong Android OAuth client ID detected — use DIBAY Google Login Web client ID (llmbrm89...)"
        );
      }
    }
    logGoogleSigningCertSha1();
  }

  private void logGoogleSigningCertSha1() {
    try {
      PackageManager pm = getPackageManager();
      PackageInfo packageInfo;
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        packageInfo = pm.getPackageInfo(getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES);
        Signature[] signatures = packageInfo.signingInfo.getApkContentsSigners();
        if (signatures != null) {
          for (Signature signature : signatures) {
            Log.i("DIBAY_Google", "google_native_app_sha1=" + sha1Hex(signature.toByteArray()));
          }
        }
      } else {
        packageInfo = pm.getPackageInfo(getPackageName(), PackageManager.GET_SIGNATURES);
        Signature[] signatures = packageInfo.signatures;
        if (signatures != null) {
          for (Signature signature : signatures) {
            Log.i("DIBAY_Google", "google_native_app_sha1=" + sha1Hex(signature.toByteArray()));
          }
        }
      }
      Log.i("DIBAY_Google", "google_native_package=" + getPackageName());
    } catch (Exception error) {
      Log.w("DIBAY_Google", "google_native_sha1_log_failed " + error.getMessage());
    }
  }

  private static String sha1Hex(byte[] certificate) throws Exception {
    MessageDigest digest = MessageDigest.getInstance("SHA-1");
    byte[] hash = digest.digest(certificate);
    StringBuilder builder = new StringBuilder(hash.length * 3);
    for (int i = 0; i < hash.length; i++) {
      if (i > 0) {
        builder.append(':');
      }
      builder.append(String.format("%02X", hash[i]));
    }
    return builder.toString();
  }

  @Override
  public void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    if (skipLaunchRouteDuringSuperOnCreate) {
      // 복원·최근 앱 실행의 옛 의도(통화 아님) — Capacitor 브리지 전달(super)만 하고 알림 경로는 처리하지 않는다.
      Log.i(ROUTE_LOG_TAG, "[push-route] restored_launch_intent_skipped source=bridge_load");
      return;
    }
    handleNotificationLaunchIntent(intent);
  }

  /** FCM 알림 탭(extras·https) + dibay:// 딥링크 → WebView 라우팅 */
  private void handleNotificationLaunchIntent(Intent intent) {
    if (intent == null) return;
    if (intent.getBooleanExtra(CallV4IntentHelper.EXTRA_V4_LOCK_BACKGROUND_HYDRATION, false)) {
      v4LockBackgroundHydration = true;
    }
    dismissIncomingCallNotificationFromIntent(intent);
    applyIncomingCallWakeFlags(intent);
    requestDismissKeyguardForCallIntent(intent);

    String notificationId = intent.getExtras() != null ? intent.getExtras().getString("notificationId") : null;
    Log.i("DIBAY_NOTIFY", "[notify-open] tap_received notificationId=" + notificationId);
    Log.i(ROUTE_LOG_TAG, "[push-route] notification_tap_received notificationId=" + notificationId);

    String appPath = resolveAppPathFromPushExtras(intent.getExtras());
    if (appPath != null && !appPath.isEmpty()) {
      if (isDuplicateRouteNotification(notificationId)) {
        Log.i(ROUTE_LOG_TAG, "[push-route] duplicate_ignored notificationId=" + notificationId);
        return;
      }
      String type = intent.getExtras() != null ? intent.getExtras().getString("type") : null;
      if ("missed_call".equals(type)) {
        Log.i("DIBAY_MISSED_CALL", "[call-route] missed_notification_opened path=" + appPath);
      } else if ("chat_message".equals(type)) {
        Log.i(ROUTE_LOG_TAG, "[call-route] chat_notification_opened path=" + appPath);
      }
      Log.i(ROUTE_LOG_TAG, "[push-route] route_resolved path=" + appPath);
      queueNavigateWebViewToAppPath(appPath, notificationId);
      return;
    }

    if (!Intent.ACTION_VIEW.equals(intent.getAction())) {
      return;
    }
    Uri data = intent.getData();
    if (data == null) return;

    if ("dibay".equals(data.getScheme())) {
      if ("auth".equals(data.getHost())) {
        Log.i(TAG, "intent_received path=" + data.getPath() + " hasCode=" + (data.getQueryParameter("code") != null));
        return;
      }
      appPath = mapDibayDeepLinkToAppPath(getApplicationContext(), data);
      if (appPath != null && !appPath.isEmpty()) {
        if ("call".equals(data.getHost()) && "accept".equals(data.getQueryParameter("action"))) {
          java.util.List<String> segments = data.getPathSegments();
          String callId = segments.isEmpty() ? null : segments.get(0);
          if (isDuplicateCallAcceptRoute(callId)) {
            Log.i(ROUTE_LOG_TAG, "[call-route] incoming_accept_route_deduped callId=" + callId);
            return;
          }
          Log.i(ROUTE_LOG_TAG, "[call-route] incoming_accept_opened path=" + appPath);
        }
        Log.i(ROUTE_LOG_TAG, "[push-route] route_resolved path=" + appPath);
        queueNavigateWebViewToAppPath(appPath, null);
      }
      return;
    }

    if ("https".equals(data.getScheme()) || "http".equals(data.getScheme())) {
      appPath = mapHttpsDeepLinkToAppPath(data);
      if (appPath != null && !appPath.isEmpty()) {
        queueNavigateWebViewToAppPath(appPath, null);
      }
    }
  }

  private void applyIncomingCallWakeFlags(Intent intent) {
    Uri data = intent.getData();
    if (data == null || !"dibay".equals(data.getScheme())) {
      return;
    }
    String host = data.getHost();
    if (!"call".equals(host) && !"call-v4".equals(host)) {
      return;
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true);
      setTurnScreenOn(true);
    } else {
      getWindow()
          .addFlags(
              WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                  | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                  | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
  }

  private void requestDismissKeyguardForCallIntent(Intent intent) {
    Uri data = intent != null ? intent.getData() : null;
    if (data == null || !"dibay".equals(data.getScheme())) {
      return;
    }
    String host = data.getHost();
    if (!"call".equals(host) && !"call-v4".equals(host)) {
      return;
    }
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
    String source = data.getQueryParameter("source");
    if ("native_lock_accept".equals(source)) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] keyguard_dismiss_skipped source=native_lock_accept");
      return;
    }
    KeyguardManager keyguardManager = getSystemService(KeyguardManager.class);
    if (keyguardManager == null || !keyguardManager.isKeyguardLocked()) return;
    keyguardManager.requestDismissKeyguard(
        this,
        new KeyguardManager.KeyguardDismissCallback() {
          @Override
          public void onDismissError() {
            Log.w(ROUTE_LOG_TAG, "[push-route] keyguard_dismiss_error");
          }
        });
  }

  private void dismissIncomingCallNotificationFromIntent(Intent intent) {
    Uri data = intent.getData();
    if (data == null || !"dibay".equals(data.getScheme())) {
      return;
    }
    String host = data.getHost();
    if (!"call".equals(host) && !"call-v4".equals(host)) {
      return;
    }
    java.util.List<String> segments = data.getPathSegments();
    if (segments.isEmpty()) return;
    String sessionId = segments.get(0);
    if (sessionId == null || sessionId.trim().isEmpty()) return;
    IncomingCallNotificationBuilder.dismissIncomingCall(this, sessionId.trim());
  }

  private static String resolveAppPathFromPushExtras(Bundle extras) {
    if (extras == null) return null;

    // P1: reuse FcmPayloadResolver (envelope-first) so tap matches FCM receive path.
    java.util.HashMap<String, String> data = new java.util.HashMap<>();
    for (String key : extras.keySet()) {
      if (key == null) continue;
      Object raw = extras.get(key);
      if (raw instanceof String) {
        data.put(key, (String) raw);
      }
    }
    String fromResolver = FcmPayloadResolver.resolveRouteUrl(data);
    if (fromResolver != null && !fromResolver.isEmpty()) {
      if (fromResolver.startsWith("/")) return fromResolver;
      String mapped = mapHttpsDeepLinkToAppPath(Uri.parse(fromResolver));
      if (mapped != null && !mapped.isEmpty()) return mapped;
    }

    String url = firstNonEmpty(
        extras.getString("url"),
        extras.getString("link_url"),
        extras.getString("link_url_absolute"));
    if (url != null && url.startsWith("/")) {
      return url;
    }
    String fromUrl = mapHttpsDeepLinkToAppPath(url != null ? Uri.parse(url) : null);
    if (fromUrl != null && !fromUrl.isEmpty()) {
      return fromUrl;
    }

    String type = firstNonEmpty(extras.getString("type"));
    String callId = firstNonEmpty(extras.getString("callId"), extras.getString("sessionId"), extras.getString("session_id"));
    String roomId = firstNonEmpty(extras.getString("roomId"), extras.getString("room_id"));
    if ("missed_call".equals(type) && callId != null) {
      if (roomId != null) {
        return "/community-messenger/rooms/"
            + Uri.encode(roomId)
            + "?focus=call-history&callId="
            + Uri.encode(callId);
      }
      return "/community-messenger/calls/logs?callId=" + Uri.encode(callId);
    }
    if ("incoming_call".equals(type) && callId != null) {
      return "/community-messenger/calls/" + Uri.encode(callId) + "?action=accept";
    }

    if ("chat_message".equals(type) && roomId != null) {
      return "/community-messenger/rooms/" + Uri.encode(roomId);
    }
    if ("trade_message".equals(type) && roomId != null) {
      return "/chats/" + Uri.encode(roomId);
    }

    String orderId = firstNonEmpty(extras.getString("orderId"), extras.getString("order_id"));
    if ("delivery_order".equals(type) && orderId != null) {
      return "/orders/store/" + Uri.encode(orderId);
    }

    String postId = firstNonEmpty(extras.getString("postId"), extras.getString("post_id"));
    if ("community_comment".equals(type) && postId != null) {
      return "/philife/posts/" + Uri.encode(postId);
    }

    if (roomId != null && !roomId.isEmpty()) {
      return "/community-messenger/rooms/" + Uri.encode(roomId);
    }

    if (callId != null && !callId.isEmpty()) {
      String action = firstNonEmpty(extras.getString("action"));
      String path = "/community-messenger/calls/" + Uri.encode(callId);
      if (action != null) {
        path += "?action=" + Uri.encode(action);
      }
      return path;
    }
    return null;
  }

  private boolean isDuplicateCallAcceptRoute(String callId) {
    if (callId == null || callId.trim().isEmpty()) return false;
    String sid = callId.trim();
    SharedPreferences prefs = getSharedPreferences(ROUTE_PREFS, MODE_PRIVATE);
    String lastId = prefs.getString(LAST_ACCEPT_CALL_ID_KEY, null);
    long lastAt = prefs.getLong(LAST_ACCEPT_CALL_AT_KEY, 0L);
    long now = System.currentTimeMillis();
    if (sid.equals(lastId) && now - lastAt < ACCEPT_ROUTE_DEDUP_MS) {
      return true;
    }
    prefs.edit().putString(LAST_ACCEPT_CALL_ID_KEY, sid).putLong(LAST_ACCEPT_CALL_AT_KEY, now).apply();
    return false;
  }

  private boolean isDuplicateRouteNotification(String notificationId) {
    if (notificationId == null || notificationId.trim().isEmpty()) return false;
    SharedPreferences prefs = getSharedPreferences(ROUTE_PREFS, MODE_PRIVATE);
    String lastId = prefs.getString("last_notification_id", null);
    long lastAt = prefs.getLong("last_notification_at", 0L);
    long now = System.currentTimeMillis();
    if (notificationId.equals(lastId) && now - lastAt < 60_000L) {
      return true;
    }
    prefs.edit().putString("last_notification_id", notificationId).putLong("last_notification_at", now).apply();
    return false;
  }

  private static String firstNonEmpty(String... values) {
    if (values == null) return null;
    for (String value : values) {
      if (value != null && !value.trim().isEmpty()) {
        return value.trim();
      }
    }
    return null;
  }

  private static String mapHttpsDeepLinkToAppPath(Uri data) {
    if (data == null) return null;
    String scheme = data.getScheme();
    if (scheme == null || (!"https".equals(scheme) && !"http".equals(scheme))) {
      return null;
    }
    String path = data.getPath();
    if (path == null || path.isEmpty() || "/".equals(path)) {
      return null;
    }
    if (!path.startsWith("/")) {
      path = "/" + path;
    }
    return appendEncodedQuery(path, data.getEncodedQuery());
  }

  private static String appendEncodedQuery(String path, String encodedQuery) {
    if (encodedQuery == null || encodedQuery.isEmpty()) return path;
    return path + "?" + encodedQuery;
  }

  private void persistPendingRoute(String appPath, String notificationId) {
    getSharedPreferences(ROUTE_PREFS, MODE_PRIVATE)
        .edit()
        .putString(PENDING_PATH_KEY, appPath)
        .putString(PENDING_NOTIFICATION_ID_KEY, notificationId != null ? notificationId : "")
        .putLong(PENDING_AT_KEY, System.currentTimeMillis())
        .apply();
  }

  private void restorePendingRouteFromPrefsIfNeeded() {
    if (routeInjectedForCurrentPending) return;
    if (pendingAppPath != null && !pendingAppPath.isEmpty()) return;
    SharedPreferences prefs = getSharedPreferences(ROUTE_PREFS, MODE_PRIVATE);
    long at = prefs.getLong(PENDING_AT_KEY, 0L);
    if (at <= 0L || System.currentTimeMillis() - at > PENDING_ROUTE_TTL_MS) {
      clearPersistedPendingPushRoute(this);
      return;
    }
    String path = prefs.getString(PENDING_PATH_KEY, null);
    if (path == null || path.trim().isEmpty()) return;
    // LINK-02: a route persisted by an older build is re-validated before replay.
    if (DibayAppRouteGuard.safeAppPath(path) == null) {
      clearPersistedPendingPushRoute(this);
      return;
    }
    if (suppressNativeOwnedCallRouteReplayIfNeeded(path.trim(), "restore_pending_push_route")) return;
    pendingAppPath = path.trim();
    String notificationId = prefs.getString(PENDING_NOTIFICATION_ID_KEY, null);
    pendingNotificationId = notificationId != null && !notificationId.isEmpty() ? notificationId : null;
  }

  private void queueNavigateWebViewToAppPath(String appPath, String notificationId) {
    if (appPath == null || appPath.isEmpty()) return;
    // LINK-02: every intent-sourced path (push extras, dibay://, https App Link) passes here.
    if (DibayAppRouteGuard.safeAppPath(appPath) == null) {
      Log.w(ROUTE_LOG_TAG, "[push-route] unsafe_path_rejected");
      return;
    }
    if (suppressNativeOwnedCallRouteReplayIfNeeded(appPath, "queue_navigate_webview")) return;
    if (CallV4Lane.shouldSuppressV3CallReplay(this, appPath)) {
      Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] v3_route_nav_suppressed path=" + appPath);
      hideCallRouteLoadingOverlay();
      return;
    }
    routeInjectedForCurrentPending = false;
    pendingAppPath = appPath;
    pendingNotificationId = notificationId;
    persistPendingRoute(appPath, notificationId);
    if (CallV4Lane.isV4CalleeAcceptCallRoute(appPath)) {
      String callId = extractCallSessionIdFromAppPath(appPath);
      if (callId != null && !callId.isEmpty()) {
        beginV4AcceptDirectAttach(callId);
      }
    } else if (isCalleeAcceptCallRoute(appPath) || isCallPreviewRoute(appPath)) {
      showCallRouteLoadingOverlay();
    }
    Log.i(ROUTE_LOG_TAG, "[push-route] pending_route_saved path=" + appPath);
    flushPendingAppPathIfAny();
  }

  private static boolean isCallPreviewRoute(String appPath) {
    return appPath != null && appPath.contains("incomingPreview=1");
  }

  private void ensureCallRouteLoadingOverlay() {
    if (callRouteLoadingOverlay != null) return;
    ViewGroup decor = (ViewGroup) getWindow().getDecorView();
    callRouteLoadingOverlay =
        LayoutInflater.from(this).inflate(R.layout.dibay_call_route_loading_overlay, decor, false);
    decor.addView(callRouteLoadingOverlay);
  }

  private void showCallRouteLoadingOverlay() {
    mainHandler.post(
        () -> {
          ensureCallRouteLoadingOverlay();
          if (callRouteLoadingOverlay != null) {
            callRouteLoadingOverlay.setVisibility(View.VISIBLE);
            callRouteLoadingVisible = true;
          }
        });
  }

  private void hideCallRouteLoadingOverlay() {
    mainHandler.post(
        () -> {
          if (callRouteLoadingOverlay != null) {
            callRouteLoadingOverlay.setVisibility(View.GONE);
          }
          callRouteLoadingVisible = false;
        });
  }

  private void noteV4AcceptDirectAttachFromIntent(Intent intent) {
    if (intent == null) return;
    Uri data = intent.getData();
    if (data == null || !"dibay".equals(data.getScheme()) || !"call-v4".equals(data.getHost())) return;
    if (!"accept".equals(data.getQueryParameter("action"))) return;
    if (CallV4IntentHelper.isLockNativeAcceptSource(data.getQueryParameter("source"))
        || intent.getBooleanExtra(CallV4IntentHelper.EXTRA_V4_LOCK_BACKGROUND_HYDRATION, false)) {
      v4LockBackgroundHydration = true;
    }
    java.util.List<String> segments = data.getPathSegments();
    if (segments.isEmpty()) return;
    String callId = segments.get(0);
    if (callId == null || callId.trim().isEmpty()) return;
    if (suppressNativeOwnedCallRouteReplayByCallIdIfNeeded(callId.trim(), null, "v4_accept_intent_direct_attach")) {
      return;
    }
    beginV4AcceptDirectAttach(callId.trim());
  }

  private void beginV4AcceptDirectAttach(String callId) {
    if (callId == null || callId.trim().isEmpty()) return;
    if (suppressNativeOwnedCallRouteReplayByCallIdIfNeeded(callId.trim(), null, "v4_accept_direct_attach")) {
      return;
    }
    if (v4LockBackgroundHydration) {
      beginV4AcceptColdLegacyAttach(callId.trim());
      return;
    }
    if (IncomingCallActivity.isConnectingHandoffActive(callId)) {
      beginV4AcceptWarmHandoffAttach(callId.trim());
    } else {
      beginV4AcceptColdLegacyAttach(callId.trim());
    }
  }

  /** Pre-66d9e12b cold path — single MainActivity surface + loading overlay (no alpha hide / handoff). */
  private void beginV4AcceptColdLegacyAttach(String callId) {
    if (suppressNativeOwnedCallRouteReplayByCallIdIfNeeded(callId, null, "v4_accept_cold_legacy_attach")) {
      return;
    }
    String acceptPath = buildV4AcceptHandoffPath(callId);
    if (acceptPath != null) {
      routeInjectedForCurrentPending = false;
      pendingAppPath = acceptPath;
      persistPendingRoute(acceptPath, null);
    }
    if (v4LockBackgroundHydration) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] main_activity_call_v4_lock_hydration_start callId=" + callId);
    } else {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] main_activity_calls_v4_cold_legacy_start callId=" + callId);
      // Backward-compatible marker kept for import-guard contract; cold path no longer uses warm handoff.
      Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] main_activity_calls_v4_direct_start callId=" + callId);
    }
    if (!v4LockBackgroundHydration) {
      showCallRouteLoadingOverlay();
    }
    flushPendingAppPathIfAny();
  }

  /** Warm only — hide WebView until web_call_screen_ready, then hand off from Connecting surface. */
  private void beginV4AcceptWarmHandoffAttach(String callId) {
    if (suppressNativeOwnedCallRouteReplayByCallIdIfNeeded(callId, null, "v4_accept_warm_handoff_attach")) {
      return;
    }
    if (!callId.equals(v4AcceptDirectCallId)) {
      v4AcceptDirectCallId = callId;
      v4AcceptScreenReadyReceived = false;
      v4AcceptHandoffFallbackUsed = false;
      Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] main_activity_calls_v4_warm_handoff_start callId=" + callId);
    }
    hideWebViewForV4AcceptHandoff();
    scheduleV4AcceptScreenReadyWatchdog(callId);
    flushPendingAppPathIfAny();
  }

  private void scheduleV4AcceptScreenReadyWatchdog(String callId) {
    cancelV4AcceptScreenReadyWatchdog();
    if (callId == null || callId.trim().isEmpty()) return;
    if (v4AcceptDirectCallId == null || !callId.equals(v4AcceptDirectCallId)) return;
    final String sid = callId.trim();
    v4AcceptScreenReadyWatchdogRunnable = () -> onV4AcceptScreenReadyWatchdog(sid);
    mainHandler.postDelayed(v4AcceptScreenReadyWatchdogRunnable, V4_ACCEPT_SCREEN_READY_WATCHDOG_MS);
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] accept_handoff_watchdog_start callId=" + sid);
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] accept_screen_ready_watchdog_scheduled callId=" + sid);
  }

  private void cancelV4AcceptScreenReadyWatchdog() {
    if (v4AcceptScreenReadyWatchdogRunnable != null) {
      mainHandler.removeCallbacks(v4AcceptScreenReadyWatchdogRunnable);
      v4AcceptScreenReadyWatchdogRunnable = null;
    }
  }

  private String buildV4AcceptHandoffPath(String callId) {
    if (callId == null || callId.trim().isEmpty()) return null;
    if (pendingAppPath != null && CallV4Lane.isV4CalleeAcceptCallRoute(pendingAppPath)) {
      String pendingCallId = extractCallSessionIdFromAppPath(pendingAppPath);
      if (pendingCallId != null && pendingCallId.equals(callId.trim())) {
        return pendingAppPath;
      }
    }
    if (v4LockBackgroundHydration) {
      return CallV4IntentHelper.buildV4AcceptAppPath(callId.trim(), "native_lock_accept");
    }
    return CallV4IntentHelper.buildV4AcceptAppPath(callId.trim(), "native_accept");
  }

  private void logMainActivityCallV4RouteOpened(String appPath, String delivery) {
    if (!CallV4Lane.isV4CalleeAcceptCallRoute(appPath)) return;
    String callId = extractCallSessionIdFromAppPath(appPath);
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] main_activity_call_v4_route_opened callId="
            + (callId != null ? callId : "unknown")
            + " path="
            + appPath
            + " delivery="
            + delivery
            + " lockHydration="
            + v4LockBackgroundHydration);
  }

  private void onV4AcceptScreenReadyWatchdog(String callId) {
    v4AcceptScreenReadyWatchdogRunnable = null;
    if (v4AcceptScreenReadyReceived) return;
    if (v4AcceptDirectCallId == null || !v4AcceptDirectCallId.equals(callId)) return;
    String activeCallId = DibayActiveCallSessionManager.getActiveCallId();
    if (activeCallId == null || activeCallId.isEmpty() || !activeCallId.equals(callId)) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_screen_ready_watchdog_skip callId="
              + callId
              + " reason=active_call_mismatch");
      failV4AcceptHandoffNoScreenReady(callId);
      return;
    }
    if (!v4AcceptHandoffFallbackUsed) {
      String acceptPath = buildV4AcceptHandoffPath(callId);
      Bridge bridge = getBridge();
      WebView webView = bridge != null ? bridge.getWebView() : null;
      if (acceptPath != null && webView != null && loadCallRouteDirectly(webView, acceptPath, "watchdog_fallback")) {
        v4AcceptHandoffFallbackUsed = true;
        routeInjectedForCurrentPending = true;
        pendingAppPath = null;
        pendingNotificationId = null;
        clearPersistedPendingPushRoute(this);
        hideCallRouteLoadingOverlay();
        Log.i(
            CallV4Lane.TAG,
            "[DIBAY_CALL_V4] accept_route_fallback_direct_load callId=" + callId);
        Log.i(
            CallV4Lane.TAG,
            "[DIBAY_CALL_V4] accept_handoff_fallback_direct_load callId=" + callId);
        mainHandler.postDelayed(
            () -> {
              if (!v4AcceptScreenReadyReceived && callId.equals(v4AcceptDirectCallId)) {
                failV4AcceptHandoffNoScreenReady(callId);
              }
            },
            V4_ACCEPT_SCREEN_READY_FALLBACK_VERIFY_MS);
        return;
      }
      Log.w(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_handoff_fallback_direct_load_failed callId=" + callId);
    }
    failV4AcceptHandoffNoScreenReady(callId);
  }

  private void failV4AcceptHandoffNoScreenReady(String callId) {
    if (!IncomingCallActivity.isConnectingHandoffActive(callId)) {
      hideCallRouteLoadingOverlay();
      return;
    }
    cancelV4AcceptScreenReadyWatchdog();
    Log.e(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] accept_handoff_failed_no_screen_ready callId=" + callId);
    Log.i(
        CallV4Lane.TAG,
        "[DIBAY_CALL_V4] accept_handoff_connecting_surface_retained callId="
            + callId
            + " reason=awaiting_screen_ready");
    restoreAcceptCallRouteIfNeeded();
  }

  private void hideWebViewForV4AcceptHandoff() {
    final String callId = v4AcceptDirectCallId;
    mainHandler.post(
        () -> {
          Bridge bridge = getBridge();
          if (bridge == null) return;
          WebView webView = bridge.getWebView();
          if (webView == null) return;
          if (v4AcceptWebViewAlphaBackup == null) {
            v4AcceptWebViewAlphaBackup = webView.getAlpha();
          }
          webView.setAlpha(0f);
          Log.i(
              CallV4Lane.TAG,
              "[DIBAY_CALL_V4] hideWebViewForV4AcceptHandoff callId="
                  + (callId != null ? callId : "unknown"));
        });
  }

  private void processWebCallScreenReady(android.content.Context context, String callId, String phase) {
    if (callId == null || callId.trim().isEmpty()) return;
    String sid = callId.trim();
    if (!IncomingCallActivity.isConnectingHandoffActive(sid)) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] web_call_screen_ready_cold_legacy callId=" + sid + " phase=" + phase);
      hideCallRouteLoadingOverlay();
      return;
    }
    v4AcceptScreenReadyReceived = true;
    boolean watchdogWasActive = v4AcceptScreenReadyWatchdogRunnable != null;
    cancelV4AcceptScreenReadyWatchdog();
    if (watchdogWasActive) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_handoff_watchdog_cancelled_ready callId=" + sid);
    }
    if ("connecting".equals(phase) && !isWebViewOnCallV4Route(sid)) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_handoff_deferred callId=" + sid + " reason=route_not_ready");
      restoreAcceptCallRouteIfNeeded();
      return;
    }
    if (activeInstance != this || !v4AcceptScreenReadyReceived) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_handoff_deferred callId=" + sid + " reason=handoff_preconditions");
      return;
    }
    if (v4AcceptDirectCallId == null || !sid.equals(v4AcceptDirectCallId)) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_handoff_deferred callId=" + sid + " reason=call_id_mismatch");
      return;
    }
    restoreWebViewAfterV4AcceptHandoff();
    if (IncomingCallConnectingSurface.handoffToWeb(context, sid, phase)) {
      clearV4AcceptHandoffStateAfterSurfaceFinish();
    } else {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_handoff_handoff_deferred callId="
              + sid
              + " reason=connecting_handoff_gate");
    }
  }

  private void flushPendingWebCallScreenReady() {
    if (PENDING_WEB_CALL_SCREEN_READY.isEmpty()) return;
    long now = System.currentTimeMillis();
    java.util.Iterator<java.util.Map.Entry<String, PendingWebCallScreenReady>> iterator =
        PENDING_WEB_CALL_SCREEN_READY.entrySet().iterator();
    while (iterator.hasNext()) {
      java.util.Map.Entry<String, PendingWebCallScreenReady> entry = iterator.next();
      PendingWebCallScreenReady pending = entry.getValue();
      if (pending == null || now - pending.tsMs > PENDING_ROUTE_TTL_MS) {
        iterator.remove();
        Log.w(
            CallV4Lane.TAG,
            "[DIBAY_CALL_V4] web_call_screen_ready_pending_expired callId=" + entry.getKey());
        continue;
      }
      String callId = entry.getKey();
      String phase = pending.phase;
      iterator.remove();
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] web_call_screen_ready_pending_flush callId=" + callId);
      processWebCallScreenReady(getApplicationContext(), callId, phase);
    }
  }

  String resolveConnectingHandoffBlockReason(String callId) {
    if (callId == null || callId.trim().isEmpty()) return "empty_call_id";
    if (activeInstance != this) return "no_main_activity";
    if (!v4AcceptScreenReadyReceived) return "screen_not_ready";
    if (v4AcceptDirectCallId == null || !callId.equals(v4AcceptDirectCallId)) return "call_id_mismatch";
    if (v4AcceptWebViewAlphaBackup != null) return "webview_alpha_not_restored";
    return null;
  }

  private void clearV4AcceptHandoffStateAfterSurfaceFinish() {
    cancelV4AcceptScreenReadyWatchdog();
    v4AcceptDirectCallId = null;
    v4AcceptScreenReadyReceived = false;
    v4AcceptHandoffFallbackUsed = false;
    v4LockBackgroundHydration = false;
    hideCallRouteLoadingOverlay();
  }

  private void restoreAcceptCallRouteIfNeeded() {
    if (!CallV4Lane.isTelegramLaneEnabled(this)) return;
    String callId = v4AcceptDirectCallId;
    String acceptPath = null;
    if (pendingAppPath != null && CallV4Lane.isV4CalleeAcceptCallRoute(pendingAppPath)) {
      acceptPath = pendingAppPath;
      if (callId == null || callId.isEmpty()) {
        callId = extractCallSessionIdFromAppPath(pendingAppPath);
      }
    } else if (callId != null && !callId.isEmpty()) {
      acceptPath =
          "/community-messenger/calls-v4/"
              + callId
              + "?action=accept&source=native_accept";
    }
    if (callId == null || callId.isEmpty() || acceptPath == null) return;
    if (isWebViewOnCallV4Route(callId)) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_route_restore_done callId=" + callId + " mode=already_on_route");
      scheduleV4AcceptScreenReadyWatchdog(callId);
      return;
    }
    Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] accept_route_restore_start callId=" + callId);
    boolean restored = navigateWebViewToAppPathNow(acceptPath, null);
    if (restored) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_route_restore_done callId=" + callId + " mode=event_delivered");
    }
    if (!restored) {
      Log.w(CallV4Lane.TAG, "[DIBAY_CALL_V4] accept_route_restore_failed callId=" + callId);
    }
  }

  private boolean isWebViewOnCallV4Route(String callId) {
    if (callId == null || callId.trim().isEmpty()) return false;
    Bridge bridge = getBridge();
    if (bridge == null) return false;
    WebView webView = bridge.getWebView();
    if (webView == null) return false;
    String url = webView.getUrl();
    if (url == null || url.trim().isEmpty()) return false;
    return url.contains("/calls-v4/" + callId.trim());
  }

  private void restoreWebViewAfterV4AcceptHandoff() {
    Bridge bridge = getBridge();
    if (bridge == null) return;
    WebView webView = bridge.getWebView();
    if (webView == null) return;
    float alpha = v4AcceptWebViewAlphaBackup != null ? v4AcceptWebViewAlphaBackup : 1f;
    webView.setAlpha(alpha);
    v4AcceptWebViewAlphaBackup = null;
    Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] restoreWebViewAfterV4AcceptHandoff alpha=" + alpha);
  }

  private void flushPendingAppPathIfAny() {
    if (routeInjectedForCurrentPending) return;
    restorePendingRouteFromPrefsIfNeeded();
    if (pendingAppPath == null || pendingAppPath.isEmpty()) return;
    if (suppressNativeOwnedCallRouteReplayIfNeeded(pendingAppPath, "flush_pending_app_path")) return;
    if (CallV4Lane.shouldSuppressV3CallReplay(getApplicationContext(), pendingAppPath)) {
      Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] v3_pending_flush_suppressed path=" + pendingAppPath);
      pendingAppPath = null;
      pendingNotificationId = null;
      hideCallRouteLoadingOverlay();
      getSharedPreferences(CALL_ROUTE_PREFS, android.content.Context.MODE_PRIVATE)
          .edit()
          .remove(PENDING_PATH_KEY)
          .remove(PENDING_AT_KEY)
          .remove(PENDING_CALL_ID_KEY)
          .remove(PENDING_ROOM_ID_KEY)
          .remove(PENDING_MEDIA_TYPE_KEY)
          .remove(PENDING_CALLER_NAME_KEY)
          .remove(PENDING_EXPIRES_AT_KEY)
          .apply();
      clearPersistedPendingPushRoute(this);
      return;
    }
    final String appPath = pendingAppPath;
    final String notificationId = pendingNotificationId;
    final int[] retryDelays =
        isCalleeAcceptCallRoute(appPath)
            || isCalleeRejectCallRoute(appPath)
            || CallV4Lane.isV4CalleeAcceptCallRoute(appPath)
            || CallV4Lane.isV4CalleeRejectCallRoute(appPath)
            ? ACCEPT_ROUTE_RETRY_DELAYS_MS
            : PENDING_ROUTE_RETRY_DELAYS_MS;
    // 범위 밖 E2 (2026-11-18 감사): 통화 아닌 경로는 마지막 flush 의 재시도 묶음 하나만 살리고, 재시도 직전에
    // 「지금 대기 경로 == 넣으려는 경로」를 확인한다. 이전에는 호출처 6곳이 부를 때마다 즉시+5회 묶음이 쌓여
    // 한 번 켤 때 약 20번 넣었고, ACK 뒤 consumer_ready 가 표식을 되돌리면 옛 묶음이 다시 넣었다.
    // 통화 경로는 아래 그대로(통화 변경 규정 · 동작 무변경).
    final boolean callPath = isCallPathForPendingFlush(appPath);
    mainHandler.post(
        () -> {
          // 차례 증가·비교는 메인 스레드에서만(호출처 중 플러그인 스레드가 있을 수 있음).
          final int flushGeneration = callPath ? 0 : ++nonCallPendingFlushGeneration;
          if (routeInjectedForCurrentPending) return;
          if (!callPath && !isCurrentNonCallPendingFlush(flushGeneration, appPath)) return;
          if (navigateWebViewToAppPathNow(appPath, notificationId)) {
            return;
          }
          for (int delayMs : retryDelays) {
            mainHandler.postDelayed(
                () -> {
                  if (routeInjectedForCurrentPending) return;
                  if (!callPath && !isCurrentNonCallPendingFlush(flushGeneration, appPath)) return;
                  navigateWebViewToAppPathNow(appPath, notificationId);
                },
                delayMs);
          }
        });
  }

  /** E2: `navigateWebViewToAppPathNow` 의 통화 경로 판정과 같은 조건 — 이 경로는 재시도 정리 대상이 아니다. */
  static boolean isCallPathForPendingFlush(String appPath) {
    return appPath != null
        && (appPath.startsWith("/community-messenger/calls/") || CallV4Lane.isV4CallPath(appPath));
  }

  /** E2: 마지막 flush 의 묶음이고 넣으려는 경로가 아직 대기 경로일 때만 넣는다(메인 스레드에서만 호출). */
  private boolean isCurrentNonCallPendingFlush(int flushGeneration, String appPath) {
    return flushGeneration == nonCallPendingFlushGeneration && appPath.equals(pendingAppPath);
  }

  private static boolean isCalleeAcceptCallRoute(String appPath) {
    return appPath != null
        && appPath.startsWith("/community-messenger/calls/")
        && !appPath.startsWith("/community-messenger/calls-v4/")
        && appPath.contains("action=accept");
  }

  private static boolean isCalleeRejectCallRoute(String appPath) {
    return appPath != null
        && appPath.startsWith("/community-messenger/calls/")
        && !appPath.startsWith("/community-messenger/calls-v4/")
        && appPath.contains("action=reject");
  }

  private static String extractCallSessionIdFromAppPath(String appPath) {
    if (appPath == null || appPath.isEmpty()) return null;
    java.util.regex.Matcher matcher =
        java.util.regex.Pattern.compile("^/community-messenger/calls(?:-v4)?/([^/?#]+)").matcher(appPath);
    if (!matcher.find()) return null;
    try {
      String raw = matcher.group(1);
      return raw != null ? java.net.URLDecoder.decode(raw.trim(), "UTF-8") : null;
    } catch (Exception error) {
      return matcher.group(1);
    }
  }

  private boolean isWebViewOnAppOrigin(WebView webView) {
    if (webView == null) return false;
    String currentUrl = webView.getUrl();
    if (currentUrl == null || currentUrl.trim().isEmpty()) return false;
    if (currentUrl.startsWith("about:")) return false;
    try {
      Uri current = Uri.parse(currentUrl);
      String host = current.getHost();
      if (host == null || host.isEmpty()) return false;
      String origin = DibayServerOrigin.resolve(this);
      if (origin == null || origin.isEmpty()) return true;
      Uri originUri = Uri.parse(origin);
      String originHost = originUri.getHost();
      return originHost != null && originHost.equalsIgnoreCase(host);
    } catch (Exception error) {
      return false;
    }
  }

  private boolean injectWebViewRouteViaJs(WebView webView, String appPath, String notificationId) {
    if (webView == null || appPath == null || appPath.isEmpty()) return false;
    if (suppressNativeOwnedCallRouteReplayIfNeeded(appPath, "inject_webview_route_js")) return false;
    final String jsPath = appPath.replace("\\", "\\\\").replace("'", "\\'");
    final String jsNotificationId =
        notificationId != null
            ? notificationId.replace("\\", "\\\\").replace("'", "\\'")
            : "";
    final String acceptSessionId = extractCallSessionIdFromAppPath(appPath);
    final boolean callRoute =
        CallV4Lane.isV4CallPath(appPath)
            || (appPath.startsWith("/community-messenger/calls/")
                && !CallV4Lane.isV4CallPath(appPath));
    if (callRoute && !CallV4Lane.shouldSuppressV3CallReplay(this, appPath)) {
      persistCallPendingRoute(appPath);
    }
    final String js =
        "(function(){window.dispatchEvent(new CustomEvent('"
            + (callRoute ? "dibay:call-route" : "dibay:push-route")
            + "',{detail:{path:'"
            + jsPath
            + "',notificationId:'"
            + jsNotificationId
            + "'}}));})();";
    webView.post(() -> webView.evaluateJavascript(js, null));
    Log.i("DIBAY_NOTIFY", "[notify-open] deeplink_consumed path=" + appPath);
    Log.i(ROUTE_LOG_TAG, "[push-route] pending_route_consumed path=" + appPath);
    if (callRoute) {
      DibayCallPushLog.info("pending_route_consumed", acceptSessionId, "path=" + appPath);
    }
    Log.i(ROUTE_LOG_TAG, "[push-route] webview_route_delivered path=" + appPath);

    // Call routes: existing direct-load / screen-ready ownership — mark injected.
    // Chat / non-call: delivery ≠ consumption — keep pending until SPA ACK.
    if (callRoute) {
      routeInjectedForCurrentPending = true;
      pendingAppPath = null;
      pendingNotificationId = null;
      hideCallRouteLoadingOverlay();
      if (CallV4Lane.isV4CalleeAcceptCallRoute(appPath)) {
        logMainActivityCallV4RouteOpened(appPath, "inject_js_event");
        Log.i(
            CallV4Lane.TAG,
            "[DIBAY_CALL_V4] main_activity_v4_accept_delivery_consumed_once callId="
                + (acceptSessionId != null ? acceptSessionId : "unknown")
                + " delivery=inject_js_event");
      }
      return true;
    }

    Log.i(ROUTE_LOG_TAG, "[push-route] webview_route_delivered_awaiting_ack path=" + appPath);
    // Keep pendingAppPath + SharedPreferences; allow flush retries / consumer_ready replay.
    return false;
  }

  private boolean navigateWebViewToAppPathNow(String appPath, String notificationId) {
    if (routeInjectedForCurrentPending) return true;
    if (appPath == null || appPath.isEmpty()) return false;
    if (suppressNativeOwnedCallRouteReplayIfNeeded(appPath, "navigate_webview_now")) return false;
    Bridge bridge = getBridge();
    if (bridge == null) return false;
    WebView webView = bridge.getWebView();
    if (webView == null) return false;
    final boolean acceptRoute = isCalleeAcceptCallRoute(appPath) || CallV4Lane.isV4CalleeAcceptCallRoute(appPath);
    final boolean rejectRoute = isCalleeRejectCallRoute(appPath) || CallV4Lane.isV4CalleeRejectCallRoute(appPath);
    final boolean callRoute =
        appPath.startsWith("/community-messenger/calls/")
            || CallV4Lane.isV4CallPath(appPath);
    final boolean webReady = isWebViewOnAppOrigin(webView);
    if (CallV4Lane.isTelegramLaneEnabled(this) && CallV4Lane.shouldSuppressV3CallReplay(this, appPath)) {
      Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] v3_route_nav_blocked path=" + appPath);
      return false;
    }
    final boolean v4AcceptHandoff =
        v4AcceptDirectCallId != null
            && !v4AcceptDirectCallId.isEmpty()
            && CallV4Lane.isV4CalleeAcceptCallRoute(appPath);
    if ((acceptRoute || rejectRoute) && webReady) {
      if (rejectRoute) {
        Log.i(ROUTE_LOG_TAG, "[call-route] call_route_reject_inject_preferred path=" + appPath);
      } else {
        Log.i(ROUTE_LOG_TAG, "[call-route] call_route_inject_preferred path=" + appPath);
      }
      if (v4AcceptHandoff && acceptRoute) {
        Log.i(
            CallV4Lane.TAG,
            "[DIBAY_CALL_V4] accept_route_inject_primary callId="
                + v4AcceptDirectCallId
                + " path="
                + appPath);
        Log.i(
            CallV4Lane.TAG,
            "[DIBAY_CALL_V4] main_activity_v4_accept_delivery_warm_inject callId="
                + v4AcceptDirectCallId
                + " path="
                + appPath);
      }
      injectWebViewRouteViaJs(webView, appPath, notificationId);
      if (v4AcceptHandoff && acceptRoute) {
        Log.i(
            CallV4Lane.TAG,
            "[DIBAY_CALL_V4] accept_route_event_delivered callId=" + v4AcceptDirectCallId);
      }
      if (acceptRoute && CallV4Lane.isV4CalleeAcceptCallRoute(appPath)) {
        logMainActivityCallV4RouteOpened(appPath, "inject_js");
      }
      clearPersistedPendingPushRoute(this);
      return true;
    }
    if (v4AcceptHandoff && acceptRoute && !webReady) {
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_route_direct_load_attempt callId="
              + v4AcceptDirectCallId
              + " reason=webview_not_on_app_origin");
      if (callRoute && loadCallRouteDirectly(webView, appPath, "direct_load_handoff_cold")) {
        routeInjectedForCurrentPending = true;
        pendingAppPath = null;
        pendingNotificationId = null;
        clearPersistedPendingPushRoute(this);
        if (!v4LockBackgroundHydration) {
          hideCallRouteLoadingOverlay();
        }
        return true;
      }
      Log.i(
          CallV4Lane.TAG,
          "[DIBAY_CALL_V4] accept_route_inject_primary_deferred callId="
              + v4AcceptDirectCallId
              + " reason=webview_not_on_app_origin");
      return false;
    }
    if (callRoute && loadCallRouteDirectly(webView, appPath, "direct_load")) {
      routeInjectedForCurrentPending = true;
      pendingAppPath = null;
      pendingNotificationId = null;
      clearPersistedPendingPushRoute(this);
      hideCallRouteLoadingOverlay();
      Log.i(ROUTE_LOG_TAG, "[push-route] webview_call_route_loaded path=" + appPath);
      return true;
    }
    return injectWebViewRouteViaJs(webView, appPath, notificationId);
  }

  private boolean loadCallRouteDirectly(WebView webView, String appPath) {
    return loadCallRouteDirectly(webView, appPath, "direct_load");
  }

  private boolean loadCallRouteDirectly(WebView webView, String appPath, String delivery) {
    if (appPath == null || appPath.isEmpty()) return false;
    if (suppressNativeOwnedCallRouteReplayIfNeeded(appPath, "load_call_route_directly")) return false;
    String target = null;
    String currentUrl = webView.getUrl();
    if (currentUrl != null && !currentUrl.trim().isEmpty()) {
      try {
        Uri current = Uri.parse(currentUrl);
        String scheme = current.getScheme();
        String authority = current.getAuthority();
        if (scheme != null && authority != null) {
          target = scheme + "://" + authority + appPath;
        }
      } catch (Exception error) {
        Log.w(ROUTE_LOG_TAG, "[push-route] webview_call_route_parse_failed " + error.getMessage());
      }
    }
    if (target == null) {
      String origin = DibayServerOrigin.resolve(this);
      if (origin != null && !origin.isEmpty()) {
        target = origin + appPath;
        Log.i(ROUTE_LOG_TAG, "[push-route] webview_call_route_origin_fallback path=" + appPath);
      }
    }
    if (target == null) return false;
    final String loadTarget = target;
    if (isCalleeAcceptCallRoute(appPath) || CallV4Lane.isV4CalleeAcceptCallRoute(appPath)) {
      Log.i(ROUTE_LOG_TAG, "[push-route] call_route_accept_direct_load");
      if (CallV4Lane.isV4CalleeAcceptCallRoute(appPath)) {
        logMainActivityCallV4RouteOpened(appPath, delivery);
      }
    }
    webView.post(() -> webView.loadUrl(loadTarget));
    return true;
  }

  private static String mapDibayDeepLinkToAppPath(android.content.Context context, Uri data) {
    String host = data.getHost();
    if (host == null) return null;
    java.util.List<String> segments = data.getPathSegments();
    switch (host) {
      case "chat":
        if (!segments.isEmpty()) {
          String path = "/community-messenger/rooms/" + android.net.Uri.encode(segments.get(0));
          return appendEncodedQuery(path, data.getEncodedQuery());
        }
        return null;
      case "trade":
        if (segments.size() >= 2 && "chat".equals(segments.get(0))) {
          return "/chats/" + android.net.Uri.encode(segments.get(1));
        }
        return null;
      case "orders":
        if (!segments.isEmpty()) {
          return "/orders/store/" + android.net.Uri.encode(segments.get(0));
        }
        return null;
      case "community":
        if (segments.size() >= 2 && "post".equals(segments.get(0))) {
          return "/philife/posts/" + android.net.Uri.encode(segments.get(1));
        }
        return null;
      case "call":
        if (!segments.isEmpty()) {
          if (context != null && CallV4Lane.isTelegramLaneEnabled(context)) {
            Log.i(CallV4Lane.TAG, "[DIBAY_CALL_V4] v3_deep_link_suppressed host=call");
            return null;
          }
          String path = "/community-messenger/calls/" + android.net.Uri.encode(segments.get(0));
          return appendEncodedQuery(path, data.getEncodedQuery());
        }
        return null;
      case "call-v4":
        if (!segments.isEmpty()) {
          String path = "/community-messenger/calls-v4/" + android.net.Uri.encode(segments.get(0));
          return appendEncodedQuery(path, data.getEncodedQuery());
        }
        return null;
      default:
        return null;
    }
  }

  /**
   * R15 ZERO — delete legacy cold-start package dirs under filesDir once.
   * Paths: dibay-intro-13, dibay-intro, dibay-startup-envelope, dibay-system-start, opening-pack.
   */
  private void purgeObsoleteIntroSystemStartLocalStateOnce() {
    SharedPreferences prefs = getSharedPreferences(R15_PURGE_PREFS, MODE_PRIVATE);
    if (prefs.getBoolean(R15_INTRO_ZERO_PURGED_V1, false)) {
      return;
    }
    java.io.File filesDir = getFilesDir();
    String[] relativeDirs = {
      "dibay-intro-13",
      "dibay-intro",
      "dibay-startup-envelope",
      "dibay-system-start",
      "opening-pack"
    };
    for (String rel : relativeDirs) {
      purgeObsoleteDirQuiet(new java.io.File(filesDir, rel), rel);
    }
    prefs.edit().putBoolean(R15_INTRO_ZERO_PURGED_V1, true).apply();
  }

  private void purgeObsoleteDirQuiet(java.io.File dir, String label) {
    if (dir == null || !dir.exists()) {
      return;
    }
    try {
      deleteFileTreeQuiet(dir);
      Log.i(R15_PURGE_LOG_TAG, "purged label=" + label + " path=" + dir.getAbsolutePath());
    } catch (Exception e) {
      Log.w(R15_PURGE_LOG_TAG, "purge_failed label=" + label + " path=" + dir.getAbsolutePath(), e);
    }
  }

  private static void deleteFileTreeQuiet(java.io.File file) {
    if (file.isDirectory()) {
      java.io.File[] children = file.listFiles();
      if (children != null) {
        for (java.io.File child : children) {
          deleteFileTreeQuiet(child);
        }
      }
    }
    file.delete();
  }

}
