import AVFoundation
import Foundation
import AgoraRtcKit
import UIKit

protocol NativeVoiceCallAgoraEngineListener: AnyObject {
  func onLocalJoined()
  func onRemoteJoined()
  func onConnected()
  func onDisconnected(reason: String)
  func onError(reason: String)
}

/**
 * 음성 통화 중 영상 전환(레거시 앱 방식) — 통화별 상태 SSOT (Android `NativeVoiceCallVideoUpgrade` 와 같은 판정).
 * 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §3·§4 (Owner 「설계대로 진행」·「3단계 시작」 2026-11-30).
 * 상대에게 묻지 않는다: 내가 카메라를 켜면 상대 화면에 바로 보이고, 상대는 원하면 자기 카메라를 켠다.
 */
final class NativeVoiceCallVideoUpgradeState {
  /// 서버 heartbeat: 양쪽 앱 모두 전환 가능 + 서버 긴급 끄기 아님.
  var available = false
  var serverVideo = false
  var localPublishing = false
  var localPausedForBackground = false
  var remoteCameraEnabled = false
  var remoteVideoUnmuted = false
  var tapToVideoHintShown = false
  /// 받은 쪽도 스피커로(Telegram iOS) — 통화당 1회만 자동 전환.
  var remoteSpeakerApplied = false

  var remoteVideoOn: Bool { remoteCameraEnabled && remoteVideoUnmuted }
  var anyVideoOn: Bool { localPublishing || remoteVideoOn }
}

enum NativeVoiceCallVideoUpgrade {
  static let changedNotification = Notification.Name("DibayNativeVoiceCallVideoUpgradeChanged")
  private static let lock = NSLock()
  private static var states: [String: NativeVoiceCallVideoUpgradeState] = [:]

  /// 살아 있는 통화(런타임 세션이 이 통화)만 상태를 만든다 — 끝난 통화에 늦게 온 신호가 다시 만들지 않게.
  static func live(_ callId: String) -> NativeVoiceCallVideoUpgradeState? {
    let sid = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !sid.isEmpty else { return nil }
    lock.lock()
    defer { lock.unlock() }
    if let existing = states[sid] { return existing }
    guard NativeVoiceCallRuntime.shared.snapshot().session?.sessionId == sid else { return nil }
    let created = NativeVoiceCallVideoUpgradeState()
    states[sid] = created
    return created
  }

  static func peek(_ callId: String) -> NativeVoiceCallVideoUpgradeState? {
    let sid = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    lock.lock()
    defer { lock.unlock() }
    return states[sid]
  }

  static func clear(_ callId: String?) {
    guard let sid = callId?.trimmingCharacters(in: .whitespacesAndNewlines), !sid.isEmpty else { return }
    lock.lock()
    states.removeValue(forKey: sid)
    lock.unlock()
  }

  static func notifyChanged(_ callId: String) {
    let post = { NotificationCenter.default.post(name: changedNotification, object: nil, userInfo: ["callId": callId]) }
    if Thread.isMainThread { post() } else { DispatchQueue.main.async(execute: post) }
  }

  /// 연결된 1:1 음성 통화 + 양쪽 앱 전환 가능일 때만(구버전 상대 = 회색). 이미 켠 카메라는 끌 수 있다.
  static func canTapVideo(connected: Bool, state: NativeVoiceCallVideoUpgradeState?) -> Bool {
    guard connected, let state else { return false }
    if state.localPublishing { return true }
    return state.available
  }

  static func shouldShowTapToVideoHint(_ state: NativeVoiceCallVideoUpgradeState?) -> Bool {
    guard let state else { return false }
    return state.remoteVideoOn && !state.localPublishing && !state.tapToVideoHintShown
  }

  /// 서버 거절 코드(lib/trade/enforce-messenger-trade-room-call-policy.ts) → 「이 대화에서는 쓸 수 없음」.
  static func isNotAllowedError(_ error: String?) -> Bool {
    guard let error else { return false }
    return error.contains("store_order_video_calls_disabled") || error.contains("trade_chat_calls_disabled")
  }

  /// 이어폰·블루투스·USB·카플레이 — 이때는 스피커로 바꾸지 않는다.
  static func hasHeadsetOrBluetoothOutput() -> Bool {
    let external: Set<AVAudioSession.Port> = [
      .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .usbAudio, .carAudio, .airPlay, .HDMI,
    ]
    return AVAudioSession.sharedInstance().currentRoute.outputs.contains { external.contains($0.portType) }
  }
}

/**
 * Agora iOS wrapper for voice-only Native Runtime.
 * Contract mirrors Android `NativeVoiceCallAgoraEngine` (callee: local join → connected).
 */
final class NativeVoiceCallAgoraEngine: NSObject {
  static let shared = NativeVoiceCallAgoraEngine()

  private let lock = NSLock()
  private var engine: AgoraRtcEngineKit?
  private var activeCallId: String?
  private var generation: UInt64 = 0
  private weak var listener: NativeVoiceCallAgoraEngineListener?
  private var localJoined = false
  private var connectedEmitted = false
  private var callerJoinActive = false
  /// 마이크 설계 §12 (docs/audit/call-camera-off-plan-2026-11-14.md) — 통화별 음소거 상태.
  private var micMutedByCall: [String: Bool] = [:]
  /// 스피커 설계 §13 — 통화별 스피커 상태. 값이 없으면 수화기(false).
  private var speakerOnByCall: [String: Bool] = [:]
  // 음성→영상 전환 — 같은 음성 접속 위에서 영상만 켠다(다시 접속 없음). 영상을 쓴 통화만 종료 때 정리.
  private var remoteUid: UInt = 0
  private var videoUsedThisCall = false
  private var localCameraOn = false
  private var remoteSubscribedThisCall = false
  private var localRenderView: UIView?
  private var remoteRenderView: UIView?

  private override init() {
    super.init()
  }

  func peekOccupantCallId() -> String? {
    lock.lock()
    defer { lock.unlock() }
    guard let sid = activeCallId, !sid.isEmpty else { return nil }
    return sid
  }

  /// Returns generation for stale-callback checks. Join request accepted when return code == 0.
  @discardableResult
  func join(
    callId: String,
    token: NativeVoiceCallApi.TokenConnection,
    listener nextListener: NativeVoiceCallAgoraEngineListener
  ) -> (ok: Bool, generation: UInt64, error: String?) {
    joinInternal(callId: callId, token: token, listener: nextListener, caller: false)
  }

  /// Outgoing caller join — connected after remote user joins (Android `joinCaller` parity).
  @discardableResult
  func joinCaller(
    callId: String,
    token: NativeVoiceCallApi.TokenConnection,
    listener nextListener: NativeVoiceCallAgoraEngineListener
  ) -> (ok: Bool, generation: UInt64, error: String?) {
    joinInternal(callId: callId, token: token, listener: nextListener, caller: true)
  }

  @discardableResult
  private func joinInternal(
    callId: String,
    token: NativeVoiceCallApi.TokenConnection,
    listener nextListener: NativeVoiceCallAgoraEngineListener,
    caller: Bool
  ) -> (ok: Bool, generation: UInt64, error: String?) {
    let sid = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !sid.isEmpty else { return (false, 0, "invalid_call_id") }

    switch NativeCallAgoraLaneGuard.prepareJoin(callId: sid, lane: .voice) {
    case .busy(let reason):
      return (false, 0, reason)
    case .idempotentSkip:
      lock.lock()
      let gen = generation
      lock.unlock()
      return (true, gen, nil)
    case .proceed:
      break
    }

    lock.lock()
    listener = nextListener
    activeCallId = sid
    generation &+= 1
    let gen = generation
    localJoined = false
    connectedEmitted = false
    callerJoinActive = caller
    remoteUid = 0
    videoUsedThisCall = false
    localCameraOn = false
    remoteSubscribedThisCall = false
    lock.unlock()

    if caller {
      DibayCallLog.infoCall("ios_native_voice_caller_agora_join_start", callId: sid, detail: "channel=\(token.channelName)")
    }

    do {
      let rtc = try ensureEngine(appId: token.appId)
      rtc.enableAudio()
      rtc.disableVideo()
      rtc.setDefaultAudioRouteToSpeakerphone(false)

      let options = AgoraRtcChannelMediaOptions()
      options.channelProfile = .communication
      options.clientRoleType = .broadcaster
      options.autoSubscribeAudio = true
      options.autoSubscribeVideo = false
      options.publishMicrophoneTrack = true
      options.publishCameraTrack = false

      let result = rtc.joinChannel(
        byToken: token.token,
        channelId: token.channelName,
        userAccount: token.uid,
        mediaOptions: options,
        joinSuccess: nil
      )
      if result != 0 {
        fail(callId: sid, generation: gen, reason: "join_return=\(result)")
        return (false, gen, "join_return=\(result)")
      }
      return (true, gen, nil)
    } catch {
      fail(callId: sid, generation: gen, reason: String(describing: type(of: error)))
      return (false, gen, String(describing: type(of: error)))
    }
  }

  func leave(reason: String, notifyListener: Bool = true) {
    leave(callId: nil, reason: reason, notifyListener: notifyListener)
  }

  /**
   * §2-3 소유권: `callId` 가 현재 점유자와 다르면 이탈하지 않는다(Android `leave(sid, reason)` 와 같음).
   * 다른 통화 정리가 현재 통화의 채널을 끊지 않게 한다. `callId == nil` 은 점유자 무관 이탈(기존 동작).
   */
  func leave(callId: String?, reason: String, notifyListener: Bool = true) {
    let currentListener: NativeVoiceCallAgoraEngineListener?
    let sid: String?
    DibayCallLog.info("ios_diag_voice_leave_enter", detail: "reason=\(reason) \(DibayCallLog.threadTag())")
    lock.lock()
    if let requested = callId?.trimmingCharacters(in: .whitespacesAndNewlines), !requested.isEmpty,
      let occupant = activeCallId, !occupant.isEmpty, occupant != requested
    {
      lock.unlock()
      DibayCallLog.info(
        "ios_native_voice_agora_leave_skip_foreign_occupant",
        sessionId: requested,
        detail: "occupant=\(occupant) reason=\(reason)"
      )
      return
    }
    currentListener = notifyListener ? listener : nil
    sid = activeCallId
    DibayCallLog.info(
      "ios_diag_voice_leave_locked",
      sessionId: sid ?? "",
      detail: "hasEngine=\(engine != nil)"
    )
    listener = nil
    activeCallId = nil
    if let sid, !sid.isEmpty {
      micMutedByCall.removeValue(forKey: sid)
      speakerOnByCall.removeValue(forKey: sid)
    }
    if videoUsedThisCall, let rtc = engine {
      // 이번 통화에서 영상을 썼을 때만 — 카메라·영상 정리(엔진을 다음 통화에 다시 쓸 수 있으므로).
      // 4단계 PiP 프레임 공급도 함께 해제(공유 엔진을 영상 통화가 이어 쓸 때 남지 않게).
      rtc.setVideoFrameDelegate(nil)
      rtc.muteLocalVideoStream(true)
      let stop = rtc.stopPreview()
      let local = rtc.enableLocalVideo(false)
      let disable = rtc.disableVideo()
      DibayCallLog.info(
        "ios_video_upgrade_released",
        sessionId: sid ?? "",
        detail: "reason=\(reason) stopPreview=\(stop) enableLocal=\(local) disableVideo=\(disable)"
      )
    }
    let detachLocal = localRenderView
    let detachRemote = remoteRenderView
    localRenderView = nil
    remoteRenderView = nil
    videoUsedThisCall = false
    localCameraOn = false
    remoteSubscribedThisCall = false
    remoteUid = 0
    DispatchQueue.main.async {
      detachLocal?.removeFromSuperview()
      detachRemote?.removeFromSuperview()
    }
    localJoined = false
    connectedEmitted = false
    callerJoinActive = false
    generation &+= 1
    if let rtc = engine {
      DibayCallLog.info("ios_diag_voice_leave_channel_start", sessionId: sid ?? "")
      rtc.leaveChannel(nil)
      DibayCallLog.info("ios_diag_voice_leave_channel_done", sessionId: sid ?? "")
      if NativeCallAgoraLaneGuard.shouldDestroySharedEngine(leavingLane: .voice, leavingCallId: sid) {
        DibayCallLog.info("ios_diag_voice_engine_destroy_start", sessionId: sid ?? "")
        AgoraRtcEngineKit.destroy()
        DibayCallLog.info("ios_diag_voice_engine_destroy_done", sessionId: sid ?? "")
      }
      engine = nil
    }
    lock.unlock()
    NativeVoiceCallVideoUpgrade.clear(sid)
    DibayCallLog.info("ios_diag_voice_leave_unlocked", sessionId: sid ?? "")
    if let sid, !sid.isEmpty {
      DibayCallLog.info(
        "ios_native_voice_agora_leave",
        sessionId: sid,
        detail: "reason=\(reason.isEmpty ? "leave" : reason)"
      )
    }
    if let currentListener, sid != nil {
      currentListener.onDisconnected(reason: reason.isEmpty ? "leave" : reason)
    }
  }

  func matches(callId: String, generation expected: UInt64) -> Bool {
    lock.lock()
    defer { lock.unlock() }
    return activeCallId == callId && generation == expected
  }

  /**
   * A6 / CALL-6: real speaker route for the current occupant call.
   * Android `NativeVoiceCallAgoraEngine.setSpeakerEnabled` parity.
   * Returns true only when Agora accepted the change (result 0).
   */
  @discardableResult
  func setSpeakerEnabled(_ enabled: Bool) -> Bool {
    lock.lock()
    let sid = activeCallId
    let rtc = engine
    lock.unlock()
    guard let rtc, let sid, !sid.isEmpty else {
      DibayCallLog.info(
        "speaker_toggle",
        sessionId: sid ?? "unknown",
        detail: "enabled=\(enabled) reason=not_occupant"
      )
      return false
    }
    let result = rtc.setEnableSpeakerphone(enabled)
    DibayCallLog.info(
      "speaker_toggle",
      sessionId: sid,
      detail: "enabled=\(enabled) result=\(result)"
    )
    // Agora: call after join; 0 = success. Do not claim route applied on failure.
    guard result == 0 else { return false }
    lock.lock()
    speakerOnByCall[sid] = enabled
    lock.unlock()
    DibayCallLog.info(
      "audio_route_applied",
      sessionId: sid,
      detail: "speaker=\(enabled) confirmed=\(rtc.isSpeakerphoneEnabled())"
    )
    return true
  }

  /// 통화 중 마이크 권한을 새로 허용받은 뒤 — 녹음 장치를 다시 켠다 (잠금 화면 받기 후 권한 허용 · Owner 2026-11-08).
  @discardableResult
  func restartLocalAudioCapture(callId: String) -> Bool {
    let requested = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    lock.lock()
    let sid = activeCallId
    let rtc = engine
    lock.unlock()
    guard let rtc, let sid, !sid.isEmpty, sid == requested else { return false }
    let off = rtc.enableLocalAudio(false)
    let on = rtc.enableLocalAudio(true)
    DibayCallLog.info("ios_native_voice_local_audio_restarted", sessionId: sid, detail: "off=\(off) on=\(on)")
    return on == 0
  }

  /**
   * A6 / CALL-6: real microphone mute for the current occupant call.
   * Android `setMicMuted` / iOS video `setMicMuted` parity.
   * Returns true only when Agora accepted the change (result 0); UI updates chrome only then.
   */
  @discardableResult
  func setMicMuted(callId: String, muted: Bool) -> Bool {
    let requested = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    lock.lock()
    let sid = activeCallId
    let rtc = engine
    lock.unlock()
    guard let rtc, let sid, !sid.isEmpty, sid == requested else {
      DibayCallLog.info(
        "native_voice_mic_mute_rejected",
        sessionId: requested.isEmpty ? "unknown" : requested,
        detail: "muted=\(muted) reason=not_occupant occupant=\(sid ?? "nil")"
      )
      return false
    }
    let result = rtc.muteLocalAudioStream(muted)
    DibayCallLog.info(
      "native_voice_mic_mute_applied",
      sessionId: sid,
      detail: "muted=\(muted) result=\(result)"
    )
    if result == 0 {
      lock.lock()
      micMutedByCall[sid] = muted
      lock.unlock()
    }
    return result == 0
  }

  /// 스피커 설계 §13 — 음성 화면은 다시 만들어져도 이 값을 읽는다. 값이 없으면 수화기.
  func isSpeakerOn(callId: String) -> Bool {
    let sid = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    lock.lock()
    defer { lock.unlock() }
    return speakerOnByCall[sid] ?? false
  }

  /// 마이크 설계 §12 — 음성 화면은 다시 만들어져도 이 값을 읽는다. 값이 없으면 음소거 아님.
  func isMicMuted(callId: String) -> Bool {
    let sid = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    lock.lock()
    defer { lock.unlock() }
    return micMutedByCall[sid] ?? false
  }

  // MARK: - 음성→영상 전환 (레거시 방식) — 화면(View) 작업은 메인 스레드에서 부른다.

  private func occupant(_ callId: String, marker: String) -> (AgoraRtcEngineKit, String)? {
    let requested = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    lock.lock()
    let sid = activeCallId
    let rtc = engine
    lock.unlock()
    guard let rtc, let sid, !sid.isEmpty, sid == requested else {
      DibayCallLog.info(marker, sessionId: requested, detail: "reason=not_occupant occupant=\(sid ?? "nil")")
      return nil
    }
    return (rtc, sid)
  }

  private static func place(_ view: UIView, in container: UIView) {
    guard view.superview !== container else { return }
    view.removeFromSuperview()
    view.frame = container.bounds
    view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.addSubview(view)
  }

  /// 미리보기 — 내 카메라를 화면에만(상대에게는 아직 안 나감). 송출 음소거를 먼저 건다.
  @discardableResult
  func startLocalPreview(callId: String, in container: UIView) -> Bool {
    guard let (rtc, sid) = occupant(callId, marker: "ios_video_upgrade_preview_rejected") else { return false }
    // 종료(leave)가 겹쳐도 카메라가 남지 않게 — Agora 호출 전에 「영상 씀」을 먼저 기록.
    lock.lock()
    videoUsedThisCall = true
    localCameraOn = true
    lock.unlock()
    let muted = rtc.muteLocalVideoStream(true)
    let video = rtc.enableVideo()
    let local = rtc.enableLocalVideo(true)
    guard stillOccupant(sid, rtc: rtc) else { return false }
    lock.lock()
    let existing = localRenderView
    lock.unlock()
    let view = existing ?? UIView()
    if existing == nil {
      let canvas = AgoraRtcVideoCanvas()
      canvas.view = view
      canvas.renderMode = .hidden
      canvas.uid = 0
      rtc.setupLocalVideo(canvas)
      lock.lock()
      localRenderView = view
      lock.unlock()
    }
    Self.place(view, in: container)
    let preview = rtc.startPreview()
    DibayCallLog.info(
      "ios_video_upgrade_preview_started",
      sessionId: sid,
      detail: "mute=\(muted) enableVideo=\(video) enableLocal=\(local) preview=\(preview)"
    )
    return video == 0 && local == 0 && preview == 0
  }

  func attachLocalView(in container: UIView) {
    lock.lock()
    let view = localRenderView
    lock.unlock()
    if let view { Self.place(view, in: container) }
  }

  @discardableResult
  func setLocalPublishing(callId: String, publish: Bool) -> Bool {
    guard let (rtc, sid) = occupant(callId, marker: "ios_video_upgrade_publish_rejected") else { return false }
    let options = AgoraRtcChannelMediaOptions()
    options.publishCameraTrack = publish
    let opt = rtc.updateChannel(with: options)
    let mute = rtc.muteLocalVideoStream(!publish)
    DibayCallLog.info("ios_video_upgrade_publish", sessionId: sid, detail: "publish=\(publish) options=\(opt) mute=\(mute)")
    return opt == 0 && mute == 0
  }

  /// 내 카메라 끄기 — 송출 중단 후 캡처 장치 끄기(영상 엔진과 같은 순서).
  func stopLocalVideo(callId: String, reason: String) {
    guard let (rtc, sid) = occupant(callId, marker: "ios_video_upgrade_stop_rejected") else { return }
    let mute = rtc.muteLocalVideoStream(true)
    let options = AgoraRtcChannelMediaOptions()
    options.publishCameraTrack = false
    let opt = rtc.updateChannel(with: options)
    let stop = rtc.stopPreview()
    let local = rtc.enableLocalVideo(false)
    lock.lock()
    localCameraOn = false
    let view = localRenderView
    lock.unlock()
    view?.removeFromSuperview()
    DibayCallLog.info(
      "ios_video_upgrade_local_stopped",
      sessionId: sid,
      detail: "reason=\(reason) mute=\(mute) options=\(opt) stopPreview=\(stop) enableLocal=\(local)"
    )
  }

  /// 앱이 뒤로 가거나 통화 화면을 줄이면 카메라를 잠시 멈춘다 — 상대에게는 「카메라 꺼짐」.
  func pauseLocalCamera(callId: String) {
    guard let (rtc, sid) = occupant(callId, marker: "ios_video_upgrade_pause_rejected") else { return }
    let mute = rtc.muteLocalVideoStream(true)
    let local = rtc.enableLocalVideo(false)
    lock.lock()
    localCameraOn = false
    lock.unlock()
    DibayCallLog.info("ios_video_upgrade_local_paused", sessionId: sid, detail: "mute=\(mute) enableLocal=\(local)")
  }

  func resumeLocalCamera(callId: String) {
    guard let (rtc, sid) = occupant(callId, marker: "ios_video_upgrade_resume_rejected") else { return }
    let local = rtc.enableLocalVideo(true)
    lock.lock()
    localCameraOn = true
    lock.unlock()
    let preview = rtc.startPreview()
    let options = AgoraRtcChannelMediaOptions()
    options.publishCameraTrack = true
    let opt = rtc.updateChannel(with: options)
    let mute = rtc.muteLocalVideoStream(false)
    DibayCallLog.info(
      "ios_video_upgrade_local_resumed",
      sessionId: sid,
      detail: "enableLocal=\(local) preview=\(preview) options=\(opt) mute=\(mute)"
    )
  }

  @discardableResult
  func switchCamera(callId: String) -> Bool {
    guard let (rtc, sid) = occupant(callId, marker: "ios_video_upgrade_flip_rejected") else { return false }
    let result = rtc.switchCamera()
    DibayCallLog.info("ios_video_upgrade_camera_flip", sessionId: sid, detail: "result=\(result)")
    return result == 0
  }

  /// 상대 영상 받기 — 신호를 받은 순간에만(일반 음성 통화 접속 설정은 그대로). 받기만 하는 쪽은 카메라를 켜지 않는다.
  @discardableResult
  func showRemoteVideo(callId: String, in container: UIView) -> Bool {
    guard let (rtc, sid) = occupant(callId, marker: "ios_video_upgrade_remote_rejected") else { return false }
    lock.lock()
    let uid = remoteUid
    let subscribed = remoteSubscribedThisCall
    let cameraOn = localCameraOn
    let existing = remoteRenderView
    lock.unlock()
    guard uid != 0 else {
      DibayCallLog.info("ios_video_upgrade_remote_rejected", sessionId: sid, detail: "reason=no_remote_uid")
      return false
    }
    var ok = true
    if !subscribed {
      lock.lock()
      videoUsedThisCall = true
      lock.unlock()
      if !cameraOn {
        rtc.muteLocalVideoStream(true)
        rtc.enableLocalVideo(false)
      }
      let video = rtc.enableVideo()
      var local: Int32 = 0
      if !cameraOn { local = rtc.enableLocalVideo(false) }
      let options = AgoraRtcChannelMediaOptions()
      options.autoSubscribeVideo = true
      let opt = rtc.updateChannel(with: options)
      ok = video == 0 && opt == 0
      guard stillOccupant(sid, rtc: rtc) else { return false }
      lock.lock()
      remoteSubscribedThisCall = ok
      lock.unlock()
      DibayCallLog.info(
        "ios_video_upgrade_remote_subscribed",
        sessionId: sid,
        detail: "uid=\(uid) enableVideo=\(video) enableLocal=\(local) options=\(opt)"
      )
    }
    let view = existing ?? UIView()
    if existing == nil {
      let canvas = AgoraRtcVideoCanvas()
      canvas.view = view
      canvas.renderMode = .hidden
      canvas.uid = uid
      rtc.setupRemoteVideo(canvas)
      lock.lock()
      remoteRenderView = view
      lock.unlock()
    }
    Self.place(view, in: container)
    return ok
  }

  func hideRemoteVideo() {
    lock.lock()
    let view = remoteRenderView
    lock.unlock()
    view?.removeFromSuperview()
  }

  func detachVideoViewsFromScreen() {
    lock.lock()
    let l = localRenderView
    let r = remoteRenderView
    lock.unlock()
    l?.removeFromSuperview()
    r?.removeFromSuperview()
  }

  /// 4단계 PiP — 상대 영상 프레임을 PiP 창(AVSampleBufferDisplayLayer)에도 공급. 영상 통화 PiP 와 같은 읽기 전용 브리지.
  /// 이 통화가 엔진을 쓰는 중이고 상대 영상을 받는 중일 때만 등록한다. 반환 = 프레임을 걸러 낼 상대 uid.
  func startPipFrameTap(callId: String, _ delegate: AgoraVideoFrameDelegate) -> Bool {
    guard let (rtc, sid) = occupant(callId, marker: "ios_video_upgrade_pip_tap_rejected") else { return false }
    lock.lock()
    let subscribed = remoteSubscribedThisCall
    lock.unlock()
    guard subscribed else { return false }
    let r = rtc.setVideoFrameDelegate(delegate)
    // 등록 사이에 통화가 끝났으면(leave 가 먼저 해제) 공유 엔진에 남지 않게 바로 푼다(감사 4-3).
    lock.lock()
    let still = activeCallId == sid
    lock.unlock()
    guard still else {
      _ = rtc.setVideoFrameDelegate(nil)
      DibayCallLog.info("ios_video_upgrade_pip_tap", sessionId: sid, detail: "on=0 reason=raced_with_leave")
      return false
    }
    DibayCallLog.info("ios_video_upgrade_pip_tap", sessionId: sid, detail: "on=1 ok=\(r)")
    return r
  }

  func stopPipFrameTap(callId: String) {
    lock.lock()
    let rtc = engine
    let current = activeCallId
    lock.unlock()
    guard let rtc, current == callId.trimmingCharacters(in: .whitespacesAndNewlines) else { return }
    _ = rtc.setVideoFrameDelegate(nil)
    DibayCallLog.info("ios_video_upgrade_pip_tap", sessionId: callId, detail: "on=0")
  }

  /// PiP 프레임 필터용 상대 uid(없으면 nil).
  func currentRemoteUid(callId: String) -> UInt? {
    lock.lock()
    defer { lock.unlock() }
    guard activeCallId == callId.trimmingCharacters(in: .whitespacesAndNewlines), remoteUid != 0 else { return nil }
    return remoteUid
  }

  /// Agora 호출 사이에 통화가 끝났으면(leave 가 먼저 정리) 방금 켠 카메라·영상을 끄고 false.
  private func stillOccupant(_ sid: String, rtc: AgoraRtcEngineKit) -> Bool {
    lock.lock()
    let current = activeCallId
    lock.unlock()
    guard current == sid else {
      rtc.muteLocalVideoStream(true)
      rtc.stopPreview()
      rtc.enableLocalVideo(false)
      DibayCallLog.info("ios_video_upgrade_raced_with_leave", sessionId: sid)
      return false
    }
    return true
  }

  private func currentRemoteSid(_ uid: UInt) -> String? {
    lock.lock()
    defer { lock.unlock() }
    guard let sid = activeCallId, !sid.isEmpty, uid != 0 else { return nil }
    return sid
  }

  // MARK: - Private

  private func ensureEngine(appId: String) throws -> AgoraRtcEngineKit {
    lock.lock()
    defer { lock.unlock() }
    if let engine { return engine }
    let rtc = AgoraRtcEngineKit.sharedEngine(withAppId: appId, delegate: self)
    rtc.setChannelProfile(.communication)
    engine = rtc
    return rtc
  }

  private func fail(callId: String, generation expected: UInt64, reason: String) {
    let currentListener: NativeVoiceCallAgoraEngineListener?
    lock.lock()
    guard activeCallId == callId, generation == expected else {
      lock.unlock()
      return
    }
    currentListener = listener
    lock.unlock()
    currentListener?.onError(reason: reason)
  }

  private func emitConnectedIfNeeded(callId: String, generation expected: UInt64, callerJoin: Bool) {
    let currentListener: NativeVoiceCallAgoraEngineListener?
    lock.lock()
    guard activeCallId == callId, generation == expected, !connectedEmitted else {
      lock.unlock()
      return
    }
    if callerJoin {
      lock.unlock()
      return
    }
    connectedEmitted = true
    currentListener = listener
    lock.unlock()
    currentListener?.onConnected()
  }

  private func emitCallerConnectedIfNeeded(callId: String, generation expected: UInt64) {
    let currentListener: NativeVoiceCallAgoraEngineListener?
    lock.lock()
    guard activeCallId == callId, generation == expected, callerJoinActive, !connectedEmitted else {
      lock.unlock()
      return
    }
    connectedEmitted = true
    currentListener = listener
    lock.unlock()
    currentListener?.onConnected()
  }
}

extension NativeVoiceCallAgoraEngine: AgoraRtcEngineDelegate {
  func rtcEngine(_ engine: AgoraRtcEngineKit, didJoinChannel channel: String, withUid uid: UInt, elapsed: Int) {
    let sid: String?
    let gen: UInt64
    let currentListener: NativeVoiceCallAgoraEngineListener?
    let callerJoin: Bool
    lock.lock()
    sid = activeCallId
    gen = generation
    currentListener = listener
    localJoined = true
    callerJoin = callerJoinActive
    lock.unlock()
    guard let sid else { return }
    currentListener?.onLocalJoined()
    if callerJoin {
      DibayCallLog.infoCall("ios_native_voice_caller_agora_local_join_success", callId: sid, detail: "awaiting_remote_user")
      return
    }
    // Incoming callee contract (Android): local join success → connected.
    emitConnectedIfNeeded(callId: sid, generation: gen, callerJoin: false)
  }

  func rtcEngine(_ engine: AgoraRtcEngineKit, didJoinedOfUid uid: UInt, elapsed: Int) {
    let sid: String?
    let gen: UInt64
    let currentListener: NativeVoiceCallAgoraEngineListener?
    let callerJoin: Bool
    lock.lock()
    sid = activeCallId
    gen = generation
    currentListener = listener
    callerJoin = callerJoinActive
    lock.unlock()
    guard let sid, uid != 0 else { return }
    lock.lock()
    remoteUid = uid
    lock.unlock()
    // Server media evidence (both roles) — additive; runtime connected path below unchanged.
    NativeVoiceCallApi.reportMediaConnectedOnce(callId: sid, remoteUid: uid)
    currentListener?.onRemoteJoined()
    if callerJoin {
      DibayCallLog.infoCall("ios_native_voice_remote_user_joined", callId: sid, detail: "uid=\(uid)")
      emitCallerConnectedIfNeeded(callId: sid, generation: gen)
      return
    }
    emitConnectedIfNeeded(callId: sid, generation: gen, callerJoin: false)
  }

  func rtcEngine(_ engine: AgoraRtcEngineKit, didOfflineOfUid uid: UInt, reason: AgoraUserOfflineReason) {
    let sid: String?
    let currentListener: NativeVoiceCallAgoraEngineListener?
    lock.lock()
    sid = activeCallId
    currentListener = listener
    lock.unlock()
    DibayCallLog.info(
      "ios_diag_voice_agora_offline",
      sessionId: sid ?? "",
      detail: "reason=\(reason.rawValue) \(DibayCallLog.threadTag())"
    )
    guard let sid else { return }
    // Agora: never destroy the engine inside an SDK callback (deadlock — destroy never returned,
    // 실기기 0967abd8·73b8f544). The listener tears down (leave → destroy), so run it after this
    // callback returns. Skip if the engine already moved to another call/left meanwhile.
    let reasonText = "remote_offline=\(reason.rawValue)"
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.lock.lock()
      let stillActive = self.activeCallId == sid
      self.lock.unlock()
      guard stillActive else {
        DibayCallLog.info("ios_native_voice_agora_offline_skipped", sessionId: sid, detail: "reason=not_active")
        return
      }
      currentListener?.onDisconnected(reason: reasonText)
    }
  }

  func rtcEngine(_ engine: AgoraRtcEngineKit, didOccurError errorCode: AgoraErrorCode) {
    let sid: String?
    let gen: UInt64
    lock.lock()
    sid = activeCallId
    gen = generation
    lock.unlock()
    guard let sid else { return }
    // I3 (call-termination-authority-audit §2-4): 치명 오류만 통화를 끝낸다(MEDIA_FATAL). 그 외 오류 코드는 기록만 하고
    // SDK 자동 재연결에 맡긴다.
    guard CallTerminationPolicy.isAgoraFatalError(errorCode.rawValue) else {
      DibayCallLog.info("ios_native_voice_agora_error_nonfatal", sessionId: sid, detail: "agora_error=\(errorCode.rawValue)")
      return
    }
    // Same rule as didOfflineOfUid — `fail` → listener teardown must run outside the SDK callback.
    // `fail` re-checks callId + generation, so a stale error after leave/rejoin is ignored.
    let reasonText = "agora_error=\(errorCode.rawValue)"
    DispatchQueue.main.async { [weak self] in
      self?.fail(callId: sid, generation: gen, reason: reasonText)
    }
  }

  // MARK: 음성→영상 전환 신호 — 영상 모듈이 꺼진 음성 접속에서도 즉시 온다(0단계 실기 §11).

  func rtcEngine(_ engine: AgoraRtcEngineKit, didVideoEnabled enabled: Bool, byUid uid: UInt) {
    guard let sid = currentRemoteSid(uid) else { return }
    DibayCallLog.info("ios_video_upgrade_remote_camera", sessionId: sid, detail: "uid=\(uid) enabled=\(enabled) src=enable_video")
    // 통화 상태 조회(runtime queue.sync)는 Agora 콜백 스레드에서 하지 않는다(종료 경로와 서로 기다림 방지) — 메인에서.
    DispatchQueue.main.async {
      guard let state = NativeVoiceCallVideoUpgrade.live(sid) else { return }
      state.remoteCameraEnabled = enabled
      NativeVoiceCallVideoUpgrade.notifyChanged(sid)
    }
  }

  func rtcEngine(_ engine: AgoraRtcEngineKit, didLocalVideoEnabled enabled: Bool, byUid uid: UInt) {
    guard let sid = currentRemoteSid(uid) else { return }
    DibayCallLog.info("ios_video_upgrade_remote_camera", sessionId: sid, detail: "uid=\(uid) enabled=\(enabled) src=enable_local_video")
    // 통화 상태 조회(runtime queue.sync)는 Agora 콜백 스레드에서 하지 않는다(종료 경로와 서로 기다림 방지) — 메인에서.
    DispatchQueue.main.async {
      guard let state = NativeVoiceCallVideoUpgrade.live(sid) else { return }
      state.remoteCameraEnabled = enabled
      NativeVoiceCallVideoUpgrade.notifyChanged(sid)
    }
  }

  func rtcEngine(_ engine: AgoraRtcEngineKit, didVideoMuted muted: Bool, byUid uid: UInt) {
    guard let sid = currentRemoteSid(uid) else { return }
    DibayCallLog.info("ios_video_upgrade_remote_mute", sessionId: sid, detail: "uid=\(uid) muted=\(muted)")
    DispatchQueue.main.async {
      guard let state = NativeVoiceCallVideoUpgrade.live(sid) else { return }
      state.remoteVideoUnmuted = !muted
      // 송출 재개만 와도 카메라 켜짐으로 본다(이미 영상을 켠 상대에 다시 접속한 경우 등) — Android 와 같음.
      if !muted { state.remoteCameraEnabled = true }
      NativeVoiceCallVideoUpgrade.notifyChanged(sid)
    }
  }

  func rtcEngine(
    _ engine: AgoraRtcEngineKit,
    remoteVideoStateChangedOfUid uid: UInt,
    state: AgoraVideoRemoteState,
    reason: AgoraVideoRemoteReason,
    elapsed: Int
  ) {
    guard let sid = currentRemoteSid(uid) else { return }
    DibayCallLog.info(
      "ios_video_upgrade_remote_state",
      sessionId: sid,
      detail: "uid=\(uid) state=\(state.rawValue) reason=\(reason.rawValue)"
    )
    // 1 starting · 2 decoding = 켜짐, 0 stopped 이면서 5 remoteMuted · 7 remoteOffline = 꺼짐.
    let on: Bool?
    if state.rawValue == 1 || state.rawValue == 2 {
      on = true
    } else if state.rawValue == 0 && (reason.rawValue == 5 || reason.rawValue == 7) {
      on = false
    } else {
      on = nil
    }
    guard let on else { return }
    DispatchQueue.main.async {
      guard let st = NativeVoiceCallVideoUpgrade.live(sid) else { return }
      st.remoteCameraEnabled = on
      st.remoteVideoUnmuted = on
      NativeVoiceCallVideoUpgrade.notifyChanged(sid)
    }
  }

  /// I3: 연결 실패(SDK 가 재연결을 포기) = 치명. 끊김·재연결 중은 SDK 에 맡긴다.
  func rtcEngine(
    _ engine: AgoraRtcEngineKit,
    connectionChangedTo state: AgoraConnectionState,
    reason: AgoraConnectionChangedReason
  ) {
    let sid: String?
    let gen: UInt64
    lock.lock()
    sid = activeCallId
    gen = generation
    lock.unlock()
    guard let sid else { return }
    DibayCallLog.info(
      "ios_native_voice_agora_connection_state",
      sessionId: sid,
      detail: "state=\(state.rawValue) reason=\(reason.rawValue)"
    )
    guard CallTerminationPolicy.isAgoraFatalConnectionState(state.rawValue) else { return }
    let reasonText = "agora_connection_failed reason=\(reason.rawValue)"
    DispatchQueue.main.async { [weak self] in
      self?.fail(callId: sid, generation: gen, reason: reasonText)
    }
  }
}
