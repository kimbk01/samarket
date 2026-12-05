import CallKit
import Capacitor
import Network
import UIKit
import WebKit

/**
 * Cap root host — OS_REQUIRED_BOOT_PRIMITIVE only.
 *
 * Owns:
 * - FD3 app-shell orientation (DeviceClass)
 * - WebView keyboard chrome install
 * - DibayBootBridge homePresentationReady → splash dismiss path
 * - R17-OS app-native same-visual LaunchScreen continuation (see below)
 *
 * Intro / System Start / StartupCompositor product authority = ABSENT (R15 ZERO).
 */
class DibayRootBridgeViewController: CAPBridgeViewController, WKScriptMessageHandler {
  private static let r15IntroZeroPurgedKey = "r15_intro_zero_purged_v1"
  private var bootBridgeInstalled = false

  /**
   * R17-OS — app-native SAME-VISUAL continuation of the TRUE iOS LaunchScreen.
   *
   * iOS removes the LaunchScreen when this VC's first frame appears, before the remote
   * WKWebView document has painted. The continuation is the SAME storyboard
   * (Info.plist UILaunchStoryboardName) instantiated on top of the WebView, so the pixels
   * users see do not change at the LaunchScreen → continuation boundary.
   *
   * Release authority (removed immediately, no fade):
   *  - NORMAL SUCCESS: web `dismissSplash` (DibayBootBridge) ONLY — sent after
   *    markInitialDestinationVisualReady + next frame. `isLoading` → false is NOT a success
   *    release: Next hydrates inside startTransition, so load can finish before Community commits.
   *  - FAILURE (non-regression only): when the first main load stops and the Next app bundle
   *    never started (`window.next` absent: navigation failure, blank/error document, bundle
   *    not executed), the continuation is removed so the screen is exactly what it was before R17.
   * No timer, no network/data wait, no Admin fetch, no Intro, no navigation, no animation.
   */
  private var launchContinuation: UIViewController?
  private var launchContinuationLoadingObservation: NSKeyValueObservation?
  private var launchContinuationSawLoading = false
  /// P3 (loading-spinner 설계 §3-5 W7): 시작 덮개 위 DIBAY 스피너 — 웹 단일 정의와 같은 12점 링, 흰색 44pt, 450ms 뒤.
  private var launchContinuationSpinner: UIView?
  private static let launchSpinnerSize: CGFloat = 44
  /// 로고(시작 화면 106×104pt, 가운데) 아래 끝 +52 · 간격 28 · 스피너 절반 22 = 가운데에서 102pt 아래
  private static let launchSpinnerOffsetY: CGFloat = 102
  /// 웹 `LOADING_SPINNER_APPEAR_DELAY_MS` 와 같은 값
  private static let launchSpinnerAppearDelay: TimeInterval = 0.45
  /// P3: 기기 경로 상태 — iOS 는 「쓸 수 있는 경로 있음」만 알려 준다(인터넷 도달 보장 아님, SDK path.h) → 없음일 때만 확정
  private let pathMonitor = NWPathMonitor()
  private var pathSatisfied: Bool?
  private var startupErrorClassifying = false
  /// 확인 주소(웹 P2 와 같음) · 8초 상한(웹 `NAVIGATION_STALL_DEADLINE_MS`)
  private static let connectivityCheckURL = URL(string: "https://captive.apple.com/hotspot-detect.html")!
  private static let connectivityCheckTimeout: TimeInterval = 8

  override var shouldAutorotate: Bool {
    DibayAppOrientationPolicy.shouldAutorotate(
      deviceClass: DibayDeviceClassClassifier.classify().deviceClass
    )
  }

  override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
    DibayAppOrientationPolicy.supportedInterfaceOrientations(
      deviceClass: DibayDeviceClassClassifier.classify().deviceClass,
      adminLandscape: adminLandscape
    )
  }

  /**
   * Admin v4 §2-2 C — set by DibayAppOrientationPlugin while the web admin shell is mounted.
   * Only TABLET_IPAD turns this into `.landscape` (DibayAppOrientationPolicy). Phones unchanged.
   * Reset when a new top-level document starts loading so a lock cannot survive reload/crash.
   */
  private(set) var adminLandscape = false
  private var adminLandscapeLoadingObservation: NSKeyValueObservation?

  /** Main thread only. */
  func setAdminLandscape(_ enabled: Bool) {
    guard adminLandscape != enabled else { return }
    adminLandscape = enabled
    NSLog("[DibayRootBridge] admin_landscape=%@", enabled ? "on" : "off")
    applySupportedInterfaceOrientationsChange(requestLandscape: enabled)
  }

  private func applySupportedInterfaceOrientationsChange(requestLandscape: Bool) {
    if #available(iOS 16.0, *) {
      setNeedsUpdateOfSupportedInterfaceOrientations()
      guard requestLandscape,
        DibayDeviceClassClassifier.classify().deviceClass == "TABLET_IPAD",
        let windowScene = view.window?.windowScene
      else { return }
      windowScene.requestGeometryUpdate(.iOS(interfaceOrientations: .landscape)) { error in
        NSLog("[DibayRootBridge] admin_landscape_geometry_update_failed err=%@", String(describing: error))
      }
    } else {
      // iOS 15: no private API — rotation happens when the user turns the device.
      UIViewController.attemptRotationToDeviceOrientation()
    }
  }

  private func installAdminLandscapeResetOnPageLoad() {
    guard adminLandscapeLoadingObservation == nil, let wv = webView else { return }
    adminLandscapeLoadingObservation = wv.observe(\.isLoading, options: [.new]) { [weak self] _, change in
      guard change.newValue == true else { return }
      DispatchQueue.main.async {
        self?.setAdminLandscape(false)
        self?.setBackSwipeEnabled(false)
      }
    }
  }

  /**
   * 화면 가장자리 스와이프 뒤로가기 — DibayBackSwipePlugin 이 켤 때만(커뮤니티 글쓰기 작성기).
   * 기본 꺼짐 · 새 문서 로드 시 다시 꺼짐(위 isLoading 관찰). Main thread only.
   */
  private(set) var backSwipeEnabled = false

  func setBackSwipeEnabled(_ enabled: Bool) {
    guard backSwipeEnabled != enabled else { return }
    backSwipeEnabled = enabled
    webView?.allowsBackForwardNavigationGestures = enabled
    NSLog("[DibayRootBridge] back_swipe=%@", enabled ? "on" : "off")
  }

  /**
   * INTRO every_launch identity — one UUID per native app process. Static: survives WKWebView
   * document reload and web-content-process recreation (Capacitor reloads the same WKWebView,
   * whose user scripts persist); a new app process gets a new value.
   * Identity only: no Intro renderer / cache / navigation / timer / business logic here.
   */
  static let launchEpoch = UUID().uuidString

  /**
   * Lifecycle SSOT — restore | fresh | unknown.
   * Set from AppDelegate before first document. Do not invent restore from background alone.
   */
  static var nativeRestoreHint: String = "unknown"

  /**
   * capacitorDidLoad() runs inside loadView(), before viewDidLoad() → loadWebView() issues the
   * first navigation: App-target plugins are registered and the launch epoch user script is
   * installed before the very first document runs.
   */
  override func capacitorDidLoad() {
    super.capacitorDidLoad()
    registerAppTargetPlugins()
    // 진입 감사 5단계 IN-1·OS-3: 로딩 시간 안의 네이티브 인트로 — 소재 고르기(웹 시작 스크립트보다 먼저)
    DibayNativeIntro.shared.selectForLaunch(restoreHint: Self.nativeRestoreHint)
    installLaunchEpoch()
    // v7 — 첫 문서보다 먼저 (화면 폭 메타 스크립트는 문서 시작 때 실행돼야 한다)
    installMacViewportScaleIfNeeded()
    installStartupFaultNavigationProxy()
  }

  /**
   * App-target Capacitor plugins (Swift classes compiled into this App target, not npm packages).
   *
   * Single registration authority on iOS — same model as Android `MainActivity.registerPlugin`.
   * The Capacitor CLI rebuilds `capacitor.config.json` → `packageClassList` from node_modules on
   * every `cap copy` / `cap update` / `cap sync` and never lists App-target classes, so relying on
   * that list shipped builds without these plugins whenever a plain `cap sync` ran
   * (2026-10-01: Google/Kakao OAuth → `oauth_launcher_unavailable`). Registration here does not
   * depend on that generated file. `packageClassList` must NOT contain these classes
   * (`registerPluginInstance` would load a second instance).
   *
   * Runs inside loadView() (capacitorDidLoad) before viewDidLoad() → loadWebView(), so every
   * plugin is registered and exported before the first document runs.
   * Registration only: plugin behavior is unchanged.
   */
  static func makeAppTargetPlugins() -> [CAPPlugin] {
    [
      // Call (outgoing / VoIP / PiP)
      NativeCallServicePlugin(),
      DibayVoipCallPlugin(),
      DibayCallPipPlugin(),
      // Auth (Apple / Kakao native, Google + Kakao web OAuth launcher)
      NativeAppleAuthPlugin(),
      NativeKakaoAuthPlugin(),
      NativeOAuthLauncherPlugin(),
      // Delivery / media
      DibayAppIconDeliveryPlugin(),
      MessengerPhotoLibraryPlugin(),
      // Device identity
      DibayDeviceClassPlugin(),
      // 기기 저장공간 S2 — 용량 표시·사진 캐시 삭제·임시 사진 정리
      DibayDeviceStoragePlugin(),
      // App-shell orientation route mode (admin landscape, v4 §2-2 C)
      DibayAppOrientationPlugin(),
      // App language → native store (언어 SSOT S8-1 — store only, no behavior change)
      DibayAppLanguagePlugin(),
      // 가입 완료 광고 측정 신호 (docs/audit/ads-signup-event-design-2026-11-29.md)
      DibayAdEventsPlugin(),
      // Edge swipe back — on only while a web screen asks (community write composer)
      DibayBackSwipePlugin(),
      // Apple in-app purchase (StoreKit 2 · Point top-up)
      DibayStoreKitPlugin(),
      // App Store 리뷰 요청 — 계정당 1번 (docs/audit/app-store-review-prompt-design-2026-12-05.md)
      DibayInAppReviewPlugin(),
      // Messenger contact sync — read phone contacts (SSOT messenger-contacts-sync-plan v5)
      DibayContactsPlugin(),
      // 진입 감사 5단계 — 로딩 시간 안의 네이티브 인트로(소재 저장·기록 신호)
      DibayNativeIntroPlugin(),
      // 알림 3단계 3-2 — 일반 알림 맞춤 소리 받아 두기(Library/Sounds/dibay_n_*.caf · 통화 벨 아님)
      NotificationSoundBridgePlugin(),
    ]
  }

  private func registerAppTargetPlugins() {
    guard let bridge else {
      NSLog("[DibayRootBridge] app_target_plugins_not_registered reason=no_bridge")
      return
    }
    let plugins = Self.makeAppTargetPlugins()
    for plugin in plugins {
      bridge.registerPluginInstance(plugin)
    }
    NSLog("[DibayRootBridge] app_target_plugins_registered count=%d", plugins.count)
  }

  /** Installs launch epoch + native restore hint at document start. */
  private func installLaunchEpoch() {
    guard let controller = webView?.configuration.userContentController else {
      NSLog("[DibayRootBridge] launch_epoch_not_installed reason=no_webview")
      return
    }
    let hint = Self.nativeRestoreHint
    let source =
      "Object.defineProperty(window,'__DIBAY_LAUNCH_EPOCH__',{value:'\(Self.launchEpoch)',writable:false,enumerable:false,configurable:false});"
      + "Object.defineProperty(window,'__DIBAY_NATIVE_RESTORE_HINT__',{value:'\(hint)',writable:false,enumerable:false,configurable:false});"
      // 진입 감사 5단계: 이번 실행에 네이티브 인트로가 떠 있으면 소재 id (웹 인트로를 더하지 않고 팝업을 보류)
      + "Object.defineProperty(window,'__DIBAY_NATIVE_INTRO__',{value:'\(DibayNativeIntro.shared.documentStartValue)',writable:false,enumerable:false,configurable:false});"
    controller.addUserScript(
      WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    )
    NSLog("[DibayRootBridge] launch_epoch_installed epoch=%@ restore_hint=%@", Self.launchEpoch, hint)
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    applyDeviceProfileWebViewZoom()
    purgeObsoleteIntroSystemStartLocalStateOnce()
    DibayWebViewKeyboardChrome.install(on: webView)
    // Continuation first, then the message handler: no dismiss can arrive before it exists.
    installLaunchContinuationIfNeeded()
    // 진입 감사 5단계: 네이티브 인트로는 시작 화면 이어 보이기 위에 — 홈 준비(dismissSplash)·고장 때 걷힌다
    if let host = view { DibayNativeIntro.shared.attach(to: host) }
    installBootBridgeIfNeeded()
    installAdminLandscapeResetOnPageLoad()
    startPathMonitor()
    // T_doc: 첫 문서 요청이 시작 화면보다 먼저 시작됐을 수 있다 — 로드 중이면 여기서도 관찰을 건다(문서 시작 신호가 오면 다시 시작).
    if webView?.isLoading == true, startupDocWaitTimer == nil { startStartupDocWait() }
  }

  /// S3 — 기기 프로필 표의 웹뷰 배율. v7 부터 모든 기기 1(그대로) — Mac 확대는 화면 폭 메타(`installMacViewportScaleIfNeeded`).
  private func applyDeviceProfileWebViewZoom() {
    let deviceClass = DibayDeviceClassClassifier.classify().deviceClass
    let zoom = DibayDeviceProfileNative.webViewPageZoom(deviceClass: deviceClass)
    guard zoom != 1.0, let wv = webView else { return }
    wv.pageZoom = zoom
    NSLog("[DibayDeviceProfile] page_zoom=%.4f device_class=%@", Double(zoom), deviceClass)
  }

  // MARK: - v7 수정안 C (Owner 2026-11-17 시안 v7 승인) — Mac 화면 폭 메타
  private var macContentScale: CGFloat?
  private static let macViewportProbeScript =
    "(function(){try{var m=document.querySelector('meta[name=\\\"viewport\\\"]'),v=window.visualViewport;"
    + "return JSON.stringify({metas:Array.prototype.map.call(document.querySelectorAll('meta[name=\\\"viewport\\\"]'),function(x){return x.getAttribute('content');}),"
    + "iw:innerWidth,cw:document.documentElement.clientWidth,sw:document.documentElement.scrollWidth,"
    + "vvw:v&&Math.round(v.width),vvs:v&&v.scale,dpr:devicePixelRatio,hook:!!window.__dibayMacViewport});}catch(e){return 'err '+e;}})()"
  private var lastPushedMacViewWidth: CGFloat = 0

  /// Mac 만: 문서 시작 스크립트(화면 폭 메타 고정) + 스크립트의 「ready」 요청을 받는 처리기.
  private func installMacViewportScaleIfNeeded() {
    let deviceClass = DibayDeviceClassClassifier.classify().deviceClass
    guard let scale = DibayDeviceProfileNative.macContentScale(deviceClass: deviceClass),
          let controller = webView?.configuration.userContentController else { return }
    macContentScale = scale
    controller.addUserScript(
      WKUserScript(
        source: DibayDeviceProfileNative.macViewportScript(scale: scale),
        injectionTime: .atDocumentStart,
        forMainFrameOnly: true
      )
    )
    controller.add(self, name: "DibayMacViewport")
    NSLog("[DibayDeviceProfile] mac_viewport_scale=%.4f device_class=%@", Double(scale), deviceClass)
  }

  /// 웹뷰 폭(iPad 좌표)을 문서에 준다. force = 새 문서의 요청(같은 폭이어도 다시 준다).
  private func pushMacViewWidth(force: Bool) {
    guard macContentScale != nil, let wv = webView else { return }
    let width = wv.bounds.width
    guard width > 0, force || width != lastPushedMacViewWidth else { return }
    lastPushedMacViewWidth = width
    wv.evaluateJavaScript(
      "window.__dibayMacViewport&&window.__dibayMacViewport.setViewWidth(\(Double(width)))",
      completionHandler: nil
    )
    NSLog("[DibayDeviceProfile] mac_view_width=%.0f force=%d", Double(width), force ? 1 : 0)
    // 측정용 기록(Debug·Release 공통, 값만): 실제 메타·폭·배율 — 수정안 C 가 문서에 적용됐는지 판정 근거.
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak wv] in
      wv?.evaluateJavaScript(Self.macViewportProbeScript) { result, error in
        NSLog("[DibayDeviceProfile] mac_viewport_probe %@", String(describing: result ?? error ?? "nil"))
      }
    }
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    pushMacViewWidth(force: false)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    DibayWebViewKeyboardChrome.install(on: webView)
  }

  /// R15 ZERO — delete legacy Intro / System Start / opening-pack dirs once (no product renderer).
  private func purgeObsoleteIntroSystemStartLocalStateOnce() {
    let defaults = UserDefaults.standard
    if defaults.bool(forKey: Self.r15IntroZeroPurgedKey) {
      return
    }
    let fm = FileManager.default
    var purgedPaths: [String] = []

    if let docs = fm.urls(for: .documentDirectory, in: .userDomainMask).first {
      for name in [
        "dibay-intro-13",
        "dibay-intro",
        "dibay-startup-envelope",
        "dibay-system-start",
      ] {
        let url = docs.appendingPathComponent(name, isDirectory: true)
        if purgeObsoleteDirectoryIfPresent(at: url, fm: fm) {
          purgedPaths.append(url.path)
        }
      }
    }

    if let appSupport = try? fm.url(
      for: .applicationSupportDirectory,
      in: .userDomainMask,
      appropriateFor: nil,
      create: false
    ) {
      let openingPack = appSupport.appendingPathComponent("opening-pack", isDirectory: true)
      if purgeObsoleteDirectoryIfPresent(at: openingPack, fm: fm) {
        purgedPaths.append(openingPack.path)
      }
    }

    defaults.set(true, forKey: Self.r15IntroZeroPurgedKey)
    if purgedPaths.isEmpty {
      NSLog("[DibayRootBridge] r15_intro_zero_purged_v1 (no obsolete dirs on disk)")
    } else {
      NSLog("[DibayRootBridge] r15_intro_zero_purged paths=%@", purgedPaths.joined(separator: ","))
    }
  }

  private func purgeObsoleteDirectoryIfPresent(at url: URL, fm: FileManager) -> Bool {
    var isDir: ObjCBool = false
    guard fm.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else {
      return false
    }
    do {
      try fm.removeItem(at: url)
      return true
    } catch {
      NSLog("[DibayRootBridge] r15_purge_failed path=%@ err=%@", url.path, String(describing: error))
      return false
    }
  }

  private func installLaunchContinuationIfNeeded() {
    guard launchContinuation == nil, let host = view else { return }
    let storyboardName =
      ((Bundle.main.object(forInfoDictionaryKey: "UILaunchStoryboardName") as? String) ?? "LaunchScreen")
      .replacingOccurrences(of: ".storyboard", with: "")
    guard let continuation = UIStoryboard(name: storyboardName, bundle: nil)
      .instantiateInitialViewController()
    else {
      NSLog("[DibayRootBridge] launch_continuation_skipped reason=storyboard_missing")
      return
    }
    continuation.view.frame = host.bounds
    continuation.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    host.addSubview(continuation.view)
    launchContinuation = continuation
    attachLaunchContinuationSpinner(to: continuation.view)

    if let wv = webView {
      launchContinuationSawLoading = wv.isLoading
      launchContinuationLoadingObservation = wv.observe(\.isLoading, options: [.new]) { [weak self] _, change in
        let loading = change.newValue ?? false
        DispatchQueue.main.async { self?.onLaunchContinuationLoadingChanged(loading) }
      }
    }
    NSLog("[DibayRootBridge] launch_continuation_attached")
  }

  private func onLaunchContinuationLoadingChanged(_ loading: Bool) {
    guard launchContinuation != nil else { return }
    if loading {
      launchContinuationSawLoading = true
      return
    }
    guard launchContinuationSawLoading, let wv = webView else { return }
    // Load stopped. If the Next app bundle is running, hydration will send dismissSplash:
    // keep the continuation (success authority = dismissSplash). Otherwise the app never
    // started (failure) → release so R17 adds no new stuck path.
    wv.evaluateJavaScript("typeof window.next === 'object' && window.next !== null") { [weak self] result, _ in
      guard let self = self, self.launchContinuation != nil else { return }
      if (result as? Bool) == true {
        NSLog("[DibayRootBridge] launch_continuation_await_dismissSplash (app bundle running)")
      } else {
        // C7: 앱 번들이 시작되지 않은 채 로드가 멈췄다(탐색 실패·평문 오류 문서) — 빈 화면 대신 오류 안내 + 「다시 시도」.
        self.showNetworkStartupError(reason: "main_load_stopped_without_app", legacyOffline: false)
      }
    }
  }

  private func removeLaunchContinuation(reason: String) {
    guard let continuation = launchContinuation else { return }
    launchContinuation = nil
    launchContinuationLoadingObservation?.invalidate()
    launchContinuationLoadingObservation = nil
    launchContinuationSpinner?.layer.removeAllAnimations()
    launchContinuationSpinner = nil
    continuation.view.removeFromSuperview()
    NSLog("[DibayRootBridge] launch_continuation_removed reason=%@", reason)
  }

  private func installBootBridgeIfNeeded() {
    guard !bootBridgeInstalled, let wv = webView else { return }
    wv.configuration.userContentController.add(self, name: "DibayBootBridge")
    bootBridgeInstalled = true
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    if message.name == "DibayMacViewport" {
      pushMacViewWidth(force: true)
      return
    }
    guard message.name == "DibayBootBridge" else { return }
    let body = message.body
    var action = ""
    if let dict = body as? [String: Any] {
      action = (dict["action"] as? String) ?? ""
    } else if let s = body as? String {
      action = s
    }
    if action == "dismissSplash" {
      removeLaunchContinuation(reason: "web_dismissSplash")
      // 진입 감사 5단계: 홈 준비 — 네이티브 인트로는 표시 시간을 채운 뒤 걷힌다
      DibayNativeIntro.shared.onHomeReady()
      stopStartupFaultProbe()
      return
    }
    if action == "homePresentationReady" || action.lowercased().contains("homepresentationready") {
      NSLog("[DibayRootBridge] homePresentationReady (no Intro/System Start authority)")
    }
  }

  // MARK: - C7 시작 화면 고장 판정 (docs/audit/app-entry-resume-stabilization-plan-2026-11-08.md §4 C7 · Owner D1)
  //
  // 해제 권한은 둘뿐: ① 웹 dismissSplash(정상, 그대로) ② 아래 고장 판정. 표시 시간 타이머가 아니다 — 정상 시작은 웹 신호가
  // 먼저 와서 관찰이 끝난다. 시간은 앱이 활성일 때만 센다. 자동 재로드는 1회, 그다음은 오류 화면의 「다시 시도」만.
  // 판정 규칙·값은 Android DibayStartupFaultPolicy 와 같다 (T_js 8초 · T_release 15초 · 통화 경로 자동 재로드 금지).

  static let startupFaultJsTimeoutMs = 8_000
  static let startupFaultReleaseTimeoutMs = 15_000
  /// T_doc (Owner 승인 2026-11-08 · docs/audit/ios-startup-document-wait-cap-design-2026-11-08.md): 시작 화면이 떠 있는 동안
  /// 첫 문서가 이 시간 안에 오지 않으면 오류 화면(로드는 끊지 않음 — 늦게 도착하면 걷는다). Android
  /// `MainActivity.WEBVIEW_LOAD_TIMEOUT_MS` 와 같은 값. 표시 시간 타이머가 아니다 — 문서가 오면 발동 전에 끝난다.
  static let startupDocWaitTimeoutMs = 10_000
  private static let startupFaultTickMs = 1_000
  private static let startupJsRunningProbe =
    "(function(){try{var m=window.__dibayBootMetrics;return !!(m&&m.reactMounted!=null);}catch(e){return false;}})()"

  private var startupNavigationProxy: DibayNavigationDelegateProxy?
  private var startupFaultProbe: Timer?
  private var startupFaultDocVisibleMs = 0
  private var startupFaultJsVisibleMs = -1
  private var startupFaultAutoReloads = 0
  /// 통화 화면 등 덮은 화면 때문에 판정을 보류 중인지 (기록 1회용, 설계 call-ios-startup-fault-during-call-design-2026-11-30 §2)
  private var startupFaultHeldByPresented = false
  private var startupErrorView: UIView?
  /// 검토 D5: 앱이 비활성일 때 멈춘 관찰(문서 주소)과 재개 관찰자 — 1초마다 깨우지 않는다.
  private var startupFaultPausedDocURL: String??
  private var startupFaultResumeObserver: NSObjectProtocol?
  /// T_doc 관찰 — 앱이 활성일 때만 센다(비활성이면 멈추고 복귀 시 재개).
  private var startupDocWaitTimer: Timer?
  private var startupDocWaitVisibleMs = 0
  private var startupDocWaitResumeObserver: NSObjectProtocol?
  /// 오류 화면이 T_doc 로 떠 있는지 — 문서가 늦게 도착하면 걷고 시작 화면으로 되돌린다.
  private var startupErrorViewFromDocWait = false

  // MARK: D9 — 앱 사용 중 문서 이동 상한·실패 안내 · 경로 복귀 (설계 resume-network-recovery-audit-2026-12-03 §5-2 D9 ·
  // 11-22 설계 S5 · Owner 「PR D 구현」 2026-12-03). 시작 화면이 걷힌 뒤의 문서 이동(새로고침·문서 이동 전환)은 예전에
  // 상한도 실패 안내도 없어 이전 화면·빈 화면에서 끝없이 기다렸다(`startupFaultLoadFailed` 의 「앱이 이미 화면을 그리고 있으면」 무처리).
  // 규칙: T_doc 와 같은 10초(보인 시간) · 통화 경로·네이티브 통화 화면(presented)·진행 중 시스템 통화(CallKit)면 하지 않는다(통화 변경 규정).
  /// 앱 안 문서 이동 대기 — 보인 시간 누적
  private var inAppDocWaitTimer: Timer?
  private var inAppDocWaitVisibleMs = 0
  /// 앱 안 문서 이동의 목적지 — 실패하면 웹뷰 주소가 이전 문서로 돌아가므로 「다시 시도」는 이 주소를 연다
  private var inAppDocTargetURL: URL?
  /// 주 프레임 이동 결정 때 본 목적지 — 시작(didStart) 때 목적지로 옮긴다(재감사 7: webView.url 은 이전 문서일 수 있다)
  private var inAppNextNavigationURL: URL?
  func noteMainFrameNavigationTarget(_ url: URL?) {
    inAppNextNavigationURL = url
  }
  /// 다음에 띄울 오류 화면이 앱 안 문서 이동 실패인지(오류 화면을 띄울 때 옮겨 담는다)
  private var inAppErrorPending = false
  /// 지금 오류 화면이 앱 안 문서 이동 실패인지 — 문서가 늦게 오면 걷는다 · 「다시 시도」 목적지
  private var startupErrorViewFromInApp = false
  /// 지금 오류 화면 종류 · 경로 복귀 자동 다시 열기를 이미 썼는지(오류 화면 1번당 1회)
  private var startupErrorShownKind: StartupErrorKind?
  private var startupErrorAutoReopened = false

  /// 통화 중·통화 화면이면 앱 안 문서 처리·자동 다시 열기를 하지 않는다
  private func inAppDocHandlingBlockedByCall(_ url: URL?) -> Bool {
    if Self.startupFaultIsCallRoute(url) || presentedViewController != nil { return true }
    return !CXCallObserver().calls.isEmpty
  }

  /// 통화 경로 — 주소 경로(쿼리·조각 제외)에 call 포함. Android `DibayStartupFaultPolicy.isCallRouteUrl`·웹 관문과 같은 규칙.
  static func startupFaultIsCallRoute(_ url: URL?) -> Bool {
    (url?.path ?? "").lowercased().contains("call")
  }

  /// Capacitor 의 WebViewDelegationHandler 를 감싸 문서 시작·완료·실패·WebContent 종료만 먼저 본다. 나머지는 그대로 전달.
  private func installStartupFaultNavigationProxy() {
    guard startupNavigationProxy == nil, let wv = webView, let inner = wv.navigationDelegate else {
      NSLog("[DibayRootBridge] startup_fault_proxy_not_installed")
      return
    }
    let proxy = DibayNavigationDelegateProxy(inner: inner, owner: self)
    startupNavigationProxy = proxy // navigationDelegate 는 weak — 강하게 붙잡는다
    wv.navigationDelegate = proxy
    NSLog("[DibayRootBridge] startup_fault_proxy_installed")
  }

  func startupFaultDocumentStarted() {
    stopStartupFaultProbe()
    startStartupDocWait()
    startInAppDocWait()
  }

  /// D9: 문서가 오기 시작함(commit) — 앱 안 문서 대기를 끝내고, 그 대기로 띄운 오류 화면이면 걷는다.
  func inAppDocumentCommitted() {
    stopInAppDocWait()
    inAppErrorPending = false
    if startupErrorViewFromInApp {
      hideStartupErrorView()
      NSLog("[DibayRootBridge] in_app_doc_recovered")
    }
  }

  private func startInAppDocWait() {
    stopInAppDocWait()
    guard launchContinuation == nil else { return } // 시작 화면이 있으면 T_doc 가 맡는다
    // 결정 때 본 목적지는 같은 앱 주소일 때만 쓴다 — 바깥 주소(Capacitor 가 바깥 앱으로 넘긴 이동)가 남아 「다시 시도」로 열리지 않게
    let noted = inAppNextNavigationURL
    inAppNextNavigationURL = nil
    if let noted = noted, noted.host != nil, noted.host == webView?.url?.host {
      inAppDocTargetURL = noted
    } else {
      inAppDocTargetURL = webView?.url
    }
    guard !inAppDocHandlingBlockedByCall(webView?.url) else {
      NSLog("[DibayRootBridge] in_app_doc_wait_skipped reason=call")
      return
    }
    scheduleInAppDocWaitTimer()
  }

  private func scheduleInAppDocWaitTimer() {
    inAppDocWaitTimer?.invalidate()
    let timer = Timer(timeInterval: Double(Self.startupFaultTickMs) / 1000.0, repeats: true) { [weak self] _ in
      self?.tickInAppDocWait()
    }
    RunLoop.main.add(timer, forMode: .common)
    inAppDocWaitTimer = timer
  }

  private func stopInAppDocWait() {
    inAppDocWaitTimer?.invalidate()
    inAppDocWaitTimer = nil
    inAppDocWaitVisibleMs = 0
  }

  private func tickInAppDocWait() {
    // 비활성(뒤로 감)일 때는 세지 않는다 — 보인 시간만(기기 잠듦을 대기로 세지 않음)
    guard UIApplication.shared.applicationState == .active else { return }
    inAppDocWaitVisibleMs += Self.startupFaultTickMs
    guard inAppDocWaitVisibleMs >= Self.startupDocWaitTimeoutMs else { return }
    stopInAppDocWait()
    if launchContinuation != nil || startupErrorView != nil { return }
    if inAppDocHandlingBlockedByCall(webView?.url) {
      NSLog("[DibayRootBridge] in_app_doc_wait_skipped reason=call")
      return
    }
    NSLog("[DibayRootBridge] in_app_doc_wait_fault waitedMs=%d", Self.startupDocWaitTimeoutMs)
    inAppErrorPending = true
    // 로드는 끊지 않는다 — 늦게 오면 inAppDocumentCommitted 가 걷는다(T_doc 와 같은 방식)
    showStartupErrorView(kind: pathSatisfied == false ? .deviceOffline : .network, reason: "IN_APP_DOC_WAIT_TIMEOUT")
  }

  func startupFaultDocumentFinished() {
    stopStartupFaultProbe()
    stopStartupDocWait()
    stopInAppDocWait()
    if startupErrorViewFromDocWait {
      // T_doc 오류 화면 뒤에 문서가 늦게 도착 — 오류 화면을 걷고 시작 화면으로 되돌려 정상 흐름(웹 해제·고장 판정)을 잇는다.
      hideStartupErrorView()
      installLaunchContinuationIfNeeded()
      NSLog("[DibayRootBridge] startup_doc_wait_recovered")
    }
    guard launchContinuation != nil else { return } // 이미 해제됨 — 관찰 대상 아님
    // 검토 D4: 통화 경로 문서는 고장 판정·오류 화면 대상에서 뺀다 — 통화 화면 동작은 이번 변경 이전 그대로 (통화 규정).
    if Self.startupFaultIsCallRoute(webView?.url) {
      NSLog("[DibayRootBridge] startup_fault_probe_skipped reason=call_route")
      return
    }
    startStartupFaultTimer(docURL: webView?.url?.absoluteString)
  }

  private func startStartupFaultTimer(docURL: String?) {
    startupFaultProbe?.invalidate()
    let timer = Timer(timeInterval: Double(Self.startupFaultTickMs) / 1000.0, repeats: true) { [weak self] _ in
      self?.tickStartupFaultProbe(docURL: docURL)
    }
    RunLoop.main.add(timer, forMode: .common)
    startupFaultProbe = timer
  }

  private func stopStartupFaultProbe() {
    startupFaultProbe?.invalidate()
    startupFaultProbe = nil
    startupFaultDocVisibleMs = 0
    startupFaultJsVisibleMs = -1
    startupFaultPausedDocURL = nil
    startupFaultHeldByPresented = false
    if let token = startupFaultResumeObserver {
      NotificationCenter.default.removeObserver(token)
      startupFaultResumeObserver = nil
    }
  }

  // MARK: T_doc — 첫 문서 대기 상한 (시작 화면이 떠 있을 때만 · 통화 경로 제외)

  private func startStartupDocWait() {
    stopStartupDocWait()
    guard launchContinuation != nil else { return } // 시작 화면이 없을 때(앱 안 이동·복귀 재로드)는 대상 아님
    guard !Self.startupFaultIsCallRoute(webView?.url), presentedViewController == nil else {
      NSLog("[DibayRootBridge] startup_doc_wait_skipped reason=call_or_presented")
      return
    }
    scheduleStartupDocWaitTimer()
  }

  private func scheduleStartupDocWaitTimer() {
    startupDocWaitTimer?.invalidate()
    let timer = Timer(timeInterval: Double(Self.startupFaultTickMs) / 1000.0, repeats: true) { [weak self] _ in
      self?.tickStartupDocWait()
    }
    RunLoop.main.add(timer, forMode: .common)
    startupDocWaitTimer = timer
  }

  private func stopStartupDocWait() {
    startupDocWaitTimer?.invalidate()
    startupDocWaitTimer = nil
    startupDocWaitVisibleMs = 0
    if let token = startupDocWaitResumeObserver {
      NotificationCenter.default.removeObserver(token)
      startupDocWaitResumeObserver = nil
    }
  }

  private func tickStartupDocWait() {
    guard launchContinuation != nil else {
      stopStartupDocWait()
      return
    }
    guard UIApplication.shared.applicationState == .active else {
      // D5 와 같은 방식: 비활성이면 멈추고(누적 시간 유지) 다시 활성화될 때 1회 재개.
      startupDocWaitTimer?.invalidate()
      startupDocWaitTimer = nil
      guard startupDocWaitResumeObserver == nil else { return }
      startupDocWaitResumeObserver = NotificationCenter.default.addObserver(
        forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
      ) { [weak self] _ in
        guard let self = self else { return }
        if let token = self.startupDocWaitResumeObserver {
          NotificationCenter.default.removeObserver(token)
          self.startupDocWaitResumeObserver = nil
        }
        guard self.launchContinuation != nil else { return }
        self.scheduleStartupDocWaitTimer()
      }
      return
    }
    startupDocWaitVisibleMs += Self.startupFaultTickMs
    guard startupDocWaitVisibleMs >= Self.startupDocWaitTimeoutMs else { return }
    stopStartupDocWait()
    // 발동 시점에도 다시 확인 — 통화 경로·네이티브 통화 화면이면 오류 화면을 띄우지 않는다(통화 규정).
    if Self.startupFaultIsCallRoute(webView?.url) || presentedViewController != nil {
      NSLog("[DibayRootBridge] startup_doc_wait_skipped reason=call_or_presented")
      return
    }
    NSLog("[DibayRootBridge] startup_doc_wait_fault waitedMs=%d", Self.startupDocWaitTimeoutMs)
    showStartupErrorView(kind: .network, reason: "DOC_WAIT_TIMEOUT")
    startupErrorViewFromDocWait = true
  }

  /// D5: 비활성이면 타이머를 멈추고(누적 시간 유지) 다시 활성화될 때 1회 재개한다.
  private func pauseStartupFaultProbe(docURL: String?) {
    startupFaultProbe?.invalidate()
    startupFaultProbe = nil
    startupFaultPausedDocURL = .some(docURL)
    guard startupFaultResumeObserver == nil else { return }
    startupFaultResumeObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main
    ) { [weak self] _ in
      guard let self = self else { return }
      if let token = self.startupFaultResumeObserver {
        NotificationCenter.default.removeObserver(token)
        self.startupFaultResumeObserver = nil
      }
      guard let paused = self.startupFaultPausedDocURL, self.launchContinuation != nil else { return }
      self.startupFaultPausedDocURL = nil
      self.startStartupFaultTimer(docURL: paused)
    }
  }

  private func tickStartupFaultProbe(docURL: String?) {
    guard launchContinuation != nil else {
      stopStartupFaultProbe()
      return
    }
    guard UIApplication.shared.applicationState == .active else {
      pauseStartupFaultProbe(docURL: docURL)
      return
    }
    // 승인 설계(app-entry-resume-stabilization-plan-2026-11-08 :97) 「메인 비가시 동안 판정 보류 → 표시 시 판정」:
    // 네이티브 통화 화면 등이 웹을 덮고 있으면 웹은 해제 신호를 보낼 수 없다(숨김 → 그림 프레임 없음) — 이 1초는 세지 않는다.
    // docs/audit/call-ios-startup-fault-during-call-design-2026-11-30.md §2-1
    if presentedViewController != nil {
      if !startupFaultHeldByPresented {
        startupFaultHeldByPresented = true
        NSLog("[DibayRootBridge] startup_fault_probe_held reason=presented")
      }
      return
    }
    if startupFaultHeldByPresented {
      startupFaultHeldByPresented = false
      NSLog("[DibayRootBridge] startup_fault_probe_resumed reason=presented_gone")
    }
    startupFaultDocVisibleMs += Self.startupFaultTickMs
    if startupFaultJsVisibleMs >= 0 { startupFaultJsVisibleMs += Self.startupFaultTickMs }
    guard let wv = webView else {
      decideStartupFault(docURL: docURL)
      return
    }
    wv.evaluateJavaScript(Self.startupJsRunningProbe) { [weak self] result, _ in
      guard let self = self else { return }
      if (result as? Bool) == true, self.startupFaultJsVisibleMs < 0 { self.startupFaultJsVisibleMs = 0 }
      self.decideStartupFault(docURL: docURL)
    }
  }

  private func decideStartupFault(docURL: String?) {
    guard startupFaultProbe != nil, launchContinuation != nil else { return }
    let noJs = startupFaultJsVisibleMs < 0 && startupFaultDocVisibleMs >= Self.startupFaultJsTimeoutMs
    let notReleased = startupFaultJsVisibleMs >= Self.startupFaultReleaseTimeoutMs
    guard noJs || notReleased else { return }
    // 발동 순간 재확인 — JS 확인 응답을 기다리는 사이 통화 화면이 떴으면 재로드·오류 화면 없이 계속 보류 (설계 §2-2).
    guard presentedViewController == nil else {
      NSLog("[DibayRootBridge] startup_fault_deferred reason=presented")
      return
    }
    let reason = noJs ? "WEB_NOT_READY" : "WEB_NOT_RELEASED"
    stopStartupFaultProbe()
    let callRoute = Self.startupFaultIsCallRoute(docURL.flatMap { URL(string: $0) })
    NSLog(
      "[DibayRootBridge] startup_fault reason=%@ autoReloads=%d callRoute=%@",
      reason, startupFaultAutoReloads, callRoute ? "1" : "0")
    if !callRoute && startupFaultAutoReloads < 1, let wv = webView {
      startupFaultAutoReloads += 1
      wv.reload()
      return
    }
    showStartupErrorView(kind: .web, reason: reason)
  }

  func startupFaultLoadFailed(_ error: Error, provisional: Bool = false) {
    let ns = error as NSError
    // D9 재감사 1: 취소·중단으로 끝난 앱 안 문서 이동도 대기를 끝낸다(다음 이동이 없으면 10초 뒤 정상 화면 위에 오류가 뜨던 경로)
    stopInAppDocWait()
    // 정상 흐름의 취소(다른 이동으로 대체)·정책 중단은 실패가 아니다.
    if ns.domain == NSURLErrorDomain && ns.code == NSURLErrorCancelled { return }
    if ns.domain == "WebKitErrorDomain" && ns.code == 102 { return }
    // D9 재감사 6: 표시할 수 없는 주소(101)·플러그인 처리(204)는 네트워크 문제가 아니다 — 앱 안 이동에서는 안내하지 않는다(시작 경로는 예전 그대로)
    let benignWebKit = ns.domain == "WebKitErrorDomain" && (ns.code == 101 || ns.code == 204)
    stopStartupDocWait()
    // 앱이 이미 화면을 그리고 있으면(시작 화면 해제 후): 예전에는 아무것도 하지 않았다.
    // D9: 문서 이동이 시작 단계(provisional)에서 실패했으면 안내 + 「다시 시도」(목적지 주소). 통화 중·통화 경로는 예전 그대로.
    if launchContinuation == nil && webView?.url != nil {
      guard provisional, !benignWebKit, startupErrorView == nil,
            !inAppDocHandlingBlockedByCall(inAppDocTargetURL ?? webView?.url) else { return }
      let offlineCodes: Set<Int> = [
        NSURLErrorNotConnectedToInternet, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost,
        NSURLErrorNetworkConnectionLost, NSURLErrorDNSLookupFailed, NSURLErrorDataNotAllowed,
      ]
      let offline = ns.domain == NSURLErrorDomain && offlineCodes.contains(ns.code)
      NSLog("[DibayRootBridge] in_app_doc_failed reason=%@#%d", ns.domain, ns.code)
      // D9 재감사 2: 앱 안 이동은 확인 요청(최대 8초)을 기다리지 않고 바로 안내한다 — 그 사이 다음 이동이 성공한 뒤
      // 늦은 판정이 정상 화면을 덮던 경로 제거. 기기 경로 없음·오프라인 코드 = 휴대폰 문구, 그 밖 = 서버 연결 문구.
      inAppErrorPending = true
      showStartupErrorView(kind: (pathSatisfied == false || offline) ? .deviceOffline : .network, reason: "\(ns.domain)#\(ns.code)")
      return
    }
    stopStartupFaultProbe()
    let offlineCodes: Set<Int> = [
      NSURLErrorNotConnectedToInternet, NSURLErrorCannotFindHost, NSURLErrorCannotConnectToHost,
      NSURLErrorNetworkConnectionLost, NSURLErrorDNSLookupFailed, NSURLErrorDataNotAllowed,
    ]
    let offline = ns.domain == NSURLErrorDomain && offlineCodes.contains(ns.code)
    showNetworkStartupError(reason: "\(ns.domain)#\(ns.code)", legacyOffline: offline)
  }

  /// P3 (loading-spinner 설계 §3-5): 네트워크 실패 안내 — 휴대폰 문제인지 DIBAY 문제인지 먼저 가른다.
  /// 통화 경로 문서는 예전 판정·문구·시점 그대로(통화 변경 규정).
  private func showNetworkStartupError(reason: String, legacyOffline: Bool) {
    if Self.startupFaultIsCallRoute(webView?.url) {
      showStartupErrorView(kind: legacyOffline ? .offline : .network, reason: reason)
      return
    }
    if pathSatisfied == false {
      showStartupErrorView(kind: .deviceOffline, reason: reason)
      return
    }
    guard !startupErrorClassifying else { return }
    startupErrorClassifying = true
    // 확인 요청 1건 — 그동안 시작 덮개(스피너)는 그대로. 쿠키·캐시 없음.
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = Self.connectivityCheckTimeout
    config.timeoutIntervalForResource = Self.connectivityCheckTimeout
    config.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
    config.httpShouldSetCookies = false
    let session = URLSession(configuration: config)
    let started = Date()
    session.dataTask(with: Self.connectivityCheckURL) { [weak self] _, response, error in
      let took = Date().timeIntervalSince(started)
      let kind: StartupErrorKind
      if let err = error as NSError? {
        kind = err.code == NSURLErrorTimedOut ? .deviceUnstable : .deviceOffline
      } else if response != nil {
        kind = took >= Self.connectivityCheckTimeout ? .deviceUnstable : .dibay
      } else {
        kind = .deviceOffline
      }
      session.finishTasksAndInvalidate()
      DispatchQueue.main.async {
        guard let self = self else { return }
        self.startupErrorClassifying = false
        NSLog("[DibayRootBridge] startup_error_verdict reason=%@ kind=%@ tookMs=%d", reason, "\(kind)", Int(took * 1000))
        self.showStartupErrorView(kind: kind, reason: reason)
      }
    }.resume()
  }

  /// P3: 문서가 5xx 로 왔다 — DIBAY 쪽 고장. 시작 중(덮개 있음)·통화 경로 아님일 때만 「앱 화면을 불러오지 못했습니다」.
  func startupFaultHttpStatus(_ status: Int, url: URL?) {
    guard status >= 500, launchContinuation != nil, !Self.startupFaultIsCallRoute(url) else { return }
    stopStartupFaultProbe()
    stopStartupDocWait()
    showStartupErrorView(kind: .web, reason: "HTTP_\(status)")
  }

  private func startPathMonitor() {
    pathMonitor.pathUpdateHandler = { [weak self] path in
      let satisfied = path.status == .satisfied
      DispatchQueue.main.async {
        guard let self = self else { return }
        let previous = self.pathSatisfied
        self.pathSatisfied = satisfied
        // 웹 판정(`lib/net/network-health.client.ts`)이 읽는 값 — "0" 기기 경로 없음 · "" 알 수 없음(iOS 는 인터넷 검증값이 없다)
        self.webView?.evaluateJavaScript("window.__dibayNativeInternet='\(satisfied ? "" : "0")'", completionHandler: nil)
        if satisfied && previous == false { self.onNetworkPathRestored() }
      }
    }
    pathMonitor.start(queue: DispatchQueue(label: "dibay.path-monitor"))
  }

  /// D9: 기기 경로가 「없음 → 있음」 — ① 네트워크 사유 오류 화면이면 「다시 시도」 1회(오류 화면 1번당 1회 · 통화 중·통화 경로·웹 고장 제외)
  /// ② 그 밖에는 웹에 알린다 — 웹은 DIBAY 확인 요청 1건으로 확인한 뒤 실패 화면만 다시 읽는다(경로 있음 ≠ 인터넷 도달). 구 웹은 무시.
  private func onNetworkPathRestored() {
    if startupErrorView != nil {
      guard let kind = startupErrorShownKind, kind != .web, !startupErrorAutoReopened,
            UIApplication.shared.applicationState == .active,
            !inAppDocHandlingBlockedByCall(startupErrorViewFromInApp ? inAppDocTargetURL : webView?.url)
      else { return }
      startupErrorAutoReopened = true
      NSLog("[DibayRootBridge] network_restored_auto_reopen kind=%@", "\(kind)")
      onStartupErrorRetry()
      return
    }
    NSLog("[DibayRootBridge] network_restored_notify_web")
    webView?.evaluateJavaScript(
      "(function(){try{window.dispatchEvent(new Event('dibay:native-network-available'));}catch(e){}})();",
      completionHandler: nil)
  }

  /// 웹 `.sam-spinner` 와 같은 12점 링(점 지름 0.145 · 반지름 0.38 · 1.15s · 밝기 0.25→1→0.4→0.25) — 450ms 뒤에만 보인다.
  private func attachLaunchContinuationSpinner(to container: UIView) {
    let size = Self.launchSpinnerSize
    let holder = UIView(frame: CGRect(x: 0, y: 0, width: size, height: size))
    holder.isUserInteractionEnabled = false
    holder.isAccessibilityElement = false
    holder.alpha = 0
    holder.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(holder)
    NSLayoutConstraint.activate([
      holder.widthAnchor.constraint(equalToConstant: size),
      holder.heightAnchor.constraint(equalToConstant: size),
      holder.centerXAnchor.constraint(equalTo: container.centerXAnchor),
      holder.centerYAnchor.constraint(equalTo: container.centerYAnchor, constant: Self.launchSpinnerOffsetY),
    ])
    let dots = 12
    let cycle: CFTimeInterval = 1.15
    let dotSize = size * 0.145
    let replicator = CAReplicatorLayer()
    replicator.frame = CGRect(x: 0, y: 0, width: size, height: size)
    replicator.instanceCount = dots
    replicator.instanceTransform = CATransform3DMakeRotation(CGFloat.pi * 2 / CGFloat(dots), 0, 0, 1)
    replicator.instanceDelay = cycle / CFTimeInterval(dots)
    let dot = CALayer()
    dot.bounds = CGRect(x: 0, y: 0, width: dotSize, height: dotSize)
    dot.position = CGPoint(x: size / 2, y: size / 2 - size * 0.38)
    dot.cornerRadius = dotSize / 2
    dot.backgroundColor = UIColor.white.cgColor
    dot.opacity = 0.25
    replicator.addSublayer(dot)
    holder.layer.addSublayer(replicator)
    let fade = CAKeyframeAnimation(keyPath: "opacity")
    fade.values = [0.25, 1.0, 0.4, 0.25]
    fade.keyTimes = [0, 0.1, 0.3, 1]
    let scale = CAKeyframeAnimation(keyPath: "transform.scale")
    scale.values = [0.6, 1.0, 0.75, 0.6]
    scale.keyTimes = [0, 0.1, 0.3, 1]
    let group = CAAnimationGroup()
    group.animations = [fade, scale]
    group.duration = cycle
    group.repeatCount = .infinity
    group.isRemovedOnCompletion = false
    dot.add(group, forKey: "dibay-spinner")
    launchContinuationSpinner = holder
    // 덮개를 걷는 조건·시각은 바꾸지 않는다(타이머 없음) — 나타나기만 450ms 늦춘다.
    // Core Animation 시작 시각 지연 = 웹 CSS `animation-delay` 와 같은 방식(R17 덮개 표시 타이머 금지 유지).
    holder.alpha = 1
    holder.layer.opacity = 0
    let appear = CABasicAnimation(keyPath: "opacity")
    appear.fromValue = 0
    appear.toValue = 1
    appear.duration = 0.15
    appear.beginTime = CACurrentMediaTime() + Self.launchSpinnerAppearDelay
    appear.fillMode = .forwards
    appear.isRemovedOnCompletion = false
    holder.layer.add(appear, forKey: "dibay-spinner-appear")
  }

  /// WebContent 종료(장시간 백그라운드 등) → Capacitor 가 reload 한다. 그 사이 빈 화면 대신 같은 시작 화면을 다시 덮고,
  /// 새 문서도 같은 고장 판정을 받는다.
  func startupFaultContentProcessTerminated() {
    stopStartupFaultProbe()
    stopStartupDocWait()
    hideStartupErrorView()
    // 검토 D4: 통화 화면(통화 경로 문서 또는 네이티브 통화 화면이 떠 있음)이면 시작 화면을 다시 덮지 않는다 —
    // 이번 변경 이전과 같이 Capacitor 재로드만 (통화 규정).
    if Self.startupFaultIsCallRoute(webView?.url) || presentedViewController != nil {
      NSLog("[DibayRootBridge] webcontent_terminated_continuation_skipped reason=call_or_presented")
      return
    }
    installLaunchContinuationIfNeeded()
    NSLog("[DibayRootBridge] webcontent_terminated_continuation_reinstalled")
    DibayNativeIntro.shared.bringToFront()
  }

  /// offline·network = 예전 문구(통화 경로) · deviceOffline·deviceUnstable·dibay = P3 휴대폰 vs DIBAY 문구
  enum StartupErrorKind { case offline, network, web, deviceOffline, deviceUnstable, dibay }

  private func showStartupErrorView(kind: StartupErrorKind, reason: String) {
    removeLaunchContinuation(reason: "startup_fault_\(reason)")
    // 진입 감사 5단계: 시작 고장 — 네이티브 인트로도 즉시 걷는다(오류 안내가 보이게)
    DibayNativeIntro.shared.onStartupFault()
    hideStartupErrorView()
    startupErrorViewFromInApp = inAppErrorPending
    inAppErrorPending = false
    startupErrorShownKind = kind
    startupErrorAutoReopened = false
    guard let host = view else { return }
    // 언어 재감사 2026-11-27 R6 — DibayNativeIntroPlugin.localized 와 같은 판정: 앱 저장 언어 → 기기 첫 언어 ko 면 ko, 그 외 en
    let en: Bool
    if let stored = DibayAppLanguagePlugin.storedLanguage() {
      en = stored != "ko"
    } else {
      en = !(Locale.preferredLanguages.first ?? "en").lowercased().hasPrefix("ko")
    }
    let title: String
    let body: String
    switch kind {
    case .offline:
      title = en ? "You're offline" : "인터넷에 연결되어 있지 않습니다"
      body = en ? "Check your internet connection and tap Try again." : "연결을 확인한 뒤 다시 시도를 눌러 주세요."
    case .network:
      title = en ? "Can't connect to the server" : "서버에 연결할 수 없습니다"
      body = en ? "Check your network connection and try again." : "네트워크 연결을 확인한 뒤 다시 시도해 주세요."
    case .web:
      title = en ? "The app screen didn't load" : "앱 화면을 불러오지 못했습니다"
      body = en ? "Tap Try again to load it again." : "다시 시도를 누르면 다시 불러옵니다."
    case .deviceOffline:
      title = en ? "You're offline" : "인터넷에 연결되어 있지 않습니다"
      body = en ? "Check Wi-Fi or mobile data, then tap Try again." : "Wi-Fi 또는 모바일 데이터를 확인한 뒤 다시 시도를 눌러 주세요."
    case .deviceUnstable:
      title = en ? "Your connection is unstable" : "인터넷 연결이 불안정합니다"
      body = en ? "Tap Try again when your phone's connection improves." : "휴대폰 연결이 좋아지면 다시 시도를 눌러 주세요."
    case .dibay:
      title = en ? "Can't reach DIBAY" : "DIBAY 에 연결할 수 없습니다"
      body = en ? "DIBAY isn't responding right now. Please try again shortly." : "DIBAY 연결이 잠시 원활하지 않아요. 잠시 뒤 다시 시도해 주세요."
    }
    let container = UIView(frame: host.bounds)
    container.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    container.backgroundColor = UIColor(red: 1.0, green: 0.988, blue: 0.988, alpha: 1.0) // #FFFCFC
    container.accessibilityViewIsModal = true

    let titleLabel = UILabel()
    titleLabel.text = title
    titleLabel.font = .systemFont(ofSize: 17, weight: .semibold)
    titleLabel.textColor = UIColor(red: 0.212, green: 0.141, blue: 0.082, alpha: 1.0) // #362415
    titleLabel.textAlignment = .center
    titleLabel.numberOfLines = 0

    let bodyLabel = UILabel()
    bodyLabel.text = body
    bodyLabel.font = .systemFont(ofSize: 14)
    bodyLabel.textColor = UIColor(red: 0.376, green: 0.298, blue: 0.298, alpha: 1.0) // #604C4C
    bodyLabel.textAlignment = .center
    bodyLabel.numberOfLines = 0

    let button = UIButton(type: .system)
    button.setTitle(en ? "Try again" : "다시 시도", for: .normal)
    button.titleLabel?.font = .systemFont(ofSize: 15, weight: .medium)
    button.setTitleColor(UIColor(red: 1.0, green: 0.988, blue: 0.988, alpha: 1.0), for: .normal)
    button.backgroundColor = UIColor(red: 0.043, green: 0.259, blue: 0.102, alpha: 1.0) // #0B421A
    button.layer.cornerRadius = 4
    button.contentEdgeInsets = UIEdgeInsets(top: 10, left: 24, bottom: 10, right: 24)
    button.addTarget(self, action: #selector(onStartupErrorRetry), for: .touchUpInside)

    let stack = UIStackView(arrangedSubviews: [titleLabel, bodyLabel, button])
    stack.axis = .vertical
    stack.alignment = .center
    stack.spacing = 12
    stack.setCustomSpacing(28, after: bodyLabel)
    stack.translatesAutoresizingMaskIntoConstraints = false
    container.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerYAnchor.constraint(equalTo: container.centerYAnchor),
      stack.leadingAnchor.constraint(greaterThanOrEqualTo: container.leadingAnchor, constant: 24),
      stack.trailingAnchor.constraint(lessThanOrEqualTo: container.trailingAnchor, constant: -24),
      stack.centerXAnchor.constraint(equalTo: container.centerXAnchor),
    ])
    host.addSubview(container)
    startupErrorView = container
    NSLog("[DibayRootBridge] startup_error_view_shown kind=%@ reason=%@", "\(kind)", reason)
  }

  private func hideStartupErrorView() {
    startupErrorView?.removeFromSuperview()
    startupErrorView = nil
    startupErrorViewFromDocWait = false
    startupErrorViewFromInApp = false
    startupErrorShownKind = nil
  }

  /// 「다시 시도」 = 실제 재로드. 불러오는 동안 같은 시작 화면을 덮고, 새 문서는 다시 고장 판정을 받는다(자동 재로드는 이미 썼으면 없음).
  @objc private func onStartupErrorRetry() {
    let inAppTarget = startupErrorViewFromInApp ? inAppDocTargetURL : nil
    hideStartupErrorView()
    installLaunchContinuationIfNeeded()
    guard let wv = webView else { return }
    if let target = inAppTarget {
      // D9: 앱 안 문서 이동 실패 — 실패하면 웹뷰 주소가 이전 문서로 돌아가므로 목적지를 다시 연다
      _ = wv.load(URLRequest(url: target))
    } else if wv.url != nil {
      wv.reload()
    } else if let server = bridge?.config.serverURL {
      _ = wv.load(URLRequest(url: server))
    }
    NSLog("[DibayRootBridge] startup_error_retry")
  }
}

/// C7 — Capacitor `WebViewDelegationHandler` 를 감싸는 navigation delegate.
/// `loadView` 가 final 이라 handler 를 바꿀 수 없어, 같은 객체에 모든 호출을 전달하고 4가지 사건만 먼저 본다.
/// 구현하지 않은 선택자는 `forwardingTarget` 으로 원래 handler 에 그대로 간다 (Capacitor 동작 불변).
/// 유지 위험: Capacitor 가 navigationDelegate 를 다시 설정하도록 바뀌면 이 프록시가 빠진다 — Capacitor 업그레이드 때 확인.
final class DibayNavigationDelegateProxy: NSObject, WKNavigationDelegate {
  private let inner: WKNavigationDelegate
  private weak var owner: DibayRootBridgeViewController?

  init(inner: WKNavigationDelegate, owner: DibayRootBridgeViewController) {
    self.inner = inner
    self.owner = owner
    super.init()
  }

  override func responds(to aSelector: Selector!) -> Bool {
    super.responds(to: aSelector) || inner.responds(to: aSelector)
  }

  override func forwardingTarget(for aSelector: Selector!) -> Any? {
    inner.responds(to: aSelector) ? inner : nil
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    owner?.startupFaultDocumentStarted()
    inner.webView?(webView, didStartProvisionalNavigation: navigation)
  }

  /// D9: 주 프레임 이동 목적지만 기록한다(결정은 바꾸지 않음 — Capacitor 가 구현하면 그쪽 결정을 그대로, 아니면 허용).
  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    let isMainFrame = navigationAction.targetFrame?.isMainFrame == true
    if isMainFrame {
      owner?.noteMainFrameNavigationTarget(navigationAction.request.url)
    }
    // 취소된 이동(바깥 앱으로 넘김·플러그인 가로챔)의 목적지는 지운다 — 다음 이동의 「다시 시도」 목적지로 남지 않게(재감사)
    let owner = self.owner
    let wrapped: (WKNavigationActionPolicy) -> Void = { policy in
      if isMainFrame && policy == .cancel { owner?.noteMainFrameNavigationTarget(nil) }
      decisionHandler(policy)
    }
    if inner.webView?(webView, decidePolicyFor: navigationAction, decisionHandler: wrapped) == nil {
      decisionHandler(.allow)
    }
  }

  /// P3: 문서 응답 상태만 본다(결정은 바꾸지 않음 — Capacitor 가 구현하면 그쪽 결정을 그대로, 아니면 허용).
  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationResponse: WKNavigationResponse,
    decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
  ) {
    if navigationResponse.isForMainFrame, let http = navigationResponse.response as? HTTPURLResponse, http.statusCode >= 500 {
      owner?.startupFaultHttpStatus(http.statusCode, url: http.url)
    }
    if inner.webView?(webView, decidePolicyFor: navigationResponse, decisionHandler: decisionHandler) == nil {
      decisionHandler(.allow)
    }
  }

  /// D9: 문서가 오기 시작함 — 앱 안 문서 대기 끝(전달은 그대로)
  func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
    inner.webView?(webView, didCommit: navigation)
    owner?.inAppDocumentCommitted()
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    inner.webView?(webView, didFinish: navigation)
    owner?.startupFaultDocumentFinished()
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    inner.webView?(webView, didFailProvisionalNavigation: navigation, withError: error)
    owner?.startupFaultLoadFailed(error, provisional: true)
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    inner.webView?(webView, didFail: navigation, withError: error)
    owner?.startupFaultLoadFailed(error)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    owner?.startupFaultContentProcessTerminated()
    inner.webViewWebContentProcessDidTerminate?(webView)
  }
}
