package com.dibay.app.nativevoice;

import android.content.Context;
import com.dibay.app.nativecall.NativeAgoraEngineLifecycle;
import io.agora.rtc2.ChannelMediaOptions;
import io.agora.rtc2.Constants;
import io.agora.rtc2.IRtcEngineEventHandler;
import io.agora.rtc2.RtcEngine;
import io.agora.rtc2.RtcEngineConfig;
import io.agora.rtc2.video.VideoCanvas;
import android.os.Handler;
import android.os.Looper;
import android.view.SurfaceView;
import android.view.ViewGroup;
import java.util.concurrent.CountDownLatch;

/** Agora Android SDK wrapper for voice-only Native Runtime. */
public final class NativeVoiceCallAgoraEngine {
  public interface Listener {
    void onConnected();

    void onDisconnected(String reason);

    void onError(String reason);

    /** Remote peer left the channel (USER_OFFLINE_QUIT). Not network drop. */
    void onRemotePeerLeft(String reason);
  }

  /**
   * 음성→영상 전환(레거시 방식) 신호 — 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §4-2·§11.
   * 영상 모듈이 꺼진 음성 접속에서도 상대가 카메라를 켜면 onUserEnableVideo·onUserEnableLocalVideo·onUserMuteVideo 가
   * 즉시 온다(0단계 실기 0.56초). 콜백은 메인 스레드로 보낸다.
   */
  public interface VideoListener {
    void onRemoteCameraEnabled(String callId, boolean enabled);

    void onRemoteVideoMuted(String callId, boolean muted);

    void onRemoteFirstFrame(String callId);

    /** 영상 받기를 켠 뒤의 원격 영상 상태(시작·중지) — 지원 중단 콜백이 안 오는 경우 보조. */
    void onRemoteVideoState(String callId, boolean on);
  }

  private static final Handler MAIN = new Handler(Looper.getMainLooper());
  private static volatile VideoListener videoListener;
  /** 이번 통화에서 영상 모듈을 켰는지 — 켠 통화만 끝날 때 카메라·영상을 정리한다(음성만 쓴 통화는 기존 경로 그대로). */
  private static boolean videoUsedThisCall;
  /** 이번 통화에서 내 카메라 캡처가 켜져 있는지(미리보기·송출). 받기만 하는 쪽은 false → 캡처를 켜지 않는다. */
  private static boolean localCameraOn;
  /** 이번 통화에서 상대 영상 받기(enableVideo·autoSubscribeVideo)를 이미 켰는지 — 다시 그릴 때마다 반복하지 않는다. */
  private static boolean remoteSubscribedThisCall;
  private static SurfaceView localView;
  private static SurfaceView remoteView;
  /**
   * 설계 §17 F1 — 작은 칸에 들어간 쪽이 위 겹(media overlay)이어야 보인다. 기본 = 내 영상이 작은 칸.
   * SurfaceView 겹 순서는 창에 붙기 전에만 바뀌므로, 바꿀 때 두 화면을 떼고 화면 쪽이 새 칸에 다시 붙인다.
   */
  private static boolean localOnTop = true;

  private static final Object LOCK = new Object();
  private static final String LANE = "voice";
  private static RtcEngine engine;
  /** {@link NativeAgoraEngineLifecycle} epoch in which {@link #engine} was created. */
  private static long engineEpoch = -1L;
  private static String activeCallId;
  private static Listener listener;
  private static boolean callerJoinActive;
  private static int remoteUid;
  /** App context of the current join — media evidence PATCH only. */
  private static Context evidenceContext;
  /**
   * leaveChannel in flight — join awaits this (usually ms). Cleanup must never await.
   *
   * <p>Normal leave does NOT call {@link RtcEngine#destroy()}: destroy is process-global and can
   * stall ~seconds on OEM devices, which previously blocked end UX and re-dial. Engine is reused
   * across calls; destroy only via {@link #releaseZombieEngine(String)}.
   */
  private static volatile CountDownLatch pendingChannelLeave;

  private NativeVoiceCallAgoraEngine() {}

  public static void join(
      Context context, String callId, NativeVoiceCallApi.TokenConnection token, Listener nextListener) {
    joinInternal(context, callId, token, nextListener, false);
  }

  public static void joinCaller(
      Context context, String callId, NativeVoiceCallApi.TokenConnection token, Listener nextListener) {
    joinInternal(context, callId, token, nextListener, true);
  }

  private static void joinInternal(
      Context context,
      String callId,
      NativeVoiceCallApi.TokenConnection token,
      Listener nextListener,
      boolean caller) {
    if (context == null || callId == null || token == null) return;
    String sid = callId.trim();
    if (sid.isEmpty()) return;
    synchronized (LOCK) {
      listener = nextListener;
      activeCallId = sid;
      callerJoinActive = caller;
      remoteUid = 0;
      evidenceContext = context.getApplicationContext();
      videoUsedThisCall = false;
      localCameraOn = false;
      remoteSubscribedThisCall = false;
    }
    if (caller) {
      NativeVoiceCallLog.info("caller_agora_native_join_start", sid, "channel=" + token.channelName);
    } else {
      NativeVoiceCallLog.info("agora_native_join_start", sid, "channel=" + token.channelName);
    }
    new Thread(
            () -> {
              try {
                NativeVoiceCallAgoraEngine.awaitPendingChannelLeave(sid);
                RtcEngine rtc = ensureEngine(context.getApplicationContext(), token.appId, sid);
                if (rtc == null) return;
                rtc.enableAudio();
                // WP-3 NEW-28: engine is reused across calls — every call starts unmuted.
                int unmute = rtc.muteLocalAudioStream(false);
                NativeVoiceCallLog.info("native_voice_mic_mute_reset", sid, "result=" + unmute);
                rtc.disableVideo();
                rtc.setDefaultAudioRoutetoSpeakerphone(false);
                NativeVoiceCallLog.info("audio_route_applied", sid, "speaker=false");

                ChannelMediaOptions options = new ChannelMediaOptions();
                options.channelProfile = Constants.CHANNEL_PROFILE_COMMUNICATION;
                options.clientRoleType = Constants.CLIENT_ROLE_BROADCASTER;
                options.autoSubscribeAudio = true;
                options.autoSubscribeVideo = false;
                options.publishMicrophoneTrack = true;
                options.publishCameraTrack = false;
                if (caller) {
                  NativeVoiceCallLog.info("local_audio_publish_success", sid);
                }
                if (com.dibay.app.nativecall.NativeCallDebugHooks.shouldForceJoinFailure(context)) {
                  fail(sid, "forced_test_join_failure");
                  return;
                }
                int result =
                    rtc.joinChannelWithUserAccount(
                        token.token != null ? token.token : "",
                        token.channelName,
                        token.uid,
                        options);
                if (result != 0) {
                  fail(sid, "join_return=" + result);
                }
              } catch (Exception error) {
                fail(sid, error.getClass().getSimpleName());
              }
            })
        .start();
  }

  /**
   * 스피커 설계 §13 — 현재 통화에 스피커를 적용한다. 마이크(setMicMuted)와 같은 계약.
   *
   * @return Agora 가 받아들였을 때만 true (호출자는 그때만 세션·화면을 바꾼다)
   */
  public static boolean setSpeakerEnabled(String callId, boolean enabled) {
    synchronized (LOCK) {
      if (engine == null
          || activeCallId == null
          || callId == null
          || !activeCallId.equals(callId.trim())) {
        NativeVoiceCallLog.warn(
            "speaker_toggle_rejected",
            callId != null ? callId : "unknown",
            "enabled=" + enabled + " reason=not_occupant occupant=" + activeCallId);
        return false;
      }
      int result = engine.setEnableSpeakerphone(enabled);
      NativeVoiceCallLog.info("speaker_toggle", activeCallId, "enabled=" + enabled + " result=" + result);
      if (result != 0) return false;
      NativeVoiceCallLog.info("audio_route_applied", activeCallId, "speaker=" + enabled);
      com.dibay.app.call.NativeCallProximityOwner.onSpeakerChanged(evidenceContext, activeCallId, enabled);
      return true;
    }
  }

  /**
   * WP-3 NEW-28: real microphone mute for the current occupant call.
   *
   * @return true only when Agora accepted the change (result 0); callers update UI state only then.
   */
  public static boolean setMicMuted(String callId, boolean muted) {
    synchronized (LOCK) {
      if (engine == null
          || activeCallId == null
          || callId == null
          || !activeCallId.equals(callId.trim())) {
        NativeVoiceCallLog.warn(
            "native_voice_mic_mute_rejected",
            callId != null ? callId : "unknown",
            "muted=" + muted + " reason=not_occupant occupant=" + activeCallId);
        return false;
      }
      int result = engine.muteLocalAudioStream(muted);
      NativeVoiceCallLog.info(
          "native_voice_mic_mute_applied", activeCallId, "muted=" + muted + " result=" + result);
      return result == 0;
    }
  }

  /** Guard-only: current Agora occupant callId, or null when unset. */
  public static String peekOccupantCallId() {
    synchronized (LOCK) {
      return activeCallId != null && !activeCallId.isEmpty() ? activeCallId : null;
    }
  }

  /**
   * Detach occupancy immediately, then schedule leaveChannel without blocking cleanup/UI.
   *
   * <p>Does not destroy the process-global RtcEngine (destroy stalls end/re-dial). Join awaits
   * {@link #awaitPendingChannelLeave(String)} then reuses the engine.
   *
   * <p>When {@code callId} is non-null and does not match the current occupant, skip leave so a
   * failed new dial cannot tear down a foreign live session's channel while that session map entry
   * still blocks {@code native_engine_busy}.
   */
  public static void leave(String callId, String reason) {
    Listener currentListener;
    String sid;
    RtcEngine engineToLeave;
    CountDownLatch latch;
    boolean releaseVideo;
    synchronized (LOCK) {
      String occupant = activeCallId;
      if (callId != null
          && !callId.trim().isEmpty()
          && occupant != null
          && !occupant.isEmpty()
          && !callId.trim().equals(occupant)) {
        NativeVoiceCallLog.info(
            "agora_leave_skip_foreign_occupant",
            callId.trim(),
            "occupant=" + occupant + " reason=" + (reason != null ? reason : ""));
        return;
      }
      currentListener = listener;
      sid = activeCallId;
      // 영상을 쓴 통화만 — 카메라 정리는 leave 스레드에서(종료 반응을 기다리게 하지 않음). 같은 잠금 안에서 지역 값으로.
      releaseVideo = videoUsedThisCall && engine != null;
      if (releaseVideo) detachVideoViewsLocked();
      listener = null;
      activeCallId = null;
      callerJoinActive = false;
      remoteUid = 0;
      engineToLeave = engine;
      latch = engineToLeave != null ? new CountDownLatch(1) : null;
      if (latch != null) {
        pendingChannelLeave = latch;
      }
    }
    if (engineToLeave != null) {
      if (sid != null) {
        NativeVoiceCallLog.info(
            "agora_leave_scheduled",
            sid,
            "thread="
                + Thread.currentThread().getName()
                + " reason="
                + (reason != null ? reason : "")
                + " destroy=false");
      }
      scheduleLeaveChannel(engineToLeave, sid, latch, releaseVideo);
    }
    if (sid != null) {
      NativeAgoraEngineLifecycle.releaseOwnership(LANE, sid);
    }
    if (currentListener != null && sid != null) {
      currentListener.onDisconnected(reason != null ? reason : "leave");
    }
  }

  public static void leave(String reason) {
    leave(null, reason);
  }

  /**
   * Reclaim engine with no occupant (zombie). Only path that may call {@link RtcEngine#destroy()}.
   *
   * @return true when a zombie engine was released
   */
  public static boolean releaseZombieEngine(String reason) {
    synchronized (LOCK) {
      if (engine == null) return false;
      if (activeCallId != null && !activeCallId.isEmpty()) return false;
    }
    // WP-3 NEW-29: the release goes through the process-wide lifecycle so it can never overlap a
    // new owner's create/join on either lane (RtcEngine.destroy() is process-global).
    long token = NativeAgoraEngineLifecycle.beginRelease(LANE, reason);
    if (token == NativeAgoraEngineLifecycle.RELEASE_REFUSED_OWNED) {
      return false;
    }
    RtcEngine engineToDestroy;
    CountDownLatch latch = null;
    synchronized (LOCK) {
      if (engine == null || (activeCallId != null && !activeCallId.isEmpty())) {
        if (token > 0) NativeAgoraEngineLifecycle.completeRelease(token, LANE);
        return false;
      }
      listener = null;
      remoteUid = 0;
      engineToDestroy = engine;
      engine = null;
      engineEpoch = -1L;
      if (token > 0) {
        latch = new CountDownLatch(1);
        pendingChannelLeave = latch;
      }
    }
    if (token > 0) {
      scheduleDestroyEngine(engineToDestroy, "zombie", latch, token);
    } else {
      // Another lane is already releasing the shared native engine: only drop our reference.
      NativeVoiceCallLog.info("engine_ref_dropped_release_in_progress", "zombie", "reason=" + reason);
    }
    return true;
  }

  /** Join-only: wait until prior leaveChannel finished so the next joinChannel is safe. */
  static void awaitPendingChannelLeave(String callId) {
    CountDownLatch latch = pendingChannelLeave;
    if (latch == null) return;
    String sid = callId != null ? callId : "unknown";
    NativeVoiceCallLog.info(
        "agora_leave_await_join", sid, "thread=" + Thread.currentThread().getName());
    try {
      latch.await();
    } catch (InterruptedException error) {
      Thread.currentThread().interrupt();
      NativeVoiceCallLog.warn("error_terminal", sid, "agora_leave_await_interrupted");
    }
  }

  private static void scheduleLeaveChannel(
      RtcEngine engineToLeave, String sid, CountDownLatch latch, boolean releaseVideo) {
    new Thread(
            () -> {
              try {
                if (releaseVideo) releaseVideoOffThread(engineToLeave, sid, "leave");
                if (sid != null) {
                  NativeVoiceCallLog.info(
                      "before_agora_leave", sid, "thread=" + Thread.currentThread().getName());
                }
                engineToLeave.leaveChannel();
                if (sid != null) {
                  NativeVoiceCallLog.info(
                      "after_agora_leave", sid, "thread=" + Thread.currentThread().getName());
                }
              } catch (RuntimeException error) {
                if (sid != null) {
                  NativeVoiceCallLog.warn(
                      "error_terminal", sid, "agora_leave=" + error.getClass().getSimpleName());
                }
              } finally {
                if (latch != null) {
                  latch.countDown();
                  synchronized (LOCK) {
                    if (pendingChannelLeave == latch) {
                      pendingChannelLeave = null;
                    }
                  }
                }
              }
            },
            "dibay-voice-agora-leave")
        .start();
  }

  private static void scheduleDestroyEngine(
      RtcEngine engineToDestroy, String sid, CountDownLatch latch, long releaseToken) {
    new Thread(
            () -> {
              try {
                if (sid != null) {
                  NativeVoiceCallLog.info(
                      "before_agora_leave", sid, "thread=" + Thread.currentThread().getName());
                }
                engineToDestroy.leaveChannel();
                if (sid != null) {
                  NativeVoiceCallLog.info(
                      "after_agora_leave", sid, "thread=" + Thread.currentThread().getName());
                  NativeVoiceCallLog.info(
                      "before_agora_destroy", sid, "thread=" + Thread.currentThread().getName());
                }
                if (NativeAgoraEngineLifecycle.mayDestroy(releaseToken)) {
                  RtcEngine.destroy();
                }
                if (sid != null) {
                  NativeVoiceCallLog.info(
                      "after_agora_destroy", sid, "thread=" + Thread.currentThread().getName());
                }
              } catch (RuntimeException error) {
                if (sid != null) {
                  NativeVoiceCallLog.warn(
                      "error_terminal", sid, "agora_leave=" + error.getClass().getSimpleName());
                }
              } finally {
                NativeAgoraEngineLifecycle.completeRelease(releaseToken, LANE);
                if (latch != null) {
                  latch.countDown();
                  synchronized (LOCK) {
                    if (pendingChannelLeave == latch) {
                      pendingChannelLeave = null;
                    }
                  }
                }
              }
            },
            "dibay-voice-agora-destroy")
        .start();
  }

  /**
   * WP-3 NEW-29: waits (join worker thread) until any in-progress engine release on either lane has
   * completed, then takes ownership. Returns null when the call stopped being the occupant while
   * waiting (ownership is handed back).
   */
  private static RtcEngine ensureEngine(Context context, String appId, String sid) throws Exception {
    awaitPendingChannelLeave(sid);
    long epoch = NativeAgoraEngineLifecycle.awaitReleaseAndAcquire(LANE, sid);
    synchronized (LOCK) {
      if (activeCallId == null || !activeCallId.equals(sid)) {
        NativeVoiceCallLog.info(
            "engine_acquire_abandoned", sid, "reason=occupant_changed occupant=" + activeCallId);
        NativeAgoraEngineLifecycle.releaseOwnership(LANE, sid);
        return null;
      }
      if (engine != null && engineEpoch == epoch) return engine;
      if (engine != null) {
        NativeVoiceCallLog.info(
            "engine_stale_epoch_dropped", sid, "engineEpoch=" + engineEpoch + " epoch=" + epoch);
        engine = null;
      }
      RtcEngineConfig config = new RtcEngineConfig();
      config.mContext = context;
      config.mAppId = appId;
      config.mEventHandler = EVENT_HANDLER;
      engine = RtcEngine.create(config);
      engineEpoch = epoch;
      engine.setChannelProfile(Constants.CHANNEL_PROFILE_COMMUNICATION);
      NativeVoiceCallLog.info("engine_created", sid, "epoch=" + epoch);
      return engine;
    }
  }

  private static final IRtcEngineEventHandler EVENT_HANDLER =
      new IRtcEngineEventHandler() {
        /** 근접 센서 S5 — 수화기일 때만 귀 근접 화면 끔 (이어폰·블루투스·스피커 전환 포함). */
        @Override
        public void onAudioRouteChanged(int routing) {
          String sid;
          Context ctx;
          synchronized (LOCK) {
            sid = activeCallId;
            ctx = evidenceContext;
          }
          if (sid == null || sid.isEmpty()) return;
          NativeVoiceCallLog.info("audio_route_changed", sid, "routing=" + routing);
          com.dibay.app.call.NativeCallProximityOwner.onAudioRouteChanged(ctx, sid, routing);
        }

        @Override
        public void onJoinChannelSuccess(String channel, int uid, int elapsed) {
          Listener currentListener;
          String sid;
          boolean callerJoin;
          synchronized (LOCK) {
            currentListener = listener;
            sid = activeCallId;
            callerJoin = callerJoinActive;
          }
          if (sid != null) {
            NativeVoiceCallLog.info(
                "agora_native_join_success", sid, "channel=" + channel + " uid=" + uid);
          }
          if (callerJoin) {
            if (sid != null) {
              NativeVoiceCallLog.info("caller_agora_local_join_success", sid, "awaiting_remote_user");
            }
            return;
          }
          if (currentListener != null) currentListener.onConnected();
        }

        @Override
        public void onUserJoined(int uid, int elapsed) {
          Listener currentListener;
          String sid;
          boolean callerJoin;
          Context evidenceApp;
          synchronized (LOCK) {
            currentListener = listener;
            sid = activeCallId;
            callerJoin = callerJoinActive;
            evidenceApp = evidenceContext;
            if (uid != 0) remoteUid = uid;
          }
          // Server media evidence (caller AND callee) — additive; listener behavior below unchanged.
          if (sid != null && uid != 0) {
            NativeVoiceCallApi.reportMediaConnectedOnce(evidenceApp, sid, uid);
          }
          if (!callerJoin || sid == null || uid == 0) return;
          NativeVoiceCallLog.info("remote_user_joined", sid, "uid=" + uid);
          if (currentListener != null) currentListener.onConnected();
        }

        @Override
        public void onUserEnableVideo(int uid, boolean enabled) {
          dispatchRemoteCamera(uid, enabled, "enable_video");
        }

        @Override
        public void onUserEnableLocalVideo(int uid, boolean enabled) {
          dispatchRemoteCamera(uid, enabled, "enable_local_video");
        }

        @Override
        public void onUserMuteVideo(int uid, boolean muted) {
          String sid = currentRemoteSid(uid);
          if (sid == null) return;
          NativeVoiceCallLog.info("video_upgrade_remote_mute", sid, "uid=" + uid + " muted=" + muted);
          VideoListener l = videoListener;
          if (l != null) MAIN.post(() -> l.onRemoteVideoMuted(sid, muted));
        }

        @Override
        public void onRemoteVideoStateChanged(int uid, int state, int reason, int elapsed) {
          String sid = currentRemoteSid(uid);
          if (sid == null) return;
          NativeVoiceCallLog.info(
              "video_upgrade_remote_state", sid, "uid=" + uid + " state=" + state + " reason=" + reason);
          // Agora 4.x: state 1 STARTING · 2 DECODING = 켜짐, 0 STOPPED 이면서 reason 5 REMOTE_MUTED · 7 REMOTE_OFFLINE = 꺼짐.
          Boolean on = null;
          if (state == 1 || state == 2) on = Boolean.TRUE;
          else if (state == 0 && (reason == 5 || reason == 7)) on = Boolean.FALSE;
          if (on == null) return;
          final boolean value = on;
          VideoListener l = videoListener;
          if (l != null) MAIN.post(() -> l.onRemoteVideoState(sid, value));
        }

        @Override
        public void onFirstRemoteVideoDecoded(int uid, int width, int height, int elapsed) {
          String sid = currentRemoteSid(uid);
          if (sid == null) return;
          NativeVoiceCallLog.info(
              "video_upgrade_remote_first_frame", sid, "uid=" + uid + " size=" + width + "x" + height);
          VideoListener l = videoListener;
          if (l != null) MAIN.post(() -> l.onRemoteFirstFrame(sid));
        }

        @Override
        public void onUserOffline(int uid, int reason) {
          Listener currentListener;
          String sid;
          int expectedUid;
          synchronized (LOCK) {
            currentListener = listener;
            sid = activeCallId;
            expectedUid = remoteUid;
          }
          if (sid == null || uid == 0 || uid != expectedUid) return;
          if (reason == Constants.USER_OFFLINE_QUIT) {
            NativeVoiceCallLog.info("agora_remote_user_offline_quit", sid, "uid=" + uid);
            if (currentListener != null) currentListener.onRemotePeerLeft("agora_user_offline_quit");
            return;
          }
          // 상대 앱이 죽거나 망이 끊겨 Agora 가 재연결을 기다린 뒤 내린 판정(DROPPED) — 통화를 끝낸다(iOS 와 같은 규칙).
          // 끝내지 않으면 상대는 돌아오지 않고 서버도 한쪽 신호만으로는 끝내지 않아 이 기기는 무기한 통화 중으로 남는다.
          // docs/audit/call-peer-dropped-end-design-2026-11-30.md
          if (com.dibay.app.nativecall.CallTerminationPolicy.isAgoraRemoteDroppedTerminal(reason)) {
            NativeVoiceCallLog.warn("agora_remote_user_offline_dropped", sid, "uid=" + uid + " reason=" + reason);
            if (currentListener != null) currentListener.onError("agora_remote_user_dropped reason=" + reason);
            return;
          }
          NativeVoiceCallLog.info(
              "agora_remote_user_offline_ignored", sid, "uid=" + uid + " reason=" + reason);
        }

        @Override
        public void onError(int err) {
          Listener currentListener;
          String sid;
          synchronized (LOCK) {
            currentListener = listener;
            sid = activeCallId;
          }
          // A7/I3 (call-termination-authority-audit §2-4): 치명 오류만 통화를 끝낸다(MEDIA_FATAL).
          // 그 외 오류 코드는 기록만 하고 SDK 자동 재연결에 맡긴다.
          if (!com.dibay.app.nativecall.CallTerminationPolicy.isAgoraFatalError(err)) {
            if (sid != null) NativeVoiceCallLog.warn("agora_error_nonfatal", sid, "agora_error=" + err);
            return;
          }
          if (sid != null) NativeVoiceCallLog.warn("error_terminal", sid, "agora_error=" + err);
          if (currentListener != null) currentListener.onError("agora_error=" + err);
        }

        @Override
        public void onConnectionStateChanged(int state, int reason) {
          Listener currentListener;
          String sid;
          synchronized (LOCK) {
            currentListener = listener;
            sid = activeCallId;
          }
          if (sid != null) {
            NativeVoiceCallLog.info("agora_connection_state", sid, "state=" + state + " reason=" + reason);
          }
          // 연결 실패(재연결 포기) = 치명. 끊김·재연결 중은 SDK 에 맡긴다.
          if (!com.dibay.app.nativecall.CallTerminationPolicy.isAgoraFatalConnectionState(state)) return;
          if (sid != null) {
            NativeVoiceCallLog.warn("error_terminal", sid, "agora_connection_failed reason=" + reason);
          }
          if (currentListener != null) currentListener.onError("agora_connection_failed reason=" + reason);
        }
      };

  // ---------------------------------------------------------------------------------------------
  // 음성→영상 전환(레거시 방식) — 같은 음성 접속 위에서 영상만 켠다(다시 접속 없음 → 소리 끊김 없음).
  // 순서는 검증된 영상 엔진(NativeVideoCallAgoraEngine)과 같다. 화면(View) 작업은 메인 스레드에서 부른다.
  // ---------------------------------------------------------------------------------------------

  public static void setVideoListener(VideoListener next) {
    videoListener = next;
  }

  private static String currentRemoteSid(int uid) {
    synchronized (LOCK) {
      if (activeCallId == null || activeCallId.isEmpty() || uid == 0) return null;
      return activeCallId;
    }
  }

  private static void dispatchRemoteCamera(int uid, boolean enabled, String source) {
    String sid = currentRemoteSid(uid);
    if (sid == null) return;
    NativeVoiceCallLog.info("video_upgrade_remote_camera", sid, "uid=" + uid + " enabled=" + enabled + " src=" + source);
    VideoListener l = videoListener;
    if (l != null) MAIN.post(() -> l.onRemoteCameraEnabled(sid, enabled));
  }

  private static RtcEngine occupantEngineLocked(String callId, String marker) {
    if (engine == null || activeCallId == null || callId == null || !activeCallId.equals(callId.trim())) {
      NativeVoiceCallLog.warn(
          marker, callId != null ? callId : "unknown", "reason=not_occupant occupant=" + activeCallId);
      return null;
    }
    return engine;
  }

  /** 미리보기 — 내 카메라를 켜서 화면에만 보인다(상대에게는 아직 안 나감). */
  public static boolean startLocalPreview(Context context, String callId, ViewGroup container) {
    if (context == null || container == null) return false;
    synchronized (LOCK) {
      RtcEngine rtc = occupantEngineLocked(callId, "video_upgrade_preview_rejected");
      if (rtc == null) return false;
      videoUsedThisCall = true;
      // 미리보기 = 상대에게 안 보임. 영상 모듈을 켜기 전에 송출 음소거를 명시(상대에 「영상 켜짐」 신호가 먼저 가지 않게).
      int muted = rtc.muteLocalVideoStream(true);
      int video = rtc.enableVideo();
      int local = rtc.enableLocalVideo(true);
      localCameraOn = true;
      if (localView == null) {
        localView = new SurfaceView(context);
        localView.setZOrderMediaOverlay(localOnTop);
        rtc.setupLocalVideo(new VideoCanvas(localView, VideoCanvas.RENDER_MODE_HIDDEN, 0));
      }
      moveView(localView, container);
      int preview = rtc.startPreview();
      NativeVoiceCallLog.info(
          "video_upgrade_preview_started",
          activeCallId,
          "mute=" + muted + " enableVideo=" + video + " enableLocal=" + local + " preview=" + preview);
      return video == 0 && local == 0 && preview == 0;
    }
  }

  /** 내 영상 화면을 다른 자리(미리보기 → 작은 창)로 옮긴다. */
  public static void attachLocalView(ViewGroup container) {
    if (container == null) return;
    synchronized (LOCK) {
      if (localView != null) moveView(localView, container);
    }
  }

  /** 상대에게 내 카메라를 보내기 시작/중단(카메라 장치는 그대로). */
  public static boolean setLocalPublishing(String callId, boolean publish) {
    synchronized (LOCK) {
      RtcEngine rtc = occupantEngineLocked(callId, "video_upgrade_publish_rejected");
      if (rtc == null) return false;
      ChannelMediaOptions options = new ChannelMediaOptions();
      options.publishCameraTrack = publish;
      int opt = rtc.updateChannelMediaOptions(options);
      int mute = rtc.muteLocalVideoStream(!publish);
      NativeVoiceCallLog.info(
          "video_upgrade_publish", activeCallId, "publish=" + publish + " options=" + opt + " mute=" + mute);
      return opt == 0 && mute == 0;
    }
  }

  /** 내 카메라 끄기 — 송출 중단 후 캡처 장치 끄기(Agora 공식 순서, 영상 엔진 :491-496 과 같음). */
  public static void stopLocalVideo(String callId, String reason) {
    synchronized (LOCK) {
      RtcEngine rtc = occupantEngineLocked(callId, "video_upgrade_stop_rejected");
      if (rtc == null) return;
      int mute = rtc.muteLocalVideoStream(true);
      ChannelMediaOptions options = new ChannelMediaOptions();
      options.publishCameraTrack = false;
      int opt = rtc.updateChannelMediaOptions(options);
      int stop = rtc.stopPreview();
      int local = rtc.enableLocalVideo(false);
      localCameraOn = false;
      detachView(localView);
      NativeVoiceCallLog.info(
          "video_upgrade_local_stopped",
          activeCallId,
          "reason=" + reason + " mute=" + mute + " options=" + opt + " stopPreview=" + stop + " enableLocal=" + local);
    }
  }

  /** 화면 밖(홈·뒤로·PiP)으로 갈 때 카메라 잠시 멈춤 — 상대에게는 「카메라 꺼짐」으로 보인다(Telegram 동일). */
  public static void pauseLocalCamera(String callId) {
    synchronized (LOCK) {
      RtcEngine rtc = occupantEngineLocked(callId, "video_upgrade_pause_rejected");
      if (rtc == null) return;
      int mute = rtc.muteLocalVideoStream(true);
      int local = rtc.enableLocalVideo(false);
      localCameraOn = false;
      NativeVoiceCallLog.info("video_upgrade_local_paused", activeCallId, "mute=" + mute + " enableLocal=" + local);
    }
  }

  /** 화면으로 돌아오면 다시 보냄 — enableLocalVideo(true) 뒤 송출 옵션을 다시 지정해야 상대에게 나간다. */
  public static void resumeLocalCamera(String callId) {
    synchronized (LOCK) {
      RtcEngine rtc = occupantEngineLocked(callId, "video_upgrade_resume_rejected");
      if (rtc == null) return;
      int local = rtc.enableLocalVideo(true);
      localCameraOn = true;
      int preview = rtc.startPreview();
      ChannelMediaOptions options = new ChannelMediaOptions();
      options.publishCameraTrack = true;
      int opt = rtc.updateChannelMediaOptions(options);
      int mute = rtc.muteLocalVideoStream(false);
      NativeVoiceCallLog.info(
          "video_upgrade_local_resumed",
          activeCallId,
          "enableLocal=" + local + " preview=" + preview + " options=" + opt + " mute=" + mute);
    }
  }

  public static boolean switchCamera(String callId) {
    synchronized (LOCK) {
      RtcEngine rtc = occupantEngineLocked(callId, "video_upgrade_flip_rejected");
      if (rtc == null) return false;
      int result = rtc.switchCamera();
      NativeVoiceCallLog.info("video_upgrade_camera_flip", activeCallId, "result=" + result);
      return result == 0;
    }
  }

  /** 상대 영상 받기 — 신호를 받은 순간에만 켠다(일반 음성 통화 접속 설정은 그대로). */
  public static boolean showRemoteVideo(Context context, String callId, ViewGroup container) {
    if (context == null || container == null) return false;
    synchronized (LOCK) {
      RtcEngine rtc = occupantEngineLocked(callId, "video_upgrade_remote_rejected");
      if (rtc == null) return false;
      if (remoteUid == 0) {
        NativeVoiceCallLog.warn("video_upgrade_remote_rejected", activeCallId, "reason=no_remote_uid");
        return false;
      }
      videoUsedThisCall = true;
      int video = 0;
      int opt = 0;
      int local = 0;
      if (!remoteSubscribedThisCall) {
        // 받기만 하는 쪽: 상대에 「영상 켜짐」 신호가 가지 않게 송출 음소거를 먼저, 캡처도 먼저 끈 뒤 영상 모듈을 켠다.
        if (!localCameraOn) {
          rtc.muteLocalVideoStream(true);
          rtc.enableLocalVideo(false);
        }
        video = rtc.enableVideo();
        if (!localCameraOn) local = rtc.enableLocalVideo(false);
        ChannelMediaOptions options = new ChannelMediaOptions();
        options.autoSubscribeVideo = true;
        opt = rtc.updateChannelMediaOptions(options);
        remoteSubscribedThisCall = video == 0 && opt == 0;
        NativeVoiceCallLog.info(
            "video_upgrade_remote_subscribed",
            activeCallId,
            "uid=" + remoteUid + " enableVideo=" + video + " enableLocal=" + local + " options=" + opt);
      }
      if (remoteView == null) {
        remoteView = new SurfaceView(context);
        remoteView.setZOrderMediaOverlay(!localOnTop);
        rtc.setupRemoteVideo(new VideoCanvas(remoteView, VideoCanvas.RENDER_MODE_HIDDEN, remoteUid));
      }
      moveView(remoteView, container);
      return video == 0 && opt == 0;
    }
  }

  /**
   * 설계 §17 F1 자리 바꾸기 — 작은 칸에 들어갈 쪽을 위 겹으로. 바뀌면 두 화면을 떼어 두고, 화면(applyVideoUi)이 곧바로
   * 새 칸에 다시 붙인다(송출·받기·엔진 상태는 그대로). 메인 스레드에서 부른다.
   */
  public static void setLocalOnTop(boolean onTop) {
    synchronized (LOCK) {
      if (localOnTop == onTop) return;
      localOnTop = onTop;
      if (localView != null) {
        detachView(localView);
        localView.setZOrderMediaOverlay(onTop);
      }
      if (remoteView != null) {
        detachView(remoteView);
        remoteView.setZOrderMediaOverlay(!onTop);
      }
    }
  }

  /** 상대 영상 화면만 뗀다(받기는 유지 — 다시 켜지면 같은 화면을 붙인다). */
  public static void hideRemoteVideo() {
    synchronized (LOCK) {
      detachView(remoteView);
    }
  }

  /** 화면이 다시 만들어졌을 때 기존 영상 화면을 새 자리에 다시 붙인다. */
  public static void reattachViews(ViewGroup localContainer, ViewGroup remoteContainer) {
    synchronized (LOCK) {
      if (localContainer != null && localView != null) moveView(localView, localContainer);
      if (remoteContainer != null && remoteView != null) moveView(remoteView, remoteContainer);
    }
  }

  /** 통화 종료 — 화면 연결만 즉시 끊는다(LOCK 보유). 카메라·영상 정리는 releaseVideoOffThread(leave 스레드). */
  private static void detachVideoViewsLocked() {
    final SurfaceView l = localView;
    final SurfaceView r = remoteView;
    localView = null;
    remoteView = null;
    localOnTop = true;
    videoUsedThisCall = false;
    localCameraOn = false;
    remoteSubscribedThisCall = false;
    MAIN.post(
        () -> {
          detachView(l);
          detachView(r);
        });
  }

  /** leave 스레드에서 leaveChannel 직전 — 이번 통화에서 영상을 썼으면 카메라·영상을 반드시 정리(엔진 재사용). */
  private static void releaseVideoOffThread(RtcEngine rtc, String sid, String reason) {
    try {
      rtc.muteLocalVideoStream(true);
      int stop = rtc.stopPreview();
      int local = rtc.enableLocalVideo(false);
      int disable = rtc.disableVideo();
      NativeVoiceCallLog.info(
          "video_upgrade_released",
          sid != null ? sid : "unknown",
          "reason=" + reason + " stopPreview=" + stop + " enableLocal=" + local + " disableVideo=" + disable);
    } catch (RuntimeException error) {
      NativeVoiceCallLog.warn(
          "video_upgrade_release_failed", sid != null ? sid : "unknown", "err=" + error.getClass().getSimpleName());
    }
  }

  /** 화면(Activity)이 사라질 때 영상 화면만 뗀다(엔진·통화는 그대로). */
  public static void detachViewsFromScreen() {
    synchronized (LOCK) {
      detachView(localView);
      detachView(remoteView);
    }
  }

  private static void moveView(SurfaceView view, ViewGroup container) {
    if (view == null || container == null) return;
    if (view.getParent() == container) return;
    detachView(view);
    container.addView(
        view,
        new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
  }

  private static void detachView(SurfaceView view) {
    if (view == null) return;
    if (view.getParent() instanceof ViewGroup) {
      ((ViewGroup) view.getParent()).removeView(view);
    }
  }

  private static void fail(String callId, String reason) {
    NativeVoiceCallLog.warn("error_terminal", callId, "reason=" + reason);
    Listener currentListener;
    synchronized (LOCK) {
      currentListener = listener;
    }
    if (currentListener != null) currentListener.onError(reason);
  }
}
