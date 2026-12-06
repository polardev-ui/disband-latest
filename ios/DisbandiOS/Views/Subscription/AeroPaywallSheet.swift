import StoreKit
import SwiftUI

/**
 The Aero paywall.

 Everything App Review looks for on an auto-renewable subscription screen is
 here and is required, not decoration: the subscription's name, its length,
 the price as StoreKit reports it, a plain statement of how renewal and
 cancellation work, a Restore Purchases control, and working links to the
 Terms of Use and the Privacy Policy. A paywall missing any of them is a
 rejection, and they are grouped together at the bottom so they cannot be
 removed one at a time by accident.

 The price is never formatted here. `Product.displayPrice` already carries the
 storefront's currency, its digit grouping and whatever tax rules apply, and
 writing "$2.99" into the app would be wrong in most of the world.

 Nothing on this screen grants anything either — the purchase is handed to
 ``StoreService``, which hands it to the server, which writes the entitlement.
 `SubscriptionService` is listening on realtime, so the plan flips over on its
 own once that write lands, which is why there is no "now reload" step after a
 successful purchase.

 On the US App Store, Aero is sold through Stripe instead: the buyer picks
 monthly or yearly, pays on a page Stripe hosts in the browser, and
 disband.dev/shop/purchased turns Aero on and opens the app again. Apple
 allows a link out to the web for US storefronts. Restore purchases stays for
 anyone who already subscribes through the App Store.
 */
struct AeroPaywallSheet: View {
    @Environment(SubscriptionService.self) private var subscriptions
    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var store = StoreService.shared

    /// Set once the plan turns paid while the sheet is open, so the sheet can
    /// say thank you rather than vanishing under the buyer.
    @State private var justSubscribed = false

    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    /// US App Store: pay with Stripe on the web rather than through Apple.
    private var payOnWeb: Bool { CallKitAvailability.storefrontCountry == "USA" }
    @State private var yearly = false
    @State private var prices = DatabaseService.PlanPrices.fallback
    @State private var openingCheckout = false
    @State private var checkoutError: String?

    private var productId: String? { store.aeroProductId }
    private var product: Product? { productId.flatMap { store.products[$0] } }

    private static let termsURL = URL(string: "https://www.disband.dev/terms")!
    private static let privacyURL = URL(string: "https://www.disband.dev/privacy")!

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 22) {
                    header
                    if justSubscribed || subscriptions.plan.isPaid {
                        thanks
                    } else {
                        features
                        buyBox
                    }
                    legal
                }
                .padding(16)
            }
            .background(Brand.background)
            .navigationTitle("Disband Aero")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                BarItem(placement: .cancellationAction) {
                    CloseButton { dismiss() }
                }
            }
            .task {
                if payOnWeb { prices = await DatabaseService.planPrices() }
                await store.loadProducts()
            }
            // Back from paying in the browser: the purchase page has already
            // turned Aero on, so read the plan now rather than wait.
            .onChange(of: scenePhase) { _, phase in
                if phase == .active, payOnWeb { Task { await subscriptions.reload() } }
            }
            .onChange(of: subscriptions.plan.isPaid) { _, paid in
                if paid { justSubscribed = true }
            }
            .dialog(
                "Purchase",
                isPresented: Binding(
                    get: { store.errorMessage != nil },
                    set: { if !$0 { store.errorMessage = nil } }
                )
            ) {
                Button("OK", role: .cancel) { store.errorMessage = nil }
            } message: {
                Text(store.errorMessage ?? "")
            }
            .dialog(
                "Checkout",
                isPresented: Binding(
                    get: { checkoutError != nil },
                    set: { if !$0 { checkoutError = nil } }
                )
            ) {
                Button("OK", role: .cancel) { checkoutError = nil }
            } message: {
                Text(checkoutError ?? "")
            }
        }
    }

    // MARK: - Pieces

    private var header: some View {
        // The desktop's Aero promo: indigo with a pink glow, white type.
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 6) {
                Image(systemName: "sparkles").font(.system(size: 13, weight: .bold))
                Text("DISBAND AERO").font(.system(size: 12, weight: .heavy)).tracking(1.2)
            }
            .foregroundStyle(.white.opacity(0.8))
            Text("More of everything, for the price of a coffee")
                .font(.system(size: 28, weight: .heavy))
                .tracking(-0.4)
                .foregroundStyle(.white)
                .fixedSize(horizontal: false, vertical: true)
            Text("Bigger uploads, sharper streams, an animated profile and every theme.")
                .font(.system(size: 15))
                .foregroundStyle(.white.opacity(0.82))
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(22)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            ZStack {
                LinearGradient(colors: [Color(hex: 0x4B43E0), Color(hex: 0x33299F)], startPoint: .topLeading, endPoint: .bottomTrailing)
                RadialGradient(colors: [Color(hex: 0xE055FF, alpha: 0.42), .clear], center: .topTrailing, startRadius: 0, endRadius: 260)
                RadialGradient(colors: [Color(hex: 0x8C78FF, alpha: 0.5), .clear], center: .bottomLeading, startRadius: 0, endRadius: 220)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
        .riseIn()
    }

    private var features: some View {
        VStack(spacing: 0) {
            ForEach(Array(Self.perks.enumerated()), id: \.offset) { index, perk in
                HStack(alignment: .top, spacing: 12) {
                    Image(systemName: perk.symbol)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(.white)
                        .frame(width: 30, height: 30)
                        .background(Brand.accent.gradient, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
                    VStack(alignment: .leading, spacing: 2) {
                        Text(perk.title)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(Brand.textPrimary)
                        Text(perk.detail)
                            .font(.footnote)
                            .foregroundStyle(Brand.textSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                }
                .padding(.vertical, 10)
                if index < Self.perks.count - 1 {
                    Rectangle().fill(Brand.divider).frame(height: 1)
                }
            }
        }
        .padding(.horizontal, 16)
        .background(Brand.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Color.white.opacity(0.06)))
        .riseIn(delay: 0.06)
    }

    @ViewBuilder
    private var buyBox: some View {
        VStack(spacing: 12) {
            if payOnWeb {
                webBuyBox
            } else if let product {
                // Name, length and price together — App Review requires all
                // three to be visible before the buy button, not on a
                // following screen.
                VStack(spacing: 4) {
                    Text(product.displayPrice)
                        .font(.system(size: 34, weight: .heavy))
                        .foregroundStyle(Brand.textPrimary)
                    Text(periodLabel(for: product))
                        .font(.subheadline)
                        .foregroundStyle(Brand.textMuted)
                }

                Button {
                    Haptics.tap()
                    Task { await store.purchaseAero(productId: product.id) }
                } label: {
                    ZStack {
                        if store.busy {
                            LoadingDots(color: Color(hex: 0x2B2290))
                        } else {
                            Text("Subscribe").font(.system(size: 17, weight: .bold))
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 52)
                    .background(.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                    .foregroundStyle(Color(hex: 0x2B2290))
                    .shadow(color: Color(hex: 0x0A0528, alpha: 0.5), radius: 14, y: 8)
                }
                .buttonStyle(PressScaleStyle())
                .disabled(store.busy)

            } else if store.loadingCatalogue {
                ProgressView().frame(height: 90)

            } else {
                // StoreKit answers an unknown product id with silence, so
                // without this the screen is an endless spinner and the cause
                // — a product that is not live in App Store Connect — is
                // invisible to everyone including us.
                VStack(spacing: 6) {
                    Text("Aero isn't available right now.")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Brand.textPrimary)
                    Text("Try again in a little while, or subscribe at disband.dev.")
                        .font(.footnote)
                        .foregroundStyle(Brand.textMuted)
                        .multilineTextAlignment(.center)
                }
                .padding(.vertical, 12)
            }

            Button("Restore purchases") {
                Task { await store.restore() }
            }
            .font(.subheadline.weight(.medium))
            .foregroundStyle(Brand.textSecondary)
            .disabled(store.busy)
        }
    }

    /// The US paywall: monthly or yearly, then Stripe in the browser.
    private var webBuyBox: some View {
        VStack(spacing: 12) {
            // Name, length and price before the button, as on the Apple paywall.
            HStack(spacing: 10) {
                intervalOption(yearly: false, price: prices.aero.month, unit: "month", note: nil)
                intervalOption(yearly: true, price: prices.aero.year, unit: "year", note: yearlySaving)
            }

            Button {
                Haptics.tap()
                Task { await openCheckout() }
            } label: {
                ZStack {
                    if openingCheckout {
                        LoadingDots(color: Color(hex: 0x2B2290))
                    } else {
                        HStack(spacing: 8) {
                            Text("Continue to checkout").font(.system(size: 17, weight: .bold))
                            Image(systemName: "arrow.up.right").font(.system(size: 14, weight: .bold))
                        }
                    }
                }
                .frame(maxWidth: .infinity)
                .frame(height: 52)
                .background(.white, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .foregroundStyle(Color(hex: 0x2B2290))
                .shadow(color: Color(hex: 0x0A0528, alpha: 0.5), radius: 14, y: 8)
            }
            .buttonStyle(PressScaleStyle())
            .disabled(openingCheckout)

            Text("You'll pay with Stripe on disband.dev, then come straight back.")
                .font(.footnote)
                .foregroundStyle(Brand.textMuted)
                .multilineTextAlignment(.center)
        }
    }

    private func intervalOption(yearly option: Bool, price: Int, unit: String, note: String?) -> some View {
        let selected = yearly == option
        return Button {
            Haptics.tap()
            yearly = option
        } label: {
            VStack(spacing: 3) {
                Text(option ? "Yearly" : "Monthly")
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Brand.textSecondary)
                Text(Self.dollars(price))
                    .font(.system(size: 26, weight: .heavy))
                    .foregroundStyle(Brand.textPrimary)
                Text(note ?? "per \(unit)")
                    .font(.caption.weight(note == nil ? .regular : .semibold))
                    .foregroundStyle(note == nil ? Brand.textMuted : SubscriptionPlan.aeroGold)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 14)
            .background(Brand.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .strokeBorder(selected ? Brand.accent : Color.white.opacity(0.06), lineWidth: selected ? 2 : 1)
            )
        }
        .buttonStyle(PressScaleStyle())
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    /// "per year · save 17%" against twelve months, when it is a saving.
    private var yearlySaving: String? {
        let twelve = prices.aero.month * 12
        guard twelve > 0, prices.aero.year < twelve else { return nil }
        let percent = Int((Double(twelve - prices.aero.year) / Double(twelve) * 100).rounded(.down))
        return percent > 0 ? "per year · save \(percent)%" : nil
    }

    /// US dollars from cents: the US storefront is the only one that pays this way.
    private static func dollars(_ cents: Int) -> String {
        cents % 100 == 0 ? "$\(cents / 100)" : String(format: "$%.2f", Double(cents) / 100)
    }

    private func openCheckout() async {
        guard !openingCheckout else { return }
        openingCheckout = true
        defer { openingCheckout = false }
        do {
            openURL(try await DatabaseService.planCheckoutURL(plan: "aero", yearly: yearly))
        } catch {
            checkoutError = error.localizedDescription
        }
    }

    private var thanks: some View {
        VStack(spacing: 10) {
            Image(systemName: "checkmark.seal.fill")
                .font(.system(size: 34))
                .foregroundStyle(SubscriptionPlan.aeroGold)
            Text("Aero is active on this account.")
                .font(.headline)
                .foregroundStyle(Brand.textPrimary)
            Text("Manage or cancel it any time in Settings → Subscription.")
                .font(.footnote)
                .foregroundStyle(Brand.textMuted)
                .multilineTextAlignment(.center)
            Button("Done") { dismiss() }
                .font(.headline)
                .frame(maxWidth: .infinity)
                .frame(height: 50)
                .background(Brand.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .foregroundStyle(.white)
                .padding(.top, 4)
        }
        .padding(18)
        .frame(maxWidth: .infinity)
        .background(Brand.elevated, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
    }

    /// The renewal terms and the two links. Required, and deliberately plain.
    private var legal: some View {
        VStack(spacing: 10) {
            Text(payOnWeb ? Self.stripeTerms : Self.appleTerms)
            .font(.caption)
            .foregroundStyle(Brand.textMuted)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 18) {
                Link("Terms of Use", destination: Self.termsURL)
                Link("Privacy Policy", destination: Self.privacyURL)
            }
            .font(.caption.weight(.semibold))
            .tint(Brand.accent)
        }
        .padding(.top, 4)
    }

    private static let appleTerms = """
    Payment is charged to your Apple Account at confirmation. The \
    subscription renews automatically unless it is cancelled at least \
    24 hours before the end of the current period, and your account is \
    charged for renewal within 24 hours of the period ending. Manage \
    and cancel in your Apple Account settings after purchase.
    """

    private static let stripeTerms = """
    Payment is taken by Stripe on disband.dev, not by Apple. Aero renews \
    automatically each month or year until you cancel. Cancel any time in \
    Settings → Subscription, here or on disband.dev, and you keep Aero until \
    the end of the period you've paid for. Already subscribe through the App \
    Store? Restore purchases brings it back.
    """

    // MARK: - Helpers

    /// "per month" / "per year" from StoreKit's own subscription period, so a
    /// change of plan length in App Store Connect does not silently leave the
    /// wrong word on the screen.
    private func periodLabel(for product: Product) -> String {
        guard let period = product.subscription?.subscriptionPeriod else {
            return "One-time purchase"
        }
        let unit: String
        switch period.unit {
        case .day: unit = "day"
        case .week: unit = "week"
        case .month: unit = "month"
        case .year: unit = "year"
        @unknown default: unit = "period"
        }
        return period.value == 1
            ? "per \(unit), auto-renewing"
            : "every \(period.value) \(unit)s, auto-renewing"
    }

    private struct Perk {
        let symbol: String
        let title: String
        let detail: String
    }

    /// Kept in step with `Entitlements.aero` and the web's `ENTITLEMENTS`.
    /// Claiming a perk here that the server does not grant is a refund
    /// request, so these two move together.
    private static let perks: [Perk] = [
        .init(symbol: "arrow.up.circle.fill", title: "500 MB uploads",
              detail: "Ten times the free limit, per file."),
        .init(symbol: "video.fill", title: "1440p video and screen share",
              detail: "Calls and streams at full quality."),
        .init(symbol: "person.crop.circle.badge.plus", title: "Animated avatar and banner",
              detail: "GIFs on your profile, everywhere you appear."),
        .init(symbol: "bolt.fill", title: "4 Catalysts a month",
              detail: "Spend them on any space to raise its perks."),
        .init(symbol: "paintpalette.fill", title: "Every theme",
              detail: "The whole appearance catalogue, including premium skins."),
        .init(symbol: "text.bubble.fill", title: "4,000-character messages",
              detail: "Double the length, and a longer bio."),
    ]
}
