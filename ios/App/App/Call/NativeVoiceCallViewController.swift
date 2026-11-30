import AVFoundation
import AVKit
import AgoraRtcKit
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
  // 설계 §17 (Owner 「승인, 구현」 2026-11-30) — 영상이 켜진 화면을 Telegram·DIBAY 영상 통화와 같게.
  /// F3 — 영상이 하나라도 보이면 DIBAY 영상 통화와 같은 오른쪽 아래 세로 버튼(카메라 전환·카메라·마이크·종료, 아이콘만).
  private let videoActions = UIStackView()
  private let videoFlipButton = UIButton(type: .system)
  private let videoCameraButton = UIButton(type: .system)
  private let videoMicButton = UIButton(type: .system)
  private let videoEndButton = UIButton(type: .system)
  /// F1 — 작은 칸 탭으로 큰·작은 칸 자리 바꿈(양쪽 영상일 때만).
  private var videoSwapped = false
  /// F3·F2 — 지금 영상 버튼 모양인지, 버튼·이름을 숨겼는지.
  private var videoLayoutActive = false
  private var videoChromeHidden = false
  private var videoChromeHideWork: DispatchWorkItem?
  /// F2 — 자동 숨김 5초(Telegram iOS `PrivateCallScreen.swift:493-501` · DIBAY 영상 통화 Owner 설계값 5초).
  private static let videoChromeHideSeconds: TimeInterval = 5
  /// applyModel 이 정한 음성 버튼 줄 표시 여부 — 영상 버튼 모양이 끝나면 이 값으로 되돌린다.
  private var mediaActionsWanted = false
  /// 4단계 — 상대 영상이 켜져 있을 때만 쓰는 시스템 PiP(iOS 15+). 설계 §15.
  private var videoPip: AnyObject?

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
    NotificationCenter.default.addObserver(
      self, selector: #selector(onAppWillResignActive), name: UIApplication.willResignActiveNotification, object: nil)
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
    // 통화 화면 줄이기·종료 — 카메라 잠시 멈춤, 영상 화면 분리, 작은 창(PiP) 정리.
    surfaceVisible = false
    pauseVideoForBackground(reason: "view_did_disappear")
  }

  deinit {
    NotificationCenter.default.removeObserver(self)
    if #available(iOS 15.0, *), let pip = videoPip as? NativeVoiceCallVideoPip {
      pip.teardown(reason: "vc_deinit")
    }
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
    mediaActionsWanted = model.showMediaActions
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
    // 감사 1 — 영상 버튼(오른쪽 아래)도 같은 때 갱신(마이크를 누르면 음성 버튼 줄만 다시 그려지던 결함).
    updateVideoActionsChrome()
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
    // F1 — 작은 칸 탭 = 자리 바꾸기(Telegram). 카메라 전환은 오른쪽 아래 버튼으로만.
    let swapTap = UITapGestureRecognizer(target: self, action: #selector(onSmallVideoTapped))
    videoSmall.addGestureRecognizer(swapTap)
    // F2 — 큰 칸(빈 곳) 탭 = 버튼·이름 숨김/보임. 버튼·작은 칸 위의 탭은 받지 않는다.
    let chromeTap = UITapGestureRecognizer(target: self, action: #selector(onBigVideoTapped))
    chromeTap.delegate = self
    chromeTap.cancelsTouchesInView = false
    contentRoot.addGestureRecognizer(chromeTap)
    videoFlipButton.addTarget(self, action: #selector(onVideoActionsFlipTapped), for: .touchUpInside)
    videoCameraButton.addTarget(self, action: #selector(onVideoActionsCameraTapped), for: .touchUpInside)
    videoMicButton.addTarget(self, action: #selector(onVideoActionsMicTapped), for: .touchUpInside)
    videoEndButton.addTarget(self, action: #selector(onEndTapped), for: .touchUpInside)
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
    videoSmall.accessibilityLabel = DibayNativeCopy.callVideoText("video_upgrade_swap")

    // F3 — 오른쪽 아래 세로 버튼(NativeVideoCallViewController connectedControls 와 같은 크기·간격·자리).
    configureVideoActionButton(videoFlipButton, symbol: "camera.rotate.fill", label: DibayNativeCopy.text("call_camera_flip"), danger: false)
    configureVideoActionButton(videoCameraButton, symbol: "video.fill", label: DibayNativeCopy.text("call_camera_off"), danger: false)
    configureVideoActionButton(videoMicButton, symbol: "mic.fill", label: DibayNativeCopy.text("call_control_mute"), danger: false)
    configureVideoActionButton(videoEndButton, symbol: "phone.down.fill", label: DibayNativeCopy.text("call_end"), danger: true)
    videoFlipButton.isHidden = !DibayCallPlatformCapability.supportsCameraFacingSwitch
    for b in [videoFlipButton, videoCameraButton, videoMicButton, videoEndButton] { videoActions.addArrangedSubview(b) }
    videoActions.axis = .vertical
    videoActions.spacing = 12
    videoActions.translatesAutoresizingMaskIntoConstraints = false
    videoActions.isHidden = true
    contentRoot.addSubview(videoActions)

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
      // 오른쪽 아래는 영상 버튼 자리 — 작은 칸은 오른쪽 위(Android 와 같은 자리).
      videoSmall.topAnchor.constraint(equalTo: contentRoot.safeAreaLayoutGuide.topAnchor, constant: 56),
      videoSmall.trailingAnchor.constraint(equalTo: contentRoot.trailingAnchor, constant: -16),
      videoActions.trailingAnchor.constraint(equalTo: contentRoot.safeAreaLayoutGuide.trailingAnchor, constant: -20),
      videoActions.bottomAnchor.constraint(equalTo: contentRoot.safeAreaLayoutGuide.bottomAnchor, constant: -32),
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
    // 감사 4 — 미리보기 동안 끝난 자동 숨김을 다시 건다(공유 뒤에도 5초면 숨는다).
    scheduleVideoChromeHide()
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
  /// 4단계 — PiP 시작(willStart) 전에 프레임 공급을 미리 건다(영상 통화 PiP 와 같은 순서 — 검은 창 방지, 감사 4-1).
  @objc private func onAppWillResignActive() {
    if #available(iOS 15.0, *), let pip = videoPip as? NativeVoiceCallVideoPip { pip.prepareFrames(reason: "will_resign_active") }
  }

  @objc private func onAppDidBecomeActive() {
    // 4단계 — 앱으로 돌아오면 작은 창을 닫고 통화 화면으로(영상 통화 PiP 와 같음). PiP 없이 미리 건 공급은 푼다.
    if #available(iOS 15.0, *), let pip = videoPip as? NativeVoiceCallVideoPip {
      pip.stopIfActive(reason: "app_active")
      pip.releaseFramesIfNotRunning(reason: "app_active")
    }
    guard surfaceVisible else { return }
    resumeVideoAfterBackground(reason: "app_active")
  }

  /// 앱이 뒤에 있으면 영상을 받거나 스피커로 바꾸지 않는다(권한 창 등 inactive 는 화면이 보이는 상태로 본다).
  private var appInForeground: Bool { UIApplication.shared.applicationState != .background }

  /// 화면 밖 — 미리보기는 닫고, 보내던 카메라는 잠시 멈춘다(앱 뒤에서는 iOS 가 카메라를 막음 — PiP 중에도 같음).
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
    let bothVideo = remoteOn && localOn
    if !bothVideo { videoSwapped = false }
    // F1 — 자리 바꾸기: 작은 칸 = 상대, 큰 칸 = 나.
    let swap = videoSwapped && bothVideo
    if visible && remoteOn {
      engine.showRemoteVideo(callId: boundCallId, in: swap ? videoSmall : videoFull)
      if localOn { engine.attachLocalView(in: swap ? videoFull : videoSmall) }
      if let state, !state.remoteSpeakerApplied {
        state.remoteSpeakerApplied = true
        routeToSpeakerIfNeeded(reason: "remote_video")
      }
    } else if !videoPipRunning {
      engine.hideRemoteVideo()
      if visible && localOn { engine.attachLocalView(in: videoFull) }
    }
    let anyVideo = visible && (remoteOn || localOn)
    // PiP 가 떠 있는 동안(앱 뒤) 원본 화면을 숨기지 않는다 — 돌아올 때 PiP 가 이 자리로 돌아온다.
    if !videoPipRunning { videoFull.isHidden = !anyVideo }
    videoSmall.isHidden = !(visible && remoteOn && localOn)
    avatarInitialLabel.isHidden = anyVideo
    infoCenterConstraint?.isActive = !anyVideo
    infoTopConstraint?.isActive = anyVideo
    // F3 — 영상이 하나라도 보이면 오른쪽 아래 세로 버튼, 둘 다 꺼지면 아래 음성 버튼 줄.
    if anyVideo != videoLayoutActive {
      videoLayoutActive = anyVideo
      videoChromeHidden = false
      scheduleVideoChromeHide()
      DibayCallLog.info("ios_video_upgrade_layout", sessionId: boundCallId, detail: "video=\(anyVideo)")
    }
    if previewOpen, videoChromeHidden {
      videoChromeHidden = false
      videoChromeHideWork?.cancel()
    }
    applyVideoChromeVisibility()
    if visible, NativeVoiceCallVideoUpgrade.shouldShowTapToVideoHint(state) {
      state?.tapToVideoHintShown = true
      tapHintButton.isHidden = false
      DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.tapHintButton.isHidden = true }
    } else if localOn || !remoteOn || !visible {
      tapHintButton.isHidden = true
    }
    updateControlChrome(micChromeEnabled: lastMicChromeEnabled)
    syncVideoPip(connected: connected, remoteOn: remoteOn)
  }

  // MARK: 설계 §17 F1·F2·F3

  private func configureVideoActionButton(_ button: UIButton, symbol: String, label: String, danger: Bool) {
    button.setTitle(nil, for: .normal)
    button.setImage(UIImage(systemName: symbol), for: .normal)
    button.accessibilityLabel = label
    button.backgroundColor = danger ? UIColor(red: 0.86, green: 0.2, blue: 0.24, alpha: 1) : UIColor(white: 0.22, alpha: 0.85)
    button.tintColor = .white
    button.translatesAutoresizingMaskIntoConstraints = false
    NSLayoutConstraint.activate([
      button.widthAnchor.constraint(equalToConstant: 56),
      button.heightAnchor.constraint(equalToConstant: 56),
    ])
    button.layer.cornerRadius = 28
    button.clipsToBounds = true
  }

  /// F3 — NativeVideoCallViewController.updateConnectedControlChrome 과 같은 아이콘·흐림.
  private func updateVideoActionsChrome() {
    let state = NativeVoiceCallVideoUpgrade.peek(boundCallId)
    let localOn = (state?.localPublishing ?? false) && !(state?.localPausedForBackground ?? false)
    videoCameraButton.setImage(UIImage(systemName: localOn ? "video.fill" : "video.slash.fill"), for: .normal)
    videoCameraButton.accessibilityLabel = localOn ? DibayNativeCopy.text("call_camera_off") : DibayNativeCopy.text("call_camera_on")
    videoCameraButton.isEnabled = videoChromeEnabled
    videoCameraButton.alpha = videoChromeEnabled ? 1 : 0.4
    videoFlipButton.isEnabled = localOn
    videoFlipButton.alpha = localOn ? 1 : 0.4
    let muted = micMutedChrome
    videoMicButton.setImage(UIImage(systemName: muted ? "mic.slash.fill" : "mic.fill"), for: .normal)
    videoMicButton.accessibilityLabel = muted ? DibayNativeCopy.text("call_control_unmute") : DibayNativeCopy.text("call_control_mute")
    videoMicButton.isEnabled = lastMicChromeEnabled
  }

  /// F3·F2 — 음성 버튼 줄 / 오른쪽 아래 세로 버튼 / 숨김 상태.
  private func applyVideoChromeVisibility() {
    mediaActions.isHidden = videoLayoutActive || !mediaActionsWanted
    videoActions.isHidden = !videoLayoutActive || videoChromeHidden
    let hideTop = videoLayoutActive && videoChromeHidden
    minimizeButton.alpha = hideTop ? 0 : 1
    minimizeButton.isUserInteractionEnabled = !hideTop
    infoStackView?.alpha = hideTop ? 0 : 1
  }

  private func scheduleVideoChromeHide() {
    videoChromeHideWork?.cancel()
    videoChromeHideWork = nil
    guard videoLayoutActive, !videoChromeHidden else { return }
    let work = DispatchWorkItem { [weak self] in
      guard let self, self.videoLayoutActive, !self.previewOpen else { return }
      self.setVideoChromeHidden(true, reason: "timeout")
    }
    videoChromeHideWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.videoChromeHideSeconds, execute: work)
  }

  private func setVideoChromeHidden(_ hidden: Bool, reason: String) {
    let next = hidden && videoLayoutActive && !previewOpen
    videoChromeHidden = next
    if next { videoChromeHideWork?.cancel() } else { scheduleVideoChromeHide() }
    DibayCallLog.info("ios_video_upgrade_chrome", sessionId: boundCallId, detail: "hidden=\(next) reason=\(reason)")
    UIView.animate(withDuration: 0.2) { self.applyVideoChromeVisibility() }
  }

  /// F1 — 양쪽 영상이 다 보일 때만 자리 바꾸기(Telegram `PrivateCallScreen.swift:1108-1114`).
  @objc private func onSmallVideoTapped() {
    guard let state = NativeVoiceCallVideoUpgrade.peek(boundCallId),
          state.remoteVideoOn, state.localPublishing, !state.localPausedForBackground else { return }
    videoSwapped.toggle()
    DibayCallLog.info("ios_video_upgrade_swap", sessionId: boundCallId, detail: "swapped=\(videoSwapped)")
    scheduleVideoChromeHide()
    applyVideoUi()
  }

  /// F2 — 큰 칸 탭 = 버튼·이름 숨김/보임(Telegram `PrivateCallScreen.swift:473-509`).
  @objc private func onBigVideoTapped() {
    guard videoLayoutActive, !previewOpen else { return }
    setVideoChromeHidden(!videoChromeHidden, reason: "tap")
  }

  @objc private func onVideoActionsFlipTapped() {
    onFlipTapped()
    scheduleVideoChromeHide()
  }

  @objc private func onVideoActionsCameraTapped() {
    onVideoTapped()
    scheduleVideoChromeHide()
  }

  @objc private func onVideoActionsMicTapped() {
    onMuteTapped()
    scheduleVideoChromeHide()
  }

  private var videoPipRunning: Bool {
    if #available(iOS 15.0, *), let pip = videoPip as? NativeVoiceCallVideoPip { return pip.isRunning }
    return false
  }

  /// 4단계 — 작은 창은 상대 영상이 켜져 있고 통화 화면이 떠 있을 때만 준비(앱을 나가면 자동으로 뜸).
  /// 상대 영상이 꺼지거나 통화 화면을 줄이면 닫고 해제한다. iPhone PiP 에는 버튼이 없다(Telegram 과 같음).
  private func syncVideoPip(connected: Bool, remoteOn: Bool) {
    guard #available(iOS 15.0, *) else { return }
    let want = connected && remoteOn && surfaceVisible
    if want {
      if videoPip == nil, AVPictureInPictureController.isPictureInPictureSupported() {
        videoPip = NativeVoiceCallVideoPip(callId: boundCallId, sourceView: videoFull)
      }
      (videoPip as? NativeVoiceCallVideoPip)?.arm()
    } else if let pip = videoPip as? NativeVoiceCallVideoPip {
      pip.teardown(reason: connected ? (surfaceVisible ? "remote_video_off" : "surface_hidden") : "not_connected")
      videoPip = nil
    }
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


// MARK: - 4단계 작은 창(PiP) — 음성→영상 전환 통화 (설계 docs/audit/call-voice-to-video-legacy-design-2026-11-30.md §15)

/// 상대 영상이 켜진 음성 통화의 시스템 PiP. Telegram iOS 처럼 영상 1개(상대)·버튼 없음.
/// 영상 통화 PiP(`NativeVideoCallPipOwner`)와 같은 방식: `AVPictureInPictureVideoCallViewController` + 읽기 전용 프레임
/// 브리지(`NativeVideoCallPipFrameBridge`)를 음성 엔진에 건다. 실패·미지원이어도 통화는 그대로(PiP 만 안 뜸).
/// 내 카메라는 앱 뒤에서 iOS 가 막으므로 지금처럼 잠시 멈춘다.
@available(iOS 15.0, *)
final class NativeVoiceCallVideoPip: NSObject, AVPictureInPictureControllerDelegate {
  private let callId: String
  private weak var sourceView: UIView?
  private let contentViewController = AVPictureInPictureVideoCallViewController()
  private var controller: AVPictureInPictureController?
  private var bridge: NativeVideoCallPipFrameBridge?
  private var tapOn = false
  private(set) var isRunning = false
  private var tornDown = false

  init(callId: String, sourceView: UIView) {
    self.callId = callId
    self.sourceView = sourceView
    super.init()
    contentViewController.preferredContentSize = CGSize(width: 9, height: 16)
    contentViewController.view.backgroundColor = .black
  }

  /// 상대 영상이 켜져 있는 동안 반복 호출 — 컨트롤러·프레임 공급을 한 번만 준비한다.
  func arm() {
    guard !tornDown, let sourceView else { return }
    if bridge == nil {
      guard let uid = NativeVoiceCallAgoraEngine.shared.currentRemoteUid(callId: callId) else { return }
      let b = NativeVideoCallPipFrameBridge(remoteUid: uid)
      b.hostView.translatesAutoresizingMaskIntoConstraints = false
      contentViewController.view.addSubview(b.hostView)
      NSLayoutConstraint.activate([
        b.hostView.topAnchor.constraint(equalTo: contentViewController.view.topAnchor),
        b.hostView.leadingAnchor.constraint(equalTo: contentViewController.view.leadingAnchor),
        b.hostView.trailingAnchor.constraint(equalTo: contentViewController.view.trailingAnchor),
        b.hostView.bottomAnchor.constraint(equalTo: contentViewController.view.bottomAnchor),
      ])
      bridge = b
    }
    if controller == nil {
      let source = AVPictureInPictureController.ContentSource(
        activeVideoCallSourceView: sourceView,
        contentViewController: contentViewController
      )
      let c = AVPictureInPictureController(contentSource: source)
      c.canStartPictureInPictureAutomaticallyFromInline = true
      c.delegate = self
      controller = c
      DibayCallLog.info("ios_video_upgrade_pip_armed", sessionId: callId)
    }
  }

  func stopIfActive(reason: String) {
    guard controller?.isPictureInPictureActive == true else { return }
    controller?.stopPictureInPicture()
    DibayCallLog.info("ios_video_upgrade_pip_stop", sessionId: callId, detail: "reason=\(reason)")
  }

  func teardown(reason: String) {
    guard !tornDown else { return }
    tornDown = true
    if controller?.isPictureInPictureActive == true { controller?.stopPictureInPicture() }
    controller?.canStartPictureInPictureAutomaticallyFromInline = false
    controller?.delegate = nil
    controller = nil
    stopFrames()
    bridge = nil
    isRunning = false
    DibayCallLog.info("ios_video_upgrade_pip_teardown", sessionId: callId, detail: "reason=\(reason)")
  }

  /// 앱이 비활성으로 바뀌는 순간 — PiP 가 준비돼 있으면 공급을 미리 건다.
  func prepareFrames(reason: String) {
    guard !tornDown, controller != nil else { return }
    startFrames()
    DibayCallLog.info("ios_video_upgrade_pip_frames_prepared", sessionId: callId, detail: "reason=\(reason) tap=\(tapOn)")
  }

  /// 앱으로 돌아왔는데 PiP 가 뜨지 않았으면(권한 창·알림 센터 등 inactive) 미리 건 공급을 푼다.
  func releaseFramesIfNotRunning(reason: String) {
    guard !isRunning, tapOn else { return }
    stopFrames()
    DibayCallLog.info("ios_video_upgrade_pip_frames_released", sessionId: callId, detail: "reason=\(reason)")
  }

  /// 프레임 공급은 PiP 직전(willResignActive)·PiP 중에만(영상 통화 PiP 와 같음 — 화면에 있을 때 변환 비용 없음).
  private func startFrames() {
    guard let bridge else { return }
    bridge.activate()
    if !tapOn { tapOn = NativeVoiceCallAgoraEngine.shared.startPipFrameTap(callId: callId, bridge) }
  }

  private func stopFrames() {
    bridge?.deactivate()
    if tapOn {
      NativeVoiceCallAgoraEngine.shared.stopPipFrameTap(callId: callId)
      tapOn = false
    }
  }

  // MARK: AVPictureInPictureControllerDelegate

  func pictureInPictureControllerWillStartPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
    isRunning = true
    startFrames()
    DibayCallLog.info("ios_video_upgrade_pip_entered", sessionId: callId, detail: "tap=\(tapOn)")
  }

  func pictureInPictureControllerDidStopPictureInPicture(_ pictureInPictureController: AVPictureInPictureController) {
    isRunning = false
    stopFrames()
    DibayCallLog.info("ios_video_upgrade_pip_exited", sessionId: callId)
  }

  func pictureInPictureController(
    _ pictureInPictureController: AVPictureInPictureController,
    failedToStartPictureInPictureWithError error: Error
  ) {
    isRunning = false
    stopFrames()
    DibayCallLog.info("ios_video_upgrade_pip_failed", sessionId: callId, detail: "err=\(error.localizedDescription)")
  }

  /// PiP 의 「앱으로 돌아가기」 — 통화 화면은 그대로 떠 있으므로 바로 완료.
  func pictureInPictureController(
    _ pictureInPictureController: AVPictureInPictureController,
    restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void
  ) {
    completionHandler(true)
  }
}

// MARK: - 설계 §17 F2 — 큰 칸 탭은 버튼·작은 칸 위에서는 받지 않는다.
extension NativeVoiceCallViewController: UIGestureRecognizerDelegate {
  func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    var v: UIView? = touch.view
    while let current = v, current !== contentRoot {
      if current is UIControl || current === videoSmall || current === videoActions || current === mediaActions {
        return false
      }
      v = current.superview
    }
    return true
  }
}
