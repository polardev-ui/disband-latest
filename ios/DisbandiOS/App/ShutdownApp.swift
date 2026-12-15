import PushKit
import SwiftUI
import UserNotifications

enum Shutdown {
    /// Disband has shut down: the app is only the announcement. Nothing else
    /// starts, so nobody can sign in or out, and no calls or messages load.
    ///
    /// To bring the app back, set this to false and put UIBackgroundModes
    /// (remote-notification, voip, audio) back in project.yml. Calls and
    /// pushes do not work without them.
    static let isOn = true
}

@main
enum AppEntry {
    static func main() {
        if Shutdown.isOn {
            ShutdownApp.main()
        } else {
            DisbandiOSApp.main()
        }
    }
}

struct ShutdownApp: App {
    @UIApplicationDelegateAdaptor(ShutdownDelegate.self) private var delegate

    var body: some Scene {
        WindowGroup {
            ShutdownView()
                .preferredColorScheme(.dark)
        }
    }
}

/// Stops the pushes an earlier version signed this device up for: a tap on
/// one, or a ringing call, would only lead to the announcement.
final class ShutdownDelegate: NSObject, UIApplicationDelegate {
    private let voip = PKPushRegistry(queue: .main)

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        voip.desiredPushTypes = []
        application.unregisterForRemoteNotifications()
        let notifications = UNUserNotificationCenter.current()
        notifications.removeAllDeliveredNotifications()
        notifications.removeAllPendingNotificationRequests()
        notifications.setBadgeCount(0)
        return true
    }
}
