package com.dibay.app.nativevoice;

import android.Manifest;
import android.app.Activity;
import android.app.PictureInPictureParams;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.dibay.app.IncomingCallUiCopy;
import com.dibay.app.IncomingCallUiInsets;
import com.dibay.app.R;
import com.dibay.app.DibayNativeLocale;
import android.content.Context;
import com.dibay.app.call.CallPipActionPlan;
import com.dibay.app.call.CallRecentsCardPresenter;
import com.dibay.app.call.NativeCallAppReturn;
import com.dibay.app.nativecall.NativeCallInAppNoticeOverlay;
import com.dibay.app.nativecall.NativeCallWaitingBanner;
import com.dibay.app.nativecall.NativeCallWaitingPresenter;
import com.dibay.app.nativecall.NativeCallVisibleSurfaceOwner;
import java.lang.ref.WeakReference;
import java.util.Locale;
import java.util.concurrent.ConcurrentHashMap;

/** Native-only voice call UI. Never hosts WebView. Render-only over NativeVoiceCallRuntime state. */
public class NativeVoiceCallActivity extends Activity
    implements com.dibay.app.call.CallScreenKeepAwakeHost {

  /** 언어 SSOT S8-3: 통화 화면 문구 = 앱 언어(저장값 → 없으면 기기 언어). 기기 언어와 같으면 그대로 */
  @Override
  protected void attachBaseContext(Context newBase) {
    super.attachBaseContext(DibayNativeLocale.wrap(newBase));
  }
  public static final String EXTRA_CALL_ID = "callId";
  public static final String EXTRA_UI_MODE = "uiMode";
  public static final String EXTRA_NOTIFICATION_ACCEPT = "notificationAccept";
  /** CUT-5C — local attempt id while PREPARING (no server session yet). */
  public static final String EXTRA_ATTEMPT_ID = "attemptId";
  public static final String EXTRA_PREPARING = "preparing";
  public static final String EXTRA_PEER_NAME = "peerName";
  public static final String ACTION_NOTIFICATION_ACCEPT = "com.dibay.app.nativevoice.NOTIFICATION_ACCEPT";
  public static final String UI_MODE_INCOMING = "incoming";
  public static final String UI_MODE_OUTGOING = "outgoing";

  /** ◁ 로 수신 화면을 내리며 수신 알림을 다시 올렸음 — 이 화면으로 돌아오면(onResume) 알림 시각 표시를 다시 지운다. */
  private boolean incomingReturnPathPosted = false;
  private static WeakReference<NativeVoiceCallActivity> activeRef = new WeakReference<>(null);
  /** S2 — 화면이 다시 만들어져도(PiP 닫은 뒤 복귀) 통화 시간이 이어지도록 callId 별 연결 시각. UI 전용. */
  private static final ConcurrentHashMap<String, Long> CONNECTED_AT_BY_CALL = new ConcurrentHashMap<>();
  private static final long APP_RETURN_AFTER_PIP_FALLBACK_MS = 800L;
  private static final int REQUEST_CODE_ACCEPT_MEDIA = 0xD1C0;
  /** 음성→영상 전환 카메라 권한(설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §3). */
  private static final int REQUEST_CODE_VIDEO_CAMERA = 0xD1C1;
  private static final long TAP_TO_VIDEO_HINT_MS = 5_000L;

  private String callId;
  private String attemptId;
  private String preparingPeerName;
  private boolean preparing;
  private String uiMode = UI_MODE_INCOMING;
  private OnBackInvokedCallback nativeVoiceBackCallback;
  private boolean nativeVoiceBackCallbackRegistered;
  private TextView peerNameView;
  private TextView statusView;
  private TextView durationView;
  private TextView avatarInitialView;
  private LinearLayout incomingActions;
  private LinearLayout mediaActions;
  private ImageButton acceptButton;
  private ImageButton declineButton;
  private ImageButton speakerButton;
  private ImageButton videoButton;
  private ImageButton muteButton;
  private ImageButton endButton;
  private TextView muteLabel;
  private TextView endLabelView;
  // 음성→영상 전환(레거시 방식)
  private LinearLayout infoBlock;
  private View avatarFrameView;
  private FrameLayout videoFull;
  private FrameLayout videoSmall;
  private TextView tapToVideoHint;
  private FrameLayout videoPreview;
  private FrameLayout videoPreviewSurface;
  private TextView videoPreviewShare;
  private boolean videoPreviewOpen;
  /** PiP 에 들어갈 때 내 카메라를 쓰던 통화(켜짐·잠시 멈춤) — PiP 카메라 버튼 표시 조건(Telegram CallPipActions). */
  private boolean pipCameraEligible;
  // 설계 §17 (Owner 「승인, 구현」 2026-11-30) — 영상이 켜진 화면을 Telegram·DIBAY 영상 통화와 같게.
  /** F3 — 영상이 하나라도 보이면 DIBAY 영상 통화와 같은 오른쪽 아래 세로 버튼(카메라 전환·카메라·마이크·종료). */
  private LinearLayout videoActions;
  private ImageButton videoFlipButton;
  private ImageButton videoCameraButton;
  private ImageButton videoMicButton;
  private ImageButton videoEndButton;
  /** F7 — 작은 창 왼쪽 위 내 마이크 상태. */
  private ImageView pipMicView;
  /** F1 — 작은 칸 탭으로 큰·작은 칸 자리 바꿈(양쪽 영상일 때만). */
  private boolean videoSwapped;
  /** F3·F2 — 지금 영상 버튼 모양인지, 버튼·이름을 숨겼는지. */
  private boolean videoLayoutActive;
  private boolean videoChromeHidden;
  /** F2 — DIBAY 영상 통화와 같은 5초 자동 숨김(Owner 2026-11-12 설계값, NativeVideoCallActivity). */
  private static final long VIDEO_CHROME_HIDE_MS = 5_000L;
  private final Runnable hideVideoChrome = () -> setVideoChromeHidden(true, "timeout");
  /** F4 — 화면 밖으로 나가 잠시 내려 둔 미리보기(돌아오면 다시 보인다, 공유는 「영상 공유」로만). */
  private boolean videoPreviewSuspended;
  /** F4 공유 결과를 기다리는 사이 미리보기가 내려갔다 — 결과가 와도 송출하지 않는다. */
  private boolean videoPreviewSuspendedDuringShare;
  private FrameLayout.LayoutParams videoSmallNormalParams;
  /** applyState 가 정한 음성 버튼 줄 표시 여부 — 영상 버튼 모양이 끝나면 이 값으로 되돌린다. */
  private boolean mediaActionsWanted;
  /** onResume~onPause 사이(PiP 해제 콜백 순서가 기기마다 달라 직접 기록). */
  private boolean hostResumed;
  /** 미리보기를 연 통화(화면이 다른 통화로 다시 쓰여도 그 통화의 카메라를 끈다). */
  private String videoPreviewCallId;
  private boolean videoUpgradeInFlight;
  private boolean videoChromeEnabled;
  private final Runnable hideTapToVideoHint =
      () -> {
        if (tapToVideoHint != null) tapToVideoHint.setVisibility(View.GONE);
      };
  /** SSOT §4-1 — 마지막으로 넘긴 PiP 파라미터 키 (상태가 바뀔 때만 다시 넘김). */
  private String lastPipParamsKey;
  private View dockRoot;
  private View topBar;
  private ImageButton minimizeButton;
  /** S2 P2 — 통화 화면 PiP 상태 (UI 전용). */
  private boolean inPipMode = false;
  /** S2 P3 — PiP 상태에서 화면이 멈춤(onStop) = 사용자가 PiP 창을 닫았거나 화면 꺼짐. 이때 파괴돼도 통화 유지. */
  private boolean stoppedInPip = false;
  /** onCreate 를 끝까지 통과해 화면을 소유한 인스턴스만 파괴 시 「화면 사라짐」을 알린다(중복·무효 인스턴스 제외). */
  private boolean surfaceEstablished = false;
  /** PiP 진입 후 앱(메신저)을 앞으로 가져올 요청 출처 — null 이면 앱 복귀 안 함(홈 버튼 등). */
  private String pendingAppReturnSource;
  /** 스피커 설계 §13 — 화면 표시값. 세션 값을 따른다(화면 재생성에도 유지). */
  private boolean speakerEnabled;
  private boolean micMutedChrome;
  private boolean videoActiveChrome;
  private boolean micChromeEnabled;
  private boolean dockMode = false;
  private boolean acceptStarted = false;
  private boolean acceptMediaPromptIssued = false;
  private String pendingAcceptSource;
  /** WP-3 NEW-11: accept source parked while the user is in app Settings granting the mic. */
  private String pendingSettingsAcceptSource;
  private NativeVoiceCallRuntime.State currentState = NativeVoiceCallRuntime.State.RINGING;
  private final Handler mainHandler = new Handler(Looper.getMainLooper());
  private long connectedAtElapsedMs = 0L;
  private NativeCallInAppNoticeOverlay noticeOverlay;
  /** 대기 통화 띠 — 대기 통화가 있는 동안 통화 화면 위쪽에 「거절 / 종료 후 받기」. */
  private NativeCallWaitingBanner waitingBanner;
  private boolean finishingWithNotice;
  /** 마지막 메신저 복귀 요청 시각(elapsedRealtime) — 확인 판정 기준. */
  private long appReturnRequestedAtMs = 0L;
  /** §7 — 메신저를 연 직후 통화 화면이 받는 onUserLeaveHint 1회를 건너뛰기 위한 시각(elapsedRealtime, 0 = 없음). */
  private long skipUserLeavePipUntilMs = 0L;
  /** §7 — 자동 PiP 확인 대기 중인 출처(null = 대기 없음). */
  private String autoPipPendingSource;
  private static final long AUTO_PIP_CHECK_MS = 1_500L;
  private static final long SKIP_USER_LEAVE_WINDOW_MS = 2_000L;
  private final Runnable autoPipMissedCheck =
      new Runnable() {
        @Override
        public void run() {
          if (autoPipPendingSource == null) return;
          String source = autoPipPendingSource;
          autoPipPendingSource = null;
          boolean pip = inPipMode || (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && isInPictureInPictureMode());
          if (!pip) {
            // 통화는 유지(판단표 KEEP) — 복귀 수단: 진행 중 알림·통화 바·최근 앱 카드.
            NativeVoiceCallLog.warn("native_voice_auto_pip_missed", callId, "source=" + source + " state=" + currentState);
          }
        }
      };
  private final Runnable appReturnAfterPipFallback =
      new Runnable() {
        @Override
        public void run() {
          if (pendingAppReturnSource == null) return;
          String source = pendingAppReturnSource;
          pendingAppReturnSource = null;
          NativeVoiceCallLog.info("native_voice_app_return_after_pip_timeout", callId, "source=" + source);
          confirmOrRetryAppReturn(source, "timeout");
        }
      };
  private final Runnable durationTick =
      new Runnable() {
        @Override
        public void run() {
          updateDurationLabel();
          mainHandler.postDelayed(this, 1000L);
        }
      };

  public static void renderState(String callId, NativeVoiceCallRuntime.State state) {
    NativeVoiceCallActivity activity = activeRef.get();
    if (activity == null || callId == null || !callId.equals(activity.callId)) return;
    activity.runOnUiThread(() -> activity.applyState(state));
  }

  public static void finishIfActive(String callId) {
    finishIfActive(callId, null);
  }

  /** 영상 전환 상태가 바뀜(heartbeat 전환 가능 여부·상대 카메라 신호) — 화면이 있으면 다시 그린다. */
  public static void onVideoUpgradeStateChanged(String callId) {
    NativeVoiceCallActivity activity = activeRef.get();
    if (activity == null || callId == null || !callId.equals(activity.callId)) return;
    activity.runOnUiThread(activity::applyVideoUi);
  }

  /** 엔진 신호 → 통화별 상태(화면이 없어도 반영, 돌아오면 그 상태로 그린다). 여러 번 불러도 같은 리스너 하나. */
  private static final NativeVoiceCallAgoraEngine.VideoListener ENGINE_VIDEO_LISTENER =
      new NativeVoiceCallAgoraEngine.VideoListener() {
        @Override
        public void onRemoteCameraEnabled(String callId, boolean enabled) {
          NativeVoiceCallVideoUpgrade.State state = liveVideoState(callId);
          if (state == null) return;
          state.remoteCameraEnabled = enabled;
          onVideoUpgradeStateChanged(callId);
        }

        @Override
        public void onRemoteVideoMuted(String callId, boolean muted) {
          NativeVoiceCallVideoUpgrade.State state = liveVideoState(callId);
          if (state == null) return;
          NativeVoiceCallVideoUpgrade.applyRemoteMute(state, muted);
          onVideoUpgradeStateChanged(callId);
        }

        @Override
        public void onRemoteFirstFrame(String callId) {
          onVideoUpgradeStateChanged(callId);
        }

        @Override
        public void onRemoteVideoState(String callId, boolean on) {
          NativeVoiceCallVideoUpgrade.State state = liveVideoState(callId);
          if (state == null) return;
          NativeVoiceCallVideoUpgrade.applyRemoteVideoState(state, on);
          onVideoUpgradeStateChanged(callId);
        }
      };

  static {
    // 통화 화면이 아직 없어도(이 클래스가 처음 불릴 때) 상대 영상 신호를 받는다.
    NativeVoiceCallAgoraEngine.setVideoListener(ENGINE_VIDEO_LISTENER);
  }

  /** 끝난 통화의 상태를 늦게 온 신호가 다시 만들지 않게 — 살아 있는 세션만. */
  static NativeVoiceCallVideoUpgrade.State liveVideoState(String callId) {
    if (NativeVoiceCallRuntime.getSession(callId) == null) return NativeVoiceCallVideoUpgrade.peek(callId);
    return NativeVoiceCallVideoUpgrade.get(callId);
  }

  public static void finishIfActive(String callId, String reason) {
    if (callId != null) CONNECTED_AT_BY_CALL.remove(callId.trim());
    NativeVoiceCallActivity activity = activeRef.get();
    if (activity == null || callId == null || !callId.equals(activity.callId)) return;
    // END UX: terminal surface exit must not wait for in-app notice duration.
    activity.runOnUiThread(
        () -> {
          if (activity.isFinishing()) return;
          activity.finish();
        });
  }

  public static boolean isShowing(String callId) {
    NativeVoiceCallActivity activity = activeRef.get();
    return activity != null && callId != null && callId.equals(activity.callId);
  }

  public static boolean isShowingPreparing(String attemptId) {
    NativeVoiceCallActivity activity = activeRef.get();
    return activity != null
        && activity.preparing
        && attemptId != null
        && attemptId.equals(activity.attemptId);
  }

  /** CUT-5C — remap PREPARING Activity onto real session callId without recreate. */
  public static boolean bindToCallId(String attemptId, String callId) {
    NativeVoiceCallActivity activity = activeRef.get();
    if (activity == null || !activity.preparing) return false;
    if (attemptId == null || callId == null) return false;
    String aid = attemptId.trim();
    String sid = callId.trim();
    if (aid.isEmpty() || sid.isEmpty()) return false;
    if (!aid.equals(activity.attemptId)) return false;
    activity.preparing = false;
    activity.callId = sid;
    activity.runOnUiThread(
        () -> {
          NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(sid);
          if (session != null) {
            activity.applyState(session.state);
          } else {
            activity.applyState(NativeVoiceCallRuntime.State.CONNECTING);
          }
        });
    return true;
  }

  public static void finishIfPreparing(String attemptId) {
    NativeVoiceCallActivity activity = activeRef.get();
    if (activity == null || attemptId == null) return;
    String aid = attemptId.trim();
    if (aid.isEmpty()) return;
    if (activity.attemptId == null || !aid.equals(activity.attemptId)) return;
    if (!activity.preparing) {
      // Already bound or finishing — only finish if still the preparing surface key.
      return;
    }
    activity.runOnUiThread(
        () -> {
          if (!activity.isFinishing()) activity.finish();
        });
  }

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    if (!bindIntent(getIntent())) {
      finish();
      return;
    }
    if (UI_MODE_INCOMING.equals(uiMode)
        && !com.dibay.app.DibayCallAuthEligibilityStore.isMemberCallEligible(this)) {
      NativeVoiceCallLog.warn(
          "incoming_activity_blocked_guest_ineligible",
          callId,
          "reason=member_call_not_eligible");
      NativeVoiceCallRuntime.dismissIneligibleIncomingLocally(getApplicationContext(), callId);
      finish();
      return;
    }
    if (!preparing && NativeVoiceCallRuntime.getSession(callId) == null) {
      NativeVoiceCallLog.info("stale_activity_finish", callId, "reason=no_session");
      finish();
      return;
    }
    if (!claimVisibleSurface()) {
      finish();
      return;
    }
    activeRef = new WeakReference<>(this);
    surfaceEstablished = true;
    // 대기 통화 이어받기 — 다른 통화의 화면이 남아 있으면 정리(설계 B).
    NativeCallWaitingPresenter.onCallScreenShown(callId);
    if (UI_MODE_INCOMING.equals(uiMode)) {
      applyIncomingWakeFlags();
    }
    // S1 — 통화 전체 화면은 준비·발신 벨·수신 벨·연결 모두 화면 유지 (수신·발신 구분 없음).
    applyCallScreenKeepAwake("create");
    setContentView(R.layout.activity_native_voice_call);
    bindViews();
    noticeOverlay = NativeCallInAppNoticeOverlay.attach(this);
    waitingBanner = NativeCallWaitingBanner.attach(this);
    bindActions();
    NativeVoiceCallAgoraEngine.setVideoListener(ENGINE_VIDEO_LISTENER);
    logSurfaceShown();
    if (preparing) {
      applyPreparingPresentation();
    } else {
      NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
      applyState(session != null ? session.state : defaultStateForMode());
    }
    maybeHandleNotificationAccept(getIntent());
    registerNativeVoiceBackCallback();
  }

  private void finishWithNotice(String reason) {
    if (isFinishing()) return;
    if (finishingWithNotice) return;
    NativeCallInAppNoticeOverlay.Event event = NativeCallInAppNoticeOverlay.mapTerminalReason(reason);
    if (event == null || noticeOverlay == null) {
      finish();
      return;
    }
    finishingWithNotice = true;
    noticeOverlay.showThen(event, this::finish);
  }

  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    // 실기 R4(2026-12-01 00:10:38): 같은 통화의 알림·통화 바로 돌아와도 new intent 가 온다 — 그때는 미리보기·공유 상태를
    // 유지하고(설계 §17 F4), 다른 통화로 바뀔 때만 정리한다.
    String nextCallId = intent != null ? intent.getStringExtra(EXTRA_CALL_ID) : null;
    if (nextCallId != null) nextCallId = nextCallId.trim();
    boolean sameCall = callId != null && callId.equals(nextCallId);
    if (!sameCall) {
      if (videoPreviewOpen) closeVideoPreview("new_intent");
      videoUpgradeInFlight = false;
      videoPreviewSuspendedDuringShare = false;
      pipCameraEligible = false;
    }
    if (!bindIntent(intent)) return;
    if (preparing) {
      applyPreparingPresentation();
      return;
    }
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    if (session == null) {
      NativeVoiceCallLog.info("stale_activity_finish", callId, "reason=no_session");
      finish();
      return;
    }
    // Resuming via any route other than the in-dock "return" button (e.g. tapping back into
    // the task from Recents/launcher) must not leave the Activity stuck rendering the mini
    // dock — force full-screen restore so media controls (speaker/mute/video/end) reappear.
    if (dockMode) {
      hideDock("new_intent_resume");
    }
    applyState(session.state);
    maybeHandleNotificationAccept(intent);
  }

  @Override
  protected void onDestroy() {
    if (waitingBanner != null) {
      waitingBanner.detach();
      waitingBanner = null;
    }
    mainHandler.removeCallbacks(autoPipMissedCheck);
    mainHandler.removeCallbacks(hideTapToVideoHint);
    mainHandler.removeCallbacks(hideVideoChrome);
    if (videoPreviewOpen) closeVideoPreview("destroy");
    NativeVoiceCallActivity currentScreen = activeRef.get();
    if (currentScreen == null || currentScreen == this) {
      // 지금 화면일 때만(새 화면이 먼저 뜬 뒤 옛 화면이 없어지는 경우 새 화면 영상을 떼지 않게).
      NativeVoiceCallAgoraEngine.detachViewsFromScreen();
      // 화면이 없으면 영상도 안 보인다 — 근접 센서를 음성 규칙으로 되돌린다.
      com.dibay.app.call.NativeCallProximityOwner.onVideoActiveChanged(getApplicationContext(), callId, false);
    }
    if (isFinishing()) CallRecentsCardPresenter.apply(this, false, null, "voice:destroy");
    stopDurationTimer();
    hideDock("destroy");
    detachDockView();
    unregisterNativeVoiceBackCallback();
    NativeVoiceCallActivity current = activeRef.get();
    if (current == this) activeRef = new WeakReference<>(null);
    mainHandler.removeCallbacks(appReturnAfterPipFallback);
    reportSurfaceLost();
    super.onDestroy();
  }

  @Override
  protected void onPause() {
    super.onPause();
    hostResumed = false;
    if (waitingBanner != null) waitingBanner.onHostPaused();
  }

  @Override
  protected void onResume() {
    super.onResume();
    if (incomingReturnPathPosted) {
      // 다시 올린 수신 알림으로(또는 최근 앱 등으로) 수신 화면에 돌아옴 — 처음 표시 때와 같이 알림 시각 표시를 지운다.
      incomingReturnPathPosted = false;
      NativeVoiceCallRuntime.Session returned = NativeVoiceCallRuntime.getSession(callId);
      if (returned != null && !returned.initiator && returned.state == NativeVoiceCallRuntime.State.RINGING) {
        NativeVoiceCallLog.info("incoming_leave_returned_suppress", callId);
        NativeVoiceCallNotification.suppressVisualAfterActivityShown(this, callId);
      }
    }
    if (waitingBanner != null) waitingBanner.onHostResumed();
    applyCallScreenKeepAwake("resume");
    hostResumed = true;
    resumeVideoAfterBackground("resume");
    // WP-3 NEW-11: user returned from app Settings — resume accept if the mic is now granted and
    // the call is still ringing.
    String parked = pendingSettingsAcceptSource;
    if (parked == null) return;
    pendingSettingsAcceptSource = null;
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
        != PackageManager.PERMISSION_GRANTED) {
      return;
    }
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    if (session == null || session.state != NativeVoiceCallRuntime.State.RINGING) return;
    NativeVoiceCallLog.info("accept_resumed_after_settings", callId, "source=" + parked);
    resumeAccept(parked);
  }

  @Override
  protected void onStart() {
    super.onStart();
    stoppedInPip = false;
    // 4단계: PiP 중 화면이 다시 켜지면(onStop 으로 멈췄던) 내 카메라를 다시 켠다 — Telegram 처럼 화면 켜짐 동안 PiP 카메라 유지.
    if (isInPictureInPictureMode()) resumeVideoAfterBackground("pip_start");
  }

  @Override
  protected void onStop() {
    super.onStop();
    pauseVideoForBackground("stop");
    if (inPipMode || isInPictureInPictureMode()) {
      stoppedInPip = true;
      NativeVoiceCallLog.info("native_voice_pip_activity_stopped", callId, "state=" + currentState);
    }
  }

  @Override
  public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode) {
    super.onPictureInPictureModeChanged(isInPictureInPictureMode);
    inPipMode = isInPictureInPictureMode;
    // 4단계(Telegram 시스템 PiP): PiP 에서는 영상을 계속 보이고 카메라도 켜 둔다. 화면 꺼짐·PiP 닫기는 onStop 에서 멈춤.
    // PiP 창을 닫을 때(onStop 직전) 카메라가 잠깐 켜지지 않게: 펼쳐서 화면이 이미 보이는 중(onResume 뒤)일 때만 재개.
    if (isInPictureInPictureMode) {
      // F4 — 미리보기는 닫지 않고 내려 둔다(Telegram Android 는 앱 밖으로 가도 미리보기를 그대로 둔다).
      if (videoPreviewOpen) suspendVideoPreview("pip");
      NativeVoiceCallVideoUpgrade.State pipState = NativeVoiceCallVideoUpgrade.peek(callId);
      pipCameraEligible = pipState != null && pipState.localPublishing;
    } else {
      pipCameraEligible = false;
      if (hostResumed) resumeVideoAfterBackground("pip_expanded");
    }
    if (waitingBanner != null) waitingBanner.onCallWaitingChanged();
    applyPipUiMode(isInPictureInPictureMode);
    applyVideoUi();
    applyCallScreenKeepAwake(isInPictureInPictureMode ? "pip_entered" : "pip_exited");
    NativeVoiceCallLog.info(
        isInPictureInPictureMode ? "native_voice_pip_entered" : "native_voice_pip_exited", callId);
    if (isInPictureInPictureMode && autoPipPendingSource != null) {
      mainHandler.removeCallbacks(autoPipMissedCheck);
      NativeVoiceCallLog.info("native_voice_auto_pip_entered", callId, "source=" + autoPipPendingSource);
      autoPipPendingSource = null;
    }
    if (isInPictureInPictureMode && pendingAppReturnSource != null) {
      mainHandler.removeCallbacks(appReturnAfterPipFallback);
      String source = pendingAppReturnSource;
      pendingAppReturnSource = null;
      confirmOrRetryAppReturn(source, "pip_callback");
    }
  }

  @Override
  public void onUserLeaveHint() {
    super.onUserLeaveHint();
    if (skipUserLeavePipUntilMs > 0L && SystemClock.elapsedRealtime() <= skipUserLeavePipUntilMs) {
      // §7 — 방금 메신저를 startActivity 로 열어 생긴 onUserLeaveHint: 자동 PiP 에 맡기고 PiP 를 또 요청하지 않는다.
      skipUserLeavePipUntilMs = 0L;
      NativeVoiceCallLog.info("native_voice_user_leave_skipped", callId, "reason=app_return_open");
      return;
    }
    minimizeConnectedCall("user_leave");
  }

  @Override
  public void onBackPressed() {
    handleNativeVoiceBack("back");
  }

  private void registerNativeVoiceBackCallback() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
    if (nativeVoiceBackCallbackRegistered) return;
    nativeVoiceBackCallback = () -> handleNativeVoiceBack("back_invoked");
    getOnBackInvokedDispatcher()
        .registerOnBackInvokedCallback(
            OnBackInvokedDispatcher.PRIORITY_DEFAULT, nativeVoiceBackCallback);
    nativeVoiceBackCallbackRegistered = true;
    NativeVoiceCallLog.info(
        "native_voice_back_callback_registered", callId, "state=" + currentState);
  }

  private void unregisterNativeVoiceBackCallback() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
    if (!nativeVoiceBackCallbackRegistered || nativeVoiceBackCallback == null) return;
    getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(nativeVoiceBackCallback);
    nativeVoiceBackCallbackRegistered = false;
    nativeVoiceBackCallback = null;
  }

  private void handleNativeVoiceBack(String source) {
    if (videoPreviewOpen) {
      // 미리보기 중 뒤로 = 미리보기 취소(통화 화면은 그대로).
      closeVideoPreview("back");
      return;
    }
    if (preparing && attemptId != null && !attemptId.isEmpty()) {
      // A2: 준비 중 뒤로는 발신 취소가 아니다(취소는 종료 버튼만). 화면만 내리고 앱으로 간다.
      NativeVoiceCallLog.info("native_voice_back_minimize_preparing", attemptId, "source=" + source);
      NativeCallAppReturn.bringAppToFront(this, attemptId, "back_preparing:" + source);
      return;
    }
    if (minimizeToApp(source)) return;
    if (leavePreConnectedCallToApp(source)) return;
    NativeVoiceCallLog.info(
        "native_voice_back_blocked", callId, "state=" + currentState + " source=" + source);
  }

  /**
   * S2 P1 (Owner 2026-10-30): 연결 전(벨·연결 중) 뒤로는 취소·거절이 아니다. 화면만 내리고 앱으로 간다.
   * 통화 종료는 종료·거절 버튼과 부재중 타이머만 한다. 통화 Activity 는 종료하지 않으므로 Runtime·FGS 는 그대로.
   */
  private boolean leavePreConnectedCallToApp(String source) {
    if (callId == null || callId.isEmpty()) return false;
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    if (session == null) {
      NativeVoiceCallLog.info("native_voice_back_stale_finish", callId, "source=" + source);
      finish();
      return true;
    }
    NativeVoiceCallRuntime.State state = session.state;
    if (state == null
        || state == NativeVoiceCallRuntime.State.CONNECTED
        || state == NativeVoiceCallRuntime.State.ENDING) {
      return false;
    }
    NativeVoiceCallLog.info(
        "native_voice_back_minimize_pre_connected", callId, "state=" + state + " source=" + source);
    boolean left = NativeCallAppReturn.bringAppToFront(this, callId, "back_pre_connected:" + source);
    // 수신 벨 중이면 받기·거절 수단(수신 알림)을 다시 올린다 — 화면은 살아 있어 SURFACE_LOST 경로가 돌지 않는다.
    if (left && NativeVoiceCallRuntime.ensureIncomingReturnPathAfterLeave(this, callId, "back_pre_connected:" + source)) {
      incomingReturnPathPosted = true;
    }
    return left;
  }

  private boolean isLiveConnectedSession() {
    if (callId == null || callId.isEmpty()) return false;
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    return session != null && session.state == NativeVoiceCallRuntime.State.CONNECTED;
  }

  /**
   * A1·A2 (call-termination-authority-audit §2-2): 화면 파괴(최근 앱 카드 제거·OS/OEM 정리·Dock 정리·PiP 닫기)는
   * 통화를 끝내지 않는다. Runtime 판단 함수에 SURFACE_LOST 로 알리고(KEEP), 돌아갈 수단(수신 알림·진행 중 통화 알림)은
   * Runtime 이 보장한다. 09-21 좀비(FGS 잔류)는 통화가 끝날 때 소유권 정리·고아 회수가 막는다.
   */
  private void reportSurfaceLost() {
    if (!surfaceEstablished || isChangingConfigurations()) return;
    if (preparing && attemptId != null && !attemptId.isEmpty()) {
      // 준비 중(서버 세션 생성 전) — 발신을 취소하지 않는다. 세션이 묶이면 진행 중 통화 알림·화면이 이어진다.
      NativeVoiceCallLog.info("native_voice_preparing_surface_lost_kept", attemptId);
      return;
    }
    if (callId == null || callId.isEmpty()) return;
    if (stoppedInPip && isLiveConnectedSession()) {
      NativeVoiceCallLog.info("native_voice_pip_dismissed_call_kept", callId, "state=" + currentState);
    }
    NativeVoiceCallRuntime.onSurfaceLost(
        getApplicationContext(), callId, stoppedInPip ? "pip_dismissed" : "activity_destroyed");
  }

  @Override
  public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    if (requestCode == REQUEST_CODE_VIDEO_CAMERA) {
      if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
          == PackageManager.PERMISSION_GRANTED) {
        NativeVoiceCallLog.info("video_upgrade_camera_permission", callId, "granted=true");
        openVideoPreview();
      } else {
        // 거부 = 통화는 음성 그대로(영상 통화 수락 때와 달리 통화를 끝내지 않는다 — 설계 §4-6 과 같은 원칙).
        // 설계 §3 「거부면 설정 안내」 = 안내 문구(설정에서 켜라). 통화 화면을 벗어나는 자동 설정 열기는 하지 않는다
        // (Android 11+ 권한 창 바깥 탭도 「다시 묻지 않음」과 구분되지 않음).
        NativeVoiceCallLog.info("video_upgrade_camera_permission", callId, "granted=false");
        if (noticeOverlay != null) noticeOverlay.show(NativeCallInAppNoticeOverlay.Event.CAMERA_REQUIRED);
      }
      return;
    }
    if (requestCode != REQUEST_CODE_ACCEPT_MEDIA) return;
    String source = pendingAcceptSource;
    pendingAcceptSource = null;
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
        != PackageManager.PERMISSION_GRANTED) {
      // WP-3 NEW-11: do not fail/reject silently. Keep the call ringing and tell the user.
      boolean permanentlyDenied =
          !ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.RECORD_AUDIO);
      NativeVoiceCallLog.info(
          "accept_permission_denied", callId, "kind=" + (permanentlyDenied ? "permanent" : "retryable"));
      if (noticeOverlay != null) {
        noticeOverlay.show(NativeCallInAppNoticeOverlay.Event.PERMISSION_REQUIRED);
      }
      if (permanentlyDenied) {
        // Remember the accept source so onResume can resume once the user grants in Settings.
        pendingSettingsAcceptSource = source;
        openAcceptAppSettings();
      }
      return;
    }
    resumeAccept(source);
  }

  private boolean bindIntent(Intent intent) {
    preparing = intent != null && intent.getBooleanExtra(EXTRA_PREPARING, false);
    attemptId = intent != null ? intent.getStringExtra(EXTRA_ATTEMPT_ID) : null;
    if (attemptId != null) attemptId = attemptId.trim();
    preparingPeerName = intent != null ? intent.getStringExtra(EXTRA_PEER_NAME) : null;
    callId = intent != null ? intent.getStringExtra(EXTRA_CALL_ID) : null;
    if (callId != null) callId = callId.trim();
    if (preparing && attemptId != null && !attemptId.isEmpty()) {
      if (callId == null || callId.isEmpty()) callId = attemptId;
      uiMode = UI_MODE_OUTGOING;
      return true;
    }
    preparing = false;
    if (callId == null || callId.isEmpty()) return false;
    String mode = intent != null ? intent.getStringExtra(EXTRA_UI_MODE) : null;
    uiMode = UI_MODE_OUTGOING.equals(mode) ? UI_MODE_OUTGOING : UI_MODE_INCOMING;
    return true;
  }

  private boolean claimVisibleSurface() {
    String surfaceKey = preparing && attemptId != null ? attemptId : callId;
    if (NativeCallVisibleSurfaceOwner.isClaimed(surfaceKey)) return true;
    if (preparing || UI_MODE_OUTGOING.equals(uiMode)) {
      return NativeCallVisibleSurfaceOwner.claim(
          surfaceKey, "voice", preparing ? "preparing" : "dialing");
    }
    return NativeCallVisibleSurfaceOwner.claim(callId, "voice", "incoming");
  }

  private NativeVoiceCallRuntime.State defaultStateForMode() {
    return UI_MODE_OUTGOING.equals(uiMode)
        ? NativeVoiceCallRuntime.State.CONNECTING
        : NativeVoiceCallRuntime.State.RINGING;
  }

  private void logSurfaceShown() {
    if (preparing) {
      NativeVoiceCallLog.info("native_preparing_surface_shown", attemptId != null ? attemptId : callId);
      return;
    }
    if (UI_MODE_OUTGOING.equals(uiMode)) {
      NativeVoiceCallLog.info("native_dialing_surface_shown", callId);
      return;
    }
    NativeVoiceCallLog.info("incoming_activity_shown", callId);
    NativeVoiceCallLog.info("lock_screen_visible", callId);
  }

  private boolean isNotificationAcceptIntent(Intent intent) {
    if (intent == null) return false;
    return intent.getBooleanExtra(EXTRA_NOTIFICATION_ACCEPT, false)
        || ACTION_NOTIFICATION_ACCEPT.equals(intent.getAction());
  }

  private void maybeHandleNotificationAccept(Intent intent) {
    if (!isNotificationAcceptIntent(intent) || !UI_MODE_INCOMING.equals(uiMode)) return;
    performAccept("notification");
  }

  private void performAccept(String source) {
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    if (session == null || session.state != NativeVoiceCallRuntime.State.RINGING) {
      NativeVoiceCallLog.info(
          "accept_duplicate_blocked",
          callId,
          "source=" + source + " state=" + (session != null ? session.state : "missing"));
      return;
    }
    if (acceptStarted) {
      NativeVoiceCallLog.info("accept_duplicate_blocked", callId, "source=" + source + " reason=in_flight");
      return;
    }
    if (pendingAcceptSource != null) {
      NativeVoiceCallLog.info(
          "accept_duplicate_blocked", callId, "source=" + source + " reason=permission_prompt_pending");
      return;
    }
    if (!ensureAcceptMediaPermissions(source)) return;
    resumeAccept(source);
  }

  private void resumeAccept(String source) {
    acceptStarted = true;
    if ("notification".equals(source)) {
      NativeVoiceCallLog.info("activity_notification_accept", callId);
      NativeVoiceCallLog.info("state_accepting", callId);
    }
    NativeVoiceCallRuntime.accept(this, callId);
  }

  private boolean ensureAcceptMediaPermissions(String source) {
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
        == PackageManager.PERMISSION_GRANTED) {
      return true;
    }
    if (ActivityCompat.shouldShowRequestPermissionRationale(this, Manifest.permission.RECORD_AUDIO)
        || !acceptMediaPromptIssued) {
      acceptMediaPromptIssued = true;
      pendingAcceptSource = source;
      ActivityCompat.requestPermissions(
          this, new String[] {Manifest.permission.RECORD_AUDIO}, REQUEST_CODE_ACCEPT_MEDIA);
      return false;
    }
    openAcceptAppSettings();
    return false;
  }

  private void openAcceptAppSettings() {
    try {
      startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).setData(Uri.fromParts("package", getPackageName(), null)));
    } catch (Exception ignored) {
    }
  }

  /** S7 — 잠금 위 표시·화면 켜기만. 화면 유지는 {@link #applyCallScreenKeepAwake} 한 곳. */
  private void applyIncomingWakeFlags() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      setShowWhenLocked(true);
      setTurnScreenOn(true);
    } else {
      getWindow()
          .addFlags(
              WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                  | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
    }
  }

  /**
   * 통화 화면 유지 — 단일 정의 docs/audit/call-screen-awake-audit-2026-11-16.md §4-1.
   *
   * <p>S1 전체 화면이면 단계(준비·벨·연결)·방향(발신·수신)과 상관없이 창에 유지. S3 음성 축소(PiP·Dock)는 유지하지 않음
   * (Telegram 음성은 통화 화면을 벗어나면 기기 설정대로). 창 플래그라 화면이 안 보이거나 끝나면 OS 가 적용을 멈춘다(S4).
   */
  private void applyCallScreenKeepAwake(String source) {
    boolean keep = !inPipMode && !dockMode && !isFinishing();
    boolean held =
        (getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) != 0;
    if (keep) {
      getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    } else {
      getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
    if (keep != held) {
      NativeVoiceCallLog.info(
          keep ? "call_screen_keep_awake_on" : "call_screen_keep_awake_off",
          callId != null ? callId : attemptId,
          "source=" + source + " pip=" + inPipMode + " dock=" + dockMode);
    }
  }

  @Override
  public void reapplyCallScreenKeepAwake(String source) {
    runOnUiThread(() -> applyCallScreenKeepAwake(source));
  }

  private void bindViews() {
    peerNameView = findViewById(R.id.native_voice_call_peer_name);
    statusView = findViewById(R.id.native_voice_call_status);
    durationView = findViewById(R.id.native_voice_call_duration);
    avatarInitialView = findViewById(R.id.native_voice_call_avatar_initial);
    incomingActions = findViewById(R.id.native_voice_call_incoming_actions);
    mediaActions = findViewById(R.id.native_voice_call_media_actions);
    acceptButton = findViewById(R.id.native_voice_call_accept);
    declineButton = findViewById(R.id.native_voice_call_decline);
    speakerButton = findViewById(R.id.native_voice_call_speaker);
    videoButton = findViewById(R.id.native_voice_call_video);
    muteButton = findViewById(R.id.native_voice_call_mute);
    endButton = findViewById(R.id.native_voice_call_end);
    muteLabel = findViewById(R.id.native_voice_call_mute_label);
    endLabelView = findViewById(R.id.native_voice_call_end_label);
    topBar = findViewById(R.id.native_voice_call_top_bar);
    minimizeButton = findViewById(R.id.native_voice_call_minimize);
    infoBlock = findViewById(R.id.native_voice_call_info);
    avatarFrameView = findViewById(R.id.native_voice_call_avatar_frame);
    videoFull = findViewById(R.id.native_voice_call_video_full);
    videoSmall = findViewById(R.id.native_voice_call_video_small);
    tapToVideoHint = findViewById(R.id.native_voice_call_tap_hint);
    videoPreview = findViewById(R.id.native_voice_call_video_preview);
    videoPreviewSurface = findViewById(R.id.native_voice_call_video_preview_surface);
    videoPreviewShare = findViewById(R.id.native_voice_call_video_preview_share);
    videoActions = findViewById(R.id.native_voice_call_video_actions);
    videoFlipButton = findViewById(R.id.native_voice_call_video_flip);
    videoCameraButton = findViewById(R.id.native_voice_call_video_camera);
    videoMicButton = findViewById(R.id.native_voice_call_video_mic);
    videoEndButton = findViewById(R.id.native_voice_call_video_end);
    pipMicView = findViewById(R.id.native_voice_call_pip_mic);
    // 영상 통화 화면과 같은 간격 — 아래 시스템 막대 + 12dp(NativeVideoCallActivity CONNECTED_CONTROLS_DESIGN_MARGIN_DP).
    IncomingCallUiInsets.applyBottomSafeArea(videoActions, 12);
    View root = findViewById(R.id.native_voice_call_root);
    if (root != null) {
      root.addOnLayoutChangeListener(
          (v, l, t, r, b, ol, ot, or, ob) -> {
            if (inPipMode && (r - l != or - ol || b - t != ob - ot)) layoutSmallVideo();
          });
    }
    IncomingCallUiInsets.applyBottomSafeArea(findViewById(R.id.native_voice_call_video_preview_actions), 32);
    IncomingCallUiInsets.applyTopSafeArea(topBar, 4);
    attachDockView();
    IncomingCallUiInsets.applyBottomSafeArea(incomingActions, 32);
    IncomingCallUiInsets.applyBottomSafeArea(mediaActions, 32);
  }

  private void bindActions() {
    acceptButton.setOnClickListener(v -> performAccept("button"));
    declineButton.setOnClickListener(v -> NativeVoiceCallRuntime.reject(this, callId));
    endButton.setOnClickListener(v -> onEndTapped());
    if (minimizeButton != null) {
      minimizeButton.setOnClickListener(v -> minimizeToApp("minimize_button"));
    }
    speakerButton.setOnClickListener(
        v -> onSpeakerTapped());
    muteButton.setOnClickListener(v -> onMicTapped("button"));
    // 음성→영상 전환(레거시 방식) — 설계 §3. 양쪽 앱이 전환 가능할 때만 누를 수 있다(그 외 회색).
    if (videoButton != null) videoButton.setOnClickListener(v -> onVideoTapped("button"));
    if (tapToVideoHint != null) tapToVideoHint.setOnClickListener(v -> onVideoTapped("hint"));
    // F1 — 작은 칸 탭 = 자리 바꾸기(Telegram). 카메라 전환은 오른쪽 아래 버튼으로만.
    if (videoSmall != null) videoSmall.setOnClickListener(v -> onSmallVideoTapped());
    // F2 — 큰 칸 탭 = 버튼·이름 숨김/보임.
    if (videoFull != null) videoFull.setOnClickListener(v -> onBigVideoTapped());
    if (videoFlipButton != null) {
      videoFlipButton.setOnClickListener(
          v -> {
            NativeVoiceCallAgoraEngine.switchCamera(callId);
            restartVideoChromeTimer();
          });
    }
    if (videoCameraButton != null) {
      videoCameraButton.setOnClickListener(
          v -> {
            onVideoTapped("video_actions");
            restartVideoChromeTimer();
          });
    }
    if (videoMicButton != null) {
      videoMicButton.setOnClickListener(
          v -> {
            onMicTapped("video_actions");
            restartVideoChromeTimer();
          });
    }
    if (videoEndButton != null) videoEndButton.setOnClickListener(v -> onEndTapped());
    View previewFlip = findViewById(R.id.native_voice_call_video_preview_flip);
    if (previewFlip != null) previewFlip.setOnClickListener(v -> NativeVoiceCallAgoraEngine.switchCamera(callId));
    View previewCancel = findViewById(R.id.native_voice_call_video_preview_cancel);
    if (previewCancel != null) previewCancel.setOnClickListener(v -> closeVideoPreview("cancel"));
    if (videoPreviewShare != null) videoPreviewShare.setOnClickListener(v -> shareVideoFromPreview());
  }

  // ---------------------------------------------------------------------------------------------
  // 음성→영상 전환(레거시 앱 방식) — 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §3·§4
  // 상대에게 묻지 않는다: 미리보기 → 「영상 공유」 → 내 영상이 바로 상대에게 나간다. 양쪽은 각자 켜고 끈다.
  // ---------------------------------------------------------------------------------------------

  private boolean isConnectedForVideo() {
    return !preparing && currentState == NativeVoiceCallRuntime.State.CONNECTED && !isFinishing();
  }

  private void onVideoTapped(String source) {
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.get(callId);
    if (state == null || videoUpgradeInFlight || videoPreviewOpen) return;
    if (!NativeVoiceCallVideoUpgrade.canTapVideo(isConnectedForVideo(), state)) {
      NativeVoiceCallLog.info("video_upgrade_tap_ignored", callId, "source=" + source + " available=" + state.available);
      return;
    }
    if (state.localPublishing) {
      turnOffLocalVideo("button");
      return;
    }
    NativeVoiceCallLog.info("video_upgrade_tap", callId, "source=" + source);
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
        != PackageManager.PERMISSION_GRANTED) {
      // 권한 창이 뜨면 시스템이 onUserLeaveHint 를 보내 통화 화면이 작은 띠(Dock)로 줄어든다(실기 2026-11-30 21:39:39
      // Samsung dock_shown source=user_leave). 권한 창은 화면을 떠난 것이 아니므로 그 1회를 건너뛴다.
      skipUserLeavePipUntilMs = SystemClock.elapsedRealtime() + SKIP_USER_LEAVE_WINDOW_MS;
      ActivityCompat.requestPermissions(
          this, new String[] {Manifest.permission.CAMERA}, REQUEST_CODE_VIDEO_CAMERA);
      return;
    }
    openVideoPreview();
  }

  private void openVideoPreview() {
    if (!isConnectedForVideo() || videoPreview == null || videoPreviewSurface == null) return;
    // Android 14+: 통화 중 카메라는 FGS 종류에 카메라가 있어야 한다 — 화면이 보이는 지금 붙인다.
    NativeVoiceCallService.setCameraActive(getApplicationContext(), callId, true);
    videoPreview.setVisibility(View.VISIBLE);
    videoPreviewOpen = true;
    videoPreviewCallId = callId;
    if (videoPreviewShare != null) videoPreviewShare.setEnabled(true);
    if (!NativeVoiceCallAgoraEngine.startLocalPreview(getApplicationContext(), callId, videoPreviewSurface)) {
      closeVideoPreview("preview_failed");
      if (noticeOverlay != null) noticeOverlay.show(NativeCallInAppNoticeOverlay.Event.VIDEO_FAILED);
      return;
    }
    NativeVoiceCallLog.info("video_upgrade_preview_open", callId);
  }

  private void closeVideoPreview(String reason) {
    if (!videoPreviewOpen) return;
    videoPreviewOpen = false;
    videoPreviewSuspended = false;
    videoPreviewSuspendedDuringShare = false;
    // 감사 4 — 미리보기 동안 멈춘 자동 숨김을 다시 건다.
    if (videoLayoutActive && !videoChromeHidden) {
      mainHandler.removeCallbacks(hideVideoChrome);
      mainHandler.postDelayed(hideVideoChrome, VIDEO_CHROME_HIDE_MS);
    }
    String sid = videoPreviewCallId != null ? videoPreviewCallId : callId;
    videoPreviewCallId = null;
    if (videoPreview != null) videoPreview.setVisibility(View.GONE);
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.peek(sid);
    if (state == null || !state.localPublishing) {
      NativeVoiceCallAgoraEngine.stopLocalVideo(sid, "preview_" + reason);
      NativeVoiceCallService.setCameraActive(getApplicationContext(), sid, false);
    }
    NativeVoiceCallLog.info("video_upgrade_preview_closed", sid, "reason=" + reason);
  }

  private void shareVideoFromPreview() {
    if (!videoPreviewOpen || videoUpgradeInFlight) return;
    videoUpgradeInFlight = true;
    if (videoPreviewShare != null) videoPreviewShare.setEnabled(false);
    final String sid = callId;
    NativeVoiceCallApi.upgradeToVideoAsync(
        getApplicationContext(),
        sid,
        (ok, status, error) ->
            runOnUiThread(
                () -> {
                  videoUpgradeInFlight = false;
                  if (isFinishing() || sid == null || !sid.equals(callId)) return;
                  // 응답을 기다리는 사이 취소·화면 밖·연결 끊김이면 송출하지 않는다(카메라는 이미 꺼짐).
                  boolean suspendedMeanwhile = videoPreviewSuspendedDuringShare || videoPreviewSuspended;
                  videoPreviewSuspendedDuringShare = false;
                  if (suspendedMeanwhile && videoPreviewOpen && videoPreviewShare != null) {
                    // F4 — 기다리는 사이 화면 밖으로 나갔다: 송출하지 않고 미리보기를 남긴다(돌아와 다시 「영상 공유」).
                    videoPreviewShare.setEnabled(true);
                  }
                  if (suspendedMeanwhile
                      || !videoPreviewOpen
                      || !sid.equals(videoPreviewCallId)
                      || !isConnectedForVideo()) {
                    NativeVoiceCallLog.info(
                        "video_upgrade_share_result_ignored", sid, "ok=" + ok + " previewOpen=" + videoPreviewOpen);
                    return;
                  }
                  if (!ok) {
                    NativeVoiceCallLog.warn(
                        "video_upgrade_server_rejected", sid, "status=" + status + " err=" + error);
                    closeVideoPreview("server_rejected");
                    if (noticeOverlay != null) {
                      noticeOverlay.show(
                          NativeVoiceCallVideoUpgrade.isNotAllowedError(error)
                              ? NativeCallInAppNoticeOverlay.Event.VIDEO_NOT_ALLOWED
                              : NativeCallInAppNoticeOverlay.Event.VIDEO_FAILED);
                    }
                    return;
                  }
                  startPublishingLocalVideo();
                }));
  }

  private void startPublishingLocalVideo() {
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.get(callId);
    if (state == null) return;
    if (!NativeVoiceCallAgoraEngine.setLocalPublishing(callId, true)) {
      closeVideoPreview("publish_failed");
      if (noticeOverlay != null) noticeOverlay.show(NativeCallInAppNoticeOverlay.Event.VIDEO_FAILED);
      return;
    }
    state.localPublishing = true;
    state.localPausedForBackground = false;
    state.serverVideo = true;
    // 소리: 켠 쪽만 스피커로(이어폰·블루투스면 그대로) — Telegram Android 와 같음.
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    boolean headset = com.dibay.app.call.NativeCallProximityOwner.hasHeadsetOrBluetoothOutput(this);
    if (session != null
        && NativeVoiceCallVideoUpgrade.shouldRouteToSpeakerOnLocalStart(session.speakerEnabled, headset)
        && NativeVoiceCallAgoraEngine.setSpeakerEnabled(callId, true)) {
      session.speakerEnabled = true;
      speakerEnabled = true;
    }
    videoPreviewOpen = false;
    videoPreviewCallId = null;
    if (videoPreview != null) videoPreview.setVisibility(View.GONE);
    NativeVoiceCallLog.info("video_upgrade_local_publishing", callId, "headset=" + headset);
    applyVideoUi();
  }

  private void turnOffLocalVideo(String reason) {
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.get(callId);
    if (state == null) return;
    NativeVoiceCallAgoraEngine.stopLocalVideo(callId, reason);
    state.localPublishing = false;
    state.localPausedForBackground = false;
    NativeVoiceCallService.setCameraActive(getApplicationContext(), callId, false);
    applyVideoUi();
  }

  /** 화면이 안 보일 때(onStop: 홈·뒤로·화면 꺼짐·PiP 닫기) 내 카메라를 잠시 멈춘다. 미리보기 중이면 닫는다. PiP 는 멈추지 않는다(4단계). */
  private void pauseVideoForBackground(String reason) {
    if (videoPreviewOpen) suspendVideoPreview("background_" + reason);
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.peek(callId);
    if (state != null && state.localPublishing && !state.localPausedForBackground) {
      NativeVoiceCallAgoraEngine.pauseLocalCamera(callId);
      state.localPausedForBackground = true;
      NativeVoiceCallLog.info("video_upgrade_paused_background", callId, "reason=" + reason);
    }
    applyVideoUi();
  }

  private void resumeVideoAfterBackground(String reason) {
    resumeVideoPreviewIfSuspended(reason);
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.peek(callId);
    if (state == null || !state.localPausedForBackground) {
      applyVideoUi();
      return;
    }
    if (!isConnectedForVideo()) return;
    NativeVoiceCallService.setCameraActive(getApplicationContext(), callId, true);
    NativeVoiceCallAgoraEngine.resumeLocalCamera(callId);
    state.localPausedForBackground = false;
    NativeVoiceCallLog.info("video_upgrade_resumed_foreground", callId, "reason=" + reason);
    applyVideoUi();
  }

  /**
   * F4 — 화면 밖(PiP·홈·화면 꺼짐)에서는 미리보기를 내려 두고 미리보기 카메라만 멈춘다. 상대에게는 원래 안 나가던
   * 화면이라 아무것도 바뀌지 않는다. Telegram 이 이때 카메라를 계속 켜 두는지는 코드로 확인 못 함 → 멈추는 쪽(설계 §17 F4).
   */
  private void suspendVideoPreview(String reason) {
    if (!videoPreviewOpen || videoPreviewSuspended) return;
    videoPreviewSuspended = true;
    if (videoUpgradeInFlight) videoPreviewSuspendedDuringShare = true;
    if (videoPreview != null) videoPreview.setVisibility(View.GONE);
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.peek(callId);
    if (state == null || !state.localPublishing) NativeVoiceCallAgoraEngine.pauseLocalCamera(callId);
    NativeVoiceCallLog.info("video_upgrade_preview_suspended", callId, "reason=" + reason);
  }

  /** F4 — 화면으로 돌아오면 내려 둔 미리보기를 다시 보이고 미리보기 카메라를 켠다(공유는 하지 않는다). */
  private void resumeVideoPreviewIfSuspended(String reason) {
    if (!videoPreviewOpen || !videoPreviewSuspended) return;
    if (isInPictureInPictureMode() || !isConnectedForVideo()) return;
    if (dockMode) {
      // 감사 2 — 작은 띠(Dock) 상태로 돌아오면 전체 화면 미리보기를 띄우지 않는다(이전처럼 닫음).
      closeVideoPreview("dock");
      return;
    }
    videoPreviewSuspended = false;
    if (videoPreview != null) videoPreview.setVisibility(View.VISIBLE);
    NativeVoiceCallService.setCameraActive(getApplicationContext(), callId, true);
    if (!NativeVoiceCallAgoraEngine.startLocalPreview(getApplicationContext(), callId, videoPreviewSurface)) {
      closeVideoPreview("preview_resume_failed");
      return;
    }
    NativeVoiceCallLog.info("video_upgrade_preview_resumed", callId, "reason=" + reason);
  }

  /** F1 — 양쪽 영상이 다 보일 때만 큰·작은 칸 자리를 바꾼다(Telegram VoIPFragment 863-874 · PrivateCallScreen 1108-1114). */
  private void onSmallVideoTapped() {
    if (inPipMode) return;
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.peek(callId);
    boolean both =
        state != null && state.remoteVideoOn() && state.localPublishing && !state.localPausedForBackground;
    if (!both) return;
    videoSwapped = !videoSwapped;
    NativeVoiceCallLog.info("video_upgrade_swap", callId, "swapped=" + videoSwapped);
    restartVideoChromeTimer();
    applyVideoUi();
  }

  /** F2 — 큰 칸 탭 = 버튼·이름 숨김/보임(Telegram VoIPFragment 780-796 · PrivateCallScreen 473-509). */
  private void onBigVideoTapped() {
    if (!videoLayoutActive || inPipMode || videoPreviewOpen) return;
    setVideoChromeHidden(!videoChromeHidden, "tap");
  }

  private void setVideoChromeHidden(boolean hidden, String reason) {
    mainHandler.removeCallbacks(hideVideoChrome);
    // 감사 4 — 미리보기·작은 창 중에는 숨기지 않고 시간도 다시 걸지 않는다(미리보기를 닫을 때 다시 건다).
    if (hidden && (!videoLayoutActive || videoPreviewOpen || inPipMode)) return;
    videoChromeHidden = hidden;
    if (!hidden && videoLayoutActive) mainHandler.postDelayed(hideVideoChrome, VIDEO_CHROME_HIDE_MS);
    NativeVoiceCallLog.info("video_upgrade_chrome", callId, "hidden=" + hidden + " reason=" + reason);
    applyVideoChromeVisibility();
  }

  /** 버튼을 누르면 자동 숨김을 다시 5초로(영상 통화 화면과 같음). */
  private void restartVideoChromeTimer() {
    if (!videoLayoutActive || videoChromeHidden) return;
    mainHandler.removeCallbacks(hideVideoChrome);
    mainHandler.postDelayed(hideVideoChrome, VIDEO_CHROME_HIDE_MS);
  }

  /** F3·F2 — 음성 버튼 줄 / 영상 버튼(오른쪽 아래 세로) / 숨김 상태를 화면에 반영. */
  private void applyVideoChromeVisibility() {
    if (!dockMode && mediaActions != null) {
      mediaActions.setVisibility(
          !videoLayoutActive && !inPipMode && mediaActionsWanted ? View.VISIBLE : View.GONE);
    }
    if (videoActions != null) {
      videoActions.setVisibility(videoLayoutActive && !videoChromeHidden ? View.VISIBLE : View.GONE);
    }
    if (!inPipMode && topBar != null) {
      topBar.setVisibility(videoLayoutActive && videoChromeHidden ? View.INVISIBLE : View.VISIBLE);
    }
    // 실기 R2(2026-12-01 00:08:40): 탭으로 버튼은 다시 나오는데 이름·시간이 안 나오던 결함 — 이름 칸도 여기서 함께.
    if (!inPipMode && infoBlock != null) {
      infoBlock.setVisibility(videoLayoutActive && videoChromeHidden ? View.INVISIBLE : View.VISIBLE);
    }
  }

  /** F3 — 오른쪽 아래 세로 버튼 모양: NativeVideoCallActivity.updateConnectedControlChrome 과 같은 아이콘·바탕·흐림. */
  private void updateVideoActionsChrome() {
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.peek(callId);
    boolean cameraOn = state != null && state.localPublishing && !state.localPausedForBackground;
    if (videoCameraButton != null) {
      videoCameraButton.setImageResource(cameraOn ? R.drawable.ic_call_video : R.drawable.ic_call_video_off);
      videoCameraButton.setContentDescription(
          getString(cameraOn ? R.string.dibay_video_camera_on : R.string.dibay_video_camera_off));
      videoCameraButton.setColorFilter(Color.WHITE);
      videoCameraButton.setEnabled(videoChromeEnabled);
      videoCameraButton.setAlpha(videoChromeEnabled ? 1f : 0.4f);
    }
    if (videoMicButton != null) {
      videoMicButton.setImageResource(micMutedChrome ? R.drawable.ic_call_mic_off : R.drawable.ic_call_mic_on);
      videoMicButton.setContentDescription(
          getString(micMutedChrome ? R.string.dibay_call_control_unmute : R.string.dibay_call_control_mute));
      videoMicButton.setColorFilter(Color.WHITE);
      videoMicButton.setEnabled(micChromeEnabled);
    }
    if (videoFlipButton != null) {
      videoFlipButton.setColorFilter(Color.WHITE);
      videoFlipButton.setEnabled(cameraOn);
      videoFlipButton.setAlpha(cameraOn ? 1f : 0.4f);
    }
    if (videoEndButton != null) videoEndButton.setColorFilter(Color.WHITE);
    if (pipMicView != null && pipMicView.getVisibility() == View.VISIBLE) {
      pipMicView.setImageResource(micMutedChrome ? R.drawable.ic_call_mic_off : R.drawable.ic_call_mic_on);
    }
  }

  /** F7 — 작은 창에서는 내 화면을 오른쪽 위에 작게(창 넓이의 약 10%, Telegram CallPipSelfView AREA_FRACTION 0.1). */
  private void layoutSmallVideo() {
    if (videoSmall == null) return;
    ViewGroup.LayoutParams raw = videoSmall.getLayoutParams();
    if (!(raw instanceof FrameLayout.LayoutParams)) return;
    FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) raw;
    if (videoSmallNormalParams == null) videoSmallNormalParams = new FrameLayout.LayoutParams(lp);
    int width;
    int height;
    int top;
    int end;
    if (inPipMode) {
      View root = findViewById(R.id.native_voice_call_root);
      int rootWidth = root != null ? root.getWidth() : 0;
      if (rootWidth <= 0) return;
      // 3:4 내 화면이 창 넓이의 10% → 폭 ≈ 창 폭 × 0.365(9:16 창 기준), Telegram 상한 0.42 이내.
      width = Math.round(rootWidth * 0.365f);
      height = Math.round(width * 4f / 3f);
      top = dp(6);
      end = dp(6);
    } else {
      width = videoSmallNormalParams.width;
      height = videoSmallNormalParams.height;
      top = videoSmallNormalParams.topMargin;
      end = videoSmallNormalParams.getMarginEnd();
    }
    if (lp.width == width && lp.height == height && lp.topMargin == top && lp.getMarginEnd() == end) return;
    lp.width = width;
    lp.height = height;
    lp.topMargin = top;
    lp.setMarginEnd(end);
    lp.gravity = Gravity.TOP | Gravity.END;
    videoSmall.setLayoutParams(lp);
  }

  /** 영상 화면 모양 — 하나라도 켜지면 영상(큰 화면 = 상대, 상대가 안 켰으면 나), 둘 다 끄면 음성 화면 모양. */
  private void applyVideoUi() {
    if (videoFull == null || videoSmall == null) return;
    NativeVoiceCallVideoUpgrade.State state =
        isConnectedForVideo() ? NativeVoiceCallVideoUpgrade.get(callId) : NativeVoiceCallVideoUpgrade.peek(callId);
    boolean connected = isConnectedForVideo();
    videoChromeEnabled = NativeVoiceCallVideoUpgrade.canTapVideo(connected, state);
    // 4단계: PiP 에서도 영상을 보인다(Telegram 시스템 PiP). Dock(PiP 불가 기기)은 음성 띠 그대로.
    boolean visibleSurface = connected && !dockMode;
    boolean remoteOn = state != null && state.remoteVideoOn();
    boolean localOn = state != null && state.localPublishing && !state.localPausedForBackground;
    videoActiveChrome = state != null && state.localPublishing;

    boolean bothVideo = remoteOn && localOn;
    if (!bothVideo) videoSwapped = false;
    // F1 — 바꾼 배치는 전체 화면에서만. 작은 창은 Telegram 처럼 큰 칸 = 상대 영상.
    boolean swap = videoSwapped && bothVideo && !inPipMode;
    NativeVoiceCallAgoraEngine.setLocalOnTop(!swap);
    if (visibleSurface && remoteOn) {
      NativeVoiceCallAgoraEngine.showRemoteVideo(getApplicationContext(), callId, swap ? videoSmall : videoFull);
      if (localOn) NativeVoiceCallAgoraEngine.attachLocalView(swap ? videoFull : videoSmall);
    } else {
      NativeVoiceCallAgoraEngine.hideRemoteVideo();
      // F7 — 작은 창에서 상대 영상이 없으면 큰 칸은 상대 이름(음성 작은 창 모양), 내 영상은 오른쪽 위 작은 칸.
      if (visibleSurface && localOn) NativeVoiceCallAgoraEngine.attachLocalView(inPipMode ? videoSmall : videoFull);
    }
    boolean anyVideo = visibleSurface && (remoteOn || localOn);
    boolean fullShown = visibleSurface && (remoteOn || (localOn && !inPipMode));
    boolean smallShown = visibleSurface && localOn && (inPipMode || remoteOn);
    videoFull.setVisibility(fullShown ? View.VISIBLE : View.GONE);
    videoSmall.setVisibility(smallShown ? View.VISIBLE : View.GONE);
    layoutSmallVideo();

    // F3 — 영상이 하나라도 보이면 오른쪽 아래 세로 버튼, 둘 다 꺼지면 아래 음성 버튼 줄.
    boolean layoutNow = anyVideo && !inPipMode;
    if (layoutNow != videoLayoutActive) {
      videoLayoutActive = layoutNow;
      videoChromeHidden = false;
      mainHandler.removeCallbacks(hideVideoChrome);
      if (layoutNow) mainHandler.postDelayed(hideVideoChrome, VIDEO_CHROME_HIDE_MS);
      NativeVoiceCallLog.info("video_upgrade_layout", callId, "video=" + layoutNow);
    }
    if (videoPreviewOpen && videoChromeHidden) {
      videoChromeHidden = false;
      mainHandler.removeCallbacks(hideVideoChrome);
    }
    applyVideoChromeVisibility();

    if (avatarFrameView != null && !inPipMode) avatarFrameView.setVisibility(anyVideo ? View.GONE : View.VISIBLE);
    if (infoBlock != null) {
      infoBlock.setGravity(fullShown && !inPipMode ? (Gravity.TOP | Gravity.CENTER_HORIZONTAL) : Gravity.CENTER);
      infoBlock.setPadding(0, fullShown && !inPipMode ? dp(56) : 0, 0, 0);
      int infoVisibility;
      if (inPipMode) {
        // F7 — 작은 창: 상대 영상이 보이면 영상만, 없으면 이름·상태·시간(지금 음성 작은 창과 같음).
        infoVisibility = visibleSurface && remoteOn ? View.INVISIBLE : View.VISIBLE;
      } else {
        infoVisibility = videoLayoutActive && videoChromeHidden ? View.INVISIBLE : View.VISIBLE;
      }
      infoBlock.setVisibility(infoVisibility);
    }
    if (pipMicView != null) {
      // F7 — 영상으로 바꾼 통화의 작은 창만 왼쪽 위 마이크 상태(영상 없는 음성 작은 창은 지금 그대로).
      boolean showMic = inPipMode && anyVideo;
      pipMicView.setVisibility(showMic ? View.VISIBLE : View.GONE);
      if (showMic) pipMicView.setImageResource(micMutedChrome ? R.drawable.ic_call_mic_off : R.drawable.ic_call_mic_on);
    }
    if (inPipMode && tapToVideoHint != null) tapToVideoHint.setVisibility(View.GONE);
    if (visibleSurface && !inPipMode && NativeVoiceCallVideoUpgrade.shouldShowTapToVideoHint(state)) {
      state.tapToVideoHintShown = true;
      if (tapToVideoHint != null) {
        tapToVideoHint.setVisibility(View.VISIBLE);
        mainHandler.removeCallbacks(hideTapToVideoHint);
        mainHandler.postDelayed(hideTapToVideoHint, TAP_TO_VIDEO_HINT_MS);
      }
    } else if (tapToVideoHint != null && (localOn || !remoteOn || !visibleSurface)) {
      tapToVideoHint.setVisibility(View.GONE);
    }
    com.dibay.app.call.NativeCallProximityOwner.onVideoActiveChanged(
        getApplicationContext(), callId, state != null && (state.localPublishing || remoteOn));
    updateControlChrome();
    refreshPipParams("video");
  }

  /**
   * PiP 카메라 버튼 — Telegram CallPipActions 처럼 미리보기 없이 바로 끄고 켠다. PiP 에 들어갈 때 카메라를 쓰던 통화만
   * 버튼이 보이므로 서버 통화 종류는 이미 영상이다.
   */
  private void onPipCameraTapped() {
    NativeVoiceCallVideoUpgrade.State state = NativeVoiceCallVideoUpgrade.peek(callId);
    if (state == null || !isConnectedForVideo()) return;
    if (state.localPublishing && !state.localPausedForBackground) {
      NativeVoiceCallLog.info("video_upgrade_pip_camera", callId, "next=off");
      turnOffLocalVideo("pip");
      return;
    }
    // 켜기는 서버가 이미 영상으로 기록한 통화만(새 통화로 화면이 다시 쓰인 틈에 남은 값으로 켜지지 않게 — 감사 4-2).
    if (!pipCameraEligible
        || !state.serverVideo
        || ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
            != PackageManager.PERMISSION_GRANTED) {
      return;
    }
    NativeVoiceCallLog.info("video_upgrade_pip_camera", callId, "next=on");
    if (state.localPausedForBackground) {
      resumeVideoAfterBackground("pip_camera");
      return;
    }
    NativeVoiceCallService.setCameraActive(getApplicationContext(), callId, true);
    FrameLayout target = state.remoteVideoOn() ? videoSmall : videoFull;
    if (!NativeVoiceCallAgoraEngine.startLocalPreview(getApplicationContext(), callId, target)
        || !NativeVoiceCallAgoraEngine.setLocalPublishing(callId, true)) {
      NativeVoiceCallAgoraEngine.stopLocalVideo(callId, "pip_camera_failed");
      NativeVoiceCallService.setCameraActive(getApplicationContext(), callId, false);
      return;
    }
    state.localPublishing = true;
    state.localPausedForBackground = false;
    applyVideoUi();
  }

  private boolean canOpenAppForAutoPip() {
    return !inPipMode
        && !dockMode
        && isAutoPipEligible()
        && NativeCallAppReturn.openAppAutoPipSupported(this);
  }

  /** §7 — 고정 전에 메신저를 startActivity(OPEN)로 열고 PiP 는 시스템 자동 PiP 에 맡긴다. 1.5초 안에 PiP 가 없으면 기록만. */
  private boolean openAppThenAutoPip(String source) {
    lastPipParamsKey = null; // 자동 PiP 켜짐을 확실히 다시 넘긴다
    refreshPipParams("app_return_open");
    appReturnRequestedAtMs = SystemClock.elapsedRealtime();
    skipUserLeavePipUntilMs = appReturnRequestedAtMs + SKIP_USER_LEAVE_WINDOW_MS;
    autoPipPendingSource = source;
    NativeVoiceCallLog.info("native_voice_app_return_open", callId, "source=" + source);
    if (!NativeCallAppReturn.openAppForAutoPip(this, callId, source)) {
      skipUserLeavePipUntilMs = 0L;
      autoPipPendingSource = null;
      return false;
    }
    mainHandler.removeCallbacks(autoPipMissedCheck);
    mainHandler.postDelayed(autoPipMissedCheck, AUTO_PIP_CHECK_MS);
    return true;
  }

  /** PiP 콜백·보조 타이머: 메신저가 이미 앞으로 왔으면 아무것도 안 하고, 아니면 1회 재시도(결과는 확인 로그). */
  private void confirmOrRetryAppReturn(String source, String trigger) {
    if (NativeCallAppReturn.isConfirmedSince(callId, appReturnRequestedAtMs)) {
      NativeVoiceCallLog.info(
          "native_voice_app_return_already_front", callId, "source=" + source + " trigger=" + trigger);
      return;
    }
    NativeCallAppReturn.bringAppToFront(this, callId, source + ":retry_" + trigger);
  }

  /** 스피커 설계 §13 — 엔진이 받아들였을 때만 세션·화면을 바꾼다 (마이크와 같은 계약). */
  private void onSpeakerTapped() {
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    if (session == null) return;
    boolean next = !session.speakerEnabled;
    if (!NativeVoiceCallAgoraEngine.setSpeakerEnabled(callId, next)) return;
    session.speakerEnabled = next;
    speakerEnabled = next;
    updateControlChrome();
  }

  /** 통화 화면 음소거 버튼·PiP 마이크 버튼 공통 (SSOT §3 — 같은 함수). */
  private void onMicTapped(String source) {
    if (!micChromeEnabled) return;
    // WP-3 NEW-28: apply real Agora mute first; only reflect UI/session on success.
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    if (session == null) return;
    boolean next = !session.micMuted;
    if (!NativeVoiceCallAgoraEngine.setMicMuted(callId, next)) {
      if (noticeOverlay != null) {
        noticeOverlay.show(NativeCallInAppNoticeOverlay.Event.MIC_MUTE_FAILED);
      }
      return;
    }
    session.micMuted = next;
    micMutedChrome = next;
    if (muteLabel != null) {
      muteLabel.setText(
          getString(next ? R.string.dibay_call_control_unmute : R.string.dibay_call_control_mute));
    }
    NativeVoiceCallLog.info("native_voice_mic_muted_changed", callId, "source=" + source + " muted=" + next);
    updateControlChrome();    refreshPipParams("mic");
  }

  /**
   * SSOT §3 — PiP 마이크 버튼. 통화 화면 버튼과 같은 함수를 부른다. 화면이 없으면(드문 경합) 아무것도 바꾸지 않고
   * 기록만 한다(통화 상태 불변).
   */
  public static void onPipAction(Context context, String callId, String action) {
    if (callId == null || action == null) return;
    new Handler(Looper.getMainLooper())
        .post(
            () -> {
              NativeVoiceCallActivity activity = activeRef.get();
              if (activity == null
                  || activity.isFinishing()
                  || activity.isDestroyed()
                  || !callId.equals(activity.callId)) {
                NativeVoiceCallLog.info(
                    "native_voice_pip_action_ignored", callId, "action=" + action + " reason=no_surface");
                return;
              }
              if (NativeVoiceCallActionReceiver.ACTION_PIP_MIC.equals(action)) {
                activity.onMicTapped("pip");
              } else if (NativeVoiceCallActionReceiver.ACTION_PIP_CAMERA.equals(action)) {
                activity.onPipCameraTapped();
              }
            });
  }

  private boolean isAutoPipEligible() {
    return !preparing
        && callId != null
        && !callId.isEmpty()
        && currentState == NativeVoiceCallRuntime.State.CONNECTED
        && !isFinishing();
  }

  private int maxPipActions() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return 0;
    try {
      return getMaxNumPictureInPictureActions();
    } catch (RuntimeException error) {
      return 3;
    }
  }

  private PictureInPictureParams buildPipParams(boolean autoEnter) {
    PipVideoState v = pipVideoState();
    return NativeVoiceCallPipPresenter.buildParams(
        this, callId, micMutedChrome, autoEnter, maxPipActions(), v.videoVisible, v.cameraEligible, v.cameraOn);
  }

  /** PiP 영상·카메라 버튼 상태(음성→영상 전환). PiP 밖에서는 지금 카메라를 쓰는지로 카메라 버튼 후보를 정한다. */
  private static final class PipVideoState {
    boolean videoVisible;
    boolean cameraEligible;
    boolean cameraOn;
  }

  private PipVideoState pipVideoState() {
    PipVideoState out = new PipVideoState();
    NativeVoiceCallVideoUpgrade.State s = NativeVoiceCallVideoUpgrade.peek(callId);
    if (s == null) return out;
    out.cameraOn = s.localPublishing && !s.localPausedForBackground;
    // F7 — 작은 창 큰 칸 = 상대 영상(없으면 상대 이름) → 9:16 은 상대 영상이 있을 때만.
    out.videoVisible = s.remoteVideoOn();
    out.cameraEligible = inPipMode ? pipCameraEligible : s.localPublishing;
    return out;
  }

  /** SSOT §4-1 — CONNECTED 동안만 자동 PiP, 마이크 상태가 바뀌면 PiP 버튼 갱신. 키가 같으면 다시 넘기지 않는다. */
  private void refreshPipParams(String reason) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
    if (callId == null || callId.isEmpty() || preparing) return;
    if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return;
    boolean autoEnter = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && isAutoPipEligible();
    // callId 포함 — 같은 화면이 새 통화로 다시 쓰여도(onNewIntent) PiP 버튼이 이전 callId 를 들고 있지 않게.
    PipVideoState v = pipVideoState();
    String key =
        callId
            + "|"
            + CallPipActionPlan.stateKey(
                CallPipActionPlan.plan(v.cameraEligible, v.cameraOn, maxPipActions()),
                micMutedChrome,
                v.cameraOn,
                autoEnter)
            + "|v="
            + v.videoVisible;
    if (key.equals(lastPipParamsKey)) return;
    PictureInPictureParams params = buildPipParams(autoEnter);
    if (params == null) return;
    try {
      setPictureInPictureParams(params);
      lastPipParamsKey = key;
      NativeVoiceCallLog.info("native_voice_pip_params_set", callId, "reason=" + reason + " autoEnter=" + autoEnter);
    } catch (RuntimeException error) {
      NativeVoiceCallLog.warn(
          "native_voice_pip_params_failed", callId, "err=" + error.getClass().getSimpleName());
    }
  }

  private void onEndTapped() {
    if (preparing && attemptId != null && !attemptId.isEmpty()) {
      NativeVoiceCallRuntime.abandonPreparingFromUi(this, attemptId, "end_button");
      return;
    }
    NativeVoiceCallRuntime.end(this, callId);
  }

  private void applyPreparingPresentation() {
    currentState = NativeVoiceCallRuntime.State.CONNECTING;
    String peer =
        preparingPeerName != null && !preparingPeerName.trim().isEmpty()
            ? IncomingCallUiCopy.sanitizeNickname(preparingPeerName.trim())
            : "DIBAY";
    if (peer.isEmpty()) peer = "DIBAY";
    peerNameView.setText(peer);
    statusView.setText(getString(R.string.dibay_voice_call_dialing));
    avatarInitialView.setText(IncomingCallUiCopy.peerInitial(peer));
    incomingActions.setVisibility(View.GONE);
    mediaActionsWanted = true;
    mediaActions.setVisibility(View.VISIBLE);
    micChromeEnabled = false;
    stopDurationTimer();
    connectedAtElapsedMs = 0L;
    durationView.setVisibility(View.GONE);
    if (endLabelView != null) endLabelView.setText(R.string.dibay_voice_call_cancel);
    updateControlChrome();
  }

  private void applyState(NativeVoiceCallRuntime.State state) {
    if (preparing) {
      applyPreparingPresentation();
      return;
    }
    currentState = state;
    if (state != NativeVoiceCallRuntime.State.CONNECTED && dockMode) {
      hideDock("state_change");
    }
    if (state == NativeVoiceCallRuntime.State.ENDING
        || state == NativeVoiceCallRuntime.State.ENDED
        || state == NativeVoiceCallRuntime.State.FAILED) {
      detachDockView();
    }
    if (dockMode && state == NativeVoiceCallRuntime.State.CONNECTED) {
      applyDockPresentation();
      return;
    }
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    NativeVoiceCallUiPresenter.Model model = NativeVoiceCallUiPresenter.build(this, session, state);
    micChromeEnabled = model.micChromeEnabled;
    // WP-3 NEW-28: restore mute chrome from the session so Activity recreation keeps the real state.
    if (session != null) micMutedChrome = session.micMuted;
    // 스피커 설계 §13: 화면이 다시 만들어져도 세션의 스피커 상태로 표시.
    if (session != null) speakerEnabled = session.speakerEnabled;
    peerNameView.setText(model.peerName);
    statusView.setText(model.statusText);
    avatarInitialView.setText(model.avatarInitial);
    incomingActions.setVisibility(model.showIncomingActions ? View.VISIBLE : View.GONE);
    mediaActionsWanted = model.showMediaActions;
    mediaActions.setVisibility(model.showMediaActions ? View.VISIBLE : View.GONE);
    if (model.showDuration) {
      ensureConnectedAt();
      durationView.setVisibility(View.VISIBLE);
      startDurationTimer();
    } else {
      stopDurationTimer();
      connectedAtElapsedMs = 0L;
      durationView.setVisibility(View.GONE);
    }
    updateControlChrome();
    syncMinimizeButton();
    if (inPipMode) applyPipUiMode(true);
    boolean dialing =
        session != null && session.initiator && state == NativeVoiceCallRuntime.State.CONNECTING;
    if (endLabelView != null) {
      endLabelView.setText(dialing ? R.string.dibay_voice_call_cancel : R.string.dibay_call_end_call);
    }
    refreshPipParams("state_" + state.name().toLowerCase(java.util.Locale.ROOT));
    // SSOT §6 — 연결된 동안만 최근 앱에 통화 카드, 그 밖은 숨김(잔류 0).
    CallRecentsCardPresenter.apply(
        this,
        state == NativeVoiceCallRuntime.State.CONNECTED && !isFinishing(),
        session != null ? session.callerName : null,
        "voice:" + state.name().toLowerCase(java.util.Locale.ROOT));
    if (state != NativeVoiceCallRuntime.State.CONNECTED && videoPreviewOpen) closeVideoPreview("state_change");
    applyVideoUi();
  }

  /** 첫 연결 시각을 callId 별로 기억 — 화면을 다시 만들어도 시간이 이어진다. */
  private void ensureConnectedAt() {
    if (connectedAtElapsedMs > 0L) return;
    Long saved = callId != null ? CONNECTED_AT_BY_CALL.get(callId) : null;
    connectedAtElapsedMs = saved != null ? saved : SystemClock.elapsedRealtime();
    if (callId != null) CONNECTED_AT_BY_CALL.put(callId, connectedAtElapsedMs);
  }

  /** 줄이기 버튼 — 연결 후 전체화면에서만. */
  private void syncMinimizeButton() {
    if (minimizeButton == null) return;
    boolean show =
        !preparing
            && currentState == NativeVoiceCallRuntime.State.CONNECTED
            && !inPipMode
            && !dockMode
            && !isFinishing();
    minimizeButton.setVisibility(show ? View.VISIBLE : View.GONE);
  }

  /** S2 P2 — PiP 창에는 상대 이름·상태·시간만 (버튼·아바타·Dock 숨김). 해제 시 applyState 가 복원. */
  private void applyPipUiMode(boolean enabled) {
    View avatarFrame = avatarInitialView != null ? (View) avatarInitialView.getParent() : null;
    if (enabled) {
      if (dockMode) {
        dockMode = false;
        if (dockRoot != null) dockRoot.setVisibility(View.GONE);
      }
      if (incomingActions != null) incomingActions.setVisibility(View.GONE);
      if (mediaActions != null) mediaActions.setVisibility(View.GONE);
      if (avatarFrame != null) avatarFrame.setVisibility(View.GONE);
      if (topBar != null) topBar.setVisibility(View.GONE);
      return;
    }
    if (avatarFrame != null) avatarFrame.setVisibility(View.VISIBLE);
    if (topBar != null) topBar.setVisibility(View.VISIBLE);
    if (currentState != null) applyState(currentState);
  }

  private void updateControlChrome() {
    updateVideoActionsChrome();
    if (speakerButton == null || videoButton == null || muteButton == null || endButton == null) return;
    applyMediaDisk(speakerButton, speakerEnabled, false, false);
    speakerButton.setImageResource(
        speakerEnabled ? R.drawable.ic_call_speaker_on : R.drawable.ic_call_speaker_off);

    applyMediaDisk(videoButton, videoActiveChrome, !videoChromeEnabled, false);
    videoButton.setImageResource(R.drawable.ic_call_video);
    videoButton.setEnabled(videoChromeEnabled);

    boolean micActive = !micMutedChrome;
    applyMediaDisk(muteButton, micActive, !micChromeEnabled, false);
    muteButton.setImageResource(micActive ? R.drawable.ic_call_mic_on : R.drawable.ic_call_mic_off);
    muteButton.setEnabled(micChromeEnabled);
    if (muteLabel != null) {
      muteLabel.setText(
          getString(
              !micChromeEnabled
                  ? R.string.dibay_call_control_mute
                  : (micMutedChrome
                      ? R.string.dibay_call_control_unmute
                      : R.string.dibay_call_control_mute)));
    }

    applyMediaDisk(endButton, false, false, true);
    endButton.setImageResource(R.drawable.ic_call_end);
  }

  private void applyMediaDisk(ImageButton button, boolean active, boolean disabled, boolean danger) {
    int iconColor;
    if (danger) {
      button.setBackgroundResource(R.drawable.bg_call_control_danger);
      iconColor = Color.WHITE;
      button.setAlpha(1f);
    } else if (disabled) {
      button.setBackgroundResource(R.drawable.bg_call_control_neutral);
      iconColor = Color.WHITE;
      button.setAlpha(0.4f);
    } else {
      button.setAlpha(1f);
      if (active) {
        button.setBackgroundResource(R.drawable.bg_call_control_active);
        iconColor = ContextCompat.getColor(this, R.color.dibay_call_control_active_icon);
      } else {
        button.setBackgroundResource(R.drawable.bg_call_control_neutral);
        iconColor = Color.WHITE;
      }
    }
    button.setImageTintList(ColorStateList.valueOf(iconColor));
  }

  /**
   * S2 §12.3 — 「작게 하기」 공통 규칙: PiP 시도 → 실패 시 기존 Dock. Dock 동작·표시 조건은 기존 그대로.
   * 홈·최근앱(user_leave)은 이것만, 뒤로·줄이기 버튼은 minimizeToApp 이 이어서 앱을 앞으로 가져온다.
   */
  private boolean minimizeConnectedCall(String source) {
    if (!isDockEligible()) {
      NativeVoiceCallLog.info("native_voice_minimize_blocked", callId, "source=" + source + " state=" + currentState);
      return false;
    }
    if (tryEnterPip(source)) {
      NativeVoiceCallLog.info("native_voice_minimize_pip", callId, "source=" + source);
      return true;
    }
    showDock(source);
    boolean minimized = dockMode;
    NativeVoiceCallLog.info(
        minimized ? "native_voice_minimize_dock" : "native_voice_minimize_failed",
        callId,
        "source=" + source);
    return minimized;
  }

  /** 뒤로·줄이기 버튼 (CONNECTED): 기존 작게 하기(PiP→Dock) 후 앱(메신저)을 앞으로. 통화 종료 없음. */
  private boolean minimizeToApp(String source) {
    if (!isDockEligible()) return false;
    // 원인·설계: docs/audit/call-back-app-return-root-cause-2026-11-12.md §7
    // PiP 를 먼저 요청하면 앱 프로세스가 「고정」으로 판정돼 메신저를 못 올리고(§1),
    // moveToFront 는 TO_FRONT 라 PiP2 가 자동 PiP 를 안 한다(§2·§3). 그래서 고정 전에 메신저를 startActivity(OPEN)로 연다.
    if (canOpenAppForAutoPip() && openAppThenAutoPip(source)) return true;
    boolean pip = tryEnterPip(source);
    if (pip) {
      // 복귀 요청은 PiP 요청이 수락된 지금(통화 화면이 아직 보이고 고정되기 전) 보낸다.
      // PiP 가 뜬 뒤에 보내면 Android 가 「보이는 화면이 PiP 뿐」이라 막는다(BAL_BLOCK).
      // PiP 콜백·보조 타이머는 확인 전용. docs/audit/call-back-app-return-bal-design-2026-11-12.md §2·§5
      appReturnRequestedAtMs = SystemClock.elapsedRealtime();
      NativeCallAppReturn.bringAppToFront(this, callId, source);
      pendingAppReturnSource = source;
      mainHandler.removeCallbacks(appReturnAfterPipFallback);
      mainHandler.postDelayed(appReturnAfterPipFallback, APP_RETURN_AFTER_PIP_FALLBACK_MS);
      NativeVoiceCallLog.info("native_voice_minimize_pip", callId, "source=" + source + " appReturn=requested");
      return true;
    }
    showDock(source + "_pip_fallback");
    NativeVoiceCallLog.info("native_voice_minimize_dock", callId, "source=" + source + " appReturn=now");
    NativeCallAppReturn.bringAppToFront(this, callId, source);
    return true;
  }

  private boolean tryEnterPip(String source) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
    if (inPipMode || isInPictureInPictureMode()) return true;
    if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)) return false;
    PictureInPictureParams params =
        buildPipParams(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && isAutoPipEligible());
    if (params == null) return false;
    try {
      boolean entered = enterPictureInPictureMode(params);
      NativeVoiceCallLog.info(
          entered ? "native_voice_pip_request_accepted" : "native_voice_pip_request_rejected",
          callId,
          "source=" + source);
      return entered;
    } catch (RuntimeException error) {
      NativeVoiceCallLog.warn(
          "native_voice_pip_enter_failed", callId, "err=" + error.getClass().getSimpleName());
      return false;
    }
  }

  private void attachDockView() {
    if (dockRoot != null) return;
    FrameLayout root = findViewById(R.id.native_voice_call_root);
    if (root == null) return;
    dockRoot = getLayoutInflater().inflate(R.layout.layout_native_call_dock, root, false);
    FrameLayout.LayoutParams params =
        new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT);
    params.gravity = Gravity.TOP;
    params.setMargins(dp(12), dp(12), dp(12), 0);
    dockRoot.setVisibility(View.GONE);
    root.addView(dockRoot, params);
  }

  private boolean isDockEligible() {
    return callId != null
        && !callId.isEmpty()
        && currentState == NativeVoiceCallRuntime.State.CONNECTED
        && !isFinishing();
  }

  private void showDock(String source) {
    if (!isDockEligible()) {
      NativeVoiceCallLog.info(
          "native_voice_dock_blocked", callId, "source=" + source + " state=" + currentState);
      return;
    }
    if (dockMode) return;
    dockMode = true;
    applyDockPresentation();
    syncMinimizeButton();
    applyCallScreenKeepAwake("dock_shown");
    NativeVoiceCallLog.info("native_voice_dock_shown", callId, "source=" + source);
  }

  private void hideDock(String source) {
    if (!dockMode) return;
    dockMode = false;
    if (dockRoot != null) dockRoot.setVisibility(View.GONE);
    syncMinimizeButton();
    applyCallScreenKeepAwake("dock_hidden");
    NativeVoiceCallLog.info("native_voice_dock_hidden", callId, "source=" + source);
    if (currentState != null && currentState != NativeVoiceCallRuntime.State.CONNECTED) {
      return;
    }
    if (currentState != null) applyState(currentState);
  }

  private void detachDockView() {
    if (dockRoot == null) return;
    if (dockRoot.getParent() instanceof FrameLayout) {
      ((FrameLayout) dockRoot.getParent()).removeView(dockRoot);
    }
    dockRoot = null;
    dockMode = false;
  }

  private void applyDockPresentation() {
    if (!dockMode || !isDockEligible() || dockRoot == null) return;
    NativeVoiceCallRuntime.Session session = NativeVoiceCallRuntime.getSession(callId);
    String durationText =
        connectedAtElapsedMs > 0L
            ? NativeVoiceCallDockPresenter.formatDuration(connectedAtElapsedMs)
            : durationView != null ? String.valueOf(durationView.getText()) : "00:00";
    NativeVoiceCallDockPresenter.Model model =
        NativeVoiceCallDockPresenter.build(this, session, durationText);
    NativeVoiceCallDockPresenter.bind(
        dockRoot,
        model,
        v -> {
          NativeVoiceCallLog.info("native_voice_dock_resume", callId);
          hideDock("resume_button");
        },
        v -> {
          NativeVoiceCallLog.info("end_tapped", callId, "source=dock");
          NativeVoiceCallRuntime.end(NativeVoiceCallActivity.this, callId);
        });
    if (mediaActions != null) mediaActions.setVisibility(View.GONE);
    dockRoot.setVisibility(View.VISIBLE);
    dockRoot.bringToFront();
    dockRoot.setTranslationZ(32f);
    ensureConnectedAt();
    startDurationTimer();
  }

  private void startDurationTimer() {
    mainHandler.removeCallbacks(durationTick);
    updateDurationLabel();
    mainHandler.postDelayed(durationTick, 1000L);
  }

  private void stopDurationTimer() {
    mainHandler.removeCallbacks(durationTick);
  }

  private void updateDurationLabel() {
    if (connectedAtElapsedMs <= 0L || durationView == null) return;
    long elapsedSec = Math.max(0L, (SystemClock.elapsedRealtime() - connectedAtElapsedMs) / 1000L);
    long minutes = elapsedSec / 60L;
    long seconds = elapsedSec % 60L;
    String label = String.format(Locale.getDefault(), "%02d:%02d", minutes, seconds);
    durationView.setText(label);
    if (dockMode && dockRoot != null) {
      NativeVoiceCallDockPresenter.updateDuration(dockRoot, label);
    }
  }

  private int dp(int value) {
    return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
  }
}
