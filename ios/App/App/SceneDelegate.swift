import UIKit

/// Single window scene (Info.plist UIApplicationSceneManifest). The window and
/// DibayRootBridgeViewController come from Main.storyboard via UISceneStoryboardFile.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        // 진입 감사 재감사: 알림 탭·링크로 켜진 실행은 네이티브 인트로를 붙이지 않는다(바로 목적지)
        // iOS 인트로 결함 (2026-11-30): 홈 화면 바로가기(shortcutItem) 실행도 같다
        if connectionOptions.notificationResponse != nil || !connectionOptions.urlContexts.isEmpty
            || !connectionOptions.userActivities.isEmpty || connectionOptions.shortcutItem != nil {
            DibayNativeIntro.shared.cancelForSpecialLaunch()
        }
        // S3 — 기기 프로필 표의 창 최소 크기 (Mac 만, 380×550 Mac pt)
        if let minimum = DibayDeviceProfileNative.minimumSceneSize(
            deviceClass: DibayDeviceClassClassifier.classify().deviceClass
        ) {
            windowScene.sizeRestrictions?.minimumSize = minimum
            NSLog("[DibayDeviceProfile] min_scene_size=%.0fx%.0f", Double(minimum.width), Double(minimum.height))
        }
        // v6 R6 — 창 최대 폭 1440pt (Mac 만). 최대화(채우기)해도 이 폭을 넘지 않는다.
        if let maximum = DibayDeviceProfileNative.maximumSceneSize(
            deviceClass: DibayDeviceClassClassifier.classify().deviceClass
        ) {
            windowScene.sizeRestrictions?.maximumSize = maximum
            NSLog("[DibayDeviceProfile] max_scene_width=%.0f", Double(maximum.width))
        }
        // SplashScreen and other plugins look up UIApplication.shared.delegate?.window first.
        (UIApplication.shared.delegate as? AppDelegate)?.window = window

        let urlContexts = connectionOptions.urlContexts
        let userActivities = connectionOptions.userActivities
        NSLog(
            "[DibayScene] will_connect url_contexts=%d user_activities=%d",
            urlContexts.count,
            userActivities.count
        )
        guard !urlContexts.isEmpty || !userActivities.isEmpty else { return }
        // Cold start: deliver after the storyboard window is shown and the Capacitor bridge has
        // registered its plugins, matching application(_:open:) after didFinishLaunching.
        DispatchQueue.main.async {
            NSLog("[DibayScene] cold_start_deliver url_contexts=%d user_activities=%d", urlContexts.count, userActivities.count)
            for context in urlContexts {
                AppDelegate.handleOpenURLContext(context)
            }
            for activity in userActivities {
                AppDelegate.handleContinueUserActivity(activity)
            }
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        NSLog("[DibayScene] open_url_contexts count=%d", URLContexts.count)
        for context in URLContexts {
            AppDelegate.handleOpenURLContext(context)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        NSLog("[DibayScene] continue_user_activity")
        AppDelegate.handleContinueUserActivity(userActivity)
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        AppDelegate.handleDidEnterBackground()
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        // iOS 인트로 결함 (2026-11-30 · docs/audit/ios-native-intro-never-shows-design-2026-11-30.md):
        // 숨겨 둔 네이티브 인트로를 장면이 처음 앞으로 나올 때 보일지 판단한다(통화 중·특수 실행·홈 준비됨이면 닫음)
        DibayNativeIntro.shared.revealOnFirstForeground()
        AppDelegate.handleWillEnterForeground()
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        AppDelegate.handleDidBecomeActive()
    }
}
