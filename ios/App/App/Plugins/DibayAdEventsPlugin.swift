import Capacitor
import FBSDKCoreKit
import FirebaseAnalytics
import FirebaseCore
import Foundation
import TikTokBusinessSDK

/**
 * 「가입 완료」 광고 측정 신호 — 웹이 서버 가입 판정으로 1회 부른다(중복·대상 판단은 웹
 * `lib/ads-measurement/signup-ad-event.client.ts`).
 *
 * 설계 `docs/audit/ads-signup-event-design-2026-11-29.md`. Meta `fb_mobile_complete_registration` ·
 * Firebase `sign_up` · TikTok `Registration` 표준 이벤트. 매개변수 = 가입 방법만.
 * 부품이 초기화되지 않았으면(값 없는 빌드 등) 그 부품만 건너뛴다 — 앱 동작에 영향 없음. 통화·알림 경로와 무관.
 *
 * CAPBridgedPlugin — registered natively in DibayRootBridgeViewController.makeAppTargetPlugins().
 */
@objc(DibayAdEventsPlugin)
public class DibayAdEventsPlugin: CAPPlugin, CAPBridgedPlugin {
  public let identifier = "DibayAdEventsPlugin"
  public let jsName = "DibayAdEvents"
  public let pluginMethods: [CAPPluginMethod] = [
    CAPPluginMethod(name: "signupComplete", returnType: CAPPluginReturnPromise),
    CAPPluginMethod(name: "installReferrer", returnType: CAPPluginReturnPromise),
  ]

  /** 가입자 설치 출처 — iOS 는 사용자별 설치 경로를 앱이 읽을 수 없다(Apple 정책). 설계 docs/audit/install-attribution-design-2026-11-30.md */
  @objc func installReferrer(_ call: CAPPluginCall) {
    call.resolve(["available": false, "reason": "ios"])
  }

  @objc func signupComplete(_ call: CAPPluginCall) {
    let method = Self.normalizeMethod(call.getString("method"))
    DispatchQueue.main.async {
      call.resolve([
        "meta": Self.logMeta(method),
        "firebase": Self.logFirebase(method),
        "tiktok": Self.logTikTok(),
      ])
    }
  }

  static func normalizeMethod(_ raw: String?) -> String {
    switch raw {
    case "google", "kakao", "apple", "email": return raw ?? "other"
    default: return "other"
    }
  }

  /** AppDelegate 와 같은 기준 — Meta 앱 번호가 있는 빌드에서만 Meta SDK 가 초기화된다 */
  private static func metaConfigured() -> Bool {
    guard let raw = Bundle.main.object(forInfoDictionaryKey: "FacebookAppID") as? String else { return false }
    let v = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    return !(v.isEmpty || v.hasPrefix("$(") || v.contains("YOUR_FACEBOOK"))
  }

  private static func logMeta(_ method: String) -> Bool {
    guard metaConfigured() else { return false }
    AppEvents.shared.logEvent(.completedRegistration, parameters: [.registrationMethod: method])
    return true
  }

  private static func logFirebase(_ method: String) -> Bool {
    guard FirebaseApp.app() != nil else { return false }
    Analytics.logEvent(AnalyticsEventSignUp, parameters: [AnalyticsParameterMethod: method])
    return true
  }

  private static func logTikTok() -> Bool {
    guard TikTokBusiness.isInitialized() else { return false }
    TikTokBusiness.trackTTEvent(TikTokBaseEvent(eventName: TTEventName.registration.rawValue))
    return true
  }
}
