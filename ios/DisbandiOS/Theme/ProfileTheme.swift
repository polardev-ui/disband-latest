import SwiftUI
import UIKit

/// Someone's profile in the two colours they chose, as on the web
/// (`getProfileCardTheme` in `src/lib/profileColor.ts`): each mixed into the
/// app's background only as far as the words on top stay readable.
struct ProfileTheme {
    let top: Color
    let bottom: Color
    /// Behind cards laid on the theme.
    let card: Color
    /// The first colour itself, for the main button, and what reads on it.
    let primary: Color
    let onPrimary: Color

    @MainActor init?(_ first: String?, _ second: String?) {
        guard let c1 = Color(hexString: first).map(RGB.init), let c2 = Color(hexString: second).map(RGB.init) else { return nil }
        let base = RGB(Brand.background)
        let dark = Brand.current.colorScheme == .dark
        func tone(_ colour: RGB, _ weight: Double) -> Color {
            var weight = weight
            var mixed = base.mixed(with: colour, weight)
            while weight > 0.18, dark ? mixed.luminance > 0.1 : mixed.luminance < 0.55 {
                weight -= 0.025
                mixed = base.mixed(with: colour, weight)
            }
            return mixed.color
        }
        top = tone(c1, 0.38)
        bottom = tone(c2, 0.34)
        card = dark ? .black.opacity(0.26) : .white.opacity(0.45)
        primary = c1.color
        onPrimary = c1.luminance > 0.45 ? Color(hex: 0x060607) : .white
    }

    var gradient: LinearGradient {
        LinearGradient(colors: [top, bottom], startPoint: UnitPoint(x: 0.3, y: 0), endPoint: UnitPoint(x: 0.7, y: 1))
    }

    /// Runs a banner into the colours below it.
    var bannerTint: LinearGradient {
        LinearGradient(stops: [
            .init(color: top.opacity(0), location: 0.35),
            .init(color: top.opacity(0.5), location: 0.75),
            .init(color: top, location: 1),
        ], startPoint: .top, endPoint: .bottom)
    }

    private struct RGB {
        var r: Double, g: Double, b: Double

        init(_ color: Color) {
            var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0
            UIColor(color).getRed(&r, green: &g, blue: &b, alpha: nil)
            (self.r, self.g, self.b) = (Double(r), Double(g), Double(b))
        }

        var color: Color { Color(.sRGB, red: r, green: g, blue: b) }

        func mixed(with other: RGB, _ weight: Double) -> RGB {
            var out = self
            out.r += (other.r - r) * weight
            out.g += (other.g - g) * weight
            out.b += (other.b - b) * weight
            return out
        }

        var luminance: Double {
            func linear(_ v: Double) -> Double { v <= 0.03928 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
            return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
        }
    }
}

private struct ProfileThemeKey: EnvironmentKey {
    static let defaultValue: ProfileTheme? = nil
}

extension EnvironmentValues {
    /// Set around a profile drawn in its owner's colours.
    var profileTheme: ProfileTheme? {
        get { self[ProfileThemeKey.self] }
        set { self[ProfileThemeKey.self] = newValue }
    }
}

extension View {
    /// The background of a card: the app's surface, or on a profile drawn in
    /// its owner's colours, a shade of those.
    func cardBackground(_ radius: CGFloat = 16) -> some View { modifier(CardBackground(radius: radius)) }
}

private struct CardBackground: ViewModifier {
    let radius: CGFloat
    @Environment(\.profileTheme) private var theme

    func body(content: Content) -> some View {
        content
            .background(theme?.card ?? Brand.surface, in: .rect(cornerRadius: radius, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: radius, style: .continuous).strokeBorder(Color.white.opacity(0.05)))
    }
}
