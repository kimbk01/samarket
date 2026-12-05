import Capacitor
import Foundation
import StoreKit
import UIKit

/**
 * App Store 리뷰 요청 — 계정당 평생 1번 (docs/audit/app-store-review-prompt-design-2026-12-05.md).
 *
 * - isStoreInstall: App Store 판인지. iOS 16+ 는 AppTransaction 환경(production), iOS 15 는 영수증 이름. TestFlight·개발 빌드는 false —
 *   TestFlight 에서는 시스템 창이 뜨지 않으므로 웹은 서버 기록(계정당 1번)을 쓰지 않는다.
 * - requestReview: 시스템 별점 창 요청(Apple 제공 API만 · 심사 지침 5.6.1). 1년 3번 한도·사용자 끔은 시스템이 판단하고
 *   결과는 알려 주지 않는다.
 *
 * CAPBridgedPlugin — registered natively in DibayRootBridgeViewController.makeAppTargetPlugins().
 */
@objc(DibayInAppReviewPlugin)
public class DibayInAppReviewPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "DibayInAppReviewPlugin"
  public let jsName = "DibayInAppReview"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "isStoreInstall", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "requestReview", returnType: CAPPluginReturnPromise),
  ]

  @objc func isStoreInstall(_ call: CAPPluginCall) {
    #if DEBUG || targetEnvironment(simulator)
      call.resolve(["storeInstall": false])
    #else
      if #available(iOS 16.0, *) {
        Task {
          // iOS 16+: Apple 이 서명한 설치 정보의 환경이 production(App Store)일 때만 true.
          // 확인 실패(오프라인 등)는 영수증 이름 판정으로 대신한다.
          let storeInstall: Bool
          if let result = try? await AppTransaction.shared, case .verified(let tx) = result {
            storeInstall = tx.environment == .production
          } else {
            storeInstall = Self.isAppStoreReceipt()
          }
          call.resolve(["storeInstall": storeInstall])
        }
      } else {
        call.resolve(["storeInstall": Self.isAppStoreReceipt()])
      }
    #endif
  }

  @objc func requestReview(_ call: CAPPluginCall) {
    DispatchQueue.main.async { [weak self] in
      guard let scene = self?.activeWindowScene() else {
        call.reject("window_scene_unavailable")
        return
      }
      if #available(iOS 16.0, *) {
        AppStore.requestReview(in: scene)
      } else {
        SKStoreReviewController.requestReview(in: scene)
      }
      call.resolve(["completed": true])
    }
  }

  private func activeWindowScene() -> UIWindowScene? {
    if let scene = bridge?.viewController?.view.window?.windowScene {
      return scene
    }
    return UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
  }

  /// iOS 15·확인 실패 때: TestFlight 설치본의 영수증 파일 이름은 sandboxReceipt — App Store 판만 true.
  private static func isAppStoreReceipt() -> Bool {
    guard let receiptURL = Bundle.main.appStoreReceiptURL else { return false }
    return receiptURL.lastPathComponent != "sandboxReceipt"
  }
}
