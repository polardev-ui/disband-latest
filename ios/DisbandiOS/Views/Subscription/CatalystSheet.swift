import StoreKit
import SwiftUI

/// The Catalyst levels a space can reach. Ported from `src/lib/catalysts.ts`;
/// the thresholds and perks must stay identical or the same space reads as a
/// different level on iPhone than it does on the web.
struct CatalystLevel: Sendable {
    let level: Int
    let min: Int
    let name: String
    let perks: [String]

    static let all: [CatalystLevel] = [
        .init(level: 0, min: 0, name: "No level", perks: []),
        .init(level: 1, min: 1, name: "Level 1", perks: ["+50 custom emoji slots for everyone"]),
        .init(level: 2, min: 3, name: "Level 2", perks: [
            "+50 custom emoji slots for everyone",
            "Custom vanity invite code",
            "Role icons",
        ]),
        .init(level: 3, min: 6, name: "Level 3", perks: [
            "+50 custom emoji slots for everyone",
            "Custom vanity invite code",
            "Role icons",
            "Animated gradient role styling",
        ]),
    ]

    static func forCount(_ count: Int) -> CatalystLevel {
        all.last { count >= $0.min } ?? all[0]
    }

    static func next(after count: Int) -> CatalystLevel? {
        all.first { $0.min > count }
    }
}

/**
 Buy Catalysts for one space.

 Catalysts are a consumable, so unlike Aero each purchase is a separate
 transaction with a destination attached: the space id travels with the
 verification call, because the server has no other way to know where the
 units belong. That is also why a purchase made with no space selected is
 refused by the server rather than guessed at — a Catalyst applied to the
 wrong space cannot be moved.

 The count shown is read straight from `server_catalysts`, the same table the
 Stripe and App Store paths both write, so a purchase from the web shows up
 here and vice versa.

 On the US App Store they are paid for with Stripe in the browser instead;
 disband.dev/shop/purchased adds them and opens the app again, and the count
 reloads when the app comes back to the front.
 */
struct CatalystSheet: View {
    let serverId: String
    let serverName: String

    @Environment(\.dismiss) private var dismiss
    @ObservedObject private var store = StoreService.shared

    @State private var count = 0
    @State private var loading = true
    @State private var quantity = 1

    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    /// US App Store: pay with Stripe on the web rather than through Apple.
    private var payOnWeb: Bool { CallKitAvailability.storefrontCountry == "USA" }
    @State private var unitCents: Int?
    @State private var openingCheckout = false
    @State private var checkoutError: String?

    private var productId: String? { store.catalystProductId }
    private var product: Product? { productId.flatMap { store.products[$0] } }

    private var level: CatalystLevel { CatalystLevel.forCount(count) }
    private var next: CatalystLevel? { CatalystLevel.next(after: count) }

    private static let termsURL = URL(string: "https://www.disband.dev/terms")!
    private static let privacyURL = URL(string: "https://www.disband.dev/privacy")!

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 20) {
                    status
                    perks
                    buyBox
                    legal
                }
                .padding(16)
            }
            .background(Brand.background)
            .navigationTitle("Catalysts")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                BarItem(placement: .cancellationAction) {
                    CloseButton { dismiss() }
                }
            }
            .task {
                if payOnWeb {
                    unitCents = await DatabaseService.catalystUnitCents()
                } else {
                    await store.loadProducts()
                }
                await reloadCount()
            }
            // Back from paying in the browser.
            .onChange(of: scenePhase) { _, phase in
                if phase == .active, payOnWeb { Task { await reloadCount() } }
            }
            .onReceive(NotificationCenter.default.publisher(for: .stripePurchaseReturned)) { note in
                if (note.object as? String).map({ $0 == serverId }) ?? true { Task { await reloadCount() } }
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
        }
    }

    // MARK: - Pieces

    private var status: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 12) {
                Image(systemName: "bolt.fill")
                    .font(.system(size: 22, weight: .bold))
                    .foregroundStyle(.white)
                    .frame(width: 48, height: 48)
                    .background(.white.opacity(0.18), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                VStack(alignment: .leading, spacing: 2) {
                    Text(loading ? "Catalysts" : level.name)
                        .font(.system(size: 22, weight: .heavy))
                        .foregroundStyle(.white)
                    Text(loading ? serverName : "\(count) Catalyst\(count == 1 ? "" : "s") on \(serverName)")
                        .font(.system(size: 14))
                        .foregroundStyle(.white.opacity(0.8))
                        .lineLimit(1)
                }
            }
            if !loading, let next {
                let progress = Double(max(0, count - level.min)) / Double(max(1, next.min - level.min))
                VStack(alignment: .leading, spacing: 6) {
                    GeometryReader { geo in
                        ZStack(alignment: .leading) {
                            Squircle().fill(.white.opacity(0.2))
                            Squircle().fill(.white).frame(width: max(8, geo.size.width * progress))
                        }
                    }
                    .frame(height: 8)
                    .animation(Motion.settle, value: count)
                    Text("\(next.min - count) more to reach \(next.name)")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(.white.opacity(0.85))
                }
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            LinearGradient(colors: [Color(hex: 0xC34BE8), Color(hex: 0x4641D9)], startPoint: .topLeading, endPoint: .bottomTrailing),
            in: RoundedRectangle(cornerRadius: 22, style: .continuous)
        )
        .riseIn()
    }

    @ViewBuilder
    private var perks: some View {
        let shown = next ?? level
        if !shown.perks.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text(next == nil ? "Unlocked" : "\(shown.name) unlocks")
                    .font(.caption.weight(.bold))
                    .tracking(0.6)
                    .foregroundStyle(Brand.textMuted)
                ForEach(shown.perks, id: \.self) { perk in
                    HStack(spacing: 10) {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.system(size: 14))
                            .foregroundStyle(Color(hex: 0xFF73FA))
                        Text(perk)
                            .font(.subheadline)
                            .foregroundStyle(Brand.textPrimary)
                        Spacer(minLength: 0)
                    }
                }
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Brand.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(Color.white.opacity(0.06)))
            .riseIn(delay: 0.06)
        }
    }

    private var quantityStepper: some View {
        HStack {
            Text("Quantity")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Brand.textPrimary)
            Spacer()
            HStack(spacing: 0) {
                Button { if quantity > 1 { quantity -= 1; Haptics.select() } } label: {
                    Image(systemName: "minus").frame(width: 40, height: 36)
                }
                .disabled(quantity <= 1)
                Text("\(quantity)")
                    .font(.system(size: 16, weight: .bold).monospacedDigit())
                    .frame(minWidth: 28)
                    .contentTransition(.numericText())
                Button { if quantity < 10 { quantity += 1; Haptics.select() } } label: {
                    Image(systemName: "plus").frame(width: 40, height: 36)
                }
                .disabled(quantity >= 10)
            }
            .foregroundStyle(Brand.textPrimary)
            .background(Brand.elevated, in: Squircle())
            .animation(Motion.quick, value: quantity)
        }
    }

    /// The US buy box: the same quantity, then Stripe in the browser.
    private var webBuyBox: some View {
        VStack(spacing: 14) {
            quantityStepper
            Button {
                Haptics.tap()
                Task { await openCheckout() }
            } label: {
                ZStack {
                    if openingCheckout {
                        LoadingDots()
                    } else {
                        HStack(spacing: 8) {
                            Text(unitCents.map { "Buy \(quantity) · \(Self.dollars($0 * quantity))" } ?? "Buy \(quantity)")
                                .font(.system(size: 17, weight: .bold))
                            Image(systemName: "arrow.up.right").font(.system(size: 14, weight: .bold))
                        }
                    }
                }
                .frame(maxWidth: .infinity)
                .frame(height: 52)
                .background(
                    LinearGradient(colors: [Color(hex: 0xC34BE8), Color(hex: 0x4641D9)],
                                   startPoint: .leading, endPoint: .trailing),
                    in: RoundedRectangle(cornerRadius: 14, style: .continuous)
                )
                .foregroundStyle(.white)
            }
            .buttonStyle(PressScaleStyle())
            .disabled(openingCheckout)
            Text("You'll pay with Stripe on disband.dev, then come straight back.")
                .font(.footnote)
                .foregroundStyle(Brand.textMuted)
                .multilineTextAlignment(.center)
        }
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
            openURL(try await DatabaseService.catalystCheckoutURL(serverId: serverId, quantity: quantity))
        } catch {
            checkoutError = error.localizedDescription
        }
    }

    @ViewBuilder
    private var buyBox: some View {
        VStack(spacing: 14) {
            if payOnWeb {
                webBuyBox
            } else if let product {
                quantityStepper

                Button {
                    Task {
                        let ok = await store.purchaseCatalysts(
                            productId: product.id,
                            serverId: serverId,
                            quantity: quantity
                        )
                        if ok { await reloadCount() }
                    }
                } label: {
                    ZStack {
                        // The total is StoreKit's own price repeated, not
                        // arithmetic on it: multiplying a formatted string is
                        // wrong, and the App Store shows the real total at
                        // confirmation anyway.
                        if store.busy {
                            LoadingDots()
                        } else {
                            Text("Buy \(quantity) · \(product.displayPrice) each").font(.system(size: 17, weight: .bold))
                        }
                    }
                    .frame(maxWidth: .infinity)
                    .frame(height: 52)
                    .background(
                        LinearGradient(colors: [Color(hex: 0xC34BE8), Color(hex: 0x4641D9)],
                                       startPoint: .leading, endPoint: .trailing),
                        in: RoundedRectangle(cornerRadius: 14, style: .continuous)
                    )
                    .foregroundStyle(.white)
                }
                .buttonStyle(PressScaleStyle())
                .disabled(store.busy)

            } else if store.loadingCatalogue {
                ProgressView().frame(height: 80)

            } else {
                VStack(spacing: 6) {
                    Text("Catalysts aren't available right now.")
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(Brand.textPrimary)
                    Text("Try again shortly, or buy them at disband.dev.")
                        .font(.footnote)
                        .foregroundStyle(Brand.textMuted)
                        .multilineTextAlignment(.center)
                }
                .padding(.vertical, 12)
            }
        }
    }

    private var legal: some View {
        VStack(spacing: 8) {
            Text("Each Catalyst lasts a month from the day you buy it and does not renew. After a week on \(serverName) you can move it to another space you are in.")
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
    }

    // MARK: - Data

    private func reloadCount() async {
        loading = true
        defer { loading = false }
        do {
            count = try await SupabaseManager.client
                .from("server_catalysts")
                .select("id", head: true, count: .exact)
                .eq("server_id", value: serverId)
                .execute()
                .count ?? 0
        } catch {
            print("catalyst count failed: \(error)")
        }
    }
}
