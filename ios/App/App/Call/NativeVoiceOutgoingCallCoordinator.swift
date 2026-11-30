import Foundation

/**
 * Phase 4 — Outgoing voice establishment coordinator (Android `handleOutgoing` parity).
 * Callee accept remains in `NativeVoiceIncomingCallCoordinator`.
 */
final class NativeVoiceOutgoingCallCoordinator: NativeVoiceCallAgoraEngineListener {
  static let shared = NativeVoiceOutgoingCallCoordinator()

  private let syncQueue = DispatchQueue(label: "com.dibay.app.native-voice-outgoing-coordinator")
  private var agoraGenerationBySession: [String: UInt64] = [:]

  private init() {}

  func handleOutgoing(
    callId: String,
    roomId: String,
    peerUserId: String,
    peerName: String,
    mediaType: String
  ) {
    let sid = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !sid.isEmpty else { return }
    guard NativeVoiceCallLane.isOutgoingVoiceLaneActive(mediaType: mediaType) else {
      log("ios_native_voice_outgoing_lane_blocked", sid, "mediaType=\(mediaType)")
      return
    }
    guard NativeVoiceCallOwner.claimNative(callId: sid, reason: "outgoing_start") else { return }

    log("ios_native_voice_caller_outgoing_start", sid, "roomId=\(roomId) mediaType=\(mediaType)")

    DibayVoiceMicrophonePermission.ensureGranted(sessionId: sid, context: .outgoing) { [weak self] micGranted in
      guard let self else { return }
      guard micGranted else {
        self.log("ios_native_voice_outgoing_mic_denied", sid, "agora_join=0")
        NativeVoiceCallOwner.release(callId: sid, reason: "mic_permission_denied")
        DibayCallPermissionSettingsPrompt.present(kind: .microphone, sessionId: sid)
        return
      }
      self.continueOutgoingAfterMicGranted(
        callId: sid,
        roomId: roomId,
        peerUserId: peerUserId,
        peerName: peerName,
        mediaType: mediaType
      )
    }
  }

  private func continueOutgoingAfterMicGranted(
    callId: String,
    roomId: String,
    peerUserId: String,
    peerName: String,
    mediaType: String
  ) {
    let sid = callId.trimmingCharacters(in: .whitespacesAndNewlines)

    DibayCallAudioSessionController.shared.resetOutgoingJoinGate()

    let callUUID = UUID(uuidString: sid) ?? UUID()
    let session = NativeVoiceCallSession(
      sessionId: sid,
      callUUID: callUUID,
      direction: .outgoing,
      roomId: roomId.trimmingCharacters(in: .whitespacesAndNewlines),
      callerId: peerUserId.trimmingCharacters(in: .whitespacesAndNewlines),
      callerName: peerName.trimmingCharacters(in: .whitespacesAndNewlines),
      createdAt: Date()
    )

    do {
      try NativeVoiceCallRuntime.shared.registerOutgoingSession(session)
    } catch {
      log("ios_native_voice_outgoing_register_failed", sid, "err=\(String(describing: error))")
      NativeVoiceCallOwner.release(callId: sid, reason: "register_failed")
      return
    }

    startRemoteTerminalWatch(sessionId: sid)
    CallKitProvider.shared.reportOutgoingCallStarted(sessionId: sid, hasVideo: false, peerName: peerName)
    DibayCallAudioSessionController.shared.prepareForNativeVoiceCall()
    NativeOutgoingRingbackOwner.shared.start(callId: sid, mediaType: "voice")

    do {
      try NativeVoiceCallRuntime.shared.beginOutgoingConnect(sessionId: sid)
    } catch {
      log("ios_native_voice_outgoing_connect_failed", sid, "err=\(String(describing: error))")
      fail(sessionId: sid, reason: .internalInvariant)
      return
    }

    DibayCallAudioSessionController.shared.registerPendingOutgoingJoin(
      sessionId: sid,
      work: { [weak self] in
        self?.startTokenFetchAndJoin(sessionId: sid)
      },
      onTimeout: { [weak self] in
        self?.log("ios_audio_session_gate_timeout", sid)
        self?.fail(sessionId: sid, reason: .internalInvariant)
      }
    )
  }

  // MARK: - Agora Listener

  func onLocalJoined() {
    guard let sid = NativeVoiceCallAgoraEngine.shared.peekOccupantCallId() else { return }
    log("ios_native_voice_caller_agora_local_audio_ready", sid)
  }

  func onRemoteJoined() {
    guard let sid = NativeVoiceCallAgoraEngine.shared.peekOccupantCallId() else { return }
    log("ios_native_voice_agora_remote_joined", sid)
  }

  func onConnected() {
    guard let sid = NativeVoiceCallAgoraEngine.shared.peekOccupantCallId() else { return }
    let gen = syncQueue.sync { agoraGenerationBySession[sid] }
    guard let gen, NativeVoiceCallAgoraEngine.shared.matches(callId: sid, generation: gen) else {
      log("ios_native_voice_stale_callback_ignored", sid, "stage=outgoing_connected")
      return
    }
    NativeOutgoingTerminalWatch.shared.stop(callId: sid, reason: "call_connected")
    NativeOutgoingRingbackOwner.shared.stop(callId: sid, reason: "call_connected")
    NativeVoiceCallBridge.publishConnectedState(sessionId: sid, source: "outgoing_agora_connected")
  }

  func onDisconnected(reason: String) {
    guard let sid = NativeVoiceCallAgoraEngine.shared.peekOccupantCallId() else { return }
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    if case .ending = snap.phase { return }
    if case .ended = snap.phase { return }
    if case .failed = snap.phase { return }
    // Connected peer left normally (Agora offline reason QUIT=0) → same teardown as server
    // call_ended VoIP (`reportCallEnded`), not mediaFailed (avoids "통화 실패" notice hold).
    // Dropped (reason 1) etc. stay mediaFailed.
    if case .connected = snap.phase, reason == "remote_offline=0" {
      log("ios_native_voice_outgoing_remote_left", sid, "reason=\(reason)")
      CallKitProvider.shared.reportCallEnded(uuidString: sid, endedReason: .remoteEnded)
      NativeCallPeerLeftServerEndConfirm.schedule(sessionId: sid, media: .voice)
      return
    }
    fail(sessionId: sid, reason: .mediaFailed)
  }

  func onError(reason: String) {
    guard let sid = NativeVoiceCallAgoraEngine.shared.peekOccupantCallId() else { return }
    fail(sessionId: sid, reason: .joinFailed)
  }

  // MARK: - Private

  private func startTokenFetchAndJoin(sessionId: String) {
    let sid = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !sid.isEmpty else { return }

    log("ios_native_voice_token_started", sid)
    NativeVoiceCallApi.fetchTokenAsync(callId: sid) { [weak self] connection, tokenError in
      guard let self else { return }
      guard self.isCurrentOutgoing(sessionId: sid) else {
        self.log("ios_native_voice_stale_callback_ignored", sid, "stage=outgoing_token")
        return
      }
      guard let connection else {
        self.log("ios_native_voice_token_failed", sid, "err=\(tokenError ?? "")")
        self.fail(sessionId: sid, reason: .tokenFailed)
        return
      }
      self.log("ios_native_voice_token_succeeded", sid)

      do {
        try NativeVoiceCallRuntime.shared.markJoining(sessionId: sid)
      } catch {
        self.fail(sessionId: sid, reason: .internalInvariant)
        return
      }

      self.log("ios_native_voice_agora_join_started", sid)
      let join = NativeVoiceCallAgoraEngine.shared.joinCaller(
        callId: sid,
        token: connection,
        listener: self
      )
      guard join.ok else {
        self.log("ios_native_voice_outgoing_join_failed", sid, "err=\(join.error ?? "join_failed")")
        self.fail(sessionId: sid, reason: .joinFailed)
        return
      }
      self.syncQueue.sync { self.agoraGenerationBySession[sid] = join.generation }
    }
  }

  private func fail(sessionId: String, reason: NativeVoiceCallFailure) {
    let sid = sessionId.trimmingCharacters(in: .whitespacesAndNewlines)
    log("ios_native_voice_outgoing_failed", sid, "reason=\(String(describing: reason))")
    NativeOutgoingTerminalWatch.shared.stop(callId: sid, reason: "call_failed")
    NativeOutgoingRingbackOwner.shared.stop(callId: sid, reason: "call_failed")
    DibayCallAudioSessionController.shared.resetOutgoingJoinGate()
    // I5 (call-termination-authority-audit): 발신 실패(MEDIA_FATAL)는 서버에 end 를 보낸다. markPipelineFailed 뒤의
    // 로컬 종료 경로는 `failed` 단계라 서버 PATCH 를 보내지 않아, 상대가 서버 30초 만료까지 계속 울렸다.
    let phase = CallTerminationPolicy.voicePhase(callId: sid)
    let decision = CallTerminationPolicy.decide(.mediaFatal, phase)
    CallTerminationPolicy.log(sid, cause: .mediaFatal, phase: phase, decision: decision, detail: "reason=\(reason)")
    if decision == .terminate {
      NativeVoiceCallApi.endAsync(callId: sid) { ok, status, _ in
        DibayCallLog.info("ios_native_voice_outgoing_fail_server_end", sessionId: sid, detail: "ok=\(ok) status=\(status)")
      }
    }
    try? NativeVoiceCallRuntime.shared.markPipelineFailed(sessionId: sid, reason: reason)
    NativeVoiceIncomingCallCoordinator.shared.handleRejectOrEnd(sessionId: sid) {}
  }

  /// Reject/cancel while ringing must close the screen even when WebKit has suspended the Web
  /// caller poll — same close path the Web uses (`NativeCallServicePlugin.endCall` remote reason).
  private func startRemoteTerminalWatch(sessionId sid: String) {
    NativeOutgoingTerminalWatch.shared.start(callId: sid) { [weak self] status in
      guard let self else { return }
      guard self.isCurrentOutgoing(sessionId: sid) else {
        self.log("ios_native_voice_outgoing_remote_terminal_skipped", sid, "status=\(status) reason=not_pre_connect")
        return
      }
      self.log("ios_native_voice_outgoing_remote_terminal", sid, "status=\(status) source=native_watch")
      NativeVoiceIncomingCallCoordinator.shared.handleRemoteTerminal(sessionId: sid)
    }
  }

  private func isCurrentOutgoing(sessionId: String) -> Bool {
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    guard let active = snap.session, active.sessionId == sessionId, active.direction == .outgoing else {
      return false
    }
    switch snap.phase {
    case .outgoingStarting, .tokenPending, .joining:
      return true
    default:
      return false
    }
  }

  private func log(_ event: String, _ sessionId: String, _ extra: String = "") {
    DibayCallLog.info(event, sessionId: sessionId, detail: extra)
  }
}
