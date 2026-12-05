import CallKit
import Capacitor
import Foundation
import Security
import StoreKit
import UIKit

/**
 * App Store 리뷰 요청 — 계정당 평생 1번 (docs/audit/app-store-review-prompt-design-2026-12-05.md §10 v3.1).
 *
 * - isStoreInstall: App Store 판인지. 둘 다 맞아야 참 — iOS 16+ `AppTransaction` 환경 production(3초 안에 확인된 경우)
 *   그리고 영수증 이름이 `sandboxReceipt` 아님. TestFlight·개발(DEBUG)·시뮬레이터는 거짓(Apple 이 창을 띄우지 않으므로 기록하지 않음).
 * - isBusy: 시스템 통화 목록(CXCallObserver)에 끝나지 않은 통화(벨 포함)가 있으면 바쁨. 통화 코드는 읽지도 바꾸지도 않는다.
 * - beginClaim / getPending / clearPending: 서버 선점 전 기기 토큰을 키체인에 즉시 기록(재설치 뒤에도 남음).
 * - requestReview(token): 바쁨 확인 → 「띄움」 키체인 기록 → 시스템 별점 창(Apple 제공 API만 · 지침 5.6.1).
 * - wasLaunched(token): 띄웠는지. 안 띄웠으면 그 토큰을 포기로 표시(늦게 온 요청이 띄우지 못하게).
 * - recentlyLaunched: 이 기기가 1년 안에 띄웠는지(Apple 1년 3번 한도 보호).
 * 1년 3번 한도·사용자 끔은 시스템이 판단하고 결과는 알려 주지 않는다.
 *
 * CAPBridgedPlugin — registered natively in DibayRootBridgeViewController.makeAppTargetPlugins().
 */
@objc(DibayInAppReviewPlugin)
public class DibayInAppReviewPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "DibayInAppReviewPlugin"
  public let jsName = "DibayInAppReview"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "contractVersion", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "isStoreInstall", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "isBusy", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "recentlyLaunched", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "beginClaim", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "getPending", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "clearPending", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "wasLaunched", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "requestReview", returnType: CAPPluginReturnPromise),
  ]

  static let contractVersionValue = 3
  private static let keychainService = "com.dibay.app.appReview.v3"
  private static let keyPendingToken = "pending_token"
  private static let keyPendingUser = "pending_user"
  private static let keyLaunchedToken = "launched_token"
  private static let keyLaunchedAt = "launched_at"
  private static let deviceGuardSeconds: TimeInterval = 365 * 24 * 60 * 60
  private static let appTransactionTimeoutNs: UInt64 = 3_000_000_000

  /// 메인 스레드에서만 읽고 쓴다. 플러그인 인스턴스가 다시 만들어져도 같은 값을 보도록 프로세스 단위(static)
  private static var abandoned = Set<String>()

  @objc func contractVersion(_ call: CAPPluginCall) {
    call.resolve(["version": Self.contractVersionValue])
  }

  @objc func isStoreInstall(_ call: CAPPluginCall) {
    #if DEBUG || targetEnvironment(simulator)
      call.resolve(["storeInstall": false])
    #else
      let receiptOk = Self.isAppStoreReceipt()
      guard receiptOk else {
        call.resolve(["storeInstall": false])
        return
      }
      if #available(iOS 16.0, *) {
        Task {
          let env = await Self.appTransactionEnvironment()
          // 확인됐으면 production 이어야 참, 확인 못 했으면(오프라인·3초 초과) 영수증 판정만
          let storeInstall = env.map { $0 == .production } ?? true
          call.resolve(["storeInstall": storeInstall])
        }
      } else {
        call.resolve(["storeInstall": true])
      }
    #endif
  }

  @objc func isBusy(_ call: CAPPluginCall) {
    DispatchQueue.main.async {
      let busy = Self.hasActiveSystemCall()
      var ret: [String: Any] = ["busy": busy]
      if busy { ret["reason"] = "system_call" }
      call.resolve(ret)
    }
  }

  @objc func recentlyLaunched(_ call: CAPPluginCall) {
    DispatchQueue.main.async {
      switch Self.keychainLookup(Self.keyLaunchedAt) {
      case .failed:
        // 읽기 오류는 「안 띄움」이 아니다 — 거절하면 웹은 「최근 띄움」으로 보고 선점하지 않는다
        call.reject("keychain_unavailable")
      case .found(let raw):
        var recent = true
        if let at = TimeInterval(raw) {
          let now = Date().timeIntervalSince1970
          recent = now >= at && now - at < Self.deviceGuardSeconds
        }
        call.resolve(["recent": recent])
      case .missing:
        call.resolve(["recent": false])
      }
    }
  }

  @objc func beginClaim(_ call: CAPPluginCall) {
    guard let token = call.getString("token"), !token.isEmpty,
      let userId = call.getString("userId"), !userId.isEmpty
    else {
      call.reject("invalid_args")
      return
    }
    DispatchQueue.main.async {
      switch Self.keychainLookup(Self.keyPendingToken) {
      case .failed:
        call.reject("keychain_unavailable")
        return
      case .found(let existing) where existing != token:
        // 정리 안 된 다른 진행 중 기록이 있으면 새로 선점하지 않는다(그 기록은 복구가 먼저 정리)
        call.reject("pending_exists")
        return
      default:
        break
      }
      // 계정 먼저, 토큰 나중 — 토큰이 「진행 중」 표시라 토큰만 남고 계정이 없는 상태가 생기지 않는다
      guard Self.keychainWrite(Self.keyPendingUser, userId), Self.keychainWrite(Self.keyPendingToken, token) else {
        call.reject("persist_failed")
        return
      }
      call.resolve()
    }
  }

  @objc func getPending(_ call: CAPPluginCall) {
    DispatchQueue.main.async {
      // 읽기 오류(키체인 잠김 등)는 「없음」이 아니라 거절 — 웹은 「모름」으로 보고 새 선점을 하지 않는다
      switch (Self.keychainLookup(Self.keyPendingToken), Self.keychainLookup(Self.keyPendingUser)) {
      case (.failed, _), (_, .failed):
        call.reject("keychain_unavailable")
      case (.found(let token), .found(let userId)):
        call.resolve(["token": token, "userId": userId])
      case (.found(let token), .missing):
        // 예전 상태 등으로 계정이 없어도 토큰은 복구(되돌림은 토큰만으로 맞춤)가 정리하게 돌려준다
        call.resolve(["token": token, "userId": ""])
      default:
        call.resolve([:])
      }
    }
  }

  @objc func clearPending(_ call: CAPPluginCall) {
    let token = call.getString("token")
    DispatchQueue.main.async {
      if let token = token, token == Self.keychainRead(Self.keyPendingToken) {
        Self.keychainDelete(Self.keyPendingToken)
        Self.keychainDelete(Self.keyPendingUser)
      }
      call.resolve()
    }
  }

  @objc func wasLaunched(_ call: CAPPluginCall) {
    let token = call.getString("token")
    DispatchQueue.main.async {
      guard let token = token else {
        call.reject("invalid_args")
        return
      }
      let launched: Bool
      switch Self.keychainLookup(Self.keyLaunchedToken) {
      case .failed:
        // 읽기 오류는 「안 띄움」이 아니다 — 거절하면 웹은 「모름」으로 보고 되돌리지 않는다(두 번 묻지 않음)
        call.reject("keychain_unavailable")
        return
      case .found(let value):
        launched = value == token
      case .missing:
        launched = false
      }
      if !launched { Self.abandoned.insert(token) }
      call.resolve(["launched": launched])
    }
  }

  @objc func requestReview(_ call: CAPPluginCall) {
    guard let token = call.getString("token"), !token.isEmpty else {
      call.reject("invalid_args")
      return
    }
    DispatchQueue.main.async { [weak self] in
      guard let self = self else {
        call.resolve(["launched": false, "reason": "plugin_released"])
        return
      }
      guard let scene = self.activeWindowScene() else {
        call.resolve(["launched": false, "reason": "window_scene_unavailable"])
        return
      }
      if Self.hasActiveSystemCall() {
        call.resolve(["launched": false, "reason": "system_call"])
        return
      }
      if Self.abandoned.contains(token) {
        call.resolve(["launched": false, "reason": "abandoned"])
        return
      }
      // 띄우기 전에 먼저 기록 — 기록 실패면 띄우지 않는다(되돌릴 근거가 없어지므로)
      let now = String(Date().timeIntervalSince1970)
      guard Self.keychainWrite(Self.keyLaunchedToken, token), Self.keychainWrite(Self.keyLaunchedAt, now) else {
        call.resolve(["launched": false, "reason": "persist_failed"])
        return
      }
      if #available(iOS 16.0, *) {
        AppStore.requestReview(in: scene)
      } else {
        SKStoreReviewController.requestReview(in: scene)
      }
      call.resolve(["launched": true])
    }
  }

  private func activeWindowScene() -> UIWindowScene? {
    if let scene = bridge?.viewController?.view.window?.windowScene, scene.activationState == .foregroundActive {
      return scene
    }
    return UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
  }

  /// 시스템 통화(전화·다른 앱 VoIP·이 앱 CallKit, 벨 포함) 중 끝나지 않은 것이 있으면 true
  private static func hasActiveSystemCall() -> Bool {
    return CXCallObserver().calls.contains { !$0.hasEnded }
  }

  /// AppTransaction.shared(화면 없음)를 3초까지만 기다린다. 늦게 끝나는 쪽은 무시(한 번만 resume).
  /// 작업 그룹은 모든 자식이 끝날 때까지 기다리므로 쓰지 않는다 — 구조화되지 않은 Task 두 개의 경주.
  @available(iOS 16.0, *)
  private static func appTransactionEnvironment() async -> AppStore.Environment? {
    return await withCheckedContinuation { (continuation: CheckedContinuation<AppStore.Environment?, Never>) in
      let gate = ResumeOnce(continuation)
      let fetch = Task {
        let env: AppStore.Environment?
        if let result = try? await AppTransaction.shared, case .verified(let tx) = result {
          env = tx.environment
        } else {
          env = nil
        }
        gate.resume(env)
      }
      Task {
        try? await Task.sleep(nanoseconds: appTransactionTimeoutNs)
        gate.resume(nil)
        fetch.cancel()
      }
    }
  }

  /// TestFlight 설치본의 영수증 파일 이름은 sandboxReceipt — App Store 판만 true.
  private static func isAppStoreReceipt() -> Bool {
    guard let receiptURL = Bundle.main.appStoreReceiptURL else { return false }
    return receiptURL.lastPathComponent != "sandboxReceipt"
  }

  // MARK: - Keychain (재설치 뒤에도 남음 · 이 기기만)

  private static func keychainQuery(_ key: String) -> [String: Any] {
    return [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: keychainService,
      kSecAttrAccount as String: key,
    ]
  }

  private enum KeychainLookup {
    case found(String)
    case missing
    case failed
  }

  /// 없음과 읽기 오류를 구분한다
  private static func keychainLookup(_ key: String) -> KeychainLookup {
    var query = keychainQuery(key)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: AnyObject?
    let status = SecItemCopyMatching(query as CFDictionary, &out)
    if status == errSecItemNotFound { return .missing }
    guard status == errSecSuccess, let data = out as? Data, let value = String(data: data, encoding: .utf8) else { return .failed }
    return .found(value)
  }

  private static func keychainRead(_ key: String) -> String? {
    var query = keychainQuery(key)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var out: AnyObject?
    guard SecItemCopyMatching(query as CFDictionary, &out) == errSecSuccess, let data = out as? Data else { return nil }
    return String(data: data, encoding: .utf8)
  }

  @discardableResult
  private static func keychainWrite(_ key: String, _ value: String) -> Bool {
    guard let data = value.data(using: .utf8) else { return false }
    let query = keychainQuery(key)
    let update: [String: Any] = [kSecValueData as String: data]
    let status = SecItemUpdate(query as CFDictionary, update as CFDictionary)
    if status == errSecSuccess { return true }
    if status != errSecItemNotFound { return false }
    var add = query
    add[kSecValueData as String] = data
    add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
  }

  private static func keychainDelete(_ key: String) {
    SecItemDelete(keychainQuery(key) as CFDictionary)
  }
}

/// continuation 을 정확히 한 번만 resume (경주에서 늦은 쪽은 무시)
private final class ResumeOnce<T>: @unchecked Sendable {
  private let lock = NSLock()
  private var continuation: CheckedContinuation<T, Never>?

  init(_ continuation: CheckedContinuation<T, Never>) {
    self.continuation = continuation
  }

  func resume(_ value: T) {
    lock.lock()
    let c = continuation
    continuation = nil
    lock.unlock()
    c?.resume(returning: value)
  }
}
