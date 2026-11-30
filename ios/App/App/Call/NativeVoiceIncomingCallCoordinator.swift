import CallKit
import Foundation

/**
 * Phase iOS-V1 — Incoming voice establishment coordinator.
 * Owns Accept → Token → Agora join → Connected / cleanup. CallKitProvider stays thin.
 */
final class NativeVoiceIncomingCallCoordinator: NativeVoiceCallAgoraEngineListener {
  static let shared = NativeVoiceIncomingCallCoordinator()

  private let syncQueue = DispatchQueue(label: "com.dibay.app.native-voice-incoming-coordinator")
  private var answerGenerationBySession: [String: UInt64] = [:]
  private var agoraGenerationBySession: [String: UInt64] = [:]
  private var cleanupInFlight: Set<String> = []
  private var callkitFulfilled: Set<String> = []
  private var pendingLocalEndCompletion: [String: () -> Void] = [:]

  private init() {}

  // MARK: - Answer

  /// Runs Native accept → token → Agora join request. Completes with fulfill/fail decision.
  func handleAnswer(
    sessionId: String,
    completion: @escaping (_ fulfill: Bool) -> Void
  ) {
    let sid = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !sid.isEmpty else {
      completion(false)
      return
    }

    log("ios_native_voice_answer_started", sid)

    let micContext = DibayVoiceMicrophonePermission.resolveIncomingAnswerContext()
    // 빌드 27 (Owner 2026-11-08): 잠금 화면에서는 OS 허용 창이 안 뜬다 — 「아직 안 정함」이면 먼저 연결하고,
    // 잠금을 풀거나 앱이 켜질 때 묻는다. 「허용 안 함」이면 그때 통화를 끝내고 설정 안내.
    if DibayVoiceMicrophonePermission.currentState() == .notDetermined {
      log("ios_native_voice_answer_mic_deferred", sid)
      continueHandleAnswer(sessionId: sid, completion: completion)
      DibayDeferredCallMediaPermission.scheduleAfterAccept(sessionId: sid, lane: .voice)
      return
    }
    DibayVoiceMicrophonePermission.ensureGranted(sessionId: sid, context: micContext) { [weak self] micGranted in
      guard let self else {
        completion(false)
        return
      }
      guard micGranted else {
        self.failMicrophoneBeforeAccept(sessionId: sid, context: micContext, completion: completion)
        return
      }
      self.continueHandleAnswer(sessionId: sid, completion: completion)
    }
  }

  private func continueHandleAnswer(
    sessionId: String,
    completion: @escaping (_ fulfill: Bool) -> Void
  ) {
    let sid = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)

    do {
      try NativeVoiceCallRuntime.shared.beginAccept(sessionId: sid)
    } catch let error as NativeVoiceCallRuntimeError {
      if case .duplicateAction = error {
        log("ios_native_voice_begin_accept_duplicate", sid)
        completion(true)
        return
      }
      log("ios_native_voice_accept_failed", sid, "err=\(String(describing: error))")
      completion(false)
      return
    } catch {
      log("ios_native_voice_accept_failed", sid, "err=\(String(describing: error))")
      completion(false)
      return
    }

    let runtimeGen = NativeVoiceCallRuntime.shared.currentGeneration()
    syncQueue.sync { answerGenerationBySession[sid] = runtimeGen }

    log("ios_native_voice_accept_started", sid)
    NativeVoiceCallApi.acceptAsync(callId: sid) { [weak self] ok, status, error in
      guard let self else { return }
      guard self.isCurrentAnswer(sessionId: sid, generation: runtimeGen) else {
        self.log("ios_native_voice_stale_callback_ignored", sid, "stage=accept")
        return
      }
      if !ok {
        let err = error ?? ""
        if err.contains("answered_elsewhere") {
          self.log("ios_native_voice_answered_elsewhere", sid, "status=\(status)")
          CallKitProvider.shared.reportCallEnded(
            uuidString: sid,
            endedReason: .answeredElsewhere
          )
          completion(false)
          return
        }
        self.log("ios_native_voice_accept_failed", sid, "status=\(status) err=\(err)")
        self.failBeforeFulfill(
          sessionId: sid,
          generation: runtimeGen,
          reason: .acceptFailed,
          serverAction: nil,
          completion: completion
        )
        return
      }
      self.log("ios_native_voice_accept_succeeded", sid)
      do {
        try NativeVoiceCallRuntime.shared.markAcceptSucceeded(sessionId: sid)
        try NativeVoiceCallRuntime.shared.markTokenPending(sessionId: sid)
      } catch {
        self.failBeforeFulfill(
          sessionId: sid,
          generation: runtimeGen,
          reason: .internalInvariant,
          serverAction: "end",
          completion: completion
        )
        return
      }

      self.log("ios_native_voice_token_started", sid)
      NativeVoiceCallApi.fetchTokenAsync(callId: sid) { [weak self] connection, tokenError in
        guard let self else { return }
        guard self.isCurrentAnswer(sessionId: sid, generation: runtimeGen) else {
          self.log("ios_native_voice_stale_callback_ignored", sid, "stage=token")
          return
        }
        guard let connection else {
          self.log("ios_native_voice_token_failed", sid, "err=\(tokenError ?? "")")
          self.failBeforeFulfill(
            sessionId: sid,
            generation: runtimeGen,
            reason: .tokenFailed,
            serverAction: "end",
            completion: completion
          )
          return
        }
        self.log("ios_native_voice_token_succeeded", sid)
        self.log("ios_native_voice_token_ok", sid)

        do {
          try NativeVoiceCallRuntime.shared.markJoining(sessionId: sid)
        } catch {
          self.failBeforeFulfill(
            sessionId: sid,
            generation: runtimeGen,
            reason: .internalInvariant,
            serverAction: "end",
            completion: completion
          )
          return
        }

        self.log("ios_native_voice_agora_join_started", sid)
        let join = NativeVoiceCallAgoraEngine.shared.join(
          callId: sid,
          token: connection,
          listener: self
        )
        guard join.ok else {
          self.log("ios_native_voice_accept_failed", sid, "err=\(join.error ?? "join_failed")")
          self.failBeforeFulfill(
            sessionId: sid,
            generation: runtimeGen,
            reason: .joinFailed,
            serverAction: "end",
            completion: completion
          )
          return
        }
        self.syncQueue.sync { self.agoraGenerationBySession[sid] = join.generation }

        // Audio prepare — CallKit will also activate via didActivate.
        DibayCallAudioSessionController.shared.prepareForNativeVoiceCall()

        self.syncQueue.sync { self.callkitFulfilled.insert(sid) }
        self.log("ios_native_voice_callkit_fulfilled", sid)
        completion(true)
      }
    }
  }

  private func failMicrophoneBeforeAccept(
    sessionId: String,
    context: DibayVoiceMicrophoneGateContext,
    completion: @escaping (_ fulfill: Bool) -> Void
  ) {
    log(
      "ios_native_voice_mic_blocked_before_accept",
      sessionId,
      "context=\(context) agora_join=0"
    )
    try? NativeVoiceCallRuntime.shared.markPipelineFailed(sessionId: sessionId, reason: .mediaFailed)
    cleanup(
      sessionId: sessionId,
      reason: "mic_permission_denied",
      reportCallKitEnded: true,
      serverAction: "reject"
    )
    completion(false)
    // 텔레그램 방식: 거부로 통화가 끝나면 「설정」 안내(앱이 뒤에 있으면 알림).
    DibayCallPermissionSettingsPrompt.present(kind: .microphone, sessionId: sessionId)
  }

  // MARK: - Reject / End / Terminal

  /**
   * Local reject/end.
   * - If CallKit still tracks this UUID and this is NOT already the CXEnd perform callback,
   *   request CXEndCallAction first (primary local terminal). Cleanup runs from performEnd.
   * - `fromCallKitEndAction`: CallKit already terminating — cleanup without provider.reportCall(ended).
   */
  func handleRejectOrEnd(
    sessionId: String,
    fromCallKitEndAction: Bool = false,
    completion: @escaping () -> Void
  ) {
    let sid = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !sid.isEmpty else {
      completion()
      return
    }

    if !fromCallKitEndAction,
      CallKitProvider.shared.hasTrackedCallKitSession(sessionId: sid),
      !CallKitProvider.shared.isCallKitEndCompleted(sessionId: sid)
    {
      syncQueue.sync { pendingLocalEndCompletion[sid] = completion }
      CallKitProvider.shared.requestLocalEndCallAction(sessionId: sid, logDetail: "voice_local_end") {
        [weak self] error in
        guard let self else { return }
        if error != nil {
          let pending = self.syncQueue.sync { self.pendingLocalEndCompletion.removeValue(forKey: sid) }
          self.performLocalRejectOrEnd(
            sessionId: sid,
            reportCallKitEnded: true,
            completion: {
              pending?()
              completion()
            }
          )
        }
        // Success: CXEnd → performEndCallAction → handleRejectOrEnd(fromCallKitEndAction: true)
      }
      return
    }

    performLocalRejectOrEnd(
      sessionId: sid,
      reportCallKitEnded: false,
      completion: { [weak self] in
        guard let self else {
          completion()
          return
        }
        let pending = self.syncQueue.sync { self.pendingLocalEndCompletion.removeValue(forKey: sid) }
        pending?()
        completion()
      }
    )
  }

  private func performLocalRejectOrEnd(
    sessionId: String,
    reportCallKitEnded: Bool,
    completion: @escaping () -> Void
  ) {
    let sid = sessionId
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    guard let active = snap.session, active.sessionId == sid else {
      if reportCallKitEnded {
        CallKitProvider.shared.markTerminalSuppressed(sessionId: sid, reason: "local_end_idle")
        CallKitProvider.shared.endCallKitSession(
          sessionId: sid,
          reason: .remoteEnded,
          logDetail: "local_end_idle"
        )
      }
      completion()
      return
    }

    switch snap.phase {
    case .incomingPresented, .accepting:
      do { try NativeVoiceCallRuntime.shared.beginReject(sessionId: sid) } catch { /* best-effort */ }
      NativeVoiceCallApi.rejectAsync(callId: sid) { [weak self] _, _, _ in
        do { try NativeVoiceCallRuntime.shared.markRejected(sessionId: sid) } catch { /* */ }
        self?.cleanup(
          sessionId: sid,
          reason: "reject",
          reportCallKitEnded: reportCallKitEnded,
          serverAction: nil
        )
        completion()
      }
    case .accepted, .tokenPending, .joining, .connected, .outgoingStarting:
      log("ios_native_voice_local_end", sid, "state=\(snap.phase)")
      do { try NativeVoiceCallRuntime.shared.beginEnd(sessionId: sid) } catch { /* */ }
      // R2 (docs/audit/ios-outgoing-ringback-stop-design-2026-11-15.md): 발신자가 끊는 순간 발신음·종료 감시를
      // 멈춘다 — 서버 end 응답(약 1초)을 기다리지 않는다. 다른 callId 면 무동작.
      stopOutgoingResiduals(sessionId: sid, reason: "local_end_begin")
      NativeVoiceCallBridge.publishLocalTerminal(sessionId: sid, reason: "ended", source: "local_end_begin")
      NativeVoiceCallApi.endAsync(callId: sid) { [weak self] _, _, _ in
        do { try NativeVoiceCallRuntime.shared.markEnded(sessionId: sid) } catch { /* */ }
        self?.cleanup(
          sessionId: sid,
          reason: "local_end",
          reportCallKitEnded: reportCallKitEnded,
          serverAction: nil
        )
        completion()
      }
    default:
      cleanup(
        sessionId: sid,
        reason: "end_idle",
        reportCallKitEnded: reportCallKitEnded,
        serverAction: nil
      )
      completion()
    }
  }

  func handleRemoteTerminal(sessionId: String) {
    let sid = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !sid.isEmpty else { return }
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    guard let active = snap.session, active.sessionId == sid else {
      // Runtime already idle — still close CallKit if UUID tracked (cancel-before-answer race).
      if CallKitProvider.shared.hasTrackedCallKitSession(sessionId: sid),
        !CallKitProvider.shared.isCallKitEndCompleted(sessionId: sid)
      {
        CallKitProvider.shared.markTerminalSuppressed(sessionId: sid, reason: "remote_terminal_no_runtime")
        CallKitProvider.shared.endCallKitSession(
          sessionId: sid,
          reason: .remoteEnded,
          logDetail: "remote_terminal_no_runtime"
        )
      }
      return
    }
    do {
      try NativeVoiceCallRuntime.shared.beginEnd(sessionId: sid)
      try NativeVoiceCallRuntime.shared.markEnded(sessionId: sid)
    } catch {
      try? NativeVoiceCallRuntime.shared.markPipelineFailed(sessionId: sid, reason: .ended)
    }
    log("ios_native_voice_remote_terminal", sid, "state=\(snap.phase)")
    // If CallKit still tracked (plugin path / not yet ended), close it here.
    // VoIP reportCallEnded ends CallKit first → hasTracked false → cleanup without double end.
    let stillTracked = CallKitProvider.shared.hasTrackedCallKitSession(sessionId: sid)
      && !CallKitProvider.shared.isCallKitEndCompleted(sessionId: sid)
    cleanup(
      sessionId: sid,
      reason: "remote_terminal",
      reportCallKitEnded: stillTracked,
      serverAction: nil
    )
  }

  // MARK: - Agora Listener

  func onLocalJoined() {
    // Logged from engine path via coordinator when connected.
  }

  func onRemoteJoined() {
    guard let sid = NativeVoiceCallAgoraEngine.shared.peekOccupantCallId() else { return }
    log("ios_native_voice_agora_remote_joined", sid)
  }

  func onConnected() {
    guard let sid = NativeVoiceCallAgoraEngine.shared.peekOccupantCallId() else { return }
    let gen = syncQueue.sync { agoraGenerationBySession[sid] }
    guard let gen, NativeVoiceCallAgoraEngine.shared.matches(callId: sid, generation: gen) else {
      log("ios_native_voice_stale_callback_ignored", sid, "stage=connected")
      return
    }
    log("ios_native_voice_agora_local_joined", sid)
    NativeVoiceCallBridge.publishConnectedState(sessionId: sid, source: "incoming_agora_connected")
  }

  func onDisconnected(reason: String) {
    guard let sid = NativeVoiceCallAgoraEngine.shared.peekOccupantCallId() else { return }
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    if case .ending = snap.phase { return }
    if case .ended = snap.phase { return }
    if case .failed = snap.phase { return }
    // Explicit remote/server terminal (or prior CallKit end) already owns cleanup —
    // Agora disconnect must not reclassify as mediaFailed.
    if CallKitProvider.shared.isTerminalSuppressed(sessionId: sid)
      || CallKitProvider.shared.isCallKitEndCompleted(sessionId: sid)
    {
      log("ios_native_voice_agora_disconnect_after_terminal", sid, "reason=\(reason)")
      return
    }
    let inFlight = syncQueue.sync { cleanupInFlight.contains(sid) }
    if inFlight { return }
    // A5 (재감사 §4-11): connected peer left normally (Agora offline reason QUIT=0) → same teardown as
    // server call_ended (`reportCallEnded` → handleRemoteTerminal), not mediaFailed — the outgoing
    // coordinator already does this. Without it a normal remote hang-up showed
    // 「통화를 시작하지 못했습니다」 (실기기 0bcf0759·6ddde228·7e509d24·fdd35925). Dropped etc. unchanged.
    if case .connected = snap.phase, reason == "remote_offline=0" {
      log("ios_native_voice_incoming_remote_left", sid, "reason=\(reason)")
      CallKitProvider.shared.reportCallEnded(uuidString: sid, endedReason: .remoteEnded)
      NativeCallPeerLeftServerEndConfirm.schedule(sessionId: sid, media: .voice)
      return
    }
    failAfterFulfill(sessionId: sid, reason: .mediaFailed, serverAction: "end")
  }

  func onError(reason: String) {
    guard let sid = NativeVoiceCallAgoraEngine.shared.peekOccupantCallId() else { return }
    let fulfilled = syncQueue.sync { callkitFulfilled.contains(sid) }
    if fulfilled {
      failAfterFulfill(sessionId: sid, reason: .joinFailed, serverAction: "end")
    } else {
      let runtimeGen = syncQueue.sync { answerGenerationBySession[sid] } ?? 0
      failBeforeFulfill(
        sessionId: sid,
        generation: runtimeGen,
        reason: .joinFailed,
        serverAction: "end",
        completion: { _ in }
      )
    }
  }

  // MARK: - Fail / Cleanup

  private func failBeforeFulfill(
    sessionId: String,
    generation: UInt64,
    reason: NativeVoiceCallFailure,
    serverAction: String?,
    completion: @escaping (Bool) -> Void
  ) {
    guard isCurrentAnswer(sessionId: sessionId, generation: generation) else {
      log("ios_native_voice_stale_callback_ignored", sessionId, "stage=fail_before")
      return
    }
    log("ios_native_voice_callkit_failed", sessionId, "reason=\(String(describing: reason))")
    try? NativeVoiceCallRuntime.shared.markPipelineFailed(sessionId: sessionId, reason: reason)
    cleanup(
      sessionId: sessionId,
      reason: "fail_before_fulfill",
      reportCallKitEnded: true,
      callKitEndedReason: .failed,
      serverAction: serverAction
    )
    completion(false)
  }

  private func failAfterFulfill(sessionId: String, reason: NativeVoiceCallFailure, serverAction: String?) {
    log("ios_native_voice_cleanup_started", sessionId, "reason=\(String(describing: reason))")
    try? NativeVoiceCallRuntime.shared.markPipelineFailed(sessionId: sessionId, reason: reason)
    cleanup(
      sessionId: sessionId,
      reason: "fail_after_fulfill",
      reportCallKitEnded: true,
      callKitEndedReason: .failed,
      serverAction: serverAction
    )
  }

  private func cleanup(
    sessionId: String,
    reason: String,
    reportCallKitEnded: Bool,
    callKitEndedReason: CXCallEndedReason = .remoteEnded,
    serverAction: String?
  ) {
    let sid = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
    let shouldRun: Bool = syncQueue.sync {
      if cleanupInFlight.contains(sid) { return false }
      cleanupInFlight.insert(sid)
      return true
    }
    guard shouldRun else { return }

    log("ios_native_voice_cleanup_started", sid, "reason=\(reason) \(DibayCallLog.threadTag())")

    // R1 (docs/audit/ios-outgoing-ringback-stop-design-2026-11-15.md): 통화가 끝나는 모든 정리 경로에서 발신음·종료
    // 감시를 직접 멈춘다(Android·Telegram·Signal 동일). 오디오 세션 끄기의 부수 효과에 기대지 않는다 — 시뮬레이터·
    // 늦게 시작된 재생에서는 그 효과가 없다. 정지는 세대값을 올려 늦게 끝난 음원 준비의 재생 시작도 막는다.
    stopOutgoingResiduals(sessionId: sid, reason: "cleanup_\(reason)")

    // Durable late-push authority BEFORE Runtime reset / CallKit map clear.
    // endCallKitSession is UI-only and does not mark; without this, late call_ended
    // looks like a true cold orphan and report_then_end resurrects CallKit.
    // Same authority as reportCallEnded → markTerminalSuppressed (existing, not new state).
    if reportCallKitEnded {
      CallKitProvider.shared.markTerminalSuppressed(sessionId: sid, reason: reason)
      // CallKit system UI first — do not leave InCallService residual while Runtime cleans up.
      CallKitProvider.shared.endCallKitSession(
        sessionId: sid,
        reason: callKitEndedReason,
        logDetail: reason
      )
    }

    if let serverAction {
      if serverAction == "end" {
        NativeVoiceCallApi.endAsync(callId: sid) { _, _, _ in }
      } else if serverAction == "reject" {
        NativeVoiceCallApi.rejectAsync(callId: sid) { _, _, _ in }
      }
    }

    log("ios_diag_voice_cleanup_before_leave", sid)
    NativeVoiceCallAgoraEngine.shared.leave(callId: sid, reason: reason, notifyListener: false)
    log("ios_diag_voice_cleanup_after_leave", sid)
    DibayCallAudioSessionController.shared.deactivateAfterNativeVoiceCall()
    log("ios_diag_voice_cleanup_after_audio_deactivate", sid)
    NativeVoiceCallBridge.clearConnectedPublish(callId: sid)
    NativeCallServicePlugin.clearNativeTerminalEmit(callId: sid)
    NativeVoiceCallRuntime.shared.reset(sessionId: sid)
    log("ios_diag_voice_cleanup_after_runtime_reset", sid)
    if DibayActiveCallSessionManager.shared.callId == sid {
      DibayActiveCallSessionManager.shared.clearSession()
    }

    NativeVoiceCallOwner.release(callId: sid, reason: reason)

    syncQueue.sync {
      answerGenerationBySession.removeValue(forKey: sid)
      agoraGenerationBySession.removeValue(forKey: sid)
      callkitFulfilled.remove(sid)
      cleanupInFlight.remove(sid)
      pendingLocalEndCompletion.removeValue(forKey: sid)
    }
    log("ios_native_voice_cleanup_done", sid, "reason=\(reason)")
    // 대기 통화(WI2·K6): 진행 중 통화 정리 끝 → 기다리던 「종료 및 수락」 진행 / 일반 수신으로 전환.
    NativeCallWaitingCoordinator.shared.onCallCleanedUp(sessionId: sid)
  }

  /// 발신 쪽 잔여(발신음·서버 종료 감시) 정지. 두 정지 모두 이 callId 가 지금 대상일 때만 동작해 수신 통화 정리에도 안전.
  private func stopOutgoingResiduals(sessionId sid: String, reason: String) {
    NativeOutgoingRingbackOwner.shared.stopIfActive(callId: sid, reason: reason)
    NativeOutgoingTerminalWatch.shared.stop(callId: sid, reason: reason)
  }

  private func isCurrentAnswer(sessionId: String, generation: UInt64) -> Bool {
    let expected = syncQueue.sync { answerGenerationBySession[sessionId] }
    guard let expected, expected == generation else { return false }
    return NativeVoiceCallRuntime.shared.matches(sessionId: sessionId, generation: generation)
  }

  private func log(_ event: String, _ sessionId: String, _ extra: String = "") {
    DibayCallLog.info(event, sessionId: sessionId, detail: extra)
  }
}
