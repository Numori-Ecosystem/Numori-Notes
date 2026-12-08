import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    // MyViewController adds the native keyboard formatting toolbar (it was the
    // custom class of the removed Main.storyboard).
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        MyViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
