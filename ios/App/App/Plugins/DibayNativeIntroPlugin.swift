import CallKit
import Capacitor
import CryptoKit
import Foundation
import ImageIO
import UIKit

/**
 * 진입 감사 5단계 IN-1·IN-2·IN-3·IN-8 (2026-11-17 · Owner 「설계안대로 진행」) — 로딩 시간 안의 인트로 (Android `DibayNativeIntro` 와 같은 계약).
 *
 * 앱 시작 직후(웹이 뜨기 전) 기기에 받아 둔 인트로 소재(그림 1장 + 배경색 + 고정 브랜드 줄)를 네이티브 화면으로 그린다.
 * 걷히는 때 = max(어드민 표시 시간(첫 그림부터), 홈 준비(웹 dismissSplash)). 건너뛰기 = 홈 준비 뒤 즉시. 시작 고장이면 즉시.
 * 소재 목록·그림은 웹이 발견 후 `sync` 로 넘긴다(네이티브가 받고 sha256 검사 · 목록 원자 교체 · 목록 밖 그림 삭제).
 * 진입마다 다음 소재. 노출·건너뛰기·누름·완료는 웹으로 보내 서버 기록.
 *
 * CAPBridgedPlugin — registered natively in DibayRootBridgeViewController.makeAppTargetPlugins().
 */
@objc(DibayNativeIntroPlugin)
public class DibayNativeIntroPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "DibayNativeIntroPlugin"
  public let jsName = "DibayNativeIntro"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "sync", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
  ]

  override public func load() {
    DibayNativeIntro.shared.attachPlugin(self)
  }

  func send(_ data: [String: Any]) {
    notifyListeners("introEvent", data: data, retainUntilConsumed: true)
  }

  @objc func sync(_ call: CAPPluginCall) {
    let options = call.options as? [String: Any] ?? [:]
    DibayNativeIntro.shared.runSync(options) { ok in call.resolve(["ok": ok]) }
  }

  @objc func getState(_ call: CAPPluginCall) {
    let s = DibayNativeIntro.shared
    let revision = s.manifestRevision()
    // 빌드 전 감사 N3: 메인 스레드가 쓰는 상태는 메인에서 읽는다
    DispatchQueue.main.async {
      call.resolve([
        "supported": true,
        "active": s.selected != nil && !s.finished,
        "creativeId": s.selected?.id as Any,
        "exposureId": s.exposureId as Any,
        "revision": revision,
      ])
    }
  }
}

final class DibayNativeIntro {
  static let shared = DibayNativeIntro()

  struct Entry {
    let id: String
    let file: String
    let sha256: String
    let bgColor: UIColor
    let durationMs: Int
    let ctaHref: String?
    let showAdLabel: Bool
    let startAtMs: Double
    let endAtMs: Double
    let sortOrder: Int
  }

  private let dirName = "native-intro"
  private let manifestName = "manifest.json"
  private let lastIdKey = "dibay_native_intro_last_shown_id"
  /** 재감사 A4: 홈 준비가 끝내 안 와도 이 시간 뒤 걷는다 */
  private let hardCapMs = 10_000
  /** 재감사 RA-7: 기기에 저장하는 인트로 그림 합계 상한(정렬 순서 앞쪽부터) */
  private let storeCapBytes = 30 * 1024 * 1024
  /** 재감사 I4: 동기화는 한 줄로(겹치면 서로 받은 파일을 지움) */
  private let syncQueue = DispatchQueue(label: "dibay.native-intro.sync")
  private var skipButton: UIButton?
  private var specialLaunch = false

  private(set) var selected: Entry?
  private(set) var exposureId: String?
  private(set) var finished = false
  private var overlay: UIView?
  private var drawnAt: Date?
  /**
   * 디픽 인트로 결함 1 (2026-11-30 · 계획안 승인): 표시 시간은 「화면에 보인 시간」만 센다 — 앱이 비활성(잠금·홈·전화 등)인
   * 동안은 멈추고, 다시 활성이면 남은 시간만 센다. visibleSince = 지금 보이기 시작한 때(nil = 가려짐), visibleAccum = 앞서 보인 합계(초).
   * 10초 상한은 그대로 — iOS 는 인트로 아래에 시작 화면 이어 보이기가 항상 깔려 있어 상한에 걷혀도 준비 안 된 화면이 보이지 않는다.
   */
  private var visibleSince: Date?
  private var visibleAccum: TimeInterval = 0
  private var activityObserversInstalled = false
  /** 앱이 활성(active)인가 — 활성 알림을 받아 갱신(장면 기반 앱은 첫 프레임 무렵 applicationState 가 아직 background/inactive) */
  private var appActive = false
  /**
   * iOS 인트로 결함 (2026-11-30 · Owner 「설계안대로 구현」 · docs/audit/ios-native-intro-never-shows-design-2026-11-30.md):
   * 고르기(장면 연결 중)와 보이기(장면이 처음 앞으로 나올 때)를 나눈다. foregroundArrived = 첫 앞으로 나옴이 왔는가,
   * revealDecided = 보일지 판단을 했는가(프로세스당 1번).
   */
  private var foregroundArrived = false
  private var revealDecided = false
  /**
   * 재감사: 고른 뒤 처음 앞으로 나오기 전까지 CallKit 통화가 한 번이라도 있었는가 — VoIP 로 백그라운드에서 켜져
   * 통화가 이미 끝난 뒤 앱을 열어도 인트로를 보이지 않는다(백그라운드에선 웹 홈 준비 신호가 오지 않아 homeReady 로는 못 막음).
   */
  private let callWatcher = DibayIntroCallWatcher()
  private var homeReady = false
  private var skipRequested = false
  /** 빌드 전 감사 N4: 홈 준비 전에 소재를 누름 — 준비되는 즉시(또는 상한에) 이동 */
  private var clickPending = false
  /** 빌드 전 감사 N2: 한 프로세스에서 소재 고르기는 1번(장면 다시 연결에 다시 고르지 않음) */
  private var processSelectionDone = false
  private weak var plugin: DibayNativeIntroPlugin?
  private var pending: [[String: Any]] = []

  private var dir: URL {
    FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      .appendingPathComponent(dirName, isDirectory: true)
  }

  /** 재감사 I6: iCloud 백업 제외(다시 받을 수 있는 광고 그림) */
  private func excludeFromBackup() {
    var url = dir
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? url.setResourceValues(values)
  }

  // MARK: 선택

  /** restoreHint: fresh | restore | unknown */
  func selectForLaunch(restoreHint: String) {
    // 빌드 전 감사 N2: 두 번째 호출부터는 고르지 않는다 — 떠 있던 인트로는 기록 없이 닫는다(Android clearSelection 과 같음)
    if processSelectionDone {
      if selected != nil && !finished { finish(reason: "recreate", href: nil) }
      selected = nil
      return
    }
    processSelectionDone = true
    // 알림·링크·액티비티·바로가기 실행은 고르지 않는다.
    // iOS 인트로 결함 (2026-11-30): 장면 기반 앱은 아이콘 실행도 이 시점 앱 상태가 background(실측 2, 장면 unattached)라
    // 앱 상태값으로는 통화 백그라운드 실행을 구분할 수 없다 — 통화·백그라운드 판단은 보이기(`revealOnFirstForeground`)에서 한다.
    if specialLaunch {
      selected = nil
      return
    }
    selected = nil
    exposureId = nil
    finished = false
    homeReady = false
    skipRequested = false
    clickPending = false
    drawnAt = nil
    visibleSince = nil
    visibleAccum = 0
    revealDecided = false
    guard let m = readManifest(), m["enabled"] as? Bool == true else { return }
    if restoreHint == "restore" && (m["showOnOsRestore"] as? Bool) != true { return }
    let now = Date().timeIntervalSince1970 * 1000
    var eligible: [Entry] = []
    for raw in (m["entries"] as? [[String: Any]]) ?? [] {
      guard let e = parse(raw) else { continue }
      if e.startAtMs > 0 && now < e.startAtMs { continue }
      if e.endAtMs > 0 && now >= e.endAtMs { continue }
      guard FileManager.default.fileExists(atPath: dir.appendingPathComponent(e.file).path) else { continue }
      eligible.append(e)
    }
    guard !eligible.isEmpty else { return }
    eligible.sort { $0.sortOrder != $1.sortOrder ? $0.sortOrder < $1.sortOrder : $0.id < $1.id }
    var idx = 0
    if let last = UserDefaults.standard.string(forKey: lastIdKey),
      let i = eligible.firstIndex(where: { $0.id == last })
    {
      idx = (i + 1) % eligible.count
    }
    let pick = eligible[idx]
    UserDefaults.standard.set(pick.id, forKey: lastIdKey)
    selected = pick
    // 고른 때부터 처음 앞으로 나올 때까지 통화를 지켜본다(보이기 판단에서 멈춤)
    callWatcher.start()
    exposureId = UUID().uuidString.lowercased()
    NSLog("[DibayNativeIntro] selected id=%@ restore_hint=%@ eligible=%d", pick.id, restoreHint, eligible.count)
  }

  var documentStartValue: String { (selected != nil && !finished) ? selected!.id : "" }

  // MARK: 그리기

  func attach(to host: UIView) {
    guard let e = selected else { return }
    // 인트로 남은 일 §4-5 (2026-11-30): 첫 화면 전 그림 읽기 시간 측정(동작 무변경)
    let decodeStart = CACurrentMediaTime()
    let decoded = Self.downsampled(dir.appendingPathComponent(e.file), maxPixel: Self.screenMaxPixel())
    NSLog("[DibayNativeIntro] decode_ms=%.1f id=%@", (CACurrentMediaTime() - decodeStart) * 1000, e.id)
    guard let image = decoded else {
      NSLog("[DibayNativeIntro] decode_failed id=%@", e.id)
      selected = nil
      return
    }
    let root = UIView(frame: host.bounds)
    root.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    root.backgroundColor = e.bgColor

    let imageView = UIImageView(image: image)
    imageView.contentMode = .scaleAspectFit
    imageView.translatesAutoresizingMaskIntoConstraints = false
    imageView.isUserInteractionEnabled = e.ctaHref != nil
    if e.ctaHref != nil {
      imageView.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(onCta)))
    }
    root.addSubview(imageView)

    // 고정 브랜드 줄 — 앱 아이콘 + dibaY
    let brand = UIStackView()
    brand.axis = .horizontal
    brand.spacing = 8
    brand.alignment = .center
    brand.translatesAutoresizingMaskIntoConstraints = false
    if let icon = Self.appIcon() {
      let iv = UIImageView(image: icon)
      iv.layer.cornerRadius = 7
      iv.clipsToBounds = true
      iv.widthAnchor.constraint(equalToConstant: 28).isActive = true
      iv.heightAnchor.constraint(equalToConstant: 28).isActive = true
      brand.addArrangedSubview(iv)
    }
    let word = UILabel()
    // 빌드 전 감사 N6: 밝은 배경이면 짙은 녹색(Y 는 노랑 유지)
    let wordColor =
      Self.luminance(e.bgColor) > 0.6 ? UIColor(red: 0x0B / 255, green: 0x42 / 255, blue: 0x1A / 255, alpha: 1) : UIColor.white
    let text = NSMutableAttributedString(
      string: "dibaY",
      attributes: [.font: UIFont.systemFont(ofSize: 22, weight: .heavy), .foregroundColor: wordColor])
    text.addAttribute(.foregroundColor, value: UIColor(red: 0xE0 / 255, green: 0xA8 / 255, blue: 0, alpha: 1), range: NSRange(location: 4, length: 1))
    word.attributedText = text
    brand.addArrangedSubview(word)
    root.addSubview(brand)

    let skip = Self.pill(Self.text("native_intro_skip"))
    skip.addTarget(self, action: #selector(onSkip), for: .touchUpInside)
    skipButton = skip
    root.addSubview(skip)

    let g = root.safeAreaLayoutGuide
    var cs: [NSLayoutConstraint] = [
      imageView.leadingAnchor.constraint(equalTo: root.leadingAnchor),
      imageView.trailingAnchor.constraint(equalTo: root.trailingAnchor),
      imageView.topAnchor.constraint(equalTo: g.topAnchor, constant: 56),
      imageView.bottomAnchor.constraint(equalTo: brand.topAnchor, constant: -16),
      brand.centerXAnchor.constraint(equalTo: root.centerXAnchor),
      brand.bottomAnchor.constraint(equalTo: g.bottomAnchor, constant: -30),
      skip.topAnchor.constraint(equalTo: g.topAnchor, constant: 12),
      skip.trailingAnchor.constraint(equalTo: g.trailingAnchor, constant: -12),
    ]
    if e.showAdLabel {
      let ad = Self.pill(Self.text("native_intro_ad_label"))
      ad.isUserInteractionEnabled = false
      root.addSubview(ad)
      cs += [
        ad.topAnchor.constraint(equalTo: g.topAnchor, constant: 16),
        ad.leadingAnchor.constraint(equalTo: g.leadingAnchor, constant: 16),
      ]
    }
    NSLayoutConstraint.activate(cs)
    root.layer.zPosition = 10_000
    // iOS 인트로 결함: 붙일 때는 숨긴다(터치도 받지 않음) — 장면이 처음 앞으로 나올 때 보일지 판단한다
    root.isHidden = true
    root.isUserInteractionEnabled = false
    host.addSubview(root)
    overlay = root
    // 첫 앞으로 나옴이 붙이기보다 먼저 왔으면 지금 판단한다
    if foregroundArrived { decideReveal() }
  }

  /**
   * 보일지 판단 — 순수 함수(조건 표: 설계안 §3-1). 모두 만족해야 보인다:
   * 특수 실행(알림·링크·액티비티·바로가기) 아님 · CallKit 에 통화 없음 · 홈이 아직 로딩 중(인트로는 로딩 시간을 채우는 것).
   */
  static func shouldReveal(specialLaunch: Bool, callActive: Bool, homeReady: Bool) -> Bool {
    !specialLaunch && !callActive && !homeReady
  }

  /** SceneDelegate.sceneWillEnterForeground — 장면이 앞으로 나올 때마다 부르지만 판단은 프로세스당 1번 */
  func revealOnFirstForeground() {
    foregroundArrived = true
    decideReveal()
  }

  private func decideReveal() {
    guard !revealDecided, selected != nil, !finished, overlay != nil else { return }
    revealDecided = true
    let callActive = callWatcher.sawCall || !CXCallObserver().calls.isEmpty
    callWatcher.stop()
    guard Self.shouldReveal(specialLaunch: specialLaunch, callActive: callActive, homeReady: homeReady) else {
      NSLog(
        "[DibayNativeIntro] reveal_skipped special=%d call=%d home_ready=%d",
        specialLaunch ? 1 : 0, callActive ? 1 : 0, homeReady ? 1 : 0)
      finish(reason: "recreate", href: nil)
      return
    }
    guard let root = overlay else { return }
    installActivityObserversIfNeeded()
    root.isHidden = false
    root.isUserInteractionEnabled = true
    NSLog("[DibayNativeIntro] revealed id=%@", selected?.id ?? "")
    // 재감사 A4: 상한(보인 때부터). 빌드 전 감사 N2: 이 노출에만 건다(다음 노출을 일찍 끊지 않음)
    let capExposureId = exposureId
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(hardCapMs)) { [weak self] in
      guard let self, self.exposureId == capExposureId else { return }
      self.onHardCap()
    }
    // 표시 시간 = 첫 그림이 화면에 나간 다음부터(IN-2)
    DispatchQueue.main.async { [weak self] in
      CATransaction.setCompletionBlock { [weak self] in self?.markDrawn() }
      CATransaction.begin()
      CATransaction.commit()
    }
  }

  /** 다른 덮개(시작 화면 이어 보이기)보다 위에 둔다 */
  func bringToFront() {
    guard let v = overlay, let p = v.superview else { return }
    p.bringSubviewToFront(v)
  }

  private func markDrawn() {
    guard drawnAt == nil, let e = selected, !finished else { return }
    drawnAt = Date()
    // 활성 알림이 첫 그림보다 먼저 왔을 수 있다 — 관찰자는 보이기 때 이미 붙였고 appActive 가 그 결과
    visibleSince = (appActive || UIApplication.shared.applicationState == .active) ? drawnAt : nil
    visibleAccum = 0
    NSLog("[DibayNativeIntro] drawn id=%@", e.id)
    emit("impression", href: nil)
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(e.durationMs)) { [weak self] in
      self?.maybeFinish()
    }
  }

  /** 재감사 I1: 화면 긴 변 픽셀 이하로 줄여 읽는다(큰 그림 → 메모리 종료 방지) */
  private static func screenMaxPixel() -> CGFloat {
    let b = UIScreen.main.bounds
    return max(b.width, b.height) * UIScreen.main.scale
  }

  private static func downsampled(_ url: URL, maxPixel: CGFloat) -> UIImage? {
    let opts = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let src = CGImageSourceCreateWithURL(url as CFURL, opts) else { return nil }
    let thumbOpts =
      [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: maxPixel,
      ] as CFDictionary
    guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, thumbOpts) else { return nil }
    return UIImage(cgImage: cg, scale: UIScreen.main.scale, orientation: .up)
  }

  /** WCAG 상대 휘도(0~1) */
  private static func luminance(_ c: UIColor) -> CGFloat {
    var r: CGFloat = 0
    var g: CGFloat = 0
    var b: CGFloat = 0
    var a: CGFloat = 0
    guard c.getRed(&r, green: &g, blue: &b, alpha: &a) else { return 0 }
    func ch(_ v: CGFloat) -> CGFloat { v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
  }

  private static func pill(_ title: String) -> UIButton {
    let b = TouchTargetButton(type: .custom)
    b.setTitle(title, for: .normal)
    b.setTitleColor(.white, for: .normal)
    b.titleLabel?.font = .systemFont(ofSize: 12, weight: .bold)
    b.backgroundColor = UIColor(white: 0, alpha: 0.55)
    b.contentEdgeInsets = UIEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
    b.layer.cornerRadius = 13
    b.translatesAutoresizingMaskIntoConstraints = false
    return b
  }

  /**
   * 인트로 남은 일 §4-7 (2026-11-30): 문구는 ko·en `Intro.strings`(통화 문구 파일 Localizable 과 분리)(`native_intro_*`)에서 읽는다.
   * 언어는 언어 SSOT(`docs/i18n-ssot.md`) 그대로 — 앱에서 고른 언어, 없으면 기기 **첫 번째** 언어가 한국어일 때만 ko, 그 외 en
   * (공용 `DibayNativeCopy` 는 기기 언어 목록 전체를 맞춰 [일본어, 한국어] 기기에서 ko 가 되므로 쓰지 않음 — 재감사).
   */
  private static func text(_ key: String) -> String {
    let lang: String
    if let stored = DibayAppLanguagePlugin.storedLanguage() {
      lang = stored == "ko" ? "ko" : "en"
    } else {
      lang = (Locale.preferredLanguages.first ?? "en").hasPrefix("ko") ? "ko" : "en"
    }
    let missing = "\u{0}missing\u{0}"
    for l in [lang, "en"] {
      if let path = Bundle.main.path(forResource: l, ofType: "lproj"), let bundle = Bundle(path: path) {
        let v = bundle.localizedString(forKey: key, value: missing, table: "Intro")
        if v != missing { return v }
      }
    }
    return key
  }

  private static func appIcon() -> UIImage? {
    guard
      let icons = Bundle.main.infoDictionary?["CFBundleIcons"] as? [String: Any],
      let primary = icons["CFBundlePrimaryIcon"] as? [String: Any],
      let files = primary["CFBundleIconFiles"] as? [String],
      let name = files.last
    else { return UIImage(named: "AppIcon") }
    return UIImage(named: name)
  }

  // MARK: 걷기

  func onHomeReady() {
    homeReady = true
    DispatchQueue.main.async { [weak self] in self?.maybeFinish() }
  }

  func onStartupFault() {
    DispatchQueue.main.async { [weak self] in self?.finish(reason: "fault", href: nil) }
  }

  private func maybeFinish() {
    guard !finished, let e = selected else { return }
    // 빌드 전 감사 N4: 홈 준비 전에 누른 소재는 준비되는 즉시 이동
    if clickPending && homeReady {
      finish(reason: "click", href: e.ctaHref)
      return
    }
    guard drawnAt != nil else { return }
    let elapsed = visibleElapsed() * 1000 >= Double(e.durationMs)
    if homeReady && (elapsed || skipRequested) { finish(reason: skipRequested ? "skip" : "complete", href: nil) }
  }

  /** 결함 1: 지금까지 화면에 보인 시간(초) */
  private func visibleElapsed() -> TimeInterval {
    visibleAccum + (visibleSince.map { Date().timeIntervalSince($0) } ?? 0)
  }

  private func installActivityObserversIfNeeded() {
    guard !activityObserversInstalled else { return }
    activityObserversInstalled = true
    appActive = UIApplication.shared.applicationState == .active
    let nc = NotificationCenter.default
    nc.addObserver(forName: UIApplication.willResignActiveNotification, object: nil, queue: .main) { [weak self] _ in
      self?.onHostInactive()
    }
    nc.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
      self?.onHostActive()
    }
  }

  /** 결함 1: 앱이 가려짐 — 보인 시간 세기를 멈춘다 */
  private func onHostInactive() {
    appActive = false
    guard !finished, drawnAt != nil, let since = visibleSince else { return }
    visibleAccum += Date().timeIntervalSince(since)
    visibleSince = nil
  }

  /** 결함 1: 앱이 다시 보임 — 남은 시간만 센다 */
  private func onHostActive() {
    appActive = true
    guard !finished, let e = selected, drawnAt != nil, visibleSince == nil else { return }
    visibleSince = Date()
    let remainingMs = max(0, Double(e.durationMs) - visibleAccum * 1000)
    DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(Int(remainingMs))) { [weak self] in
      self?.maybeFinish()
    }
  }

  @objc private func onSkip() {
    skipRequested = true
    maybeFinish()
    // 재감사 A5: 홈 준비 전이면 누른 표시(준비되는 즉시 걷힘)
    showWaiting()
  }

  private func showWaiting() {
    if !finished, let b = skipButton {
      b.setTitle(Self.text("native_intro_wait"), for: .normal)
      b.alpha = 0.6
      b.isEnabled = false
    }
  }

  /** 알림·링크로 켜진 실행 — 떠 있는 인트로를 기록 없이 닫는다(목적지로 바로) */
  func cancelForSpecialLaunch() {
    specialLaunch = true
    guard selected != nil else { return }
    DispatchQueue.main.async { [weak self] in self?.finish(reason: "recreate", href: nil) }
  }

  @objc private func onCta() {
    guard let e = selected, !finished, !clickPending else { return }
    // 빌드 전 감사 N4: 홈 준비 전이면 바로 걷지 않고(준비 안 된 화면 노출 방지) 「잠시만요」 뒤 준비되는 즉시 이동
    if homeReady {
      finish(reason: "click", href: e.ctaHref)
      return
    }
    clickPending = true
    showWaiting()
  }

  /** 재감사 A4 상한. 빌드 전 감사 N4: 누른 소재·건너뛰기는 사용자가 고른 끝으로 기록한다 */
  private func onHardCap() {
    guard !finished, let e = selected else { return }
    if clickPending {
      finish(reason: "click", href: e.ctaHref)
    } else if skipRequested {
      finish(reason: "skip", href: nil)
    } else {
      finish(reason: "timeout", href: nil)
    }
  }

  private func finish(reason: String, href: String?) {
    guard !finished else { return }
    finished = true
    callWatcher.stop()
    overlay?.removeFromSuperview()
    overlay = nil
    skipButton = nil
    NSLog("[DibayNativeIntro] finished reason=%@", reason)
    if reason != "fault" && reason != "recreate" && reason != "timeout" { emit(reason, href: href) }
    emit("done", href: nil)
  }

  // MARK: 웹으로 보내기

  func attachPlugin(_ p: DibayNativeIntroPlugin) {
    DispatchQueue.main.async {
      self.plugin = p
      let drain = self.pending
      self.pending.removeAll()
      for d in drain { p.send(d) }
    }
  }

  private func emit(_ type: String, href: String?) {
    guard let e = selected else { return }
    var d: [String: Any] = ["type": type, "creativeId": e.id, "exposureId": exposureId ?? ""]
    if let href { d["href"] = href }
    DispatchQueue.main.async {
      if let p = self.plugin { p.send(d) } else { self.pending.append(d) }
    }
  }

  // MARK: 저장소

  func manifestRevision() -> String { (readManifest()?["revision"] as? String) ?? "" }

  private func readManifest() -> [String: Any]? {
    let url = dir.appendingPathComponent(manifestName)
    guard let data = try? Data(contentsOf: url),
      let o = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      o["schema"] as? Int == 1
    else { return nil }
    return o
  }

  private func parse(_ o: [String: Any]) -> Entry? {
    guard let id = o["id"] as? String, let sha = o["sha256"] as? String, let file = o["file"] as? String,
      sha.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil,
      file.range(of: "^[0-9a-f]{64}\\.(png|jpg|webp)$", options: .regularExpression) != nil
    else { return nil }
    let href = (o["ctaHref"] as? String) ?? ""
    let dur = (o["durationMs"] as? NSNumber)?.intValue ?? 2000
    return Entry(
      id: id, file: file, sha256: sha,
      bgColor: Self.color(o["bgColor"] as? String) ?? UIColor(red: 7 / 255, green: 87 / 255, blue: 64 / 255, alpha: 1),
      durationMs: max(1000, min(5000, dur)),
      ctaHref: href.hasPrefix("/") || href.hasPrefix("https://") ? href : nil,
      showAdLabel: (o["showAdLabel"] as? Bool) ?? true,
      startAtMs: (o["startAtMs"] as? NSNumber)?.doubleValue ?? 0,
      endAtMs: (o["endAtMs"] as? NSNumber)?.doubleValue ?? 0,
      sortOrder: (o["sortOrder"] as? NSNumber)?.intValue ?? 0)
  }

  private static func color(_ hex: String?) -> UIColor? {
    guard let hex, hex.range(of: "^#[0-9A-Fa-f]{6}$", options: .regularExpression) != nil,
      let v = UInt32(hex.dropFirst(), radix: 16)
    else { return nil }
    return UIColor(
      red: CGFloat((v >> 16) & 0xFF) / 255, green: CGFloat((v >> 8) & 0xFF) / 255, blue: CGFloat(v & 0xFF) / 255,
      alpha: 1)
  }

  private func sha256Hex(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
  }

  private func download(_ urlString: String, sha256: String) -> Data? {
    guard let url = URL(string: urlString), url.scheme == "https" else { return nil }
    let sem = DispatchSemaphore(value: 0)
    let lock = NSLock()
    var out: Data?
    var req = URLRequest(url: url)
    req.timeoutInterval = 30
    let task = URLSession.shared.dataTask(with: req) { data, resp, _ in
      if let data, (resp as? HTTPURLResponse)?.statusCode == 200, data.count <= 5 * 1024 * 1024 {
        lock.lock()
        out = data
        lock.unlock()
      }
      sem.signal()
    }
    task.resume()
    if sem.wait(timeout: .now() + 45) == .timedOut { task.cancel() }
    lock.lock()
    let got = out
    lock.unlock()
    guard let d = got, sha256Hex(d) == sha256 else { return nil }
    return d
  }

  func runSync(_ req: [String: Any], done: @escaping (Bool) -> Void) {
    // 지금 떠 있는 소재 파일 이름은 메인에서 한 번 읽어 넘긴다(재감사 I4 — 다른 스레드에서 상태를 읽지 않음)
    DispatchQueue.main.async {
      let showing = (!self.finished ? self.selected?.file : nil)
      self.syncQueue.async { done(self.sync(req, showing: showing)) }
    }
  }

  /** 웹이 넘긴 목록으로 저장소를 맞춘다. 모두 성공해야 목록 교체 · 교체 뒤 목록 밖 그림 삭제(저장 누수 방지). */
  private func sync(_ req: [String: Any], showing: String?) -> Bool {
    let fm = FileManager.default
    do { try fm.createDirectory(at: dir, withIntermediateDirectories: true) } catch { return false }
    excludeFromBackup()
    var anyFailed = false
    // 재감사 RA-7: 저장 그림 합계(목록 순서 = 정렬 순서)
    var stored = 0
    let enabled = req["enabled"] as? Bool == true
    var out: [[String: Any]] = []
    var keep = Set<String>()
    if enabled {
      for o in ((req["entries"] as? [[String: Any]]) ?? []).prefix(20) {
        guard let id = o["id"] as? String, let sha = o["sha256"] as? String, let url = o["url"] as? String,
          sha.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil
        else { continue }
        let ext: String
        switch o["mime"] as? String {
        case "image/png": ext = "png"
        case "image/jpeg": ext = "jpg"
        case "image/webp": ext = "webp"
        default: continue
        }
        let file = "\(sha).\(ext)"
        let dest = dir.appendingPathComponent(file)
        let existing = try? Data(contentsOf: dest)
        var size = 0
        if let existing, sha256Hex(existing) == sha {
          size = existing.count
        } else {
          // 재감사 RA-7: 상한이 이미 찼으면 받지 않는다(실패 아님)
          if stored >= storeCapBytes { continue }
          // 재감사 A8: 한 소재 실패가 전체 갱신을 막지 않는다 — 그 소재만 뺀다(판 기록은 아래 N1)
          guard let data = download(url, sha256: sha) else {
            anyFailed = true
            continue
          }
          do { try data.write(to: dest, options: .atomic) } catch {
            anyFailed = true
            continue
          }
          size = data.count
        }
        // 재감사 RA-7: 넣으면 30MB 를 넘는 소재는 뺀다(실패 아님 · 파일은 아래 정리에서 지움). 같은 그림은 한 번만 센다
        if keep.contains(file) { size = 0 }
        if stored + size > storeCapBytes { continue }
        stored += size
        out.append([
          "id": id, "sha256": sha, "file": file,
          "bgColor": o["bgColor"] as? String ?? "#075740",
          "durationMs": o["durationMs"] as? NSNumber ?? 2000,
          "ctaHref": o["ctaHref"] as? String ?? "",
          "showAdLabel": o["showAdLabel"] as? Bool ?? true,
          "startAtMs": o["startAtMs"] as? NSNumber ?? 0,
          "endAtMs": o["endAtMs"] as? NSNumber ?? 0,
          "sortOrder": o["sortOrder"] as? NSNumber ?? 0,
        ])
        keep.insert(file)
      }
    }
    let manifest: [String: Any] = [
      "schema": 1,
      "enabled": enabled && !out.isEmpty,
      "showOnOsRestore": req["showOnOsRestore"] as? Bool == true,
      // 빌드 전 감사 N1: 하나라도 실패하면 판을 비운다 — 웹은 판이 같으면 sync 를 건너뛰므로 빈 판이어야 다음 발견 때
      // 다시 맞춘다(이미 받은 그림은 sha 가 같아 다시 받지 않음)
      "revision": anyFailed ? "" : (req["revision"] as? String ?? ""),
      "entries": out,
    ]
    guard let data = try? JSONSerialization.data(withJSONObject: manifest) else { return false }
    do { try data.write(to: dir.appendingPathComponent(manifestName), options: .atomic) } catch { return false }
    for name in (try? fm.contentsOfDirectory(atPath: dir.path)) ?? [] {
      if name == manifestName || keep.contains(name) || name == showing { continue }
      try? fm.removeItem(at: dir.appendingPathComponent(name))
    }
    NSLog("[DibayNativeIntro] synced entries=%d failed=%d", out.count, anyFailed ? 1 : 0)
    return !anyFailed
  }
}

/** 빌드 전 감사 N6: 보이는 알약 크기는 그대로, 누르는 영역만 최소 44pt */
private final class TouchTargetButton: UIButton {
  override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
    let dx = min(0, (bounds.width - 44) / 2)
    let dy = min(0, (bounds.height - 44) / 2)
    return bounds.insetBy(dx: dx, dy: dy).contains(point)
  }
}

/**
 * 재감사(2026-11-30 iOS 인트로 결함) — 인트로를 고른 때부터 처음 앞으로 나올 때까지 CallKit 통화를 지켜본다(읽기만).
 * 시작 때 이미 있는 통화와, 그 사이 생기거나 바뀐 통화를 모두 「통화 있었음」으로 센다. 통화 코드는 건드리지 않는다.
 */
final class DibayIntroCallWatcher: NSObject, CXCallObserverDelegate {
  private var observer: CXCallObserver?
  private(set) var sawCall = false

  func start() {
    sawCall = false
    let o = CXCallObserver()
    o.setDelegate(self, queue: .main)
    observer = o
    if !o.calls.isEmpty { sawCall = true }
  }

  func stop() {
    observer?.setDelegate(nil, queue: nil)
    observer = nil
  }

  func callObserver(_ callObserver: CXCallObserver, callChanged call: CXCall) {
    sawCall = true
  }
}
