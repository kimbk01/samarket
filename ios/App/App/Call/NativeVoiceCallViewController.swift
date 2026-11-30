import AVFoundation
import UIKit

/** Native-only voice call UI. Render-only over NativeVoiceCallRuntime state (Android Activity parity). */
final class NativeVoiceCallViewController: UIViewController {
  let boundCallId: String

  private let session: NativeVoiceCallSession
  /// 스피커 설계 §13 — 스피커 상태는 음성 엔진 보관소만 (화면이 다시 만들어져도 유지).
  private var speakerEnabledChrome: Bool { NativeVoiceCallAgoraEngine.shared.isSpeakerOn(callId: boundCallId) }
  /// 마이크 설계 §12 — 음소거 상태는 음성 엔진 보관소만 (화면이 다시 만들어져도 유지).
  private var micMutedChrome: Bool { NativeVoiceCallAgoraEngine.shared.isMicMuted(callId: boundCallId) }
  private var connectedAt: Date?
  private var durationTimer: Timer?
  private var endInFlight = false

  private let contentRoot = UIView()
  private let avatarInitialLabel = UILabel()
  private let peerNameLabel = UILabel()
  private let statusLabel = UILabel()
  private let durationLabel = UILabel()
  private let mediaActions = UIStackView()
  private let speakerButton = UIButton(type: .system)
  private let videoButton = UIButton(type: .system)
  private let muteButton = UIButton(type: .system)
  private let endButton = UIButton(type: .system)
  private let speakerLabel = UILabel()
  private let videoLabel = UILabel()
  private let muteLabel = UILabel()
  private let endLabel = UILabel()
  /// S3 — 연결 후 통화 화면 줄이기 (통화 유지 · 앱 + 통화 바).
  private let minimizeButton = UIButton(type: .system)
  // 음성→영상 전환(레거시 방식) — 설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §3·§4-6
  private let videoFull = UIView()
  private let videoSmall = UIView()
  private let tapHintButton = UIButton(type: .system)
  private let previewOverlay = UIView()
  private let previewSurface = UIView()
  private let previewTitle = UILabel()
  private let previewFlipButton = UIButton(type: .system)
  private let previewCancelButton = UIButton(type: .system)
  private let previewShareButton = UIButton(type: .system)
  private let toastLabel = UILabel()
  private var infoCenterConstraint: NSLayoutConstraint?
  private var infoTopConstraint: NSLayoutConstraint?
  private var previewOpen = false
  private var upgradeInFlight = false
  private var videoChromeEnabled = false
  private var lastMicChromeEnabled = false
  private var surfaceVisible = false
  private weak var infoStackView: UIStackView?

  init(callId: String, session: NativeVoiceCallSession) {
    self.boundCallId = callId.trimmingCharacters(in: .whitespacesAndNewlines)
    self.session = session
    super.init(nibName: nil, bundle: nil)
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(red: 0.11, green: 0.09, blue: 0.14, alpha: 1)
    buildLayout()
    buildVideoLayout()
    bindActions()
    NotificationCenter.default.addObserver(
      self, selector: #selector(onVideoUpgradeChanged(_:)), name: NativeVoiceCallVideoUpgrade.changedNotification, object: nil)
    NotificationCenter.default.addObserver(
      self, selector: #selector(onAppDidEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
    NotificationCenter.default.addObserver(
      self, selector: #selector(onAppDidBecomeActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    if snap.session?.sessionId == boundCallId {
      applySnapshot(snap)
    }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    // S1 — 음성 통화 화면이 보이는 동안 자동 잠금 해제 (발신·수신·연결 모두, 결함 K5).
    ScreenAwakeBridge.shared.pushSurface(key: screenAwakeSurfaceKey, callId: boundCallId, reason: "voice_view_did_appear")
    surfaceVisible = true
    resumeVideoAfterBackground(reason: "view_did_appear")
  }

  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    // S3·S4 — 음성 통화 화면을 벗어나면(줄이기·종료) 기기 설정대로.
    ScreenAwakeBridge.shared.popSurface(key: screenAwakeSurfaceKey, reason: "voice_view_did_disappear")
    stopDurationTimer()
    // 통화 화면 줄이기·종료 — 카메라 잠시 멈춤, 영상 화면 분리(4단계 PiP 전).
    surfaceVisible = false
    pauseVideoForBackground(reason: "view_did_disappear")
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
  }

  private var screenAwakeSurfaceKey: String { "voice:\(ObjectIdentifier(self).hashValue)" }

  func applySnapshot(_ snapshot: NativeVoiceCallRuntimeSnapshot) {
    guard snapshot.session?.sessionId == boundCallId else { return }
    let model = NativeVoiceCallUiPresenter.build(session: snapshot.session, phase: snapshot.phase)
    applyModel(model)
  }

  private func applyModel(_ model: NativeVoiceCallUiPresenter.Model) {
    peerNameLabel.text = model.peerName
    statusLabel.text = model.statusText
    avatarInitialLabel.text = model.avatarInitial
    mediaActions.isHidden = !model.showMediaActions
    minimizeButton.isHidden = !model.showDuration

    if model.showDuration {
      if connectedAt == nil { connectedAt = NativeVoiceCallUiHost.connectedAt(for: boundCallId) }
      durationLabel.isHidden = false
      startDurationTimer()
    } else {
      stopDurationTimer()
      connectedAt = nil
      durationLabel.isHidden = true
    }

    lastMicChromeEnabled = model.micChromeEnabled
    if !model.showDuration, previewOpen { closePreview(reason: "state_change") }
    applyVideoUi()
  }

  private func updateControlChrome(micChromeEnabled: Bool) {
    lastMicChromeEnabled = micChromeEnabled
    applyMediaDisk(
      button: speakerButton,
      label: speakerLabel,
      active: speakerEnabledChrome,
      disabled: false,
      danger: false
    )
    speakerButton.setImage(
      UIImage(systemName: speakerEnabledChrome ? "speaker.wave.2.fill" : "speaker.slash.fill"),
      for: .normal
    )
    speakerLabel.text = DibayNativeCopy.text("call_control_speaker")

    let localOn = NativeVoiceCallVideoUpgrade.peek(boundCallId)?.localPublishing ?? false
    applyMediaDisk(button: videoButton, label: videoLabel, active: localOn, disabled: !videoChromeEnabled, danger: false)
    videoButton.setImage(UIImage(systemName: "video.fill"), for: .normal)
    videoLabel.text = DibayNativeCopy.text("call_control_video")
    videoButton.isUserInteractionEnabled = videoChromeEnabled

    let micActive = !micMutedChrome
    applyMediaDisk(
      button: muteButton,
      label: muteLabel,
      active: micActive,
      disabled: !micChromeEnabled,
      danger: false
    )
    muteButton.setImage(
      UIImage(systemName: micActive ? "mic.fill" : "mic.slash.fill"),
      for: .normal
    )
    muteLabel.text = micMutedChrome ? DibayNativeCopy.text("call_control_unmute") : DibayNativeCopy.text("call_control_mute")
    muteButton.isUserInteractionEnabled = micChromeEnabled

    applyMediaDisk(button: endButton, label: endLabel, active: false, disabled: false, danger: true)
    endButton.setImage(UIImage(systemName: "phone.down.fill"), for: .normal)
    endLabel.text = DibayNativeCopy.text("call_end")
    endButton.isUserInteractionEnabled = !endInFlight
  }

  private func applyMediaDisk(
    button: UIButton,
    label: UILabel,
    active: Bool,
    disabled: Bool,
    danger: Bool
  ) {
    if danger {
      button.backgroundColor = UIColor(red: 0.86, green: 0.2, blue: 0.24, alpha: 1)
      button.tintColor = .white
      button.alpha = 1
    } else if disabled {
      button.backgroundColor = UIColor(white: 0.22, alpha: 1)
      button.tintColor = .white
      button.alpha = 0.4
    } else {
      button.alpha = 1
      if active {
        button.backgroundColor = UIColor(red: 0.78, green: 0.9, blue: 0.55, alpha: 1)
        button.tintColor = UIColor(red: 0.12, green: 0.18, blue: 0.08, alpha: 1)
      } else {
        button.backgroundColor = UIColor(white: 0.22, alpha: 1)
        button.tintColor = .white
      }
    }
    label.textColor = UIColor(white: 0.95, alpha: 1)
    label.alpha = disabled ? 0.4 : 1
  }

  private func buildLayout() {
    contentRoot.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(contentRoot)
    NSLayoutConstraint.activate([
      contentRoot.topAnchor.constraint(equalTo: view.topAnchor),
      contentRoot.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      contentRoot.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      contentRoot.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])

    avatarInitialLabel.font = .systemFont(ofSize: 36, weight: .bold)
    avatarInitialLabel.textAlignment = .center
    avatarInitialLabel.textColor = UIColor(red: 0.45, green: 0.32, blue: 0.72, alpha: 1)
    avatarInitialLabel.backgroundColor = UIColor(red: 0.93, green: 0.9, blue: 0.98, alpha: 1)
    avatarInitialLabel.layer.cornerRadius = 56
    avatarInitialLabel.clipsToBounds = true
    avatarInitialLabel.translatesAutoresizingMaskIntoConstraints = false

    peerNameLabel.font = .systemFont(ofSize: 24, weight: .bold)
    peerNameLabel.textColor = .white
    peerNameLabel.textAlignment = .center
    statusLabel.font = .systemFont(ofSize: 16)
    statusLabel.textColor = UIColor(white: 0.72, alpha: 1)
    statusLabel.textAlignment = .center
    durationLabel.font = .monospacedDigitSystemFont(ofSize: 18, weight: .regular)
    durationLabel.textColor = .white
    durationLabel.textAlignment = .center
    durationLabel.isHidden = true

    let infoStack = UIStackView(arrangedSubviews: [avatarInitialLabel, peerNameLabel, statusLabel, durationLabel])
    infoStack.axis = .vertical
    infoStack.spacing = 12
    infoStack.alignment = .center
    infoStack.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
      avatarInitialLabel.widthAnchor.constraint(equalToConstant: 112),
      avatarInitialLabel.heightAnchor.constraint(equalToConstant: 112),
    ])

    mediaActions.axis = .horizontal
    mediaActions.distribution = .fillEqually
    mediaActions.spacing = 8
    mediaActions.translatesAutoresizingMaskIntoConstraints = false
    mediaActions.isHidden = true

    let controls: [(UIButton, UILabel)] = [
      (speakerButton, speakerLabel),
      (videoButton, videoLabel),
      (muteButton, muteLabel),
      (endButton, endLabel),
    ]
    for (button, label) in controls {
      let column = UIStackView(arrangedSubviews: [button, label])
      column.axis = .vertical
      column.alignment = .center
      column.spacing = 8
      button.translatesAutoresizingMaskIntoConstraints = false
      NSLayoutConstraint.activate([
        button.widthAnchor.constraint(equalToConstant: 56),
        button.heightAnchor.constraint(equalToConstant: 56),
      ])
      button.layer.cornerRadius = 28
      button.clipsToBounds = true
      label.font = .systemFont(ofSize: 12)
      label.textAlignment = .center
      mediaActions.addArrangedSubview(column)
    }

    minimizeButton.setImage(UIImage(systemName: "chevron.down"), for: .normal)
    minimizeButton.tintColor = .white
    minimizeButton.accessibilityLabel = DibayNativeCopy.text("call_minimize")
    minimizeButton.isHidden = true
    minimizeButton.translatesAutoresizingMaskIntoConstraints = false

    contentRoot.addSubview(infoStack)
    infoStackView = infoStack
    let center = infoStack.centerYAnchor.constraint(equalTo: contentRoot.centerYAnchor, constant: -48)
    let top = infoStack.topAnchor.constraint(equalTo: contentRoot.safeAreaLayoutGuide.topAnchor, constant: 56)
    center.isActive = true
    infoCenterConstraint = center
    infoTopConstraint = top
    contentRoot.addSubview(mediaActions)
    contentRoot.addSubview(minimizeButton)
    NSLayoutConstraint.activate([
      minimizeButton.leadingAnchor.constraint(equalTo: contentRoot.safeAreaLayoutGuide.leadingAnchor, constant: 8),
      minimizeButton.topAnchor.constraint(equalTo: contentRoot.safeAreaLayoutGuide.topAnchor, constant: 4),
      minimizeButton.widthAnchor.constraint(equalToConstant: 48),
      minimizeButton.heightAnchor.constraint(equalToConstant: 48),
      infoStack.centerXAnchor.constraint(equalTo: contentRoot.centerXAnchor),
      infoStack.leadingAnchor.constraint(greaterThanOrEqualTo: contentRoot.leadingAnchor, constant: 24),
      infoStack.trailingAnchor.constraint(lessThanOrEqualTo: contentRoot.trailingAnchor, constant: -24),
      mediaActions.leadingAnchor.constraint(equalTo: contentRoot.leadingAnchor, constant: 20),
      mediaActions.trailingAnchor.constraint(equalTo: contentRoot.trailingAnchor, constant: -20),
      mediaActions.bottomAnchor.constraint(equalTo: contentRoot.safeAreaLayoutGuide.bottomAnchor, constant: -32),
    ])
  }

  private func bindActions() {
    speakerButton.addTarget(self, action: #selector(onSpeakerTapped), for: .touchUpInside)
    muteButton.addTarget(self, action: #selector(onMuteTapped), for: .touchUpInside)
    endButton.addTarget(self, action: #selector(onEndTapped), for: .touchUpInside)
    minimizeButton.addTarget(self, action: #selector(onMinimizeTapped), for: .touchUpInside)
    videoButton.addTarget(self, action: #selector(onVideoTapped), for: .touchUpInside)
    tapHintButton.addTarget(self, action: #selector(onVideoTapped), for: .touchUpInside)
    previewFlipButton.addTarget(self, action: #selector(onFlipTapped), for: .touchUpInside)
    previewCancelButton.addTarget(self, action: #selector(onPreviewCancelTapped), for: .touchUpInside)
    previewShareButton.addTarget(self, action: #selector(onPreviewShareTapped), for: .touchUpInside)
    let flipTap = UITapGestureRecognizer(target: self, action: #selector(onFlipTapped))
    videoSmall.addGestureRecognizer(flipTap)
  }

  // MARK: - 음성→영상 전환 (레거시 앱 방식)

  private func buildVideoLayout() {
    for v in [videoFull, videoSmall, previewOverlay, previewSurface] {
      v.backgroundColor = .black
      v.translatesAutoresizingMaskIntoConstraints = false
      v.isHidden = true
    }
    previewSurface.isHidden = false
    view.insertSubview(videoFull, belowSubview: contentRoot)
    contentRoot.addSubview(videoSmall)
    videoSmall.layer.cornerRadius = 8
    videoSmall.clipsToBounds = true
    videoSmall.isUserInteractionEnabled = true
    videoSmall.accessibilityLabel = DibayNativeCopy.callVideoText("video_upgrade_flip")

    tapHintButton.setTitle(DibayNativeCopy.callVideoText("video_upgrade_tap_hint"), for: .normal)
    tapHintButton.setTitleColor(.white, for: .normal)
    tapHintButton.titleLabel?.font = .systemFont(ofSize: 15, weight: .semibold)
    tapHintButton.backgroundColor = UIColor(white: 0.12, alpha: 0.92)
    tapHintButton.layer.cornerRadius = 18
    tapHintButton.contentEdgeInsets = UIEdgeInsets(top: 9, left: 16, bottom: 9, right: 16)
    tapHintButton.translatesAutoresizingMaskIntoConstraints = false
    tapHintButton.isHidden = true
    contentRoot.addSubview(tapHintButton)

    toastLabel.font = .systemFont(ofSize: 15, weight: .semibold)
    toastLabel.textColor = .white
    toastLabel.backgroundColor = UIColor(white: 0.12, alpha: 0.95)
    toastLabel.textAlignment = .center
    toastLabel.numberOfLines = 0
    toastLabel.layer.cornerRadius = 14
    toastLabel.clipsToBounds = true
    toastLabel.translatesAutoresizingMaskIntoConstraints = false
    toastLabel.isHidden = true

    view.addSubview(previewOverlay)
    previewOverlay.addSubview(previewSurface)
    previewTitle.text = DibayNativeCopy.callVideoText("video_upgrade_preview_title")
    previewTitle.textColor = .white
    previewTitle.font = .systemFont(ofSize: 18, weight: .bold)
    previewTitle.translatesAutoresizingMaskIntoConstraints = false
    previewOverlay.addSubview(previewTitle)
    previewFlipButton.setImage(UIImage(systemName: "arrow.triangle.2.circlepath.camera"), for: .normal)
    previewFlipButton.tintColor = .white
    previewFlipButton.backgroundColor = UIColor(white: 0.22, alpha: 1)
    previewFlipButton.layer.cornerRadius = 28
    previewFlipButton.accessibilityLabel = DibayNativeCopy.callVideoText("video_upgrade_flip")
    previewCancelButton.setTitle(DibayNativeCopy.callVideoText("video_upgrade_cancel"), for: .normal)
    previewCancelButton.setTitleColor(.white, for: .normal)
    previewCancelButton.titleLabel?.font = .systemFont(ofSize: 16)
    previewShareButton.setTitle(DibayNativeCopy.callVideoText("video_upgrade_share"), for: .normal)
    previewShareButton.setTitleColor(.white, for: .normal)
    previewShareButton.titleLabel?.font = .systemFont(ofSize: 16, weight: .bold)
    previewShareButton.backgroundColor = UIColor(red: 0, green: 0.46, blue: 0.29, alpha: 1)
    previewShareButton.layer.cornerRadius = 24
    let actions = UIStackView(arrangedSubviews: [previewFlipButton, previewCancelButton, previewShareButton])
    actions.axis = .horizontal
    actions.alignment = .center
    actions.spacing = 12
    actions.translatesAutoresizingMaskIntoConstraints = false
    previewOverlay.addSubview(actions)
    view.addSubview(toastLabel)

    NSLayoutConstraint.activate([
      videoFull.topAnchor.constraint(equalTo: view.topAnchor),
      videoFull.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      videoFull.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      videoFull.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      videoSmall.bottomAnchor.constraint(equalTo: mediaActions.topAnchor, constant: -16),
      videoSmall.trailingAnchor.constraint(equalTo: contentRoot.trailingAnchor, constant: -16),
      videoSmall.widthAnchor.constraint(equalToConstant: 112),
      videoSmall.heightAnchor.constraint(equalToConstant: 160),
      tapHintButton.centerXAnchor.constraint(equalTo: contentRoot.centerXAnchor),
      tapHintButton.bottomAnchor.constraint(equalTo: mediaActions.topAnchor, constant: -20),
      tapHintButton.trailingAnchor.constraint(lessThanOrEqualTo: videoSmall.leadingAnchor, constant: -8),
      previewOverlay.topAnchor.constraint(equalTo: view.topAnchor),
      previewOverlay.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      previewOverlay.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      previewOverlay.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      previewSurface.topAnchor.constraint(equalTo: previewOverlay.topAnchor),
      previewSurface.leadingAnchor.constraint(equalTo: previewOverlay.leadingAnchor),
      previewSurface.trailingAnchor.constraint(equalTo: previewOverlay.trailingAnchor),
      previewSurface.bottomAnchor.constraint(equalTo: previewOverlay.bottomAnchor),
      previewTitle.centerXAnchor.constraint(equalTo: previewOverlay.centerXAnchor),
      previewTitle.topAnchor.constraint(equalTo: previewOverlay.safeAreaLayoutGuide.topAnchor, constant: 24),
      actions.leadingAnchor.constraint(equalTo: previewOverlay.leadingAnchor, constant: 20),
      actions.trailingAnchor.constraint(equalTo: previewOverlay.trailingAnchor, constant: -20),
      actions.bottomAnchor.constraint(equalTo: previewOverlay.safeAreaLayoutGuide.bottomAnchor, constant: -24),
      previewFlipButton.widthAnchor.constraint(equalToConstant: 56),
      previewFlipButton.heightAnchor.constraint(equalToConstant: 56),
      previewShareButton.heightAnchor.constraint(equalToConstant: 48),
      previewShareButton.widthAnchor.constraint(equalTo: previewCancelButton.widthAnchor, multiplier: 1.4),
      toastLabel.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 16),
      toastLabel.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -16),
      toastLabel.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 8),
      toastLabel.heightAnchor.constraint(greaterThanOrEqualToConstant: 56),
    ])
  }

  private var isConnectedForVideo: Bool {
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    guard snap.session?.sessionId == boundCallId, case .connected = snap.phase else { return false }
    return true
  }

  @objc private func onVideoUpgradeChanged(_ note: Notification) {
    guard (note.userInfo?["callId"] as? String) == boundCallId else { return }
    applyVideoUi()
  }

  @objc private func onVideoTapped() {
    guard !upgradeInFlight, !previewOpen else { return }
    let state = NativeVoiceCallVideoUpgrade.live(boundCallId)
    guard NativeVoiceCallVideoUpgrade.canTapVideo(connected: isConnectedForVideo, state: state), let state else {
      DibayCallLog.info("ios_video_upgrade_tap_ignored", sessionId: boundCallId)
      return
    }
    if state.localPublishing {
      turnOffLocalVideo(reason: "button")
      return
    }
    DibayCallLog.info("ios_video_upgrade_tap", sessionId: boundCallId)
    switch AVCaptureDevice.authorizationStatus(for: .video) {
    case .authorized:
      openPreview()
    case .notDetermined:
      AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
        DispatchQueue.main.async {
          guard let self else { return }
          DibayCallLog.info("ios_video_upgrade_camera_permission", sessionId: self.boundCallId, detail: "granted=\(granted)")
          if granted {
            self.openPreview()
          } else {
            self.showToast(DibayNativeCopy.callVideoText("video_upgrade_camera_required"))
          }
        }
      }
    default:
      // 거부 = 통화는 음성 그대로, 안내만(영상 통화 수락 때와 달리 통화를 끝내지 않는다 — 설계 §4-6).
      DibayCallLog.info("ios_video_upgrade_camera_permission", sessionId: boundCallId, detail: "granted=false denied")
      showToast(DibayNativeCopy.callVideoText("video_upgrade_camera_required"))
    }
  }

  private func openPreview() {
    guard isConnectedForVideo else { return }
    previewOverlay.isHidden = false
    previewOpen = true
    previewShareButton.isEnabled = true
    view.layoutIfNeeded()
    guard NativeVoiceCallAgoraEngine.shared.startLocalPreview(callId: boundCallId, in: previewSurface) else {
      closePreview(reason: "preview_failed")
      showToast(DibayNativeCopy.callVideoText("video_upgrade_failed"))
      return
    }
    DibayCallLog.info("ios_video_upgrade_preview_open", sessionId: boundCallId)
  }

  private func closePreview(reason: String) {
    guard previewOpen else { return }
    previewOpen = false
    previewOverlay.isHidden = true
    if !(NativeVoiceCallVideoUpgrade.peek(boundCallId)?.localPublishing ?? false) {
      NativeVoiceCallAgoraEngine.shared.stopLocalVideo(callId: boundCallId, reason: "preview_\(reason)")
    }
    DibayCallLog.info("ios_video_upgrade_preview_closed", sessionId: boundCallId, detail: "reason=\(reason)")
  }

  @objc private func onFlipTapped() {
    NativeVoiceCallAgoraEngine.shared.switchCamera(callId: boundCallId)
  }

  @objc private func onPreviewCancelTapped() {
    closePreview(reason: "cancel")
  }

  @objc private func onPreviewShareTapped() {
    guard previewOpen, !upgradeInFlight else { return }
    upgradeInFlight = true
    previewShareButton.isEnabled = false
    let sid = boundCallId
    NativeVoiceCallApi.upgradeToVideoAsync(callId: sid) { [weak self] ok, status, error in
      DispatchQueue.main.async {
        guard let self else { return }
        self.upgradeInFlight = false
        // 응답을 기다리는 사이 취소·화면 밖·연결 끊김이면 송출하지 않는다(카메라는 이미 꺼짐).
        guard self.previewOpen, self.isConnectedForVideo else {
          DibayCallLog.info("ios_video_upgrade_share_result_ignored", sessionId: sid, detail: "ok=\(ok)")
          return
        }
        guard ok else {
          DibayCallLog.info("ios_video_upgrade_server_rejected", sessionId: sid, detail: "status=\(status) err=\(error ?? "")")
          self.closePreview(reason: "server_rejected")
          self.showToast(
            DibayNativeCopy.callVideoText(
              NativeVoiceCallVideoUpgrade.isNotAllowedError(error) ? "video_upgrade_not_allowed" : "video_upgrade_failed"))
          return
        }
        self.startPublishingLocalVideo()
      }
    }
  }

  private func startPublishingLocalVideo() {
    guard let state = NativeVoiceCallVideoUpgrade.live(boundCallId) else { return }
    guard NativeVoiceCallAgoraEngine.shared.setLocalPublishing(callId: boundCallId, publish: true) else {
      closePreview(reason: "publish_failed")
      showToast(DibayNativeCopy.callVideoText("video_upgrade_failed"))
      return
    }
    state.localPublishing = true
    state.localPausedForBackground = false
    state.serverVideo = true
    previewOpen = false
    previewOverlay.isHidden = true
    routeToSpeakerIfNeeded(reason: "local_start")
    DibayCallLog.info("ios_video_upgrade_local_publishing", sessionId: boundCallId)
    applyVideoUi()
  }

  private func turnOffLocalVideo(reason: String) {
    guard let state = NativeVoiceCallVideoUpgrade.peek(boundCallId) else { return }
    NativeVoiceCallAgoraEngine.shared.stopLocalVideo(callId: boundCallId, reason: reason)
    state.localPublishing = false
    state.localPausedForBackground = false
    applyVideoUi()
  }

  /// 소리: Telegram iOS 처럼 켠 쪽·받은 쪽 모두 스피커로(이어폰·블루투스 제외). 오디오 모드는 바꾸지 않는다(설계 §4-6).
  private func routeToSpeakerIfNeeded(reason: String) {
    guard !NativeVoiceCallAgoraEngine.shared.isSpeakerOn(callId: boundCallId) else { return }
    let headset = NativeVoiceCallVideoUpgrade.hasHeadsetOrBluetoothOutput()
    // 실기 대조용: 오디오 모드·출력이 전환 전후 그대로인지(설계 §4-6 「오디오 모드 유지」).
    let audio = AVAudioSession.sharedInstance()
    let outputs = audio.currentRoute.outputs.map { $0.portType.rawValue }.joined(separator: ",")
    DibayCallLog.info(
      "ios_video_upgrade_speaker",
      sessionId: boundCallId,
      detail: "reason=\(reason) headset=\(headset) mode=\(audio.mode.rawValue) category=\(audio.category.rawValue) outputs=\(outputs)"
    )
    guard !headset else { return }
    NativeVoiceCallAgoraEngine.shared.setSpeakerEnabled(true)
  }

  // 설계 §4-6 「통화 종류 갱신」은 하지 않는다: 갱신하면 인터럽션 복구가 videoChat·defaultToSpeaker 로 오디오 모드를 바꾸고
  // (같은 절 「오디오 모드 유지」와 충돌), bindActiveCall 이 connected 값을 다시 계산해 웹이 통화 종료로 볼 수 있다(재감사).
  // 오디오 모드·CallKit 은 음성 통화 그대로 — Owner 보고(설계 충돌).

  @objc private func onAppDidEnterBackground() {
    pauseVideoForBackground(reason: "app_background")
  }

  /// willEnterForeground 시점엔 상태가 아직 .background — 재개는 active 가 된 뒤(기존 영상 통화 화면과 같은 기준).
  @objc private func onAppDidBecomeActive() {
    guard surfaceVisible else { return }
    resumeVideoAfterBackground(reason: "app_active")
  }

  /// 앱이 뒤에 있으면 영상을 받거나 스피커로 바꾸지 않는다(권한 창 등 inactive 는 화면이 보이는 상태로 본다).
  private var appInForeground: Bool { UIApplication.shared.applicationState != .background }

  /// 화면 밖 — 미리보기는 닫고, 보내던 카메라는 잠시 멈춘다(4단계 PiP 전).
  private func pauseVideoForBackground(reason: String) {
    if previewOpen { closePreview(reason: "background_\(reason)") }
    if let state = NativeVoiceCallVideoUpgrade.peek(boundCallId), state.localPublishing, !state.localPausedForBackground {
      NativeVoiceCallAgoraEngine.shared.pauseLocalCamera(callId: boundCallId)
      state.localPausedForBackground = true
      DibayCallLog.info("ios_video_upgrade_paused_background", sessionId: boundCallId, detail: "reason=\(reason)")
    }
    applyVideoUi()
  }

  private func resumeVideoAfterBackground(reason: String) {
    guard let state = NativeVoiceCallVideoUpgrade.peek(boundCallId), state.localPausedForBackground else {
      applyVideoUi()
      return
    }
    guard surfaceVisible, isConnectedForVideo, UIApplication.shared.applicationState != .background else { return }
    NativeVoiceCallAgoraEngine.shared.resumeLocalCamera(callId: boundCallId)
    state.localPausedForBackground = false
    DibayCallLog.info("ios_video_upgrade_resumed_foreground", sessionId: boundCallId, detail: "reason=\(reason)")
    applyVideoUi()
  }

  /// 영상 화면 모양 — 하나라도 켜지면 영상(큰 화면 = 상대, 상대가 안 켰으면 나), 둘 다 끄면 음성 화면 모양.
  private func applyVideoUi() {
    guard isViewLoaded else { return }
    let connected = isConnectedForVideo
    let state = connected ? NativeVoiceCallVideoUpgrade.live(boundCallId) : NativeVoiceCallVideoUpgrade.peek(boundCallId)
    videoChromeEnabled = NativeVoiceCallVideoUpgrade.canTapVideo(connected: connected, state: state)
    let visible = connected && surfaceVisible && appInForeground
    let remoteOn = state?.remoteVideoOn ?? false
    let localOn = (state?.localPublishing ?? false) && !(state?.localPausedForBackground ?? false)
    let engine = NativeVoiceCallAgoraEngine.shared
    if visible && remoteOn {
      engine.showRemoteVideo(callId: boundCallId, in: videoFull)
      if localOn { engine.attachLocalView(in: videoSmall) }
      if let state, !state.remoteSpeakerApplied {
        state.remoteSpeakerApplied = true
        routeToSpeakerIfNeeded(reason: "remote_video")
      }
    } else {
      engine.hideRemoteVideo()
      if visible && localOn { engine.attachLocalView(in: videoFull) }
    }
    let anyVideo = visible && (remoteOn || localOn)
    videoFull.isHidden = !anyVideo
    videoSmall.isHidden = !(visible && remoteOn && localOn)
    avatarInitialLabel.isHidden = anyVideo
    infoCenterConstraint?.isActive = !anyVideo
    infoTopConstraint?.isActive = anyVideo
    if visible, NativeVoiceCallVideoUpgrade.shouldShowTapToVideoHint(state) {
      state?.tapToVideoHintShown = true
      tapHintButton.isHidden = false
      DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.tapHintButton.isHidden = true }
    } else if localOn || !remoteOn || !visible {
      tapHintButton.isHidden = true
    }
    updateControlChrome(micChromeEnabled: lastMicChromeEnabled)
  }

  private func showToast(_ text: String) {
    toastLabel.text = "  \(text)  "
    toastLabel.isHidden = false
    view.bringSubviewToFront(toastLabel)
    DispatchQueue.main.asyncAfter(deadline: .now() + 4.2) { [weak self] in self?.toastLabel.isHidden = true }
  }

  @objc private func onMinimizeTapped() {
    DibayCallLog.info("ios_native_voice_ui_minimize_tapped", sessionId: boundCallId)
    NativeVoiceCallUiHost.minimizeToApp(callId: boundCallId)
  }

  @objc private func onSpeakerTapped() {
    let next = !speakerEnabledChrome
    let applied = NativeVoiceCallAgoraEngine.shared.setSpeakerEnabled(next)
    guard applied else { return }
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    let model = NativeVoiceCallUiPresenter.build(session: snap.session, phase: snap.phase)
    updateControlChrome(micChromeEnabled: model.micChromeEnabled)
  }

  @objc private func onMuteTapped() {
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    let model = NativeVoiceCallUiPresenter.build(session: snap.session, phase: snap.phase)
    guard model.micChromeEnabled else { return }
    let next = !micMutedChrome
    let applied = NativeVoiceCallAgoraEngine.shared.setMicMuted(callId: boundCallId, muted: next)
    guard applied else { return }
    updateControlChrome(micChromeEnabled: model.micChromeEnabled)
  }

  @objc private func onEndTapped() {
    guard !endInFlight else { return }
    endInFlight = true
    let snap = NativeVoiceCallRuntime.shared.snapshot()
    let model = NativeVoiceCallUiPresenter.build(session: snap.session, phase: snap.phase)
    updateControlChrome(micChromeEnabled: model.micChromeEnabled)
    DibayCallLog.info("ios_native_voice_ui_end_tapped", sessionId: boundCallId)
    NativeVoiceIncomingCallCoordinator.shared.handleRejectOrEnd(sessionId: boundCallId) { [weak self] in
      self?.endInFlight = false
    }
  }

  private func startDurationTimer() {
    guard durationTimer == nil else { return }
    updateDurationLabel()
    durationTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
      self?.updateDurationLabel()
    }
  }

  private func stopDurationTimer() {
    durationTimer?.invalidate()
    durationTimer = nil
  }

  private func updateDurationLabel() {
    guard let connectedAt else {
      durationLabel.text = "00:00"
      return
    }
    let elapsed = max(0, Int(Date().timeIntervalSince(connectedAt)))
    let minutes = elapsed / 60
    let seconds = elapsed % 60
    durationLabel.text = String(format: "%02d:%02d", minutes, seconds)
  }
}
