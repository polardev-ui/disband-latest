import SwiftUI
import UIKit

/*
 The app's own versions of the controls iOS draws in Liquid Glass: bar
 buttons, the back button, search fields, switches, sheets.
*/

// MARK: - Squircle

/// The app's rounded corner at any size: never a full pill.
struct Squircle: InsettableShape {
    var inset: CGFloat = 0

    func path(in rect: CGRect) -> Path {
        let r = rect.insetBy(dx: inset, dy: inset)
        let radius = min(min(r.width, r.height) * 0.34, 16)
        return RoundedRectangle(cornerRadius: max(0, radius), style: .continuous).path(in: r)
    }

    func inset(by amount: CGFloat) -> Squircle { Squircle(inset: inset + amount) }
}

extension Brand {
    /// The accent, lifted where it is too dark to read as words.
    @MainActor static var accentText: Color {
        Color(ChatMarkdown.mentionText(tint: UIColor(accent), text: UIColor(textPrimary)))
    }
}

// MARK: - Navigation bar

/// A toolbar item without the glass capsule iOS puts behind it.
struct BarItem<Content: View>: ToolbarContent {
    let placement: ToolbarItemPlacement
    @ViewBuilder let content: () -> Content

    init(placement: ToolbarItemPlacement = .automatic, @ViewBuilder content: @escaping () -> Content) {
        self.placement = placement
        self.content = content
    }

    var body: some ToolbarContent {
        if #available(iOS 26.0, *) {
            ToolbarItem(placement: placement) { content().buttonStyle(BarButtonStyle()) }
                .sharedBackgroundVisibility(.hidden)
        } else {
            ToolbarItem(placement: placement) { content().buttonStyle(BarButtonStyle()) }
        }
    }
}

/// Words in the accent colour, symbols as they come.
struct BarButtonStyle: ButtonStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 16, weight: .semibold))
            // The bar offers an item about as much room as an icon needs, which
            // cut "Cancel" down to "Ca\u{2026}".
            .fixedSize()
            .foregroundStyle(isEnabled ? Brand.accentText : Brand.textMuted)
            .frame(minWidth: 34, minHeight: 36)
            .contentShape(Rectangle())
            .scaleEffect(configuration.isPressed ? 0.92 : 1)
            .opacity(configuration.isPressed ? 0.7 : 1)
            .animation(Motion.quick, value: configuration.isPressed)
    }
}

extension View {
    /// The app's own back arrow on a pushed screen.
    func appBackButton() -> some View { modifier(AppBackButton()) }

    /// A bar of search under the title: what `searchable` did.
    func searchBar(_ text: Binding<String>, prompt: String) -> some View {
        safeAreaInset(edge: .top, spacing: 0) {
            CapsuleSearchField(prompt: prompt, text: text)
                .padding(.vertical, 8)
                .background(Brand.background)
        }
    }

    /// `presentationDetents`, with the app's background instead of glass.
    func sheetDetents(_ detents: Set<PresentationDetent>) -> some View {
        presentationDetents(detents)
            .presentationBackground(Brand.background)
            .presentationCornerRadius(26)
    }
}

private struct AppBackButton: ViewModifier {
    @Environment(\.dismiss) private var dismiss
    /// False for a screen nothing pushed (the right half of a split view).
    @Environment(\.isPresented) private var isPresented

    func body(content: Content) -> some View {
        content
            .navigationBarBackButtonHidden(true)
            .toolbar {
                if isPresented { BarItem(placement: .topBarLeading) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "chevron.left")
                            .font(.system(size: 18, weight: .bold))
                            .foregroundStyle(Brand.textPrimary)
                            .frame(width: 34, height: 36)
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("Back")
                } }
            }
            .background(SwipeBack())
    }
}

/// Hiding the system's back button also turns off swiping back. This keeps it.
private struct SwipeBack: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> Host { Host() }
    func updateUIViewController(_ host: Host, context: Context) {}

    final class Host: UIViewController {
        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            guard let navigation = navigationController, let edge = navigation.interactivePopGestureRecognizer else { return }
            edge.delegate = Gate.shared
            edge.isEnabled = true
        }
    }

    private final class Gate: NSObject, UIGestureRecognizerDelegate {
        static let shared = Gate()

        func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
            var responder: UIResponder? = gesture.view
            while let current = responder {
                if let navigation = current as? UINavigationController {
                    return navigation.viewControllers.count > 1 && navigation.transitionCoordinator == nil
                }
                responder = current.next
            }
            return false
        }
    }
}

// MARK: - Buttons and switches

/// A small filled button: the brand colour, or a quiet surface.
struct AppButtonStyle: ButtonStyle {
    var filled = true
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(filled ? Color.white : configuration.role == .destructive ? Brand.dnd : Brand.textPrimary)
            .padding(.horizontal, 14)
            .frame(minHeight: 38)
            .background(filled ? (configuration.role == .destructive ? Brand.danger : Brand.accent) : Brand.elevated,
                        in: RoundedRectangle(cornerRadius: 11, style: .continuous))
            .opacity(isEnabled ? (configuration.isPressed ? 0.85 : 1) : 0.5)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(Motion.quick, value: configuration.isPressed)
    }
}

/// A squircle switch in the brand colour.
struct AppToggleStyle: ToggleStyle {
    @Environment(\.isEnabled) private var isEnabled

    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 10) {
            configuration.label
            Spacer(minLength: 8)
            RoundedRectangle(cornerRadius: 10, style: .continuous)
                .fill(configuration.isOn ? Brand.accent : Brand.elevated)
                .frame(width: 48, height: 28)
                .overlay(alignment: configuration.isOn ? .trailing : .leading) {
                    RoundedRectangle(cornerRadius: 7, style: .continuous)
                        .fill(.white)
                        .frame(width: 22, height: 22)
                        .padding(3)
                        .shadow(color: .black.opacity(0.25), radius: 2, y: 1)
                }
                .animation(Motion.quick, value: configuration.isOn)
        }
        .contentShape(Rectangle())
        .opacity(isEnabled ? 1 : 0.5)
        .onTapGesture {
            guard isEnabled else { return }
            Haptics.select()
            configuration.isOn.toggle()
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityValue(configuration.isOn ? "On" : "Off")
        .accessibilityAction { configuration.isOn.toggle() }
    }
}

/// Disband's mark in the current colour. The picture has wide margins, so it
/// is drawn larger than its frame.
struct BrandMark: View {
    let size: CGFloat

    var body: some View {
        Image("DisbandMark")
            .renderingMode(.template)
            .resizable().scaledToFit()
            .frame(width: size * 1.72, height: size * 1.72)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}
