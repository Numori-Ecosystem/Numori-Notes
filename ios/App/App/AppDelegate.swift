import UIKit
import Capacitor

class AppDelegate: NSObject, UIApplicationDelegate {

    private static let supportedExtensions: Set<String> = ["num", "txt", "md", "csv"]

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        return true
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        ApplicationDelegateProxy.shared.application(application, supportedInterfaceOrientationsFor: window)
    }

    // MARK: - File handling

    /// Handles a file opened with the app ("Open With" from other apps or Files).
    /// Called from App.swift's .onOpenURL. Returns false for non-file URLs, which
    /// are left to Capacitor's deep link handling.
    func handleOpenedFile(url: URL) -> Bool {
        guard url.isFileURL else { return false }
        let ext = url.pathExtension.lowercased()
        if AppDelegate.supportedExtensions.contains(ext) {
            handleIncomingFile(url: url)
        } else {
            showUnsupportedFileAlert(fileName: url.lastPathComponent)
        }
        return true
    }

    private func handleIncomingFile(url: URL) {
        // Ensure we can access the file (it may be security-scoped)
        let accessing = url.startAccessingSecurityScopedResource()
        defer {
            if accessing { url.stopAccessingSecurityScopedResource() }
        }

        guard let content = try? String(contentsOf: url, encoding: .utf8) else {
            showUnsupportedFileAlert(fileName: url.lastPathComponent)
            return
        }

        // Pass file to WebView via JavaScript
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            guard let webView = self.bridgeViewController?.webView else { return }

            let fileName = url.lastPathComponent.replacingOccurrences(of: "'", with: "\\'")
            let escapedContent = content
                .replacingOccurrences(of: "\\", with: "\\\\")
                .replacingOccurrences(of: "'", with: "\\'")
                .replacingOccurrences(of: "\n", with: "\\n")
                .replacingOccurrences(of: "\r", with: "\\r")

            let js = "window.dispatchEvent(new CustomEvent('open-with-file-content',{detail:{fileName:'\(fileName)',content:'\(escapedContent)'}}));"
            webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func showUnsupportedFileAlert(fileName: String) {
        DispatchQueue.main.async {
            let alert = UIAlertController(
                title: "File format not supported",
                message: "The file \"\(fileName)\" cannot be opened.\n\nSupported formats: .num, .txt, .md, .csv",
                preferredStyle: .alert
            )
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            self.bridgeViewController?.present(alert, animated: true)
        }
    }

    /// The Capacitor bridge view controller. SwiftUI owns the window, so the bridge
    /// is a child of the hosting controller rather than the window's root.
    private var bridgeViewController: CAPBridgeViewController? {
        let windows = UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap { $0.windows }
        for window in windows {
            if let bridge = Self.findBridge(in: window.rootViewController) { return bridge }
        }
        return nil
    }

    private static func findBridge(in viewController: UIViewController?) -> CAPBridgeViewController? {
        guard let viewController else { return nil }
        if let bridge = viewController as? CAPBridgeViewController { return bridge }
        for child in viewController.children {
            if let bridge = findBridge(in: child) { return bridge }
        }
        return nil
    }
}
